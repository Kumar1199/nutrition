"""Collect a small, rate-limited Open Food Facts India label sample and OCR it.

Online metadata, OCR predictions, downloaded images and ground-truth template
are written to separate artifacts. This script never uploads data to OFF.
"""
from __future__ import annotations
import csv, json, os, re, sys, time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
import cv2
import numpy as np
import requests

ROOT=Path(__file__).resolve().parent
OUT=ROOT/'openfoodfacts_sample'
IMAGES=OUT/'images'
SNAPSHOT=ROOT/'off_product_metadata_snapshot.json'
USER_AGENT='LabelLens/0.1 (M.Sc. dissertation packaged food OCR research)'
LICENSE='Creative Commons Attribution ShareAlike (Open Food Facts image license; individual image rights may contain additional restrictions)'
LICENSE_URL='https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/'
SEED_BARCODES=[
 '8901719134845','8901063139329','8902080000227','8901063093522','8901058017687',
 '8901063162914','8906010500559','8901764042911','8906010500245','8906010502232',
 '8906010500900','8901764032912','7622202225512','8904043901015','8901491100519',
]
FIELDS='code,product_name,brands,categories_tags,countries_tags,quantity,nutriments,image_nutrition_url,image_front_url,selected_images,images'

def full_image_url(url: str) -> str:
    # OFF docs: selected image `<image_name>.<rev>.full.jpg` is original size.
    return re.sub(r'\.400(\.[A-Za-z0-9]+)$','.full\\1',url)

def get_product(session: requests.Session, code: str) -> dict[str,Any]:
    response=session.get(f'https://world.openfoodfacts.org/api/v2/product/{code}.json',params={'fields':FIELDS},timeout=45)
    response.raise_for_status()
    payload=response.json()
    if payload.get('status') != 1 or not payload.get('product'): raise ValueError('Product code was not found in OFF.')
    return payload['product']

def discover_codes(session: requests.Session) -> tuple[str,list[str],str]:
    response=session.get('https://world.openfoodfacts.org/api/v2/search',params={'countries_tags_en':'india','page_size':100,'fields':'code,product_name'},timeout=45)
    if not response.ok:
        # Search may be rate-limited independently. Continue with the explicit
        # candidate barcodes already selected from earlier India search results.
        return response.url,[],f'http_{response.status_code}'
    payload=response.json()
    return response.url,[str(p['code']) for p in payload.get('products',[]) if p.get('code')],f'http_{response.status_code}'

