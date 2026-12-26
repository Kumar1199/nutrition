import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(frontend, '..');
const outputDir = resolve(root, 'research/browser_onnx_comparison');
mkdirSync(outputDir, { recursive: true });
const executablePath = process.env.BROWSER_EXECUTABLE ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const serverMode = process.env.OCR_POC_SERVER === 'preview' ? 'preview' : 'dev';
const vite = spawn(process.execPath, [resolve(frontend, 'node_modules/vite/bin/vite.js'), serverMode, '--host', '127.0.0.1', '--port', '5190', '--strictPort'], {
  cwd: frontend, env: { ...process.env, VITE_OCR_ENGINE: 'browser', VITE_OCR_WEBGPU: 'false' }, stdio: 'ignore',
});
const origin = 'http://127.0.0.1:5190';
console.log(`Starting local Vite ${serverMode} proof-of-concept server.`);
let browser;
try {
  let served = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (vite.exitCode !== null) throw new Error(`Vite exited with ${vite.exitCode}.`);
    try { served = (await fetch(origin)).ok; } catch { /* wait for Vite */ }
    if (served) break;
    await delay(500);
  }
  if (!served) throw new Error('Vite did not start on port 5190.');
  console.log('Launching Chromium at', executablePath);
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  console.log('Chromium launched; checking the desktop application.');
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await desktop.newPage();
  const browserErrors = [];
  const failedResponses = [];
  const apiRequests = [];
  page.on('pageerror', error => browserErrors.push(String(error)));
  page.on('response', response => { if (response.status() >= 400) failedResponses.push({ url: response.url(), status: response.status() }); });
  page.on('request', request => { if (/\/api\//.test(request.url())) apiRequests.push(request.url()); });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  console.log('Frontend loaded; starting the genuine UI OCR pass.');
  await page.getByRole('button', { name: /Scan label/ }).first().click();
  const input = page.locator('input[type=file]').first();
  const fixture = resolve(root, 'backend/tests/fixtures/synthetic_nutrition_label.png');
  await input.setInputFiles(fixture);
  await page.getByRole('button', { name: /Extract text & nutrients/ }).click();
  const outcome = await Promise.race([
    page.locator('.result-meta').getByText('OCR completed').waitFor({ timeout: 120_000 }).then(() => 'complete'),
    page.locator('.alert.error').waitFor({ timeout: 120_000 }).then(() => 'error'),
  ]);
  if (outcome === 'error') throw new Error(`Browser OCR UI error: ${await page.locator('.alert.error').innerText()}\n${browserErrors.join('\n')}`);
  console.log('UI OCR complete; checking manual correction and exports.');
  const uiLineCount = await page.locator('.ocr-details .ocr-grid-cell').count();
  const uiFieldCount = await page.locator('.field-row:not(.field-header)').count();
  const uiBasisVisible = (await page.locator('.field-header').innerText()).includes('BASIS');
  const protein = page.getByLabel('Protein value').first();
  const originalProtein = await protein.inputValue();
  await protein.fill('77.7');
  await page.getByRole('button', { name: /Save to research dataset/ }).click();
  await page.getByRole('heading', { name: 'Product records' }).waitFor();
  const csvDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export CSV/ }).click();
  const csvDownload = await csvDownloadPromise;
  const csvPath = resolve(outputDir, 'ui-manual-correction-export.csv');
  await csvDownload.saveAs(csvPath);
  const csvText = readFileSync(csvPath, 'utf8');
  if (!csvText.includes('ocr_prediction_value') || !csvText.includes('ocr_source_text') || !csvText.includes('ocr_review_required') || !csvText.includes(`"${originalProtein}"`) || !csvText.includes('"77.7"'))
    throw new Error('CSV export did not include both the OCR prediction and manual correction columns.');
  const jsonDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Backup JSON/ }).click();
  const jsonDownload = await jsonDownloadPromise;
  const jsonPath = resolve(outputDir, 'ui-backup.json');
  await jsonDownload.saveAs(jsonPath);
  const backedUp = JSON.parse(readFileSync(jsonPath, 'utf8'))[0];
  const savedPrediction = backedUp.predictions.find(field => field.nutrient === 'protein');
  const savedCorrection = backedUp.fields.find(field => field.nutrient === 'protein');
  if (!savedPrediction || savedPrediction.value.toString() !== originalProtein || savedCorrection.value !== 77.7)
    throw new Error('Manual correction/export did not preserve the separate original OCR prediction.');

  const pythonRows = readFileSync(resolve(root, 'research/openfoodfacts_sample/ocr_predictions.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const smoke = JSON.parse(readFileSync(resolve(root, 'research/ocr_smoke_result.json'), 'utf8'));
  const samples = serverMode === 'dev' ? [{ id: 'synthetic_fixture', path: fixture, pythonLines: smoke.lines, pythonFields: smoke.fields }] : [];
  if (serverMode === 'dev') for (const row of pythonRows) {
    const image = resolve(root, 'research/openfoodfacts_sample/images', `${row.barcode}_nutrition.jpg`);
    samples.push({ id: row.barcode, path: image, pythonLines: row.ocr_lines, pythonFields: row.parsed_predictions });
  }
  console.log(`UI checks complete; comparing ${samples.length} fixture/product images.`);
  const comparisons = [];
  let initialization = null;
  for (const sample of samples) {
    console.log('Browser inference:', sample.id);
    const bytes = readFileSync(sample.path);
    const result = await page.evaluate(async ({ name, mime, data }) => {
      const module = await import('/src/services/browserOcr.ts');
      const file = new File([Uint8Array.from(data)], name, { type: mime });
      return module.analyzeInBrowser(file);
    }, { name: sample.path.split(/[\\/]/).at(-1), mime: sample.path.endsWith('.png') ? 'image/png' : 'image/jpeg', data: [...bytes] });
    initialization ??= result.browser_initialization;
    const clean = text => text.trim().toLowerCase().replace(/\s+/g, ' ');
    const pythonText = new Set(sample.pythonLines.map(line => clean(line.text)).filter(Boolean));
    const browserText = new Set(result.lines.map(line => clean(line.text)).filter(Boolean));
    const commonText = [...pythonText].filter(text => browserText.has(text)).length;
    const key = field => `${field.nutrient}|${field.basis}|${field.unit}|${Number(field.value).toPrecision(9)}`;
    const pythonFields = new Set(sample.pythonFields.map(key));
    const browserFields = new Set(result.fields.map(key));
    const commonFields = [...pythonFields].filter(field => browserFields.has(field)).length;
    comparisons.push({
      id: sample.id,
      python_lines: sample.pythonLines.length,
      browser_lines: result.lines.length,
      exact_nonempty_line_matches: commonText,
      python_unique_lines: pythonText.size,
      browser_unique_lines: browserText.size,
      python_fields: sample.pythonFields.length,
      browser_fields: result.fields.length,
      exact_nutrient_field_matches: commonFields,
      python_field_predictions: sample.pythonFields,
      browser_field_predictions: result.fields,
      browser_metrics: result.browser_metrics,
      browser_runtime: result.browser_runtime,
      memory_before_bytes: result.memory_before_bytes,
      memory_after_bytes: result.memory_after_bytes,
      browser_lines_detail: result.lines,
    });
  }

  console.log('Desktop image comparison complete; checking mobile emulation.');
  let mobileLayout = null; let mobileResult = null; const mobileErrors = [];
  if (serverMode === 'dev') {
    const mobile = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
    const mobilePage = await mobile.newPage();
    mobilePage.on('pageerror', error => mobileErrors.push(String(error)));
    await mobilePage.goto(origin, { waitUntil: 'networkidle' });
    mobileLayout = await mobilePage.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth, height: innerHeight }));
    mobileResult = await mobilePage.evaluate(async ({ data }) => {
      const module = await import('/src/services/browserOcr.ts');
      const file = new File([Uint8Array.from(data)], 'synthetic_nutrition_label.png', { type: 'image/png' });
      return module.analyzeInBrowser(file);
    }, { data: [...readFileSync(fixture)] });
    await mobile.close();
  }

  const report = {
    generated_at: new Date().toISOString(),
    note: 'Implementation agreement with the genuine Python pipeline only; these comparisons are not ground-truth accuracy.',
    sdk: '@paddleocr/paddleocr-js 0.4.2',
    server_mode: serverMode,
    engine: 'PP-OCRv5 mobile ONNX + ONNX Runtime Web WASM; browser images processed locally',
    model_archive_bytes: { detector: 4_843_520, recognizer: 16_701_440, total: 21_544_960 },
    initialization: initialization ? { ...initialization, seconds: initialization.elapsedMs / 1000 } : null,
    desktop_ui: { line_count: uiLineCount, field_rows: uiFieldCount, basis_header_visible: uiBasisVisible, correction_original_value: originalProtein, correction_saved_value: savedCorrection.value, original_prediction_preserved: savedPrediction.value.toString() === originalProtein, csv_has_prediction_and_correction: true, csv_export_bytes: readFileSync(csvPath).length, json_export_bytes: readFileSync(jsonPath).length },
    desktop_browser_errors: browserErrors,
    desktop_failed_responses: failedResponses,
    backend_api_requests_during_browser_mode: apiRequests,
    mobile_emulation: mobileResult ? { device: 'iPhone 13 Playwright emulation in Chromium', layout: mobileLayout, errors: mobileErrors, inference_ms: mobileResult.browser_metrics?.totalMs, line_count: mobileResult.lines.length, runtime: mobileResult.browser_runtime, memory_before_bytes: mobileResult.memory_before_bytes, memory_after_bytes: mobileResult.memory_after_bytes } : null,
    comparisons,
  };
  if (mobileLayout && mobileLayout.content > mobileLayout.width) throw new Error(`Mobile page overflows horizontally: ${mobileLayout.content}px content in ${mobileLayout.width}px viewport.`);
  writeFileSync(resolve(outputDir, 'comparison_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output: resolve(outputDir, 'comparison_report.json'), samples: comparisons.length, model_bytes: report.model_archive_bytes.total, init_ms: initialization?.elapsedMs, desktop_ui_lines: uiLineCount, ui_field_rows: uiFieldCount, basis_header_visible: uiBasisVisible, mobile_layout: mobileLayout, mobile_lines: mobileResult?.lines.length ?? null, desktop_errors: browserErrors, failed_responses: failedResponses, mobile_errors: mobileErrors, api_requests: apiRequests.length }, null, 2));
  await desktop.close();
} finally {
  if (browser) await browser.close();
  vite.kill();
}
