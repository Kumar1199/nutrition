from fastapi.testclient import TestClient
from app.main import app

def test_health():
    with TestClient(app) as client:
        assert client.get('/health').json()=={'status':'ok'}

def test_compare_requires_same_basis():
    with TestClient(app) as client:
        response=client.post('/api/compare',json={'products':[{'basis':'per 100 g'},{'basis':'per serving'}]})
        assert response.status_code==422

def test_upload_rejects_unsupported_mime():
    with TestClient(app) as client:
        response=client.post('/api/ocr',files={'file':('label.txt',b'not an image','text/plain')})
        assert response.status_code==415
        assert 'JPG, PNG or WebP' in response.json()['detail']

def test_readiness_is_explicit_before_model_initialization():
    with TestClient(app) as client:
        response=client.get('/ready')
        assert response.status_code==200
        assert response.json()['ready'] is False

def test_normalize_endpoint_returns_separate_calculated_value():
    with TestClient(app) as client:
        response=client.post('/api/normalize',json={'fields':[{'nutrient':'energy','value':420,'unit':'kcal','basis':'per_100_g'}],'target_basis':'per_serving','serving_size_value':30,'serving_size_unit':'g'})
        assert response.status_code==200
        value=response.json()['values'][0]
        assert value['value']==126 and value['declared_value']==420 and value['calculated'] is True

def test_interpret_api_keeps_unapproved_classifications_disabled():
    with TestClient(app) as client:
        response=client.post('/api/interpret',json={'fields':[{'nutrient':'protein','value':3,'unit':'g','basis':'per_100_g'}]})
        assert response.status_code==200
        assert response.json()['classification_enabled'] is False

def test_allergen_endpoint_warns_on_missing_information():
    with TestClient(app) as client:
        response=client.post('/api/allergens',json={'lines':['Nutrition information']})
        assert response.status_code==200
        assert response.json()['status']=='information_not_detected'
