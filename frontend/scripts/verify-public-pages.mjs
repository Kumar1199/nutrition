import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(frontend, '..');
const origin = 'https://kumar1199.github.io/nutrition/';
const fixture = resolve(root, 'backend/tests/fixtures/synthetic_nutrition_label.png');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage();
const errors = [];
const failedResponses = [];
const apiRequests = [];
const modelChecks = [];
const expectedModels = {
  'PP-OCRv5_mobile_det_onnx_infer': '781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30',
  'PP-OCRv5_mobile_rec_onnx_infer': 'f7e792bc836f36e7ef895ad47c426d75b0b75b1650caa6d63fe9418441ffba8c',
};
page.on('pageerror', error => errors.push(String(error)));
page.on('request', request => { if (/\/api\//.test(request.url())) apiRequests.push(request.url()); });
page.on('response', response => {
  if (response.status() >= 400) failedResponses.push({ url: response.url(), status: response.status() });
  if (/PP-OCRv5_mobile_(?:det|rec)_onnx_infer\.tar$/.test(response.url())) modelChecks.push({ url: response.url(), status: response.status() });
});

async function scan() {
  await page.getByRole('button', { name: /Scan a label/ }).first().click();
  await page.locator('input[type=file]').first().setInputFiles(fixture);
  await page.getByRole('button', { name: /Extract text & nutrients/ }).click();
  const outcome = await Promise.race([
    page.locator('.result-meta').getByText('OCR completed').waitFor({ timeout: 180_000 }).then(() => 'complete'),
    page.locator('.alert.error').first().waitFor({ timeout: 180_000 }).then(() => 'error'),
  ]);
  if (outcome !== 'complete') throw new Error(`Public OCR failed: ${await page.locator('.alert.error').first().innerText()}`);
  return {
    lines: await page.locator('.ocr-details .ocr-grid-cell').count(),
    fields: await page.locator('.field-row:not(.field-header)').count(),
    basis_header_visible: (await page.locator('.field-header').innerText()).includes('BASIS'),
    review_badges: await page.locator('.source-label.needs-review').count(),
    protein: await page.getByLabel('Protein value').first().inputValue(),
    resultMeta: await page.locator('.result-meta').innerText(),
  };
}

try {
  const navigationStart = performance.now();
  const response = await page.goto(origin, { waitUntil: 'networkidle', timeout: 60_000 });
  const initialPageLoadMs = Math.round(performance.now() - navigationStart);
  if (!response?.ok()) throw new Error(`Public app returned ${response?.status()}.`);
  const title = await page.title();
  const firstStart = Date.now();
  const first = await scan();
  const initialOcrMs = Date.now() - firstStart;
  const uniqueModels = [...new Map(modelChecks.map(asset => [asset.url, asset])).values()];
  const assets = await Promise.all(uniqueModels.map(async asset => {
    const fetched = await fetch(asset.url);
    const body = Buffer.from(await fetched.arrayBuffer());
    const basename = asset.url.split('/').at(-1).replace('.tar', '');
    return { url: asset.url, status: asset.status, asset_fetch_status: fetched.status, bytes: body.byteLength, sha256: createHash('sha256').update(body).digest('hex'), expected_sha256: expectedModels[basename] };
  }));

  await page.reload({ waitUntil: 'networkidle' });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileLayout = await page.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth, height: innerHeight }));
  const cachedStart = Date.now();
  const cached = await scan();
  const cachedOcrMs = Date.now() - cachedStart;

  const correctionInput = page.getByLabel('Protein value').first();
  const originalPrediction = await correctionInput.inputValue();
  await correctionInput.fill('77.7');
  await page.getByRole('button', { name: /Save to research dataset/ }).click();
  await page.getByRole('heading', { name: 'Product records' }).waitFor();
  const csvPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export CSV/ }).click();
  const csv = await csvPromise;
  const csvStream = await csv.createReadStream();
  const csvChunks = [];
  for await (const chunk of csvStream) csvChunks.push(chunk);
  const csvText = Buffer.concat(csvChunks).toString('utf8');
  const jsonPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Backup JSON/ }).click();
  const json = await jsonPromise;
  const jsonStream = await json.createReadStream();
  const jsonChunks = [];
  for await (const chunk of jsonStream) jsonChunks.push(chunk);
  const backup = JSON.parse(Buffer.concat(jsonChunks).toString('utf8'))[0];
  const jsonPrediction = backup.predictions.find(field => field.nutrient === 'protein');
  const jsonCorrection = backup.fields.find(field => field.nutrient === 'protein');
  const report = {
    url: origin,
    title,
    initial_page_load_ms: initialPageLoadMs,
    initial_ocr_ms: initialOcrMs,
    cached_reload_ocr_ms: cachedOcrMs,
    first_scan: first,
    cached_scan: cached,
    mobile_layout: mobileLayout,
    models: assets,
    models_total_bytes: assets.reduce((sum, asset) => sum + asset.bytes, 0),
    correction_original_prediction: originalPrediction,
    correction_export_value: jsonCorrection.value,
    raw_prediction_preserved: String(jsonPrediction.value) === originalPrediction,
    csv_contains_corrected_protein: /protein.*77\.7/i.test(csvText),
    csv_bytes: Buffer.byteLength(csvText),
    json_bytes: Buffer.concat(jsonChunks).length,
    api_requests: apiRequests,
    failed_responses: failedResponses,
    page_errors: errors,
  };
  const outputDir = resolve(root, 'research/browser_onnx_comparison');
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(resolve(outputDir, 'public_pages_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (failedResponses.length || errors.length || apiRequests.length || assets.length !== 2 || assets.some(asset => asset.status !== 200 || asset.asset_fetch_status !== 200 || asset.sha256 !== asset.expected_sha256) || !report.raw_prediction_preserved || !report.csv_contains_corrected_protein || !first.basis_header_visible || first.fields === 0 || mobileLayout.content > mobileLayout.width) process.exitCode = 1;
} finally {
  await browser.close();
}
