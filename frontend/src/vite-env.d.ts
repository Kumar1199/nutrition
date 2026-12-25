/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_OCR_ENGINE?: 'browser' | 'server';
  readonly VITE_OCR_WEBGPU?: 'true' | 'false';
  readonly VITE_API_BASE_URL?: string;
}
