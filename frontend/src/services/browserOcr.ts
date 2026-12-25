import { PaddleOCR } from '@paddleocr/paddleocr-js';
import type { PaddleOCRCreateOptions, InitializationSummary, OcrResult } from '@paddleocr/paddleocr-js';
import type { Analysis, OCRLine } from '../types';
import { identifyAllergens, parseNutrition } from './nutrition';

export type ModelProgress = { model: string; loaded: number; total: number; cached: boolean };
export type BrowserStatus = { configured: boolean; reachable: boolean; ready: boolean; initialization?: InitializationSummary };
type BrowserPipeline = Awaited<ReturnType<typeof PaddleOCR.create>>;
let pipelinePromise: Promise<BrowserPipeline> | undefined;
let pipelineInstance: BrowserPipeline | undefined;
const cacheName = 'labellens-ppocrv5-mobile-v1';
const modelBytes: Record<string, number> = {
  'PP-OCRv5_mobile_det_onnx_infer.tar': 4_843_520,
  'PP-OCRv5_mobile_rec_onnx_infer.tar': 16_701_440,
};
const assetUrl = (filename: string) => new URL(`models/${filename}`, new URL(import.meta.env.BASE_URL, location.origin)).href;

async function waitForWorkerControl() {
  if (!('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register(new URL('sw.js', new URL(import.meta.env.BASE_URL, location.origin)).href);
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return true;
    await new Promise<void>(resolve => {
      const finish = () => { navigator.serviceWorker.removeEventListener('controllerchange', finish); resolve(); };
      navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
      window.setTimeout(finish, 1500);
    });
    return Boolean(navigator.serviceWorker.controller);
  } catch { return false; }
}

async function cacheOfficialModels(onProgress?: (progress: ModelProgress) => void) {
  let cache: Cache;
  try { cache = await caches.open(cacheName); } catch { throw new Error('This browser does not allow local model caching. Enable site storage and retry.'); }
  await waitForWorkerControl();
  for (const [filename, size] of Object.entries(modelBytes)) {
    const url = assetUrl(filename);
    const cached = await cache.match(url).catch(() => undefined);
    if (cached) { onProgress?.({ model: filename, loaded: size, total: size, cached: true }); continue; }
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`Could not download the official OCR model (${response.status}).`);
    const copy = response.clone();
    const cacheWrite = cache.put(url, copy);
    let loaded = 0;
    const reader = response.body.getReader();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      loaded += chunk.value.byteLength;
      onProgress?.({ model: filename, loaded, total: size, cached: false });
    }
    await cacheWrite;
  }
  const total = Object.values(modelBytes).reduce((sum, size) => sum + size, 0);
  onProgress?.({ model: 'initializing', loaded: total, total, cached: false });
}

export function browserOcrReady() { return Boolean(pipelineInstance); }
export function browserOcrStatus(): BrowserStatus {
  return { configured: true, reachable: true, ready: browserOcrReady(), initialization: pipelineInstance?.getInitializationSummary() ?? undefined };
}

export async function getBrowserOcr(onProgress?: (progress: ModelProgress) => void) {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      await cacheOfficialModels(onProgress);
      const options: PaddleOCRCreateOptions = {
        textDetectionModelName: 'PP-OCRv5_mobile_det',
        textDetectionModelAsset: { url: assetUrl('PP-OCRv5_mobile_det_onnx_infer.tar') },
        textRecognitionModelName: 'PP-OCRv5_mobile_rec',
        textRecognitionModelAsset: { url: assetUrl('PP-OCRv5_mobile_rec_onnx_infer.tar') },
        worker: true,
        ortOptions: {
          backend: import.meta.env.VITE_OCR_WEBGPU === 'true' ? 'auto' : 'wasm',
          wasmPaths: new URL('ort/', new URL(import.meta.env.BASE_URL, location.origin)).href,
          numThreads: crossOriginIsolated ? 2 : 1,
          simd: true,
        },
      };
      return PaddleOCR.create(options);
    })().then(instance => { pipelineInstance = instance; return instance; }).catch(error => { pipelinePromise = undefined; throw error; });
  }
  return pipelinePromise;
}

async function preprocessInBrowser(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: false });
  if (!context) { bitmap.close(); throw new Error('This browser could not create an image canvas.'); }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not preprocess this image in the browser.')), 'image/png'));
}

export async function analyzeInBrowser(file: File, onProgress?: (progress: ModelProgress) => void): Promise<Analysis & { allergens: ReturnType<typeof identifyAllergens>; browser_metrics?: OcrResult['metrics']; browser_runtime?: OcrResult['runtime']; browser_initialization?: InitializationSummary | null; memory_before_bytes?: number | null; memory_after_bytes?: number | null }> {
  const memoryBefore = getBrowserHeapBytes();
  const initializationStart = performance.now();
  const ocr = await getBrowserOcr(onProgress);
  const initialization = ocr.getInitializationSummary();
  const preprocessed = await preprocessInBrowser(file);
  const results = await ocr.predict(preprocessed);
  const result = results[0];
  if (!result) throw new Error('PaddleOCR returned no result for this image.');
  const lines: OCRLine[] = result.items.map(item => ({ text: item.text, confidence: item.score, box: item.poly.map(point => [point[0], point[1]]) }));
  const parsed = parseNutrition(lines);
  const processing = result.metrics.totalMs || performance.now() - initializationStart;
  return {
    ...parsed, lines, allergens: identifyAllergens(lines),
    processing_ms: Math.round(processing * 10) / 10, image_name: file.name,
    browser_metrics: result.metrics, browser_runtime: result.runtime,
    browser_initialization: initialization,
    memory_before_bytes: memoryBefore, memory_after_bytes: getBrowserHeapBytes(),
  };
}

function getBrowserHeapBytes(): number | null {
  const performanceWithMemory = performance as Performance & { memory?: { usedJSHeapSize?: number } };
  return performanceWithMemory.memory?.usedJSHeapSize ?? null;
}
