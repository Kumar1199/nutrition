# GitHub Pages deployment and public verification

## Deployment

- Site: <https://kumar1199.github.io/nutrition/>
- Repository: <https://github.com/Kumar1199/nutrition>
- Deployment branch: `experimental/browser-onnx-ocr`
- Deployment workflow history: <https://github.com/Kumar1199/nutrition/actions/workflows/pages.yml>
- Pages source: GitHub Actions
- Hosting cost: $0; the site is a static Pages artifact. No backend or paid API is used by browser mode.

The repository is public. It contains application source, backend reference source, synthetic fixture, templates, notices and the official ONNX model archives. Local virtual environments, node modules, model caches, research image downloads, OCR output and annotations are excluded by `.gitignore`.

## Public-site verification

Verified in Google Chrome on this Windows workstation against the public HTTPS URL, not localhost:

- App request returned HTTP 200 and the expected LabelLens title.
- After the parser/UI update, page load measured 1.322 seconds. First upload-to-result measured 23.791 seconds, including model download, initialization and inference; the app reported 9.5 seconds for OCR processing.
- After reload, with model files in browser storage, upload-to-result measured 14.627 seconds; the app reported 8.9 seconds for OCR processing. Model caching avoids the 21.54 MB archive download; it does not remove preprocessing and inference time.
- Both official model archives were fetched successfully (HTTP 200), with exact byte counts and SHA-256 values matching `frontend/public/models/NOTICE.md`: detector 4,843,520 bytes and recognizer 16,701,440 bytes.
- Genuine browser OCR on `synthetic_nutrition_label.png` returned 30 text lines, 14 nutrient fields and extracted protein as 8. The measurement-basis column was present in the deployed result table. The image stayed in the browser; no `/api/` requests were observed.
- A correction from protein 8 to 77.7 was exported to CSV and JSON (3,344 and 8,207 bytes in this run). JSON retained the original OCR prediction separately; CSV included both corrected and original OCR fields.
- The 390 × 844 mobile viewport had 390 px document width. This was browser emulation, not a physical phone test.
- No failed HTTP responses or uncaught page errors were observed during the test.

The `npm run test:public-pages` script repeats the public Chromium fixture workflow and writes its detailed local report to the ignored `research/browser_onnx_comparison/public_pages_report.json`. Do not publish that generated research output.

Firefox and WebKit could not be tested because their Playwright browser executables are not installed. No physical mobile device was available. The UI was tested in Chromium; Safari/iOS and Android remain unverified.

## Production size and limits

The Vite production output directory measured 118,041,783 bytes (about 112.6 MiB). This includes the model archives and ONNX Runtime/WebAssembly assets. Each model archive is well below GitHub's 100 MiB per-file hard block, and the published site is below GitHub Pages' 1 GB site limit. GitHub Pages lists a soft 100 GB monthly bandwidth limit; sustained use beyond the intended prototype could require another host. See [GitHub file size limits](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github) and [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).

## Update process

Push a reviewed commit to `experimental/browser-onnx-ocr`. The GitHub Actions workflow runs `npm ci`, typecheck, lint and the Vite production build, then deploys the static artifact. Monitor the Actions tab for `Deploy frontend to GitHub Pages`. After a successful run, open the public URL and run `cd frontend; npm run test:public-pages` from a workstation with Chromium installed to recheck genuine OCR and exports.

The Pages site and repository are public. Product photos selected for inference are processed on the device; product records are stored in that browser's IndexedDB and are not synchronized or uploaded. Users control and are responsible for any CSV/JSON backups they export.
