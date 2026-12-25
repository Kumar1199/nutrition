# Local setup

Use the dedicated Python 3.11 environment for the pinned PaddleOCR/PaddleX CPU stack. Python 3.14 is not compatible with the selected Windows wheels. From the repository root in PowerShell:

```powershell
Set-Location backend
..\path\to\python311.exe -m venv .venv311
.\.venv311\Scripts\python.exe -m pip install --upgrade pip
.\.venv311\Scripts\python.exe -m pip install paddlepaddle==3.2.0 -i https://www.paddlepaddle.org.cn/packages/stable/cpu/
.\.venv311\Scripts\python.exe -m pip install -r requirements.txt
.\.venv311\Scripts\python.exe -m pip check
```

If `py -3.11` cannot find the installation, create the venv by invoking the installed Python 3.11 executable directly. The verified venv is already present as `backend/.venv311`.

The first OCR initialization downloads the official PP-OCRv5 mobile detector and recognizer. To use the existing local cache and avoid the PaddleX model-source check on this host, configure and start from the repository root:

```powershell
$env:PADDLEOCR_MODEL_DIR = "$env:USERPROFILE\.paddlex"
$env:PADDLE_PDX_MODEL_SOURCE = 'bos'
$env:PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK = 'True'
.\backend\.venv311\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload --port 8000
```

For the frontend, open another PowerShell window, run `Set-Location frontend`, then `npm.cmd run dev`. Visit `http://127.0.0.1:5173/`; API docs are at `http://127.0.0.1:8000/docs`.

To run backend tests with real weights and inference:

```powershell
$env:RUN_PADDLEOCR_SMOKE = '1'
.\backend\.venv311\Scripts\python.exe -m pytest -q backend
```

This suite uses a clearly labelled synthetic technical fixture for the real OCR smoke test; it does not measure real-label model accuracy.
