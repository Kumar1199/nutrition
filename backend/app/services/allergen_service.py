from __future__ import annotations
import re
from typing import Any

ALLERGENS={
 'peanut':r'peanuts?|groundnuts?', 'milk':r'milk|dairy|whey|casein|lactose', 'soy':r'soy(?:beans?)?',
 'wheat/gluten':r'wheat|gluten|barley|rye|malt', 'egg':r'eggs?', 'tree nuts':r'almond|cashew|walnut|pistachio|hazelnut|pecan|macadamia|pine nuts?',
 'sesame':r'sesame|til', 'mustard':r'mustard', 'fish':r'fish', 'crustaceans':r'shrimp|prawn|crab|lobster|crustacean', 'sulphites':r'sulphites?|sulfites?',
}

def _matches(text: str) -> list[str]:
    found=[]
    for name,pattern in ALLERGENS.items():
        if re.search(rf'(?<![\w])(?:{pattern})(?![\w])',text,re.I): found.append(name)
    return found

def identify_allergens(lines: list[dict[str,Any]]|list[str]) -> dict[str,Any]:
    texts=[str(x.get('text','')) if isinstance(x,dict) else str(x) for x in lines]
    source='\n'.join(texts); contains=[]; may=[]; ingredients=[]
    for line in texts:
        if re.search(r'\bmay\s+contain|\btraces?\s+of|shared\s+(?:equipment|facility)|same\s+facility',line,re.I): may.extend(_matches(line))
        elif re.search(r'\bcontains\s*:',line,re.I): contains.extend(_matches(line.split(':',1)[-1]))
    ingredient_match=re.search(r'ingredients?\s*:\s*(.*?)(?:allergen|contains\s*:|nutrition\s+information|$)',source,re.I|re.S)
    if ingredient_match: ingredients=_matches(ingredient_match.group(1))
    return {'contains':sorted(set(contains)),'may_contain':sorted(set(may)),'potential_from_ingredients':sorted(set(ingredients)-set(contains)-set(may)),'status':'information_detected' if (contains or may or ingredients) else 'information_not_detected','source_text':source,'warning':'Absence of detected allergen text does not establish that the product is allergen-free. Verify the package.'}
