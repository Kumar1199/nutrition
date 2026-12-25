import type { Analysis } from '../types';
import type { ModelProgress } from './browserOcr';
const base = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/$/, '');
const browserMode = import.meta.env.VITE_OCR_ENGINE !== 'server';
let browserReady = false;
export async function analyze(file: File, onProgress?: (progress: ModelProgress) => void): Promise<Analysis> {
  if (browserMode) {
    const { analyzeInBrowser } = await import('./browserOcr');
    const result = await analyzeInBrowser(file, onProgress);
    browserReady = true;
    return result;
  }
  if (!base) throw new Error('The OCR API is not configured for this deployment.');
  const form = new FormData(); form.append('file', file);
  let response: Response;
  try { response = await fetch(`${base}/api/analyze`, { method: 'POST', body: form, signal: AbortSignal.timeout(180_000) }); }
  catch (error) { if (error instanceof DOMException && error.name === 'TimeoutError') throw new Error('OCR took too long to start or finish. The CPU service may be cold; retry once it reports ready.'); throw error; }
  if (!response.ok) { const detail = await response.json().catch(() => null); throw new Error(detail?.detail || `Analysis failed (${response.status})`); }
  return response.json() as Promise<Analysis>;
}
export async function health() {
  if (browserMode) return { configured:true, reachable:true, ready:browserReady };
  if (!base) return {ready:false, configured:false, reachable:false};
  try {
    const response = await fetch(`${base}/ready`, {signal:AbortSignal.timeout(8_000)});
    if (!response.ok) throw new Error('Readiness request failed.');
    return {...await response.json(), configured:true, reachable:true};
  } catch { return {ready:false, configured:true, reachable:false}; }
}
