"""Opt-in genuine inference smoke test; requires model downloads and network."""
import os
import pytest
from pathlib import Path
import cv2
from app.services.ocr_service import OCRService
from app.services.nutrition_parser import parse_nutrition

@pytest.mark.skipif(os.getenv('RUN_PADDLEOCR_SMOKE')!='1',reason='Set RUN_PADDLEOCR_SMOKE=1 to download and run genuine PaddleOCR weights.')
def test_genuine_pipeline_returns_lines():
    service=OCRService()
    fixture=Path(__file__).parent/'fixtures'/'synthetic_nutrition_label.png'
    image=cv2.imread(str(fixture))
    assert image is not None, f'Missing synthetic technical fixture: {fixture}'
    import asyncio
    lines=asyncio.run(service.predict(image))
    assert lines, 'PaddleOCR returned no text for the labelled synthetic technical fixture.'
    assert all({'text','confidence','box'} <= line.keys() for line in lines)
    parsed=parse_nutrition(lines)
    assert any(f['nutrient']=='energy' and f['value']==420 and f['basis']=='per_100_g' for f in parsed['fields'])
    assert any(f['nutrient']=='energy' and f['value']==126 and f['basis']=='per_serving' for f in parsed['fields'])
    assert parsed['metadata']['serving_size_value']==30
    assert parsed['metadata']['serving_size_unit']=='g'
