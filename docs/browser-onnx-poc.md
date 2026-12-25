# Browser ONNX OCR proof of concept

This is an experimental client-side inference path on branch `experimental/browser-onnx-ocr`. It uses the official PaddleOCR.js SDK and PaddlePaddle's PP-OCRv5 mobile ONNX detection and recognition models. The FastAPI/PaddleOCR implementation remains the reference research pipeline and is still available with `VITE_OCR_ENGINE=server`.

## Runtime and privacy boundary

The browser preprocesses images using `createImageBitmap` and a canvas, then runs the detector, crops detected text regions and recognizes/decodes text using ONNX Runtime Web WASM. The browser receives polygon boxes, recognized text and confidence scores. The image is not sent to FastAPI in browser mode. WebGPU can be requested with `VITE_OCR_WEBGPU=true`; WASM remains the tested default. The app caches the official model archives in Cache Storage and reports download progress. The files have a combined transfer size of 21,544,960 bytes (20.55 MiB), before compression or runtime assets.

The ONNX archives are from the official PaddlePaddle Hugging Face model repositories and include their ONNX model/config files. Both repositories identify Apache-2.0 licensing. The PaddleOCR.js SDK is Apache-2.0. See `frontend/public/models/NOTICE.md` and the included PaddleOCR license. ONNX Runtime Web WASM assets are copied from the npm dependency during build; see `frontend/public/THIRD_PARTY_NOTICES.md` and the installed package licenses for redistribution details.

## Reproduction

From `frontend/`:

```powershell
npm ci
npm run typecheck
npm run lint
npm run build
npm run test:browser-ocr
```

The browser comparison script expects the existing private/local research inputs created in the OCR verification phase: `research/ocr_smoke_result.json`, `research/openfoodfacts_sample/ocr_predictions.jsonl`, and the corresponding image files. These are intentionally ignored by Git. It writes the detailed comparison report under ignored `research/browser_onnx_comparison/` and exercises actual browser OCR, correction, CSV/JSON exports, the synthetic fixture, all 15 collected images, and iPhone 13 viewport emulation.

## Observed POC run

On the available Windows desktop, Chromium used WASM with a single thread. Model initialization took 2.649 seconds after the model archives were downloaded. The fixture produced 30 lines and 14 nutrient predictions in both implementations, with 24 exact nonempty OCR-line overlaps and 14 exact nutrient-field overlaps. The 15 Open Food Facts images plus fixture produced 69 exact nutrient field matches out of 98 Python reference predictions. This is implementation agreement only; it is not ground-truth accuracy. Browser inference time ranged from 2.4 to 24.4 seconds (median 9.5 seconds) across these inputs. iPhone 13 viewport emulation in desktop Chromium produced 30 fixture lines in 6.8 seconds with no horizontal overflow. This is not a test on a physical iPhone or Android device.

The browser's `performance.memory` heap reading is Chromium-specific and excludes some WebAssembly/native allocations. On the fixture it reported about 64 MB before and 62 MB after desktop inference; mobile viewport emulation reported about 66 MB before and 103 MB after. These readings are not a reliable total browser memory measurement. Python preprocessing and line grouping differ from the browser SDK: its `DocPreprocessor` and `TextLineOrientation` config warnings state those options are ignored. OCR output and parsed field disagreement on product photos remains substantial and requires investigation before any research replacement.

Browser UI verification confirmed manual correction, retention of the raw OCR prediction, CSV and JSON export, and zero `/api/` requests during browser mode. Production preview served the app, both model archives, WASM runtime files and service worker successfully. A full production-build OCR browser pass and physical mobile-device testing remain outstanding. Browser POC model caches can require around 20.55 MiB of persistent site storage; users can clear it in browser settings. GitHub Pages static hosting has no custom COOP/COEP headers, so the tested single-thread WASM path is the portable default. Vercel configuration includes COOP/COEP headers for optional threaded/WASM or WebGPU experiments.

## Deployment status

The build is prepared for GitHub Pages with `GITHUB_PAGES=true` and `GITHUB_REPOSITORY=owner/repository`; the Vercel configuration serves the app at `/`. No public deployment or paid resource has been created. A static deployment can work without the Python backend for local browser inference, but the current proof supports modern Chromium on desktop and an emulated narrow viewport only. Safari/iOS, Firefox, physical mobile performance, low-storage behavior, WebGPU fallback, real public-host cache behavior, and complete production-build inference need separate checks.

## Official technical references

- [PaddleOCR browser deployment documentation](https://www.paddleocr.ai/latest/en/version3.x/inference_deployment/cross_platform/browser.html)
- [PaddleOCR.js SDK README](https://github.com/PaddlePaddle/PaddleOCR/blob/main/paddleocr-js/packages/core/README.md)
- [PaddleOCR ONNX model conversion guide](https://www.paddleocr.ai/latest/en/version3.x/inference_deployment/others/obtaining_onnx_models.html)
- [PP-OCRv5 mobile detector ONNX model card](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx)
- [PP-OCRv5 mobile recognizer ONNX model card](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx)
- [ONNX Runtime Web documentation](https://onnxruntime.ai/docs/tutorials/web/)
