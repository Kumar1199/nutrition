# Phase 2 verification report

Date: 2026-12-25 (Asia/Calcutta)

## Python and PaddleOCR environment

- `py -0p` reports no registered installations. A directly invoked Python 3.11 executable reports Python 3.11.2; Python 3.14.4 remains installed/default. Global Python was not changed.
- Created `backend/.venv311`; its interpreter reports Python 3.11.2.
- Installed PaddlePaddle 3.2.0 CPU from Paddle's CPU wheel index and PaddleOCR 3.3.2. `pip check` reported no broken requirements. Confirmed imports: PaddlePaddle 3.2.0, PaddleOCR 3.3.2, PaddleX 3.3.13, OpenCV 4.10.0, NumPy 1.26.4.
- Official PP-OCRv5 mobile detection and recognition weights are cached under `$env:USERPROFILE\.paddlex\official_models`. The service uses the PaddleOCR 3.x `PaddleOCR(...).predict(...)` pipeline. Orientation classification, unwarping and text-line orientation remain disabled as configured.
- `py -0p` launcher registration remains a Windows setup issue; the direct interpreter and dedicated venv work.

## Genuine OCR smoke test

- Ran the actual model against `backend/tests/fixtures/synthetic_nutrition_label.png`, an explicitly synthetic technical fixture. The test returned genuine text lines, confidence scores and polygons, and parsed energy as 420 kcal per 100 g and 126 kcal per 30 g serving.
- Measured cached startup: pipeline initialization 6.194 s; inference 3.705 s. Approximate process RSS was 42.6 MB before initialization, 321.0 MB after initialization (+278.4 MB), and 411.6 MB after inference; observed peak working set was 495.6 MB. These are machine-specific process measurements.
- Full backend suite with genuine OCR enabled: `19 passed` in 14.40 s. The only warning was that ccache is not installed.
- Genuine smoke output and raw OCR lines are saved in `research/ocr_smoke_result.json`.

## API and frontend verification

- Started FastAPI using `backend/.venv311` and the existing Vite frontend. `/health` returned HTTP 200; `/ready` transitioned from not ready to ready after model initialization. A real fixture upload to `/api/analyze` returned HTTP 200, 30 OCR lines and 14 parsed fields; the first cold request took about 9.53 s including model initialization. Invalid MIME returned 415 and local CORS preflight succeeded.
- Vite frontend and its App module served HTTP 200. The workflow's API path uses actual PaddleOCR output. Manual correction, browser IndexedDB persistence and exports are implemented in the existing UI. Evaluation now counts only finite, manually entered ground-truth values, preserves raw predictions, and exports evaluated rows.
- Frontend `npm.cmd run typecheck`, `npm.cmd run lint`, and `npm.cmd run build` all pass. A browser-driven click-through of upload, correction and export was not available, so those UI interactions are not claimed as browser-tested.
- No public deployment was performed. Docker build remains unverified because no local Docker daemon is available.

## Open Food Facts sample collection

- Local collection artifacts are in `research/openfoodfacts_sample/` and ignored by Git. There are 15 unique product records, 15 downloaded nutrition-label images and 15 genuine OCR runs, producing 638 OCR lines and 84 parsed fields with zero OCR failures.
- Metadata and OCR predictions are separate (`online_metadata.json`, `ocr_predictions.jsonl`); `ground_truth_template.csv` has zero verified rows. No accuracy is computed.
- During collection the live OFF search endpoint returned HTTP 503, so product metadata came from an earlier successful API retrieval saved in `research/off_product_metadata_snapshot.json`; nutrition images were downloaded from the recorded official image URLs. One snapshot fallback record (Kurkure) lacks uploader metadata. The collector records that missing value as null. The OFF API notes volunteer-submitted data may be incomplete; images require respect for their individual licensing/source information.
- `collection_report.json` records `live_search_snapshot_cached`; its 0.0 model initialization field reflects reuse of cached OCR predictions on the final idempotent collection run, not a zero-second cold start.

## Functional improvements and limits

- Added layout-aware text/box association for nutrient rows and per-100 g, per-100 ml, per-serving and RDA basis detection; serving-size parsing and mass/volume-safe serving normalization; conservative allergen phrase extraction; disabled-by-default configurable rules; and research evaluation helpers for exact value/unit/basis match, missing/incorrect rates, MAE/RMSE and CER/WER.
- Layout parsing remains heuristic and English-alias based. OCR can miss or misread label text, and allergen absence is never evidence of allergen-free status. Conversions do not infer density between grams and millilitres. Scientific rules remain disabled until reviewed, sourced criteria are configured. CER/WER still need manually transcribed complete text. The 15 product images are a collection sample, not verified ground truth or a model accuracy study.

## Local commands

From the repository root in PowerShell:

```powershell
$env:PADDLEOCR_MODEL_DIR = "$env:USERPROFILE\.paddlex"
$env:PADDLE_PDX_MODEL_SOURCE = 'bos'
$env:PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK = 'True'
.\backend\.venv311\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload --port 8000
```

In another PowerShell window:

```powershell
Set-Location frontend
npm.cmd run dev
```

Run the backend suite, including genuine inference:

```powershell
$env:PADDLEOCR_MODEL_DIR = "$env:USERPROFILE\.paddlex"
$env:PADDLE_PDX_MODEL_SOURCE = 'bos'
$env:PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK = 'True'
$env:RUN_PADDLEOCR_SMOKE = '1'
..\backend\.venv311\Scripts\python.exe -m pytest -q
```
