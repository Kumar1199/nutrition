from __future__ import annotations
from typing import Any

MASS={'g':1.0,'mg':0.001,'µg':0.000001,'mcg':0.000001}
ENERGY={'kcal':1.0,'kj':1/4.184}

def convert_unit(value: float, source_unit: str, target_unit: str) -> float:
    src=source_unit.lower().strip(); dst=target_unit.lower().strip()
    if src==dst: return float(value)
    if src in MASS and dst in MASS: return float(value)*MASS[src]/MASS[dst]
    if src in ENERGY and dst in ENERGY: return float(value)*ENERGY[src]/ENERGY[dst]
    raise ValueError(f'Cannot convert {source_unit} to {target_unit}.')

def normalize_field(field: dict[str,Any], target_basis: str, serving_size_value: float|None=None, serving_size_unit: str|None=None, target_unit: str|None=None) -> dict[str,Any]:
    """Return declared and calculated values; never crosses mass/volume dimensions."""
    value=float(field['value']); unit=str(field.get('unit','')).lower(); source_basis=str(field.get('basis','not_detected'))
    if target_unit: value=convert_unit(value,unit,target_unit); unit=target_unit.lower()
    result={'nutrient':field.get('nutrient'),'declared_value':value,'unit':unit,'declared_basis':source_basis,'target_basis':target_basis,'status':'declared' if source_basis==target_basis else 'calculated'}
    if source_basis==target_basis:
        result['value']=value; result['calculated']=False; return result
    if serving_size_value is not None and serving_size_value<=0:
        return {**result,'calculated':False,'reason':'Serving size must be greater than zero.'}
    if target_basis=='per_serving':
        if serving_size_value is None or not serving_size_unit: return {**result,'calculated':False,'reason':'Serving size is required.'}
        if source_basis=='per_100_g' and serving_size_unit.lower()=='g': factor=float(serving_size_value)/100
        elif source_basis=='per_100_ml' and serving_size_unit.lower()=='ml': factor=float(serving_size_value)/100
        else: return {**result,'calculated':False,'reason':'Serving size must use the same mass or volume dimension as the declared basis.'}
    elif source_basis=='per_serving':
        if serving_size_value is None or not serving_size_unit: return {**result,'calculated':False,'reason':'Serving size is required.'}
        if target_basis=='per_100_g' and serving_size_unit.lower()=='g': factor=100/float(serving_size_value)
        elif target_basis=='per_100_ml' and serving_size_unit.lower()=='ml': factor=100/float(serving_size_value)
        else: return {**result,'calculated':False,'reason':'Serving size must use the same mass or volume dimension as the target basis.'}
    else:
        return {**result,'calculated':False,'reason':'Only per-serving and matching per-100 mass/volume bases can be converted.'}
    result['value']=value*factor; result['calculated']=True; return result
