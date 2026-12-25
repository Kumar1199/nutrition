from app.services.nutrition_parser import parse_nutrition
from app.services.evaluation_service import evaluate
from app.services.image_preprocessing import decode_and_preprocess
from app.services.nutrition_normalizer import convert_unit, normalize_field
from app.services.allergen_service import identify_allergens
from app.services.nutrition_rules import interpret
import numpy as np

def test_parse_label_line_decimal_and_alias():
    parsed=parse_nutrition([{'text':'Total Sugars 12.5 g','confidence':0.91,'box':[]}])
    assert parsed['fields'][0]['nutrient']=='total_sugars'
    assert parsed['fields'][0]['value']==12.5
    assert parsed['fields'][0]['source_text']=='Total Sugars 12.5 g'

def test_layout_parser_associates_both_columns_by_box_position():
    lines=[
      {'text':'Energy','confidence':.99,'box':[[10,500],[100,500],[100,520],[10,520]]},
      {'text':'Per 100 g','confidence':.98,'box':[[200,0],[290,0],[290,20],[200,20]]},
      {'text':'Per serving','confidence':.98,'box':[[350,0],[460,0],[460,20],[350,20]]},
      {'text':'420 kcal','confidence':.95,'box':[[205,500],[290,500],[290,520],[205,520]]},
      {'text':'126 kcal','confidence':.94,'box':[[355,500],[440,500],[440,520],[355,520]]},
    ]
    fields=parse_nutrition(lines)['fields']
    assert [(f['value'],f['basis']) for f in fields]==[(420.0,'per_100_g'),(126.0,'per_serving')]

def test_sugars_and_fats_are_not_confused():
    lines=[{'text':'Total sugars 25.5 g','confidence':.9,'box':[]},{'text':'Added sugars 18.0 g','confidence':.9,'box':[]},{'text':'Saturated fat 4.0 g','confidence':.9,'box':[]},{'text':'Total fat 12.0 g','confidence':.9,'box':[]}]
    fields=parse_nutrition(lines)['fields']
    assert [(f['nutrient'],f['value']) for f in fields]==[('total_sugars',25.5),('added_sugars',18.0),('saturated_fat',4.0),('total_fat',12.0)]

def test_unit_and_serving_normalization():
    assert convert_unit(1,'g','mg')==1000
    assert abs(convert_unit(4.184,'kj','kcal')-1)<1e-10
    field={'nutrient':'energy','value':420,'unit':'kcal','basis':'per_100_g'}
    result=normalize_field(field,'per_serving',30,'g')
    assert result['value']==126 and result['calculated'] is True and result['declared_value']==420
    back=normalize_field({'nutrient':'energy','value':126,'unit':'kcal','basis':'per_serving'},'per_100_g',30,'g')
    assert back['value']==420

def test_volume_normalization_refuses_mass_volume_crossing():
    volume=normalize_field({'nutrient':'sugar','value':10,'unit':'g','basis':'per_100_ml'},'per_serving',200,'ml')
    assert volume['value']==20
    blocked=normalize_field({'nutrient':'sugar','value':10,'unit':'g','basis':'per_100_g'},'per_serving',200,'ml')
    assert blocked['calculated'] is False

def test_allergen_statements_are_separated_and_absence_is_not_clearance():
    result=identify_allergens(['Contains: milk and soy.','May contain peanuts.','Ingredients: wheat flour, sugar.'])
    assert result['contains']==['milk','soy']
    assert result['may_contain']==['peanut']
    assert result['potential_from_ingredients']==['wheat/gluten']
    empty=identify_allergens(['Nutrition facts'])
    assert empty['status']=='information_not_detected'
    assert 'does not establish' in empty['warning']

def test_unapproved_scientific_rules_do_not_classify():
    result=interpret([{'nutrient':'total_sugars','value':20,'unit':'g','basis':'per_100_g'}])
    assert result['classification_enabled'] is False
    assert 'No approved rule applies' in result['explanations'][0]['text']

def test_missing_values_not_zero():
    parsed=parse_nutrition([{'text':'Nutrition Information','confidence':.9,'box':[]}])
    assert parsed['fields']==[]
    assert 'not zero' in parsed['warnings'][0]

def test_evaluation_denominators_include_misses():
    result=evaluate([{'nutrient':'protein','category':'dairy','predicted':3,'ground_truth':3,'predicted_unit':'g','ground_truth_unit':'g','predicted_basis':'per_100_g','ground_truth_basis':'per_100_g'},{'nutrient':'protein','category':'dairy','predicted':None,'ground_truth':2,'ground_truth_unit':'g','ground_truth_basis':'per_100_g'}])
    assert result['exact_match_accuracy']==.5
    assert result['denominators']=={'rows':2,'ground_truth_rows':2,'numeric_comparable':1,'text_rows':0}
    assert result['missing_value_rate']==.5
    assert result['incorrect_extraction_rate']==.5

def test_evaluation_normalizes_units_and_serving_basis():
    result=evaluate([{'nutrient':'protein','category':'biscuits','predicted':3,'ground_truth':30000,'predicted_unit':'g','ground_truth_unit':'mg','predicted_basis':'per_serving','ground_truth_basis':'per_100_g','serving_size_value':10,'serving_size_unit':'g','processing_ms':125}])
    assert result['exact_match_accuracy']==1
    assert result['unit_recognition_accuracy']==0
    assert result['measurement_basis_accuracy']==1
    assert result['mean_processing_ms']==125

def test_preprocessing_keeps_shape():
    image=np.zeros((200,300,3),dtype=np.uint8)
    assert decode_and_preprocess(image).shape==image.shape
