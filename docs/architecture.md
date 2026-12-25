# Architecture

The frontend is a static React/Vite SPA. Image bytes travel only to FastAPI `/api/analyze`; the backend decodes in memory, applies conservative OpenCV resize/denoise/contrast operations, and invokes PaddleX General OCR (PaddleOCR 3.x) once per process. Results return text, polygon boxes and recognition confidence. A heuristic parser matches nutrient aliases and values without pretending to resolve serving columns. The user reviews values before storing records in IndexedDB.

Evaluation retains OCR predictions separately from ground truth and corrections. Dataset exports are explicit. No backend database or image file retention is used. CORS origins and request limits are environment-configurable. Rules are separate JSON and default disabled.