def main() -> int:
    OUT.mkdir(parents=True,exist_ok=True); IMAGES.mkdir(parents=True,exist_ok=True)
    session=requests.Session(); session.headers.update({'User-Agent':USER_AGENT})
    use_snapshot=os.getenv('LABEL_LENS_OFF_USE_CACHED_METADATA')=='1'
    if use_snapshot:
        search_url='https://world.openfoodfacts.org/api/v2/search?countries_tags_en=india&page_size=100&fields=code%2Cproduct_name%2Cbrands%2Ccategories_tags%2Ccountries_tags%2Cquantity%2Cnutriments%2Cimage_front_url%2Cimage_nutrition_url'; discovered=[]; search_status='live_search_snapshot_cached'
    else:
        search_url, discovered, search_status=discover_codes(session)
    candidate_codes=list(dict.fromkeys(SEED_BARCODES+discovered))
    cached={}
    if SNAPSHOT.exists():
        cached={str(p.get('code')):p for p in json.loads(SNAPSHOT.read_text(encoding='utf-8')) if p.get('code')}
    cached.setdefault('8901491100519',{'code':'8901491100519','name':'Kurkure','brand':'Kurkure','categories':['en:snacks','en:salty-snacks','en:appetizers'],'countries':['en:canada','en:france','en:india','en:nepal','en:spain'],'nutrition_image_url':'https://images.openfoodfacts.org/images/products/890/149/110/0519/nutrition_en.61.400.jpg','front_image_url':'https://images.openfoodfacts.org/images/products/890/149/110/0519/front_en.48.400.jpg','images':{}})
    metadata=[]; ocr_rows=[]; seen=set(); downloaded=0; processed=0; last_request=0.0
    prior_path=OUT/'ocr_predictions.jsonl'; prior={}
    if prior_path.exists():
        for line in prior_path.read_text(encoding='utf-8').splitlines():
            try:
                item=json.loads(line);prior[str(item.get('barcode'))]=item
            except json.JSONDecodeError: pass
    # Product detail limit is 15 requests/minute. 4.1 s spaces a full 15-call batch.
    for code in candidate_codes:
        if downloaded>=15: break
        if code in seen: continue
        wait=max(0,4.1-(time.monotonic()-last_request))
        if wait: time.sleep(wait)
        last_request=time.monotonic()
        row={'barcode':code,'source_api_url':f'https://world.openfoodfacts.org/api/v2/product/{code}.json','source_product_url':f'https://world.openfoodfacts.org/product/{code}','download_status':'not_attempted','ocr_status':'not_attempted'}
        try:
            if use_snapshot and code in cached:
                p=cached[code]; metadata_source='cached_api_snapshot'
            else:
                try:
                    p=get_product(session,code); metadata_source='live_api'
                except Exception:
                    if code not in cached: raise
                    p=cached[code]; metadata_source='cached_api_snapshot_after_live_error'
            if code in seen: continue
            seen.add(code)
            countries=p.get('countries_tags') or p.get('countries') or []
            nutrition_url=p.get('image_nutrition_url') or p.get('nutrition_image_url')
            if 'en:india' not in countries or not nutrition_url:
                row.update({'product_name':p.get('product_name') or p.get('name'),'countries_tags':countries,'nutrition_image_url':nutrition_url,'metadata_source':metadata_source,'download_status':'skipped_no_india_or_nutrition_image'})
                metadata.append(row); continue
            image_url=full_image_url(nutrition_url)
            dest=IMAGES/f'{code}_nutrition.jpg'
            if dest.exists():
                image_bytes=dest.read_bytes(); image_source='local_cached_download'
            else:
                image_response=session.get(image_url,timeout=60)
                image_response.raise_for_status()
                image_bytes=image_response.content; image_source='downloaded_now'
            arr=np.frombuffer(image_bytes,dtype=np.uint8)
            decoded=cv2.imdecode(arr,cv2.IMREAD_COLOR)
            if decoded is None: raise ValueError('Image response was not a decodable raster image.')
            h,w=decoded.shape[:2]
            if min(h,w)<100: raise ValueError(f'Nutrition image too small to assess ({w}x{h}).')
            if not dest.exists(): dest.write_bytes(image_bytes)
            downloaded+=1
            selected_name=re.search(r'/(nutrition_[a-z]{2})\.',nutrition_url)
            selected=p.get('images',{}).get(selected_name.group(1),{}) if selected_name else {}
            image_id=str(selected.get('imgid',''))
            image_meta=p.get('images',{}).get(image_id,{})
            row.update({'product_name':p.get('product_name') or p.get('name'),'brands':p.get('brands') or p.get('brand'),'categories_tags':p.get('categories_tags') or p.get('categories',[]),'countries_tags':countries,'quantity':p.get('quantity'),'online_nutriments':p.get('nutriments',{}),'nutrition_image_url':nutrition_url,'downloaded_image_url':image_url,'local_image_path':str(dest.relative_to(ROOT)),'image_width_px':w,'image_height_px':h,'image_license':LICENSE,'image_license_source_url':LICENSE_URL,'image_uploader':image_meta.get('uploader'),'image_uploaded_epoch':image_meta.get('uploaded_t'),'metadata_source':metadata_source,'image_download_source':image_source,'download_status':'downloaded','ocr_status':'pending'})
            metadata.append(row)
        except Exception as exc:
            row.update({'download_status':'failed','error':str(exc)}); metadata.append(row); continue

    # Only loaded when processing actual images; no OCR output is mocked.
    pending=[r for r in metadata if r.get('download_status')=='downloaded' and r['barcode'] not in prior]
    service, preprocess, parser=backend_imports.load_ocr()
    model_start=time.perf_counter()
    if pending: service._initialize()
    init_seconds=time.perf_counter()-model_start
    for row in metadata:
        if row.get('download_status')!='downloaded': continue
        if row['barcode'] in prior:
            ocr_rows.append(prior[row['barcode']]);row['ocr_status']='processed';processed+=1;continue
        path=ROOT/row['local_image_path']
        image=cv2.imdecode(np.fromfile(path,dtype=np.uint8),cv2.IMREAD_COLOR)
        if image is None:
            row['ocr_status']='failed';row['ocr_error']='Could not decode saved image.';continue
        began=time.perf_counter()
        try:
            lines=__import__('asyncio').run(service.predict(preprocess(image)))
            parsed=parser(lines)
            elapsed_ms=round((time.perf_counter()-began)*1000,1)
            ocr_rows.append({'barcode':row['barcode'],'image_path':row['local_image_path'],'model':'PaddleOCR 3.3.2 PP-OCRv5 mobile det+rec','ocr_lines':lines,'parsed_predictions':parsed['fields'],'warnings':parsed['warnings'],'processing_ms':elapsed_ms})
            row['ocr_status']='processed'; processed+=1
        except Exception as exc:
            row['ocr_status']='failed'; row['ocr_error']=str(exc)

    snapshot_time=datetime.fromtimestamp(SNAPSHOT.stat().st_mtime,timezone.utc).isoformat() if SNAPSHOT.exists() else None
    (OUT/'online_metadata.json').write_text(json.dumps({'retrieved_at_utc':datetime.now(timezone.utc).isoformat(),'metadata_snapshot_retrieved_at_utc':snapshot_time,'source':'Open Food Facts API v2','source_search_url':search_url,'search_status':search_status,'license_notice':LICENSE,'license_source_url':LICENSE_URL,'products':metadata},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    with (OUT/'ocr_predictions.jsonl').open('w',encoding='utf-8') as f:
        for item in ocr_rows: f.write(json.dumps(item,ensure_ascii=False)+'\n')
    with (OUT/'ground_truth_template.csv').open('w',newline='',encoding='utf-8-sig') as f:
        writer=csv.writer(f);writer.writerow(['barcode','nutrient','value','unit','measurement_basis','verbatim_label_text','verified_by','verified_date'])
    report={'retrieved_at_utc':datetime.now(timezone.utc).isoformat(),'source_search_url':search_url,'search_status':search_status,'unique_products_attempted':len(seen),'metadata_rows':len(metadata),'nutrition_images_downloaded':downloaded,'genuine_ocr_processed':processed,'ocr_line_count':sum(len(x['ocr_lines']) for x in ocr_rows),'parsed_prediction_field_count':sum(len(x['parsed_predictions']) for x in ocr_rows),'ocr_failures':sum(r.get('ocr_status')=='failed' for r in metadata),'ocr_model_init_seconds':round(init_seconds,2),'ground_truth_rows':0,'note':'Ground truth is intentionally blank. Dataset OCR output is not validation accuracy.'}
    (OUT/'collection_report.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report,indent=2))
    return 0 if processed else 2

class backend_imports:
    @staticmethod
    def load_ocr():
        backend=ROOT.parent/'backend'
        sys.path.insert(0,str(backend))
        from app.services.ocr_service import OCRService
        from app.services.image_preprocessing import decode_and_preprocess
        from app.services.nutrition_parser import parse_nutrition
        return OCRService(),decode_and_preprocess,parse_nutrition

if __name__=='__main__': raise SystemExit(main())
