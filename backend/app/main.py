from __future__ import annotations
import logging, os, time
from contextlib import asynccontextmanager
from typing import Any
import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from app.services.image_preprocessing import decode_and_preprocess
from app.services.ocr_service import OCRService
from app.services.nutrition_parser import parse_nutrition
from app.services.evaluation_service import evaluate
from app.services.allergen_service import identify_allergens
from app.services.nutrition_normalizer import normalize_field
from app.services.nutrition_rules import interpret

logging.basicConfig(level=os.getenv('LOG_LEVEL', 'INFO'))
log = logging.getLogger('food_label_analyzer')
MAX_BYTES = int(os.getenv('MAX_IMAGE_BYTES', '10485760'))
ocr_service: OCRService | None = None

@asynccontextmanager
async def lifespan(_: FastAPI):
    global ocr_service
    ocr_service = OCRService()
    yield

app = FastAPI(title='Food Label Analyzer API', version='0.1.0', description='Research prototype. OCR output and parsed nutrient fields require manual verification.', lifespan=lifespan)
origins = [x.strip() for x in os.getenv('CORS_ORIGINS', 'http://localhost:5173,http://127.0.0.1:5173').split(',') if x.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False, allow_methods=['GET','POST'], allow_headers=['Content-Type'])

@app.get('/health')
def health(): return {'status':'ok'}

@app.get('/ready')
def ready(): return {'ready': bool(ocr_service and ocr_service.ready), 'engine':'PaddleOCR 3.x PP-OCRv5 mobile detector and recognizer'}

async def read_image(file: UploadFile) -> np.ndarray:
    if file.content_type not in {'image/jpeg','image/png','image/webp'}: raise HTTPException(415, 'Upload a JPG, PNG or WebP image.')
    raw = await file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES: raise HTTPException(413, f'Image exceeds {MAX_BYTES // 1048576} MiB limit.')
    if not raw: raise HTTPException(400, 'Uploaded image is empty.')
    image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if image is None: raise HTTPException(400, 'Image could not be decoded.')
    h,w = image.shape[:2]
    if min(h,w) < 80 or max(h,w) > 12000 or h*w > 40000000: raise HTTPException(400, 'Image dimensions are outside the supported range (80–12000 px and at most 40 megapixels).')
    return decode_and_preprocess(image)

@app.post('/api/ocr')
async def ocr(file: UploadFile = File(...)):
    started = time.perf_counter(); image = await read_image(file)
    if not ocr_service: raise HTTPException(503, 'OCR service is not initialized.')
    try: lines = await ocr_service.predict(image)
    except Exception as exc:
        log.exception('OCR inference failed')
        raise HTTPException(503, 'PaddleOCR inference failed. Check model readiness and available memory, then retry.') from exc
    return {'lines': lines, 'processing_ms': round((time.perf_counter()-started)*1000, 1), 'image_name': file.filename or 'label image'}

@app.post('/api/analyze')
async def analyze(file: UploadFile = File(...)):
    result = await ocr(file)
    parsed = parse_nutrition(result['lines'])
    return {**result, **parsed, 'allergens': identify_allergens(result['lines'])}

class InterpretRequest(BaseModel): fields: list[dict[str, Any]]; category: str | None = None
@app.post('/api/interpret')
def interpret_api(body: InterpretRequest): return interpret(body.fields, body.category)

class NormalizeRequest(BaseModel):
    fields: list[dict[str, Any]]
    target_basis: str
    serving_size_value: float | None = None
    serving_size_unit: str | None = None
    target_unit: str | None = None
@app.post('/api/normalize')
def normalize_api(body: NormalizeRequest):
    if body.target_basis not in {'per_serving','per_100_g','per_100_ml'}: raise HTTPException(422,'Unsupported target measurement basis.')
    try: results=[normalize_field(f,body.target_basis,body.serving_size_value,body.serving_size_unit,body.target_unit) for f in body.fields]
    except (ValueError,KeyError,TypeError) as exc: raise HTTPException(422,str(exc)) from exc
    return {'values':results}

class AllergenRequest(BaseModel): lines: list[str]
@app.post('/api/allergens')
def allergens_api(body: AllergenRequest): return identify_allergens(body.lines)

class CompareRequest(BaseModel): products: list[dict[str, Any]]
@app.post('/api/compare')
def compare(body: CompareRequest):
    if not 2 <= len(body.products) <= 3: raise HTTPException(422, 'Compare two or three products.')
    bases = {p.get('basis') for p in body.products}
    if len(bases) != 1: raise HTTPException(422, 'Products must use the same nutritional measurement basis.')
    return {'basis': next(iter(bases)), 'products': body.products, 'compared': ['total_sugars','sodium','saturated_fat','protein','dietary_fibre','energy']}

class EvaluateRequest(BaseModel): rows: list[dict[str, Any]]
@app.post('/api/evaluate')
def evaluate_api(body: EvaluateRequest): return evaluate(body.rows)
