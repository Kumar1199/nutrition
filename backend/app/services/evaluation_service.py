from __future__ import annotations
from collections import defaultdict
import math
from typing import Any
from app.services.nutrition_normalizer import convert_unit, normalize_field

def _distance(a: str,b: str) -> int:
    prev=list(range(len(b)+1))
    for i,ca in enumerate(a,1):
        cur=[i]
        for j,cb in enumerate(b,1): cur.append(min(cur[-1]+1,prev[j]+1,prev[j-1]+(ca!=cb)))
        prev=cur
    return prev[-1]

def _token_distance(a: list[str],b: list[str]) -> int:
    prev=list(range(len(b)+1))
    for i,ca in enumerate(a,1):
        cur=[i]
        for j,cb in enumerate(b,1): cur.append(min(cur[-1]+1,prev[j]+1,prev[j-1]+(ca!=cb)))
        prev=cur
    return prev[-1]

def evaluate(rows: list[dict[str,Any]]):
    gt_rows=[r for r in rows if r.get('ground_truth') is not None]
    exact=0; unit_ok=0; basis_ok=0; missing=0; numeric_errors=[]; per_nutrient=defaultdict(list); per_category=defaultdict(list)
    char_edits=char_total=word_edits=word_total=0; times=[]
    for r in rows:
        pred=r.get('predicted'); truth=r.get('ground_truth'); key=str(r.get('nutrient','unknown')); category=str(r.get('category','unknown'))
        if r.get('processing_ms') is not None: times.append(float(r['processing_ms']))
        if r.get('ground_truth_text') is not None:
            ptext=str(r.get('predicted_text') or ''); ttext=str(r['ground_truth_text']); char_edits+=_distance(ptext,ttext);char_total+=len(ttext)
            pw=ptext.split();tw=ttext.split();word_edits+=_token_distance(pw,tw);word_total+=len(tw)
        if truth is None: continue
        if pred is None: missing+=1
        unit_match=False;unit_compatible=False;basis_match=False;numeric_match=False
        pu=str(r.get('predicted_unit') or '').lower();tu=str(r.get('ground_truth_unit') or '').lower()
        if pred is not None:
            pred_value=float(pred); pred_basis=r.get('predicted_basis');truth_basis=r.get('ground_truth_basis')
            basis_match=(pred_basis==truth_basis)
            if not basis_match:
                converted=normalize_field({'nutrient':key,'value':pred_value,'unit':pu,'basis':pred_basis},str(truth_basis),r.get('serving_size_value'),r.get('serving_size_unit'))
                if converted.get('calculated'):
                    pred_value=converted['value'];basis_match=True
            unit_match=(pu==tu)
            try:
                normalized=convert_unit(pred_value,pu,tu) if pu and tu else pred_value
                unit_compatible=bool(pu and tu)
                numeric_errors.append(normalized-float(truth));numeric_match=math.isclose(normalized,float(truth),rel_tol=0,abs_tol=float(r.get('tolerance',1e-9)))
            except (ValueError,TypeError): numeric_match=False
        unit_ok+=unit_match;basis_ok+=basis_match;exact+=bool(numeric_match and unit_compatible and basis_match)
        observation={'exact':bool(numeric_match and unit_compatible and basis_match),'missing':pred is None,'error':numeric_errors[-1] if numeric_errors else None}
        per_nutrient[key].append(observation);per_category[category].append(observation)
    denominator=len(gt_rows)
    def group_metrics(group):
        return {name:{'n_ground_truth':len(v),'exact_match_accuracy':sum(x['exact'] for x in v)/len(v) if v else None,'missing_value_rate':sum(x['missing'] for x in v)/len(v) if v else None} for name,v in group.items()}
    return {
      'denominators':{'rows':len(rows),'ground_truth_rows':denominator,'numeric_comparable':len(numeric_errors),'text_rows':sum(r.get('ground_truth_text') is not None for r in rows)},
      'exact_match_accuracy':exact/denominator if denominator else None,
      'unit_recognition_accuracy':unit_ok/denominator if denominator else None,
      'measurement_basis_accuracy':basis_ok/denominator if denominator else None,
      'mean_absolute_error':sum(abs(e) for e in numeric_errors)/len(numeric_errors) if numeric_errors else None,
      'root_mean_square_error':math.sqrt(sum(e*e for e in numeric_errors)/len(numeric_errors)) if numeric_errors else None,
      'missing_value_rate':missing/denominator if denominator else None,
      'incorrect_extraction_rate':(denominator-exact)/denominator if denominator else None,
      'character_error_rate':char_edits/char_total if char_total else None,
      'word_error_rate':word_edits/word_total if word_total else None,
      'mean_processing_ms':sum(times)/len(times) if times else None,
      'by_nutrient':group_metrics(per_nutrient),'by_category':group_metrics(per_category),
      'metric_definitions':{'exact_match':'Unit-normalized numeric value and measurement basis match ground truth; convertible equivalent units count as numerically comparable. Missing predictions count incorrect.','unit_recognition':'Exact declared-unit string match among every row with ground truth; missing predictions count incorrect.','measurement_basis':'Matching basis or deterministic conversion using a supplied serving size among every row with ground truth; missing predictions count incorrect.','numeric_errors':'MAE/RMSE use rows with numeric predictions and convertible units/bases; incompatible values are omitted from numeric error but remain incorrect for exact match.','text_error_rates':'Character and word edit distance include an empty predicted string when a prediction is missing.'}
    }
