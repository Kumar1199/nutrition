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
  const modelResponses = [];
  page.on('pageerror', error => browserErrors.push(String(error)));
  page.on('response', response => { if (response.status() >= 400) failedResponses.push({ url: response.url(), status: response.status() }); });
  page.on('response', response => { if (/PP-OCRv5_mobile_(?:det|rec)_onnx_infer\.tar$/.test(response.url()) && response.status() === 200) modelResponses.push({ url: response.url(), fromServiceWorker: response.fromServiceWorker() }); });
  page.on('request', request => { if (/\/api\//.test(request.url())) apiRequests.push(request.url()); });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  console.log('Frontend loaded; starting the genuine UI OCR pass.');
  await page.getByRole('heading', { name: 'Eat smarter. Choose better.' }).waitFor();
  await page.keyboard.press('Tab');
  if (await page.evaluate(() => document.activeElement?.className) !== 'consumer-skip-link') throw new Error('Keyboard focus did not reach the skip-to-content link first.');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await page.getByRole('heading', { name: 'समझदारी से खाएं। बेहतर चुनें।' }).waitFor();
  if (await page.locator('html').getAttribute('lang') !== 'hi') throw new Error('Hindi language switch did not update the document language.');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'समझदारी से खाएं। बेहतर चुनें।' }).waitFor();
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('heading', { name: 'Eat smarter. Choose better.' }).waitFor();
  await page.getByRole('button', { name: 'Scan', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Scan a food label' }).waitFor();
  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await page.getByRole('heading', { name: 'खाद्य लेबल स्कैन करें' }).waitFor();
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  const uploadInput = page.locator('input[type=file]').first();
  await uploadInput.setInputFiles({ name: 'not-a-label.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  if (!(await page.locator('.consumer-alert').innerText()).includes('Use a JPG, PNG, or WebP image under 10 MB.')) throw new Error('Unsupported image did not show a clear validation error.');
  const fixture = resolve(root, 'backend/tests/fixtures/synthetic_nutrition_label.png');
  const cameraChooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Take a photo' }).click();
  const cameraChooser = await cameraChooserPromise;
  await cameraChooser.setFiles(fixture);
  if (!(await page.locator('.consumer-image-preview').count())) throw new Error('Camera capture input did not produce an image preview.');
  await page.getByRole('button', { name: 'Replace image' }).click();
  const replacementInput = page.locator('input[type=file]').first();
  await replacementInput.setInputFiles({ name: 'replacement_label.png', mimeType: 'image/png', buffer: readFileSync(fixture) });
  if (!(await page.locator('.consumer-image-details').innerText()).includes('replacement_label.png')) throw new Error('Replacing the selected photo did not update its preview.');
  await replacementInput.setInputFiles(fixture);
  await desktop.setOffline(true);
  await page.getByRole('button', { name: /Read this label/ }).click();
  await page.locator('.consumer-alert').waitFor({ timeout: 15_000 });
  const offlineErrorShown = (await page.locator('.consumer-alert').innerText()).includes('Label reading did not finish.');
  await desktop.setOffline(false);
  if (!offlineErrorShown) throw new Error('Offline model download did not show the consumer-facing retry error.');
  await page.getByRole('button', { name: /Try again/ }).click();
  const outcome = await Promise.race([
    page.locator('.consumer-results-layout').waitFor({ timeout: 120_000 }).then(() => 'complete'),
    page.locator('.consumer-alert').waitFor({ timeout: 120_000 }).then(() => 'error'),
  ]);
  if (outcome === 'error') throw new Error(`Browser OCR UI error: ${await page.locator('.consumer-alert').innerText()}\n${browserErrors.join('\n')}`);
  const firstReadingTime = await page.locator('.consumer-report-heading p').innerText();
  const modelResponsesAfterFirstRead = modelResponses.length;
  const modelNetworkResponsesAfterFirstRead = modelResponses.filter(response => !response.fromServiceWorker).length;
  await page.getByRole('button', { name: /Back to scan/ }).click();
  await page.getByRole('button', { name: /Read this label/ }).click();
  await page.locator('.consumer-results-layout').waitFor({ timeout: 120_000 });
  const repeatReadingTime = await page.locator('.consumer-report-heading p').innerText();
  const modelResponsesAfterRepeatRead = modelResponses.length;
  if (modelResponsesAfterRepeatRead !== modelResponsesAfterFirstRead) throw new Error('The repeat scan unexpectedly requested model archives again in the same browser context.');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Eat smarter. Choose better.' }).waitFor();
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await page.locator('input[type=file]').first().setInputFiles(fixture);
  await page.getByRole('button', { name: /Read this label/ }).click();
  await page.locator('.consumer-results-layout').waitFor({ timeout: 120_000 });
  const reloadReadingTime = await page.locator('.consumer-report-heading p').innerText();
  const modelResponsesAfterReload = modelResponses.length;
  const modelNetworkResponsesAfterReload = modelResponses.filter(response => !response.fromServiceWorker).length;
  const modelServiceWorkerResponsesAfterReload = modelResponses.filter(response => response.fromServiceWorker).length;
  if (modelNetworkResponsesAfterReload !== modelNetworkResponsesAfterFirstRead) throw new Error(`The browser fetched model archives over the network after reload (${modelNetworkResponsesAfterFirstRead} before, ${modelNetworkResponsesAfterReload} after; ${modelServiceWorkerResponsesAfterReload} served by the service worker).`);
  console.log('UI OCR complete; checking manual correction and exports.');
  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await page.getByRole('heading', { name: 'पोषण लेबल के नतीजे' }).first().waitFor();
  await page.locator('.consumer-insights').getByRole('heading', { name: 'इस लेबल को समझें' }).waitFor();
  await page.locator('.consumer-insights').getByRole('heading', { name: 'भोजन को संतुलित करने के सुझाव' }).waitFor();
  await page.locator('.consumer-nutrient-cell strong').filter({ hasText: 'Protein' }).first().waitFor();
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  for (const heading of ['Understand this label', 'What the nutrients mean', 'Why some nutrients get attention', 'Per 100 and per serving', 'Practical label guidance', 'General alternatives to compare', 'Meal balance ideas', 'Product-specific assessment', 'Sources for educational guidance'])
    await page.locator('.consumer-insights').getByRole('heading', { name: heading }).waitFor();
  if (!(await page.locator('.consumer-insights').innerText()).includes('No product health score or classification is generated.')) throw new Error('The consumer interpretation showed a product classification instead of the unapproved-criteria limitation.');
  if (!(await page.locator('.consumer-serving-table').innerText()).toLowerCase().includes('per serving')) throw new Error('Per-serving values were not shown separately from per-100 values.');
  await page.getByLabel('Food category for suggestions (optional)').selectOption('packaged_snack');
  if (!(await page.locator('.consumer-insights').innerText()).includes('Keep the wider meal varied')) throw new Error('The selected food category did not produce its general meal-balancing guidance.');
  const uiLineCount = await page.locator('.consumer-evidence-line').count();
  const uiFieldCount = await page.locator('.consumer-nutrition-row').count();
  const uiBasisVisible = (await page.locator('.consumer-nutrition-header').innerText()).toLowerCase().includes('basis');
  await page.getByRole('button', { name: /Retake photo/ }).click();
  await page.getByRole('button', { name: /Return to current results/ }).click();
  const proteinRead = page.getByRole('button', { name: /Protein: 8.*Tap to edit/ }).first();
  const originalProtein = (await proteinRead.innerText()).match(/[0-9.]+/)?.[0] ?? '';
  await proteinRead.click();
  const protein = page.getByLabel('Protein Value').first();
  await protein.fill('77.7');
  await page.locator('.consumer-nutrition-row').filter({ has: page.getByLabel('Protein Value') }).getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /Add a missing nutrient/ }).click();
  const manualRow = page.locator('.consumer-nutrition-row').last();
  const nutrientSelect = manualRow.locator('.consumer-nutrient-cell select');
  await nutrientSelect.focus();
  await nutrientSelect.selectOption('cholesterol');
  await nutrientSelect.press('Tab');
  await manualRow.getByLabel('Cholesterol Value').fill('0');
  await manualRow.getByLabel('Cholesterol Unit').fill('g');
  await manualRow.getByLabel('Cholesterol Label basis').selectOption('per_package');
  await manualRow.getByRole('button', { name: 'Done' }).click();
  if (!(await manualRow.innerText()).includes('Added by you') || !(await manualRow.locator('.consumer-value-read').innerText()).includes('0 g')) throw new Error(`Inline nutrient row did not retain its explicit zero and unit: ${await manualRow.innerText()}`);
  if (await page.getByRole('button', { name: /Save to My Scans/ }).isEnabled()) throw new Error('Saving was allowed before explicit review confirmation.');
  await page.getByLabel(/I checked these values against the original package/).check();
  await page.getByRole('button', { name: /Save to My Scans/ }).click();
  await page.getByRole('heading', { name: 'My Scans' }).waitFor();
  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await page.getByRole('heading', { name: 'मेरे स्कैन' }).waitFor();
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  const csvDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export CSV/ }).click();
  const csvDownload = await csvDownloadPromise;
  const csvPath = resolve(outputDir, 'ui-manual-correction-export.csv');
  await csvDownload.saveAs(csvPath);
  const csvText = readFileSync(csvPath, 'utf8');
  if (!csvText.includes('ocr_value') || !csvText.includes('corrected_value') || !csvText.includes('original_ocr_text') || !csvText.includes('consumer_category') || !csvText.includes('"packaged_snack"') || !csvText.includes(`"${originalProtein}"`) || !csvText.includes('"77.7"'))
    throw new Error('CSV export did not include original OCR text, the OCR prediction, and manual correction.');
  const jsonDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export JSON/ }).click();
  const jsonDownload = await jsonDownloadPromise;
  const jsonPath = resolve(outputDir, 'ui-backup.json');
  await jsonDownload.saveAs(jsonPath);
  const backedUp = JSON.parse(readFileSync(jsonPath, 'utf8'))[0];
  const savedPrediction = backedUp.predictions.find(field => field.nutrient === 'protein');
  const savedCorrection = backedUp.fields.find(field => field.nutrient === 'protein');
  const savedManualValue = backedUp.fields.find(field => field.nutrient === 'cholesterol' && field.manual_entry);
  if (backedUp.consumerCategory !== 'packaged_snack' || backedUp.servingSizeValue !== 30 || backedUp.servingsPerPackage !== 4) throw new Error('Food category or printed serving details were not saved in the scan export.');
  if (!savedPrediction || savedPrediction.value.toString() !== originalProtein || savedCorrection.value !== 77.7)
    throw new Error('Manual correction/export did not preserve the separate original OCR prediction.');
  if (!savedManualValue || savedManualValue.value !== 0 || savedManualValue.basis !== 'per_package') throw new Error('Explicit manually entered zero or its basis was not saved distinctly.');
  if (!backedUp.ocrLines?.length || !backedUp.ocrPasses?.length || !backedUp.preprocessing || !backedUp.corrections?.length) throw new Error('JSON export did not preserve OCR passes, preprocessing, regions, or correction history.');
  await page.getByRole('button', { name: /Open scan/ }).click();
  if (!(await page.getByRole('button', { name: /Protein: 77.7.*Tap to edit/ }).first().innerText()).includes('77.7')) throw new Error('Saved scan did not reopen with the corrected value.');
  await page.getByRole('button', { name: /Save to My Scans/ }).click();
  await page.getByRole('button', { name: /My Scans/ }).last().click();
  await page.getByRole('heading', { name: 'My Scans' }).waitFor();
  const deleteButtonCount = await page.getByRole('button', { name: /Delete scan:/ }).count();
  const testRows = page.locator('.consumer-history-item').filter({ hasText: 'synthetic_nutrition_label' });
  const testRecordCount = await testRows.count();
  if (!testRecordCount) throw new Error('The OCR scan is missing from My Scans.');
  const remainingBeforeDelete = await testRows.count();
  const row = testRows.first();
  page.once('dialog', dialog => dialog.accept());
  await row.getByRole('button', { name: /Delete scan:/ }).click();
  for (let attempt = 0; attempt < 50 && await testRows.count() >= remainingBeforeDelete; attempt++) await delay(100);
  if (await testRows.count() !== remainingBeforeDelete - 1) throw new Error('Deleting one saved scan did not remove exactly one row from history.');
  const remainingRows = await page.locator('.consumer-history-item').count();
  if (!remainingRows) throw new Error('Expected second saved scan for the clear-all confirmation test.');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: /Clear all saved scans/ }).click();
  await page.getByRole('heading', { name: 'No saved scans yet' }).waitFor();
  for (const link of ['How it works', 'Privacy', 'Help', 'About']) {
    await page.getByRole('button', { name: link, exact: true }).last().click();
    await page.getByRole('heading', { name: new RegExp(link === 'How it works' ? 'How LabelLens works' : link === 'Privacy' ? 'Privacy and your scan data' : link === 'Help' ? 'Help and frequently asked questions' : 'About LabelLens') }).waitFor();
  }
  await page.getByRole('button', { name: /Research workspace/ }).click();
  await page.getByRole('heading', { name: 'Make sense of the label.' }).waitFor();
  await page.getByRole('button', { name: 'Consumer app' }).click();
  await page.getByRole('heading', { name: 'Eat smarter. Choose better.' }).waitFor();

  const pythonRows = readFileSync(resolve(root, 'research/openfoodfacts_sample/ocr_predictions.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const smoke = JSON.parse(readFileSync(resolve(root, 'research/ocr_smoke_result.json'), 'utf8'));
  const samples = serverMode === 'dev' ? [{ id: 'synthetic_fixture', path: fixture, pythonLines: smoke.lines, pythonFields: smoke.fields }] : [];
  if (serverMode === 'dev') for (const row of pythonRows) {
    const image = resolve(root, 'research/openfoodfacts_sample/images', `${row.barcode}_nutrition.jpg`);
    samples.push({ id: row.barcode, path: image, pythonLines: row.ocr_lines, pythonFields: row.parsed_predictions });
  }
  console.log(`UI checks complete; comparing ${samples.length} fixture/product images.`);
  const analysisPage = await desktop.newPage();
  const analysisErrors = [];
  analysisPage.on('pageerror', error => analysisErrors.push(String(error)));
  analysisPage.on('request', request => { if (/\/api\//.test(request.url())) apiRequests.push(request.url()); });
  analysisPage.on('response', response => { if (response.status() >= 400) failedResponses.push({ url: response.url(), status: response.status() }); });
  await analysisPage.goto(origin, { waitUntil: 'domcontentloaded' });
  const comparisons = [];
  let initialization = null;
  for (const sample of samples) {
    console.log('Browser inference:', sample.id);
    const bytes = readFileSync(sample.path);
    const result = await analysisPage.evaluate(async ({ name, mime, data }) => {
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
  await analysisPage.close();

  console.log('Desktop image comparison complete; checking mobile emulation.');
  let mobileLayout = null; let mobileResult = null; let androidLayout = null; const mobileErrors = [];
  if (serverMode === 'dev') {
    const mobile = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
    const mobilePage = await mobile.newPage();
    mobilePage.on('pageerror', error => mobileErrors.push(String(error)));
    await mobilePage.goto(origin, { waitUntil: 'networkidle' });
    mobileLayout = await mobilePage.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth, height: innerHeight, cameraCaptureAvailable: Boolean(document.querySelector('input[capture="environment"]')), mobileNavigationVisible: getComputedStyle(document.querySelector('.consumer-mobile-nav')).display !== 'none', minimumVisibleButtonHeight: Math.min(...[...document.querySelectorAll('button')].filter(button => button.getBoundingClientRect().height > 0).map(button => button.getBoundingClientRect().height)), hindiHeadingFont: getComputedStyle(document.querySelector('h1')).fontFamily }));
    mobileResult = await mobilePage.evaluate(async ({ data }) => {
      const module = await import('/src/services/browserOcr.ts');
      const file = new File([Uint8Array.from(data)], 'synthetic_nutrition_label.png', { type: 'image/png' });
      return module.analyzeInBrowser(file);
    }, { data: [...readFileSync(fixture)] });
    await mobile.close();
    const android = await browser.newContext({ ...devices['Pixel 7'] });
    const androidPage = await android.newPage();
    androidPage.on('pageerror', error => mobileErrors.push(String(error)));
    await androidPage.goto(origin, { waitUntil: 'networkidle' });
    await androidPage.getByRole('button', { name: 'हिन्दी' }).click();
    androidLayout = await androidPage.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth, height: innerHeight, cameraCaptureAvailable: Boolean(document.querySelector('input[capture="environment"]')), mobileNavigationVisible: getComputedStyle(document.querySelector('.consumer-mobile-nav')).display !== 'none', minimumVisibleButtonHeight: Math.min(...[...document.querySelectorAll('button')].filter(button => button.getBoundingClientRect().height > 0).map(button => button.getBoundingClientRect().height)), hindiHeadingFont: getComputedStyle(document.querySelector('h1')).fontFamily, heading: document.querySelector('h1')?.textContent }));
    await android.close();
  }

  const report = {
    generated_at: new Date().toISOString(),
    note: 'Implementation agreement with the genuine Python pipeline only; these comparisons are not ground-truth accuracy.',
    sdk: '@paddleocr/paddleocr-js 0.4.2',
    server_mode: serverMode,
    engine: 'PP-OCRv5 mobile ONNX + ONNX Runtime Web WASM; browser images processed locally',
    model_archive_bytes: { detector: 4_843_520, recognizer: 16_701_440, total: 21_544_960 },
    initialization: initialization ? { ...initialization, seconds: initialization.elapsedMs / 1000 } : null,
    desktop_ui: { line_count: uiLineCount, field_rows: uiFieldCount, basis_header_visible: uiBasisVisible, unsupported_file_error_verified: true, offline_retry_verified: offlineErrorShown, image_replacement_verified: true, camera_capture_input_triggered: true, keyboard_skip_and_scan_navigation_verified: true, first_read_processing_label: firstReadingTime, repeat_read_processing_label: repeatReadingTime, reload_read_processing_label: reloadReadingTime, model_responses_after_first_read: modelResponsesAfterFirstRead, model_responses_after_repeat_read: modelResponsesAfterRepeatRead, model_responses_after_reload: modelResponsesAfterReload, model_network_responses_after_reload: modelNetworkResponsesAfterReload, model_service_worker_responses_after_reload: modelServiceWorkerResponsesAfterReload, correction_original_value: originalProtein, correction_saved_value: savedCorrection.value, original_prediction_preserved: savedPrediction.value.toString() === originalProtein, original_ocr_text_preserved: backedUp.ocrLines.length > 0, history_delete_buttons_before_delete: deleteButtonCount, deleted_individual_records: 1, clear_all_verified: true, csv_has_prediction_and_correction: true, csv_export_bytes: readFileSync(csvPath).length, json_export_bytes: readFileSync(jsonPath).length },
    desktop_browser_errors: [...browserErrors, ...analysisErrors],
    desktop_failed_responses: failedResponses,
    backend_api_requests_during_browser_mode: apiRequests,
    mobile_emulation: mobileResult ? { device: 'iPhone 13 Playwright emulation in Chromium', layout: mobileLayout, android_device: 'Pixel 7 Playwright emulation in Chromium', android_layout: androidLayout, errors: mobileErrors, inference_ms: mobileResult.browser_metrics?.totalMs, line_count: mobileResult.lines.length, runtime: mobileResult.browser_runtime, memory_before_bytes: mobileResult.memory_before_bytes, memory_after_bytes: mobileResult.memory_after_bytes } : null,
    comparisons,
  };
  if (mobileLayout && (mobileLayout.content > mobileLayout.width || mobileLayout.minimumVisibleButtonHeight < 44)) throw new Error(`iPhone emulation layout/touch target check failed: ${JSON.stringify(mobileLayout)}.`);
  if (androidLayout && (androidLayout.content > androidLayout.width || androidLayout.minimumVisibleButtonHeight < 44)) throw new Error(`Android emulation layout/touch target check failed: ${JSON.stringify(androidLayout)}.`);
  if (browserErrors.length || analysisErrors.length || failedResponses.length || apiRequests.length || mobileErrors.length) throw new Error(`Browser audit errors: ${JSON.stringify({ browserErrors, analysisErrors, failedResponses, apiRequests, mobileErrors })}`);
  writeFileSync(resolve(outputDir, 'comparison_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output: resolve(outputDir, 'comparison_report.json'), samples: comparisons.length, model_bytes: report.model_archive_bytes.total, init_ms: initialization?.elapsedMs, desktop_ui_lines: uiLineCount, ui_field_rows: uiFieldCount, basis_header_visible: uiBasisVisible, mobile_layout: mobileLayout, mobile_lines: mobileResult?.lines.length ?? null, desktop_errors: browserErrors, failed_responses: failedResponses, mobile_errors: mobileErrors, api_requests: apiRequests.length }, null, 2));
  await desktop.close();
} finally {
  if (browser) await browser.close();
  vite.kill();
}
