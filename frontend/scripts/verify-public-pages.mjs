import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(frontend, '..');
const origin = process.env.PUBLIC_PAGES_URL ?? 'https://kumar1199.github.io/nutrition/';
const fixture = resolve(root, 'backend/tests/fixtures/synthetic_nutrition_label.png');
const executablePath = process.env.BROWSER_EXECUTABLE ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage();
const errors = [];
const failedResponses = [];
const apiRequests = [];
const modelResponses = [];
const runtimeResponses = [];
page.on('pageerror', error => errors.push(String(error)));
page.on('request', request => { if (/\/api\//.test(request.url())) apiRequests.push(request.url()); });
page.on('response', response => {
  if (response.status() >= 400) failedResponses.push({ url: response.url(), status: response.status() });
  if (/PP-OCRv5_mobile_(?:det|rec)_onnx_infer\.tar$/.test(response.url())) modelResponses.push({ url: response.url(), status: response.status(), fromServiceWorker: response.fromServiceWorker(), contentLength: response.headers()['content-length'] ?? null });
  if (/\/assets\/|\/ort\//.test(new URL(response.url()).pathname)) runtimeResponses.push({ url: response.url(), status: response.status(), contentLength: response.headers()['content-length'] ?? null });
});

async function scan() {
  await page.getByRole('button', { name: /Scan a food label/ }).click();
  await page.locator('input[type=file]').first().setInputFiles(fixture);
  await page.getByRole('button', { name: /Read this label/ }).click();
  const outcome = await Promise.race([
    page.locator('.consumer-results-layout').waitFor({ timeout: 180_000 }).then(() => 'complete'),
    page.locator('.consumer-alert').waitFor({ timeout: 180_000 }).then(() => 'error'),
  ]);
  if (outcome !== 'complete') {
    await page.locator('.consumer-alert details summary').click().catch(() => {});
    throw new Error(`Public label reading failed: ${await page.locator('.consumer-alert').innerText()} requests=${JSON.stringify(failedResponses)} errors=${JSON.stringify(errors)}`);
  }
  return {
    lines: await page.locator('.consumer-evidence-line').count(),
    fields: await page.locator('.consumer-nutrition-row').count(),
    basis_header_visible: (await page.locator('.consumer-nutrition-header').innerText()).toLowerCase().includes('basis'),
    protein: await page.getByRole('button', { name: /Protein: .*Tap to edit/ }).first().innerText(),
    processing_label: await page.locator('.consumer-report-heading p').innerText(),
  };
}

try {
  const navigationStart = performance.now();
  const response = await page.goto(origin, { waitUntil: 'networkidle', timeout: 60_000 });
  const initialPageLoadMs = Math.round(performance.now() - navigationStart);
  if (!response?.ok()) throw new Error(`Public app returned ${response?.status()}.`);
  if (!new URL(page.url()).pathname.startsWith('/nutrition/')) throw new Error(`GitHub Pages repository base path is missing: ${page.url()}`);
  await page.getByRole('heading', { name: 'Eat smarter. Choose better.' }).waitFor();
  const title = await page.title();

  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await page.getByRole('heading', { name: 'समझदारी से खाएं। बेहतर चुनें।' }).waitFor();
  if (await page.locator('html').getAttribute('lang') !== 'hi') throw new Error('Hindi language switch did not update document language.');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'समझदारी से खाएं। बेहतर चुनें।' }).waitFor();
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('heading', { name: 'Eat smarter. Choose better.' }).waitFor();
  for (const [label, heading] of [['How it works', 'How LabelLens works'], ['Privacy', 'Privacy and your scan data'], ['Help', 'Help and frequently asked questions'], ['About', 'About LabelLens']]) {
    await page.getByRole('button', { name: label, exact: true }).last().click();
    await page.getByRole('heading', { name: heading }).waitFor();
  }
  const cameraCaptureAvailable = await page.locator('input[capture="environment"]').count() === 1;
  if (!cameraCaptureAvailable) throw new Error('Camera capture input is missing.');
  const firstReadStart = Date.now();
  const first = await scan();
  const firstReadDurationMs = Date.now() - firstReadStart;
  await page.getByRole('button', { name: /Back to scan/ }).click();
  await page.getByRole('button', { name: /Read this label/ }).click();
  await page.locator('.consumer-results-layout').waitFor({ timeout: 180_000 });
  const repeatScanProcessingLabel = await page.locator('.consumer-report-heading p').innerText();
  const reloadStart = Date.now();
  await page.reload({ waitUntil: 'networkidle' });
  const reloadMs = Date.now() - reloadStart;
  const beforeCachedRead = modelResponses.filter(model => !model.fromServiceWorker).length;
  const cached = await scan();
  const afterCachedRead = modelResponses.filter(model => !model.fromServiceWorker).length;
  if (afterCachedRead !== beforeCachedRead) throw new Error('Model archives were fetched over the network again after reload.');

  const correctionRead = page.getByRole('button', { name: /Protein: 8.*Tap to edit/ }).first();
  const originalPrediction = (await correctionRead.innerText()).match(/[0-9.]+/)?.[0] ?? '';
  await correctionRead.click();
  const correctionInput = page.getByLabel('Protein Value').first();
  await correctionInput.fill('77.7');
  await page.locator('.consumer-nutrition-row').filter({ has: correctionInput }).getByRole('button', { name: 'Done' }).click();
  await page.getByLabel(/I checked these values against the original package/).check();
  await page.getByLabel('Scan name').fill('Public beta verification');
  await page.getByRole('button', { name: /Save to My Scans/ }).click();
  await page.getByRole('heading', { name: 'My Scans' }).waitFor();

  const csvPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export CSV/ }).click();
  const csv = await csvPromise;
  const csvStream = await csv.createReadStream();
  const csvChunks = [];
  for await (const chunk of csvStream) csvChunks.push(chunk);
  const csvText = Buffer.concat(csvChunks).toString('utf8');
  const jsonPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export JSON/ }).click();
  const json = await jsonPromise;
  const jsonStream = await json.createReadStream();
  const jsonChunks = [];
  for await (const chunk of jsonStream) jsonChunks.push(chunk);
  const backup = JSON.parse(Buffer.concat(jsonChunks).toString('utf8'))[0];
  const jsonPrediction = backup.predictions.find(field => field.nutrient === 'protein');
  const jsonCorrection = backup.fields.find(field => field.nutrient === 'protein');
  if (!jsonPrediction || !jsonCorrection || jsonCorrection.value !== 77.7 || String(jsonPrediction.value) !== originalPrediction || !backup.corrections?.length || !backup.ocrPasses?.length || !backup.preprocessing) throw new Error('Exports did not preserve original values, provenance, and correction history separately.');
  if (/data:image\//.test(JSON.stringify(backup))) throw new Error('The saved scan contains an image payload.');

  await page.getByRole('button', { name: /Open scan/ }).click();
  if (!(await page.getByRole('button', { name: /Protein: 77.7.*Tap to edit/ }).first().innerText()).includes('77.7')) throw new Error('Saved scan did not reopen with its corrected value.');
  await page.getByRole('button', { name: /Save to My Scans/ }).click();
  await page.getByRole('button', { name: /My Scans/ }).last().click();
  const savedRows = page.locator('.consumer-history-item');
  const recordCountBeforeDelete = await savedRows.count();
  if (recordCountBeforeDelete < 2) throw new Error('Expected a second saved scan to exercise clear-all after individual deletion.');
  page.once('dialog', dialog => dialog.accept());
  await savedRows.first().getByRole('button', { name: /Delete scan:/ }).click();
  await page.waitForFunction(before => document.querySelectorAll('.consumer-history-item').length < before, recordCountBeforeDelete);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: /Clear all saved scans/ }).click();
  await page.getByRole('heading', { name: 'No saved scans yet' }).waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileLayout = await page.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth, minimumVisibleButtonHeight: Math.min(...[...document.querySelectorAll('button')].filter(button => button.getBoundingClientRect().height > 0).map(button => button.getBoundingClientRect().height)) }));
  const modelAssets = [...new Map(modelResponses.map(model => [model.url, model])).values()];
  const report = {
    url: origin,
    title,
    initial_page_load_ms: initialPageLoadMs,
    first_read_processing_label: first.processing_label,
    first_read_wall_time_ms: firstReadDurationMs,
    repeat_read_processing_label: repeatScanProcessingLabel,
    reload_ms: reloadMs,
    cached_read_processing_label: cached.processing_label,
    first_scan: first,
    cached_scan: cached,
    camera_capture_input_available: cameraCaptureAvailable,
    mobile_layout: mobileLayout,
    models: modelAssets,
    models_archive_bytes: 21_544_960,
    runtime_responses: runtimeResponses,
    correction_original_prediction: originalPrediction,
    correction_export_value: jsonCorrection.value,
    original_prediction_preserved: String(jsonPrediction.value) === originalPrediction,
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
  if (failedResponses.length || errors.length || apiRequests.length || modelAssets.length !== 2 || modelAssets.some(asset => asset.status !== 200) || !report.original_prediction_preserved || !report.csv_contains_corrected_protein || !first.basis_header_visible || first.fields === 0 || mobileLayout.content > mobileLayout.width || mobileLayout.minimumVisibleButtonHeight < 44) process.exitCode = 1;
} finally {
  await browser.close();
}
