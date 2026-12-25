import re
from typing import Any

ALIASES = {
    'energy': r'energy|calor(?:y|ies)',
    'total_carbohydrates': r'total\s+carbohydrate|carbohydrate',
    'total_sugars': r'total\s+sugars?|(?<!added )sugars?',
    'added_sugars': r'added\s+sugars?',
    'total_fat': r'total\s+fat|(?<!saturated )(?<!trans )fat',
    'saturated_fat': r'saturated\s+fat|sat(?:urated)?\.?\s*fat',
    'trans_fat': r'trans\s+fat',
    'protein': r'protein',
    'dietary_fibre': r'dietary\s+fibre|dietary\s+fiber|fibre|fiber',
    'sodium': r'sodium',
    'salt': r'salt',
    'cholesterol': r'cholesterol',
}
VALUE = re.compile(r'(?P<value>\d+(?:[.,]\d+)?)\s*(?P<unit>kcal|kj|mg|g|ml|%)?', re.I)
HEADER = re.compile(r'per\s*(?P<amount>100\s*g|100\s*ml|serving|package)|%\s*rda|rda\s*%', re.I)

def _center(line: dict[str, Any]) -> tuple[float, float] | None:
    box = line.get('box') or []
    try:
        points = [(float(p[0]), float(p[1])) for p in box]
        if not points: return None
        return sum(p[0] for p in points)/len(points), sum(p[1] for p in points)/len(points)
    except (TypeError, ValueError, IndexError): return None

def _basis(text: str) -> str:
    m = HEADER.search(text)
    if not m: return 'not_detected'
    raw = m.group(0).lower().replace(' ', '')
    if '100g' in raw: return 'per_100_g'
    if '100ml' in raw: return 'per_100_ml'
    if 'serving' in raw: return 'per_serving'
    if 'package' in raw: return 'per_package'
    return 'rda_percent'

def parse_nutrition(lines: list[dict[str, Any]]) -> dict[str, Any]:
    """Associate OCR number cells with nutrient labels by row and basis headers by x position."""
    fields: list[dict[str, Any]]=[]; warnings=[]; located=[]
    for line in lines:
        point=_center(line)
        if point is not None: located.append((line,point[0],point[1]))
    headers=[]; labels=[]; cells=[]
    for line,x,y in located:
        text=str(line.get('text',''))
        basis=_basis(text)
        if basis!='not_detected': headers.append((x,y,basis,text,float(line.get('confidence',0))))
        # Keep percent RDA values separate, not as nutrient amounts.
        if re.search(r'\b\d+(?:[.,]\d+)?\s*%',text) and not any(a.search(text) for a in (re.compile(v,re.I) for v in ALIASES.values())):
            continue
        numeric=VALUE.search(text)
        if numeric and (numeric.group('unit') or re.search(r'\d',text)):
            cells.append((line,x,y,numeric))
        for nutrient,alias in ALIASES.items():
            m=re.search(rf'(?<![\w])(?:{alias})(?![\w])',text,re.I)
            if m:
                labels.append((nutrient,line,x,y,m.end(),numeric))
                break

    # A nutrient line may itself contain the number (single-column labels).
    consumed: set[int]=set()
    for nutrient,label,x,y,end,numeric in labels:
        candidate_cells=[]
        if numeric:
            candidate_cells=[(label,x,y,numeric)]
            consumed.add(id(label))
        else:
            # Avoid pulling a number from an adjacent row. Label and cell baselines
            # can differ a little due to perspective, so use a conservative band.
            candidate_cells=[c for c in cells if id(c[0]) not in consumed and abs(c[2]-y)<=34 and c[1]>x+45]
            candidate_cells.sort(key=lambda c:(abs(c[2]-y),c[1]))
            # A second value is retained only when it belongs to the same visual row.
            if candidate_cells:
                best_y=candidate_cells[0][2]
                candidate_cells=[c for c in candidate_cells if abs(c[2]-best_y)<=16]
                consumed.update(id(c[0]) for c in candidate_cells)
        column_headers=[h for h in headers if h[0]>x+45 and abs(h[1]-y)>12]
        column_headers.sort(key=lambda h:h[0])
        for cell,cx,cy,val in candidate_cells:
            amount=float(val.group('value').replace(',','.'))
            unit=(val.group('unit') or '').lower()
            if nutrient=='energy' and not unit: unit='kcal'
            basis='not_detected'
            if column_headers:
                nearest=min(column_headers,key=lambda h:abs(h[0]-cx))
                # Header must be plausibly above the cell, not across another row.
                if nearest[1]<cy and (cy-nearest[1])<1200: basis=nearest[2]
            elif numeric and cell is label:
                basis=_basis(str(label.get('text','')))
            confidence=min(float(label.get('confidence',0)),float(cell.get('confidence',0)))
            fields.append({'nutrient':nutrient,'value':amount,'unit':unit,'basis':basis,'source_text':f"{label.get('text','')} | {cell.get('text','')}",'confidence':confidence,'status':'ocr_extracted'})

    # Fallback for OCR providers/tests without usable coordinates.
    if not located:
        for line in lines:
            text=str(line.get('text',''))
            for nutrient,alias in ALIASES.items():
                match=re.search(rf'(?<![\w])(?:{alias})(?![\w])',text,re.I)
                if not match: continue
                value=VALUE.search(text[match.end():])
                if value:
                    fields.append({'nutrient':nutrient,'value':float(value.group('value').replace(',','.')),'unit':(value.group('unit') or '').lower(),'basis':_basis(text),'source_text':text,'confidence':float(line.get('confidence',0)),'status':'ocr_extracted'})
                    break
    raw_text=' '.join(str(line.get('text','')) for line in lines)
    serving=re.search(r'serving\s*size\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*(g|ml)',raw_text,re.I)
    count=re.search(r'servings?\s+per\s+package\s*[:\-]?\s*(\d+(?:[.,]\d+)?)',raw_text,re.I)
    metadata={'serving_size_value':float(serving.group(1).replace(',','.')) if serving else None,'serving_size_unit':serving.group(2).lower() if serving else None,'servings_per_package':float(count.group(1).replace(',','.')) if count else None}
    if not fields: warnings.append('No nutrient values were detected. Inspect the OCR text and enter values manually; missing values are not zero.')
    if any(f['basis']=='not_detected' for f in fields): warnings.append('Measurement basis was not detected for one or more values. Verify the label column manually.')
    warnings.append('Review every detected value against the package. OCR parsing does not resolve every table layout or serving basis.')
    return {'fields':fields,'warnings':warnings,'metadata':metadata}
