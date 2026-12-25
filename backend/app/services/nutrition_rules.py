from __future__ import annotations
import json
from pathlib import Path
from typing import Any

RULES_PATH=Path(__file__).resolve().parents[1]/'config'/'nutrition_rules.json'

def load_rules(path: Path=RULES_PATH) -> list[dict[str,Any]]:
    data=json.loads(path.read_text(encoding='utf-8'))
    return [r for r in data.get('rules',[]) if r.get('approval_status')=='approved' and r.get('threshold') is not None and r.get('reference_url')]

def interpret(fields: list[dict[str,Any]], category: str|None=None, rules: list[dict[str,Any]]|None=None) -> dict[str,Any]:
    active=load_rules() if rules is None else [r for r in rules if r.get('approval_status')=='approved']
    explanations=[]
    for field in fields:
        rule=next((r for r in active if r.get('nutrient')==field.get('nutrient') and r.get('measurement_basis')==field.get('basis') and (not r.get('applicable_product_category') or r.get('applicable_product_category')==category)),None)
        if rule is None:
            explanations.append({'nutrient':field.get('nutrient'),'text':f"Declared {field.get('value')} {field.get('unit')} ({field.get('basis')}). No approved rule applies; this is a factual value, not a product classification."})
        else:
            comparison=field.get('value')>=rule['threshold'] if rule.get('operator')=='gte' else field.get('value')<=rule['threshold']
            explanations.append({'nutrient':field.get('nutrient'),'classification':rule['classification'] if comparison else rule.get('otherwise_classification'),'reference':{k:rule.get(k) for k in ('source_organization','reference_document','publication_year','reference_url')}})
    return {'explanations':explanations,'classification_enabled':bool(active)}
