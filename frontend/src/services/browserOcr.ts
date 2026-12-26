import { PaddleOCR } from '@paddleocr/paddleocr-js';
import type { PaddleOCRCreateOptions, InitializationSummary, OcrResult } from '@paddleocr/paddleocr-js';
import type { Analysis, OCRLine } from '../types';
import { identifyAllergens, parseNutrition } from './nutrition';

export type ModelProgress = { model: string; loaded: number; total: number; cached: boolean };
export type PreprocessingMode = 'original' | 'grayscale' | 'contrast' | 'adaptive-threshold' | 'rotate-90' | 'blur' | 'small-text' | 'upscale-text' | 'center-crop';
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

async function preprocessInBrowser(file: Blob, mode: PreprocessingMode = 'original'): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const longestSide = Math.max(bitmap.width, bitmap.height);
  const scale = mode === 'upscale-text' ? Math.min(2, 3000 / longestSide) : Math.min(1, 2400 / longestSide);
  const canvas = document.createElement('canvas');
  const captureScale = mode === 'small-text' ? 0.55 : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.width = mode === 'rotate-90' ? height : width;
  canvas.height = mode === 'rotate-90' ? width : height;
  const context = canvas.getContext('2d', { willReadFrequently: false });
  if (!context) { bitmap.close(); throw new Error('This browser could not create an image canvas.'); }
  if (mode === 'center-crop') {
    const cropWidth = Math.round(bitmap.width * 0.82); const cropHeight = Math.round(bitmap.height * 0.82);
    context.drawImage(bitmap, Math.round((bitmap.width - cropWidth) / 2), Math.round((bitmap.height - cropHeight) / 2), cropWidth, cropHeight, 0, 0, width, height);
  } else if (mode === 'small-text') {
    const reducedWidth = Math.max(1, Math.round(width * captureScale)); const reducedHeight = Math.max(1, Math.round(height * captureScale));
    const reduced = document.createElement('canvas'); reduced.width = reducedWidth; reduced.height = reducedHeight;
    const reducedContext = reduced.getContext('2d');
    if (!reducedContext) { bitmap.close(); throw new Error('Could not create a small-text benchmark canvas.'); }
    reducedContext.drawImage(bitmap, 0, 0, reducedWidth, reducedHeight);
    context.drawImage(reduced, 0, 0, width, height);
  } else if (mode === 'blur') {
    context.filter = 'blur(1.2px)';
    context.drawImage(bitmap, 0, 0, width, height);
    context.filter = 'none';
  } else if (mode === 'rotate-90') {
    context.translate(canvas.width, 0);
    context.rotate(Math.PI / 2);
    context.drawImage(bitmap, 0, 0, width, height);
  } else context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  if (mode === 'grayscale' || mode === 'contrast' || mode === 'adaptive-threshold') {
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const { data } = image;
    const pixels = canvas.width * canvas.height;
    const gray = new Uint8Array(pixels);
    let low = 255; let high = 0;
    for (let pixel = 0; pixel < pixels; pixel++) {
      const i = pixel * 4;
      const value = Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
      gray[pixel] = value;
      if (value < low) low = value;
      if (value > high) high = value;
    }
    if (mode === 'contrast') {
      const range = Math.max(1, high - low);
      for (let pixel = 0; pixel < pixels; pixel++) gray[pixel] = Math.max(0, Math.min(255, Math.round((gray[pixel] - low) * 255 / range)));
    }
    if (mode === 'adaptive-threshold') {
      const stride = canvas.width + 1;
      const integral = new Float64Array((canvas.width + 1) * (canvas.height + 1));
      for (let y = 1; y <= canvas.height; y++) {
        let row = 0;
        for (let x = 1; x <= canvas.width; x++) {
          row += gray[(y - 1) * canvas.width + x - 1];
          integral[y * stride + x] = integral[(y - 1) * stride + x] + row;
        }
      }
      const radius = 15;
      for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        const x0 = Math.max(0, x - radius); const y0 = Math.max(0, y - radius);
        const x1 = Math.min(canvas.width, x + radius + 1); const y1 = Math.min(canvas.height, y + radius + 1);
        const sum = integral[y1 * stride + x1] - integral[y0 * stride + x1] - integral[y1 * stride + x0] + integral[y0 * stride + x0];
        const mean = sum / ((x1 - x0) * (y1 - y0));
        gray[y * canvas.width + x] = gray[y * canvas.width + x] < mean - 8 ? 0 : 255;
      }
    }
    for (let pixel = 0; pixel < pixels; pixel++) {
      const i = pixel * 4;
      data[i] = gray[pixel]; data[i + 1] = gray[pixel]; data[i + 2] = gray[pixel];
    }
    context.putImageData(image, 0, 0);
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not preprocess this image in the browser.')), 'image/png'));
}

export async function analyzeInBrowser(file: File, onProgress?: (progress: ModelProgress) => void, preprocessing: PreprocessingMode = 'original'): Promise<Analysis & { allergens: ReturnType<typeof identifyAllergens>; browser_metrics?: OcrResult['metrics']; browser_runtime?: OcrResult['runtime']; browser_initialization?: InitializationSummary | null; memory_before_bytes?: number | null; memory_after_bytes?: number | null }> {
  const memoryBefore = getBrowserHeapBytes();
  const initializationStart = performance.now();
  const ocr = await getBrowserOcr(onProgress);
  const initialization = ocr.getInitializationSummary();
  const preprocessed = await preprocessInBrowser(file, preprocessing);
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
