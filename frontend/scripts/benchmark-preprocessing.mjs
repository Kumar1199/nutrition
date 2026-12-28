import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(frontend, '..');
const isSprite = process.argv.includes('--sprite');
const experimentalSecondPass = process.argv.includes('--experimental-second-pass');
const fixture = isSprite
  ? resolve(root, 'research/openfoodfacts_sample/images/8901764032912_nutrition.jpg')
  : resolve(root, 'backend/tests/fixtures/synthetic_nutrition_label.png');
if (isSprite && !existsSync(fixture)) throw new Error(`Saved Sprite fixture is unavailable: ${fixture}`);
const pythonSmoke = isSprite ? null : JSON.parse(readFileSync(resolve(root, 'research/ocr_smoke_result.json'), 'utf8'));
const sourceBytes = readFileSync(fixture);
const sourceSha = createHash('sha256').update(sourceBytes).digest('hex');
const server = spawn(process.execPath, [resolve(frontend, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5192', '--strictPort'], {
  cwd: frontend, env: { ...process.env, VITE_OCR_ENGINE: 'browser', VITE_OCR_WEBGPU: 'false' }, stdio: 'ignore',
});
const origin = 'http://127.0.0.1:5192';
let browser;
try {
  let available = false;
  for (let i = 0; i < 60; i++) {
    try { available = (await fetch(origin)).ok; } catch { /* wait for Vite */ }
    if (available) break;
    await delay(500);
  }
  if (!available) throw new Error('Vite benchmark server did not start.');
  browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
  const page = await browser.newPage();
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const modes = isSprite
    ? ['original', 'grayscale', 'contrast', 'upscale-text', 'adaptive-threshold']
    : ['original', 'grayscale', 'contrast', 'adaptive-threshold', 'rotate-90', 'blur', 'small-text', 'upscale-text', 'center-crop'];
  const requestedMode = process.argv.find(argument => argument.startsWith('--mode='))?.slice('--mode='.length);
  const runModes = requestedMode ? modes.filter(mode => mode === requestedMode) : modes;
  if (requestedMode && !runModes.length) throw new Error(`Unsupported preprocessing mode: ${requestedMode}`);
  const results = [];
  for (const mode of runModes) {
    console.log(`Genuine browser OCR preprocessing variant: ${mode}`);
    const result = await page.evaluate(async ({ mode, bytes, name, type, experimentalSecondPass }) => {
      const { analyzeInBrowser } = await import('/src/services/browserOcr.ts');
      const file = new File([Uint8Array.from(bytes)], name, { type });
      return analyzeInBrowser(file, undefined, mode, { experimentalSecondPass });
    }, { mode, bytes: [...sourceBytes], name: isSprite ? '8901764032912_nutrition.jpg' : 'synthetic_nutrition_label.png', type: isSprite ? 'image/jpeg' : 'image/png', experimentalSecondPass });
    const key = field => `${field.nutrient}|${field.basis}|${field.unit}|${Number(field.value).toPrecision(9)}`;
    const expected = new Set((pythonSmoke?.fields ?? []).map(key));
    const actual = new Set(result.fields.map(key));
    results.push({ mode, line_count: result.lines.length, field_count: result.fields.length,
      pass_count: result.ocr_passes?.length ?? 1,
      passes: (result.ocr_passes ?? []).map(pass => ({ id: pass.id, preprocessing: pass.preprocessing, crop: pass.crop, processing_ms: pass.processing_ms, fields: pass.fields.map(({ nutrient, value, unit, basis, confidence, review_required, review_reasons, source_text }) => ({ nutrient, value, unit, basis, confidence, review_required, review_reasons, source_text })) })),
      ...(pythonSmoke ? { exact_python_field_agreement: [...actual].filter(value => expected.has(value)).length, python_field_count: expected.size } : {}),
      elapsed_ms: result.browser_metrics?.totalMs,
      low_confidence_review_count: result.fields.filter(field => field.review_required).length,
      values: result.fields.map(({ nutrient, value, unit, basis, source_text, confidence, review_required, review_reasons, alternative_predictions }) => ({ nutrient, value, unit, basis, source_text, confidence, review_required, review_reasons, alternative_predictions })),
      lines: result.lines.map(({ text, confidence, box }) => ({ text, confidence, box })) });
  }
  const report = { image: isSprite ? 'Local Open Food Facts Sprite nutrition image, barcode 8901764032912' : 'Synthetic nutrition fixture', experimental_second_pass: experimentalSecondPass,
    note: 'Each preprocessing mode uses genuine PP-OCRv5 browser inference on the same source bytes. Outputs are recorded side by side; no mode is automatically selected by nutritional plausibility. This comparison is not ground-truth accuracy.',
    source_sha256_before_and_after: [sourceSha, createHash('sha256').update(readFileSync(fixture)).digest('hex')], results };
  const outputDir = resolve(root, 'research/browser_onnx_comparison');
  mkdirSync(outputDir, { recursive: true });
  const outputName = isSprite ? 'sprite_preprocessing_benchmark.json' : 'preprocessing_benchmark.json';
  writeFileSync(resolve(outputDir, outputName), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output: resolve(outputDir, outputName), results: results.map(({ mode, line_count, field_count, exact_python_field_agreement, python_field_count, elapsed_ms }) => ({ mode, line_count, field_count, exact_python_field_agreement, python_field_count, elapsed_ms })) }, null, 2));
} finally {
  if (browser) await browser.close();
  server.kill();
}
