# LabelLens

LabelLens is a React + TypeScript food-label research prototype backed by FastAPI and genuine PaddleOCR 3.x inference using the PP-OCRv5 mobile detector and recognizer. Nutritional parsing is heuristic and every extracted value requires review. No classification threshold is enabled.

The browser-based consumer prototype is deployed at [kumar1199.github.io/nutrition](https://kumar1199.github.io/nutrition/). It uses genuine PP-OCRv5 mobile ONNX inference on the device; the Python backend remains the dissertation reference pipeline. Deployment and public-site checks are recorded in [the Pages deployment report](docs/pages-deployment.md), and browser OCR comparison limits remain in [the POC report](docs/browser-onnx-poc.md).

## Architecture

- `frontend/`: Vite, React and TypeScript app. User product records and annotations stay in that browser's IndexedDB; they are not synchronized between devices or uploaded to the API. Users can export CSV/JSON backups.
- `backend/`: FastAPI image API, OpenCV preprocessing, PaddleOCR inference, deterministic field parsing, normalization, allergen text detection and health/readiness routes.
- `backend/tests/fixtures/`: synthetic OCR test fixture (not a real product label).
- `research/`: templates and examples only. Collected product images, metadata snapshots, OCR outputs and private ground truth are ignored by Git.

## Local setup

Use Python 3.11 for the PaddlePaddle 3.2.0 / PaddleOCR 3.3.2 stack. In PowerShell from the repository root:

```powershell
Set-Location backend
py -3.11 -m venv .venv311
.\.venv311\Scripts\python.exe -m pip install --upgrade pip
.\.venv311\Scripts\python.exe -m pip install paddlepaddle==3.2.0 -i https://www.paddlepaddle.org.cn/packages/stable/cpu/
.\.venv311\Scripts\python.exe -m pip install -r requirements.txt
.\.venv311\Scripts\python.exe -m pip check
Set-Location ..
```

Set the frontend API URL in `frontend/.env.local` (copy `frontend/.env.example`) and start each service in a separate terminal:

```powershell
# Terminal 1, repository root
$env:CORS_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173'
.\backend\.venv311\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload --port 8000

# Terminal 2
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

The initial OCR request downloads pretrained models if they are not cached. `/health` reports process health and `/ready` reports whether PaddleOCR is initialized.

## Verification

```powershell
# Backend from repo root. Set RUN_PADDLEOCR_SMOKE=1 to include genuine inference.
$env:RUN_PADDLEOCR_SMOKE = '1'
.\backend\.venv311\Scripts\python.exe -m pytest -q backend

# Frontend
Set-Location frontend
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
```

The real OCR smoke test uses only the marked synthetic fixture; it is not a real-label accuracy evaluation. The collected Open Food Facts sample has no manually verified ground truth and must not be used to claim model accuracy.

## Deployment

The frontend is a static Vite SPA and can use Vercel Hobby or GitHub Pages. Both require `VITE_API_BASE_URL` to be set to an HTTPS backend origin for production. GitHub Pages rewrites unknown paths to the SPA fallback through its workflow; Vercel uses `vercel.json`.

The backend requires a Docker-compatible CPU service with enough RAM for PaddleOCR model initialization and inference. **Do not select Render's 512 MB free instance for this app:** measured local peak working set was about 496 MB with virtually no operating headroom. Hugging Face currently requires a paid account plan to create a CPU Docker Space. Oracle Always Free has more CPU/RAM on its Ampere ARM tier, but Paddle's official CPU architecture guidance conflicts with that target and Oracle account signup commonly requires a card. See [deployment assessment](docs/deployment.md). No backend provider has been deployed or verified remotely yet.

When a backend origin is available, set its `CORS_ORIGINS` to the exact frontend origin(s), and set the Vercel project's `VITE_API_BASE_URL` or the GitHub Actions repository variable with that HTTPS API origin. Never put API tokens or secrets in frontend variables; `VITE_*` values are public.

## Safety and privacy

- Upload endpoint accepts JPEG, PNG and WebP, validates actual decodability and dimensions, and limits images to 10 MiB.
- OCR runs on CPU and serializes inference within one process. Do not raise worker count without budgeting one full model per worker.
- Each visitor's records stay in that visitor's own browser storage. Clearing browser data removes them; users should export backups. No server-side research dataset or annotation store is configured.
- Scientific classification rules remain disabled. This app is a research prototype, not medical advice.
- `/.env*`, virtual environments, model caches, `node_modules`, generated builds, local research records, metadata snapshots and OCR result captures are excluded by `.gitignore`. Run a credential scan before publishing.

## Updating deployments

After GitHub and hosting accounts are connected, push a reviewed commit to `main`. GitHub Actions builds and publishes GitHub Pages; Vercel can build from the connected repository. Backend Docker builds should use the same commit and configured environment variables. See [deployment assessment](docs/deployment.md) for the current hosting blocker and account requirements.
