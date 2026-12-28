import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ArrowDownToLine, ArrowLeft, ArrowRight, Check, ChevronRight, CircleHelp, FileImage, FlaskConical, Leaf, LoaderCircle, ScanLine, ShieldCheck, Trash2, Upload, X, BookOpen, Info, LockKeyhole, Plus } from 'lucide-react';
import type { Analysis, Field, FieldCorrection, FoodCategory, Product } from './types';
import { analyze } from './services/api';
import { deleteProduct, listProducts, saveProduct } from './services/store';
import { FOOD_CATEGORIES, getAssessmentReadiness, getFieldReadiness, getServingRows, NUTRITION_SOURCES } from './services/nutritionInterpretation';
import ResearchWorkspace from './ResearchWorkspace';
import { LanguageProvider, nutrientLabel, translatedWarning, useLanguage } from './i18n';
import './consumer.css';

type ConsumerPage = 'home' | 'scan' | 'results' | 'history' | 'how' | 'about' | 'privacy' | 'help';
type Progress = { kind: 'preparing' | 'initializing' | 'model'; cached?: boolean; model?: string; loaded?: number; total?: number };
type RetakeSnapshot = { analysis: Analysis; file: File | null; drafts: Record<string, string>; scanName: string; reviewConfirmed: boolean };
const roundMB = (bytes?: number) => ((bytes ?? 0) / 1048576).toFixed(1);
const formatNutrient = (nutrient: string) => nutrient.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const uniqueRecords = (products: Product[]) => [...new Map(products.map(product => [product.id, product])).values()];

function download(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function csvValue(value: unknown) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function exportScans(records: Product[]) {
  const header = ['scan_id', 'scan_name', 'created_at', 'consumer_category', 'printed_serving_size', 'servings_per_package', 'nutrient', 'ocr_value', 'corrected_value', 'ocr_unit', 'corrected_unit', 'ocr_basis', 'corrected_basis', 'ocr_source_text', 'ocr_confidence', 'review_required', 'original_ocr_text', 'ocr_bounding_boxes_json', 'preprocessing_json', 'ocr_passes_json', 'correction_history_json'];
  const rows: unknown[][] = [header];
  for (const record of records) {
    const allText = (record.ocrLines ?? []).map(line => line.text).join('\n');
    const provenance = [JSON.stringify(record.preprocessing ?? {}), JSON.stringify(record.ocrPasses ?? []), JSON.stringify(record.corrections ?? [])];
    const printedServing = record.servingSizeValue == null ? '' : `${record.servingSizeValue} ${record.servingSizeUnit ?? ''}`.trim();
    if (!record.fields.length) rows.push([record.id, record.name, record.createdAt, record.consumerCategory ?? '', printedServing, record.servingsPerPackage ?? '', '', '', '', '', '', '', '', '', '', '', allText, JSON.stringify(record.ocrLines ?? []), ...provenance]);
    for (const [index, field] of record.fields.entries()) {
      // A pass identifier is shared by every row in that OCR pass. Pair by row
      // index first; using pass_id alone incorrectly attached the first field's
      // value to every exported nutrient.
      const prediction = record.predictions?.[index] ?? (field.pass_id ? record.predictions?.find(item => item.pass_id === field.pass_id && item.nutrient === field.nutrient && item.basis === field.basis) : undefined);
      rows.push([record.id, record.name, record.createdAt, record.consumerCategory ?? '', printedServing, record.servingsPerPackage ?? '', field.nutrient, prediction?.value ?? '', field.value ?? '', prediction?.unit ?? '', field.unit, prediction?.basis ?? '', field.basis, prediction?.source_text ?? '', prediction?.confidence ?? '', field.review_required ?? false, allText, JSON.stringify(prediction?.source_boxes ?? []), ...provenance]);
    }
  }
  download('labellens-scans.csv', rows.map(row => row.map(csvValue).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}

function AppShell() {
  const { language } = useLanguage();
  const [researchMode, setResearchMode] = useState(false);
  useEffect(() => { document.documentElement.lang = researchMode ? 'en' : language; }, [language, researchMode]);
  return researchMode
    ? <ResearchWorkspace onExit={() => setResearchMode(false)} />
    : <ConsumerApp onResearch={() => setResearchMode(true)} />;
}

export default function App() {
  return <LanguageProvider><AppShell /></LanguageProvider>;
}

function ConsumerApp({ onResearch }: { onResearch: () => void }) {
  const { language, setLanguage, t } = useLanguage();
  const [page, setPage] = useState<ConsumerPage>('home');
  const [file, setFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [records, setRecords] = useState<Product[]>([]);
  const [scanName, setScanName] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState('');
  const [technicalError, setTechnicalError] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [browserWarning, setBrowserWarning] = useState(false);
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [retakeSnapshot, setRetakeSnapshot] = useState<RetakeSnapshot | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const recordsRevision = useRef(0);
  const analysisRun = useRef(0);
  const browserOcr = import.meta.env.VITE_OCR_ENGINE !== 'server';

  useEffect(() => {
    let current = true;
    const revision = recordsRevision.current;
    void listProducts().then(products => { if (current && revision === recordsRevision.current) setRecords(uniqueRecords(products).sort((a, b) => b.createdAt.localeCompare(a.createdAt))); }).catch(() => { if (current) setError(t('common.saveError')); });
    setBrowserWarning(browserOcr && (!('Worker' in window) || !('OffscreenCanvas' in window) || !('WebAssembly' in window)));
    return () => { current = false; };
  }, [browserOcr, t]);

  useEffect(() => {
    if (!file) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const consumerRecords = useMemo(() => records.filter(record => record.category === 'consumer-scan'), [records]);
  const invalidDrafts = useMemo(() => Object.entries(drafts).some(([key, value]) => key.endsWith(':value') && value.trim() !== '' && !Number.isFinite(Number(value))), [drafts]);
  const selectImage = (candidate?: File) => {
    setError(''); setTechnicalError('');
    if (!candidate) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(candidate.type) || candidate.size > 10 * 1024 * 1024) {
      setFile(null); setAnalysis(null); setError(t('scan.invalidImage')); return;
    }
    analysisRun.current += 1; setBusy(false); setProgress(null); setFile(candidate); setAnalysis(null); setDrafts({}); setReviewConfirmed(false); setScanName(candidate.name.replace(/\.[^.]+$/, ''));
    setPage('scan');
  };

  const runAnalysis = async () => {
    if (!file) { setError(t('scan.noImage')); return; }
    const runId = ++analysisRun.current;
    setBusy(true); setError(''); setTechnicalError(''); setProgress({ kind: 'preparing' }); setAnalysis(null); setReviewConfirmed(false); setCancelled(false);
    try {
      const result = await analyze(file, model => {
        if (runId !== analysisRun.current) return;
        if (model.model === 'initializing') { setProgress({ kind: 'initializing' }); return; }
        setProgress({ kind: 'model', cached: model.cached, model: model.model.includes('_det_') ? 'scan.modelDetector' : 'scan.modelRecognizer', loaded: model.loaded, total: model.total });
      });
      if (runId !== analysisRun.current) return;
      setAnalysis({ ...result, predictions: (result.predictions ?? result.fields).map(field => ({ ...field })), corrections: [] });
      setRetakeSnapshot(null); setPage('results'); setDrafts({});
    } catch (cause) {
      if (runId !== analysisRun.current) return;
      setError(t('scan.ocrError'));
      setTechnicalError(cause instanceof Error ? cause.message : String(cause));
    } finally { if (runId === analysisRun.current) { setBusy(false); setProgress(null); } }
  };

  const setFieldValue = (index: number, key: 'nutrient' | 'value' | 'unit' | 'basis', value: string) => {
    setDrafts(previous => ({ ...previous, [`${index}:${key}`]: value }));
  };

  const setFoodCategory = (category: FoodCategory | undefined) => {
    setAnalysis(previous => previous ? { ...previous, consumer_category: category } : previous);
  };

  const commitFieldValue = (index: number, key: 'nutrient' | 'value' | 'unit' | 'basis') => {
    if (!analysis) return;
    const draftKey = `${index}:${key}`;
    if (!(draftKey in drafts)) return;
    const field = analysis.fields[index];
    if (!field) return;
    const raw = drafts[draftKey];
    const value = key === 'value' ? (raw.trim() === '' ? null : Number(raw)) : raw;
    if (key === 'value' && value !== null && !Number.isFinite(value)) return;
    const before = { nutrient: field.nutrient, value: field.value, unit: field.unit, basis: field.basis };
    const after = { ...before, [key]: value } as FieldCorrection['after'];
    const changed = before.nutrient !== after.nutrient || before.value !== after.value || before.unit !== after.unit || before.basis !== after.basis;
    if (changed) {
      const removeReasons = key === 'value' ? ['low_ocr_confidence', 'unusual_decimal_length', 'ocr_pass_disagreement', 'possible_nutrient_label_misread', 'value_missing']
        : key === 'unit' ? ['missing_unit', 'possible_unit_glyph_confusion']
          : key === 'basis' ? ['basis_not_detected', 'ambiguous_column_assignment'] : [];
      const reviewReasons = [...(field.review_reasons ?? []).filter(reason => !removeReasons.includes(reason))];
      if (key === 'value' && value === null) reviewReasons.push('value_missing');
      if (key === 'unit' && typeof value === 'string' && !value.trim()) reviewReasons.push('missing_unit');
      if (key === 'basis' && value === 'not_detected') reviewReasons.push('basis_not_detected');
      setAnalysis(previous => previous ? ({
        ...previous,
        fields: previous.fields.map((item, fieldIndex) => fieldIndex === index ? {
          ...item,
          [key]: value,
          status: 'user_corrected',
          review_reasons: reviewReasons,
          review_required: reviewReasons.length > 0,
        } as Field : item),
        corrections: [...(previous.corrections ?? []), { field_index: index, nutrient: before.nutrient, changed_at: new Date().toISOString(), before, after }],
      }) : previous);
      setReviewConfirmed(false);
    }
    setDrafts(previous => { const next = { ...previous }; delete next[draftKey]; return next; });
  };

  const saveCurrentScan = async () => {
    if (!analysis || invalidDrafts || !reviewConfirmed) return;
    const product: Product = {
      id: crypto.randomUUID(),
      name: scanName.trim() || file?.name.replace(/\.[^.]+$/, '') || t('history.untitled'),
      category: 'consumer-scan',
      createdAt: new Date().toISOString(),
      basis: analysis.fields[0]?.basis ?? 'not_detected',
      fields: analysis.fields.map(field => ({ ...field })),
      predictions: (analysis.predictions ?? analysis.fields).map(field => ({ ...field })),
      consumerCategory: analysis.consumer_category,
      imageName: analysis.image_name,
      processingMs: analysis.processing_ms,
      servingSizeValue: analysis.metadata?.serving_size_value ?? undefined,
      servingSizeUnit: analysis.metadata?.serving_size_unit ?? undefined,
      servingsPerPackage: analysis.metadata?.servings_per_package ?? undefined,
      ocrLines: analysis.lines.map(line => ({ ...line, box: line.box.map(point => [...point]) })),
      warnings: [...analysis.warnings],
      allergens: analysis.allergens,
      ocrPasses: analysis.ocr_passes?.map(pass => ({ ...pass, lines: pass.lines.map(line => ({ ...line, box: line.box.map(point => [...point]) })), fields: pass.fields.map(field => ({ ...field })) })),
      corrections: analysis.corrections?.map(correction => ({ ...correction })),
      preprocessing: analysis.preprocessing ? { ...analysis.preprocessing, crops: analysis.preprocessing.crops?.map(crop => ({ ...crop })) } : undefined,
      reviewedByUser: reviewConfirmed,
    };
    try {
      await saveProduct(product);
      recordsRevision.current += 1;
      setRecords(uniqueRecords(await listProducts()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      setPage('history'); setAnalysis(null); setFile(null); setDrafts({});
      setRetakeSnapshot(null);
    } catch { setError(t('common.saveError')); }
  };

  const openRecord = (product: Product) => {
    setAnalysis({
      lines: product.ocrLines ?? [], fields: product.fields.map(field => ({ ...field })),
      predictions: (product.predictions ?? product.fields).map(field => ({ ...field })),
      consumer_category: product.consumerCategory,
      warnings: product.warnings ?? [], processing_ms: product.processingMs ?? 0,
      image_name: product.imageName ?? '',
      metadata: { serving_size_value: product.servingSizeValue ?? null, serving_size_unit: product.servingSizeUnit ?? null, servings_per_package: product.servingsPerPackage ?? null },
      allergens: product.allergens,
      ocr_passes: product.ocrPasses?.map(pass => ({ ...pass, lines: pass.lines.map(line => ({ ...line, box: line.box.map(point => [...point]) })), fields: pass.fields.map(field => ({ ...field })) })),
      corrections: product.corrections?.map(correction => ({ ...correction })),
      preprocessing: product.preprocessing ? { ...product.preprocessing, crops: product.preprocessing.crops?.map(crop => ({ ...crop })) } : undefined,
    });
    setScanName(product.name); setFile(null); setDrafts({}); setReviewConfirmed(product.reviewedByUser ?? false); setError(''); setPage('results');
  };

  const addManualValue = () => {
    if (!analysis) return;
    const field: Field = { nutrient: 'unknown', value: null, unit: '', basis: 'not_detected', source_text: '', confidence: 0, status: 'user_corrected', review_required: true, review_reasons: ['value_missing'], manual_entry: true, pass_id: 'manual-entry', source_boxes: [] };
    setAnalysis(previous => previous ? { ...previous, fields: [...previous.fields, field] } : previous);
    setReviewConfirmed(false); setError('');
  };

  const beginRetake = () => {
    if (analysis) setRetakeSnapshot({ analysis, file, drafts: { ...drafts }, scanName, reviewConfirmed });
    setPage('scan'); setError('');
  };

  const restoreRetake = () => {
    if (!retakeSnapshot) return;
    setAnalysis(retakeSnapshot.analysis); setFile(retakeSnapshot.file); setDrafts(retakeSnapshot.drafts);
    setScanName(retakeSnapshot.scanName); setReviewConfirmed(retakeSnapshot.reviewConfirmed);
    setRetakeSnapshot(null); setError(''); setPage('results');
  };

  const clearAllScans = async () => {
    if (!consumerRecords.length || !window.confirm(t('history.confirmClear', { count: consumerRecords.length }))) return;
    try {
      for (const record of consumerRecords) await deleteProduct(record.id);
      recordsRevision.current += 1;
      setRecords(uniqueRecords(await listProducts()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      setError('');
    } catch { setError(t('common.deleteError')); }
  };

  const cancelAnalysis = () => {
    analysisRun.current += 1;
    setBusy(false); setProgress(null); setAnalysis(null); setCancelled(true); setError(''); setPage('scan');
  };

  const removeRecord = async (product: Product) => {
    if (!window.confirm(t('history.confirmDelete'))) return;
    try {
      await deleteProduct(product.id);
      recordsRevision.current += 1;
      setRecords(uniqueRecords(await listProducts()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    }
    catch { setError(t('common.deleteError')); }
  };

  const progressText = progress?.kind === 'preparing' ? t('scan.preparing')
    : progress?.kind === 'initializing' ? t('scan.initializing')
      : progress?.kind === 'model' ? t(progress.cached ? 'scan.cached' : 'scan.downloading', {
        model: t((progress.model ?? 'scan.modelDetector') as 'scan.modelDetector' | 'scan.modelRecognizer'),
        loaded: roundMB(progress.loaded), total: roundMB(progress.total),
      }) : '';

  const navItems: Array<{ page: ConsumerPage; label: string; icon: typeof Leaf }> = [
    { page: 'home', label: t('nav.home'), icon: Leaf },
    { page: 'scan', label: t('nav.scan'), icon: ScanLine },
    { page: 'history', label: t('nav.history'), icon: FileImage },
  ];

  return <div className={`consumer-app ${language === 'hi' ? 'consumer-hindi' : ''}`}>
    <a className="consumer-skip-link" href="#main-content">{t('common.skip')}</a>
    <input ref={uploadInput} className="consumer-visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { selectImage(event.target.files?.[0]); event.currentTarget.value = ''; }} />
    <input ref={cameraInput} className="consumer-visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={event => { selectImage(event.target.files?.[0]); event.currentTarget.value = ''; }} />
    <header className="consumer-header">
      <a className="consumer-brand" href="#home" onClick={event => { event.preventDefault(); setPage('home'); }} aria-label={`${t('brand.name')} ${t('nav.home')}`}>
        <span className="consumer-logo"><Leaf size={20} strokeWidth={2.3} /></span>
        <span className="consumer-brand-text"><strong>LabelLens</strong><small>{t('brand.caption')}</small></span>
      </a>
      <nav className="consumer-nav" aria-label={t('brand.name')}>
        {navItems.map(item => <button key={item.page} className={page === item.page || (page === 'results' && item.page === 'scan') ? 'is-active' : ''} onClick={() => { setPage(item.page); setError(''); }}>
          <item.icon size={17} aria-hidden="true" /><span>{item.label}</span>
        </button>)}
      </nav>
      <div className="consumer-header-actions">
        <div className="consumer-language" role="group" aria-label={t('common.language')}>
          <button aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>EN</button>
          <button aria-pressed={language === 'hi'} onClick={() => setLanguage('hi')}>हिन्दी</button>
        </div>
        <span className="consumer-local"><ShieldCheck size={15} /> <span>{t('brand.local')}</span></span>
      </div>
    </header>

    <main id="main-content" className="consumer-main">
      {error && <div className="consumer-alert" role="alert"><CircleHelp size={18} /><span>{error}{technicalError && <details><summary>{t('scan.errorDetail')}</summary><code>{technicalError}</code></details>}</span><button aria-label={t('common.dismiss')} onClick={() => { setError(''); setTechnicalError(''); }}><X size={17} /></button></div>}
      {browserWarning && <div className="consumer-alert consumer-alert-warning" role="status"><CircleHelp size={18} /><span>{t('scan.browserWarning')}</span></div>}

      {page === 'home' && <HomePage onScan={() => setPage('scan')} onUpload={() => { setPage('scan'); uploadInput.current?.click(); }} onCamera={() => { setPage('scan'); cameraInput.current?.click(); }} />}
      {page === 'scan' && <ScanPage file={file} previewUrl={previewUrl} busy={busy} progress={progressText} error={error} wasCancelled={cancelled} hasPreviousScan={Boolean(retakeSnapshot)} onRestoreRetake={restoreRetake} uploadRef={uploadInput} cameraRef={cameraInput} onCancel={cancelAnalysis} onRemove={() => { analysisRun.current += 1; setBusy(false); setProgress(null); setFile(null); setAnalysis(null); setError(''); setDrafts({}); setReviewConfirmed(false); }} onRun={() => void runAnalysis()} onBack={() => setPage('home')} />}
      {page === 'results' && analysis && <ResultsPage analysis={analysis} scanName={scanName} drafts={drafts} savingDisabled={invalidDrafts || !reviewConfirmed} reviewConfirmed={reviewConfirmed} onReviewChange={setReviewConfirmed} onAddMissing={addManualValue} onNameChange={setScanName} onFieldChange={setFieldValue} onFieldCommit={commitFieldValue} onCategoryChange={setFoodCategory} onSave={() => void saveCurrentScan()} onBack={() => setPage('scan')} onRetake={beginRetake} />}
      {page === 'results' && !analysis && <ScanPage file={file} previewUrl={previewUrl} busy={busy} progress={progressText} error={error} wasCancelled={cancelled} uploadRef={uploadInput} cameraRef={cameraInput} onCancel={cancelAnalysis} onRemove={() => setFile(null)} onRun={() => void runAnalysis()} onBack={() => setPage('home')} />}
      {page === 'history' && <HistoryPage records={consumerRecords} onOpen={openRecord} onDelete={product => void removeRecord(product)} onClearAll={() => void clearAllScans()} onStart={() => setPage('scan')} />}
      {['how', 'about', 'privacy', 'help'].includes(page) && <InfoPage page={page as 'how' | 'about' | 'privacy' | 'help'} onResearch={onResearch} onScan={() => setPage('scan')} />}
    </main>

    <footer className="consumer-footer">
      <p>{t('common.prototypeNotice')}</p>
      <div className="consumer-footer-links">{(['how', 'about', 'privacy', 'help'] as const).map((key, index) => { const Icon = [BookOpen, Info, LockKeyhole, CircleHelp][index]; return <button key={key} onClick={() => setPage(key)}><Icon size={15} />{t(`nav.${key}`)}</button>; })}</div>
    </footer>

    <nav className="consumer-mobile-nav" aria-label={t('brand.name')}>
      {navItems.map(item => <button key={item.page} className={page === item.page || (page === 'results' && item.page === 'scan') ? 'is-active' : ''} onClick={() => { setPage(item.page); setError(''); }}><item.icon size={19} /><span>{item.label}</span></button>)}
    </nav>
  </div>;
}

function HomePage({ onScan, onUpload, onCamera }: { onScan: () => void; onUpload: () => void; onCamera: () => void }) {
  const { t } = useLanguage();
  const steps = [
    { title: t('home.stepOne'), body: t('home.stepOneBody'), icon: Upload },
    { title: t('home.stepTwo'), body: t('home.stepTwoBody'), icon: Check },
    { title: t('home.stepThree'), body: t('home.stepThreeBody'), icon: ShieldCheck },
  ];
  return <>
    <section className="consumer-hero">
      <div className="consumer-hero-copy">
        <span className="consumer-eyebrow"><span />{t('home.eyebrow')}</span>
        <h1>{t('home.title')}</h1>
        <p>{t('home.subtitle')}</p>
        <div className="consumer-hero-actions">
          <button className="consumer-button consumer-button-primary" onClick={onScan}><ScanLine size={18} />{t('home.scan')}<ArrowRight size={17} /></button>
          <button className="consumer-button consumer-button-quiet" onClick={onUpload}><Upload size={17} />{t('home.upload')}</button>
          <button className="consumer-button consumer-button-quiet" onClick={onCamera}><span className="consumer-camera-icon" />{t('home.camera')}</button>
        </div>
      </div>
      <div className="consumer-hero-art" aria-hidden="true">
        <div className="consumer-art-ring ring-one" /><div className="consumer-art-ring ring-two" />
        <div className="consumer-art-label"><div className="consumer-art-brand"><Leaf size={15} /> LabelLens</div><div className="consumer-art-title" /><div className="consumer-art-lines"><i /><i /><i /><i /><i /></div><div className="consumer-art-scan"><ScanLine size={19} /></div></div>
        <span className="consumer-art-leaf leaf-a"><Leaf /></span><span className="consumer-art-leaf leaf-b"><Leaf /></span>
      </div>
    </section>

    <div className="consumer-disclaimer"><ShieldCheck size={18} /><p>{t('home.disclaimer')}</p></div>

    <section className="consumer-how">
      <div className="consumer-section-heading"><span>01 — 03</span><h2>{t('home.howTitle')}</h2></div>
      <div className="consumer-steps">{steps.map((step, index) => <article className="consumer-step" key={step.title}><div className="consumer-step-number">0{index + 1}<step.icon size={19} /></div><h3>{step.title}</h3><p>{step.body}</p></article>)}</div>
    </section>
    <p className="consumer-privacy-copy">{t('home.privacy')}</p>
  </>;
}

function ScanPage({ file, previewUrl, busy, progress, error, wasCancelled, hasPreviousScan = false, onRestoreRetake, uploadRef, cameraRef, onRemove, onRun, onCancel, onBack }: {
  file: File | null; previewUrl: string | null; busy: boolean; progress: string; error: string; wasCancelled: boolean;
  hasPreviousScan?: boolean; onRestoreRetake?: () => void;
  uploadRef: RefObject<HTMLInputElement | null>; cameraRef: RefObject<HTMLInputElement | null>;
  onRemove: () => void; onRun: () => void; onCancel: () => void; onBack: () => void;
}) {
  const { t } = useLanguage();
  return <section className="consumer-page consumer-scan-page">
    <button className="consumer-back-link" onClick={onBack}><ArrowLeft size={16} />{t('nav.home')}</button>
    <div className="consumer-page-heading"><span className="consumer-eyebrow"><span />{t('nav.scan')}</span><h1>{t('scan.title')}</h1><p>{t('scan.subtitle')}</p></div>
    <div className="consumer-scan-layout">
      <section className="consumer-upload-panel">
        <div className="consumer-upload-symbol"><Upload size={22} /></div>
        <h2>{file ? t('scan.preview') : t('scan.subtitle')}</h2>
        <p className="consumer-upload-formats">{t('scan.formats')}</p>
        {file && previewUrl ? <div className="consumer-image-preview"><img src={previewUrl} alt={t('scan.preview')} /><div className="consumer-image-details"><strong title={file.name}>{file.name}</strong><span>{(file.size / 1048576).toFixed(2)} MB</span></div><button className="consumer-icon-button" aria-label={t('scan.remove')} onClick={onRemove}><X size={18} /></button></div>
          : <div className="consumer-upload-empty"><FileImage size={26} /><span>{t('scan.formats')}</span></div>}
        <div className="consumer-upload-actions"><button className="consumer-button consumer-button-outline" onClick={() => uploadRef.current?.click()}><Upload size={17} />{file ? t('scan.replace') : t('scan.upload')}</button><button className="consumer-button consumer-button-outline" onClick={() => cameraRef.current?.click()}><span className="consumer-camera-icon" />{t('scan.camera')}</button>{file && <button className="consumer-button consumer-button-text" onClick={onRemove}><X size={16} />{t('scan.remove')}</button>}</div>
        <div className="consumer-local-note"><ShieldCheck size={17} /><span>{t('scan.privacy')}</span></div>
      </section>
      <aside className="consumer-scan-side"><div className="consumer-side-step"><span>01</span><div><strong>{t('scan.upload')}</strong><p>{t('scan.formats')}</p></div></div><div className="consumer-side-step"><span>02</span><div><strong>{t('scan.start')}</strong><p>{t('scan.notReady')}</p></div></div><div className="consumer-side-rule" /><p>{t('scan.resultReview')}</p></aside>
    </div>
    <div className="consumer-scan-submit"><button className="consumer-button consumer-button-primary" disabled={!file || busy} onClick={onRun}>{busy ? <><LoaderCircle className="consumer-spin" size={17} />{t('scan.processing')}</> : <><ScanLine size={18} />{error ? t('scan.retry') : t('scan.start')}<ArrowRight size={17} /></>}</button></div>
    {hasPreviousScan && <button className="consumer-button consumer-button-quiet consumer-restore-scan" onClick={onRestoreRetake}>{t('results.keepCurrent')}</button>}
    {busy && <div className="consumer-progress" role="status" aria-live="polite"><div className="consumer-progress-track"><span /></div><p>{progress}</p><p>{t('scan.cancelNote')}</p><button className="consumer-button consumer-button-text" onClick={onCancel}><X size={16} />{t('scan.cancel')}</button></div>}
    {wasCancelled && <p className="consumer-muted" role="status">{t('scan.cancelled')}</p>}
  </section>;
}

function ResultsPage({ analysis, scanName, drafts, savingDisabled, reviewConfirmed, onReviewChange, onAddMissing, onNameChange, onFieldChange, onFieldCommit, onCategoryChange, onSave, onBack, onRetake }: {
  analysis: Analysis; scanName: string; drafts: Record<string, string>; savingDisabled: boolean; reviewConfirmed: boolean;
  onReviewChange: (checked: boolean) => void; onAddMissing: () => void;
  onNameChange: (value: string) => void; onFieldChange: (index: number, key: 'nutrient' | 'value' | 'unit' | 'basis', value: string) => void;
  onFieldCommit: (index: number, key: 'nutrient' | 'value' | 'unit' | 'basis') => void;
  onCategoryChange: (category: FoodCategory | undefined) => void;
  onSave: () => void; onBack: () => void; onRetake: () => void;
}) {
  const { language, t } = useLanguage();
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const nutrients = ['energy','total_fat','saturated_fat','trans_fat','total_carbohydrates','total_sugars','added_sugars','protein','dietary_fibre','sodium','salt','cholesterol'];
  const draft = (index: number, key: string, fallback: string) => drafts[`${index}:${key}`] ?? fallback;
  const finishEditing = (index: number) => {
    (['nutrient', 'value', 'unit', 'basis'] as const).forEach(key => onFieldCommit(index, key));
    setEditingIndex(null);
  };
  const commitOnEnter = (event: KeyboardEvent<HTMLInputElement>, index: number, key: 'value' | 'unit' | 'basis' | 'nutrient') => {
    if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
    if (event.key === 'Escape') { setEditingIndex(null); }
    if (event.key === 'Tab') onFieldCommit(index, key);
  };
  return <section className="consumer-page consumer-results-page">
    <button className="consumer-back-link" onClick={onBack}><ArrowLeft size={16} />{t('results.backToScan')}</button>
    <div className="consumer-page-heading"><span className="consumer-eyebrow"><span />{t('results.title')}</span><h1>{t('results.title')}</h1><p>{t('scan.resultReview')}</p><button className="consumer-button consumer-button-quiet consumer-retake-button" onClick={onRetake}><ScanLine size={16} />{t('results.retake')}</button></div>
    <div className="consumer-results-layout">
      <div className="consumer-results-main">
        <section className="consumer-report-panel">
          <div className="consumer-report-heading"><div><span className="consumer-report-icon"><Check size={17} /></span><div><h2>{t('results.title')}</h2><p>{t('results.processingTime', { seconds: (analysis.processing_ms / 1000).toFixed(1) })}</p></div></div><span className="consumer-review-pill">{t('results.review')}</span></div>
          {analysis.fields.length ? <div className="consumer-nutrition-table" role="table" aria-label={t('results.title')}>
            <div className="consumer-nutrition-header" role="row"><span role="columnheader">{t('results.nutrient')}</span><span role="columnheader">{t('results.value')}</span><span role="columnheader">{t('results.basis')}</span><span role="columnheader">{t('results.review')}</span></div>
            {analysis.fields.map((field, index) => {
              const uncertain = Boolean(field.review_required || field.value == null || !field.unit || field.basis === 'not_detected');
              const isEditing = editingIndex === index;
              const label = nutrientLabel(field.nutrient, language, formatNutrient(field.nutrient));
              const prediction = analysis.predictions?.[index] ?? (field.pass_id ? analysis.predictions?.find(item => item.pass_id === field.pass_id && item.nutrient === field.nutrient && item.basis === field.basis) : undefined);
              const valueText = field.value == null ? t('results.missing') : `${field.value}${field.unit ? ` ${field.unit}` : ''}`;
              return <div className={`consumer-nutrition-row ${uncertain ? 'row-needs-review' : ''}`} role="row" key={`${field.nutrient}-${field.basis}-${index}`}>
                <div className="consumer-nutrient-cell" role="cell">
                  {isEditing && field.manual_entry ? <select autoFocus aria-label={t('results.chooseNutrient')} value={draft(index, 'nutrient', field.nutrient)} onChange={event => onFieldChange(index, 'nutrient', event.target.value)} onBlur={() => onFieldCommit(index, 'nutrient')}>
                    <option value="unknown">{t('results.chooseNutrient')}</option>{nutrients.map(nutrient => <option key={nutrient} value={nutrient}>{nutrientLabel(nutrient, language, formatNutrient(nutrient))}</option>)}
                  </select> : <strong>{label}</strong>}
                  <small>{field.manual_entry ? t('results.manualEntry') : prediction ? t('results.originalPrediction', { value: prediction.value ?? t('results.missing'), unit: prediction.unit, confidence: Math.round(prediction.confidence * 100) }) : ''}</small>
                </div>
                <div className={`consumer-value-cell ${uncertain ? 'value-needs-review' : ''}`} role="cell">
                  {isEditing ? <div className="consumer-value-editor">
                    <label><span className="consumer-visually-hidden">{label} {t('results.value')}</span><input autoFocus={!field.manual_entry} aria-label={`${label} ${t('results.value')}`} inputMode="decimal" type="number" step="any" value={draft(index, 'value', field.value == null ? '' : String(field.value))} onChange={event => onFieldChange(index, 'value', event.target.value)} onBlur={() => onFieldCommit(index, 'value')} onKeyDown={event => commitOnEnter(event, index, 'value')} /></label>
                    <label><span className="consumer-visually-hidden">{label} {t('results.unit')}</span><input aria-label={`${label} ${t('results.unit')}`} value={draft(index, 'unit', field.unit)} onChange={event => onFieldChange(index, 'unit', event.target.value)} onBlur={() => onFieldCommit(index, 'unit')} onKeyDown={event => commitOnEnter(event, index, 'unit')} placeholder={t('results.unit')} /></label>
                  </div> : <button type="button" className={`consumer-value-read ${uncertain ? 'needs-review' : ''}`} aria-label={`${label}: ${valueText}. ${t('results.tapToEdit')}`} onClick={() => setEditingIndex(index)}>{valueText}<span aria-hidden="true">?</span></button>}
                  {field.alternative_predictions?.map((candidate, candidateIndex) => <p className="consumer-alternative-reading" key={`${candidate.pass_id}-${candidateIndex}`}>{t('results.alternativeReading')}: {candidate.value == null ? t('results.missing') : `${candidate.value} ${candidate.unit}`} ? {candidate.source_text}</p>)}
                </div>
                <div className="consumer-basis-cell" role="cell">{isEditing ? <select aria-label={`${label} ${t('results.basis')}`} value={draft(index, 'basis', field.basis)} onChange={event => onFieldChange(index, 'basis', event.target.value)} onBlur={() => onFieldCommit(index, 'basis')}><option value="per_100_g">{t('results.per100g')}</option><option value="per_100_ml">{t('results.per100ml')}</option><option value="per_serving">{t('results.perServing')}</option><option value="per_package">{t('results.perPackage')}</option><option value="rda_percent">RDA %</option><option value="not_detected">{t('results.unknownBasis')}</option></select> : <span>{field.basis === 'per_100_g' ? t('results.per100g') : field.basis === 'per_100_ml' ? t('results.per100ml') : field.basis === 'per_serving' ? t('results.perServing') : field.basis === 'per_package' ? t('results.perPackage') : field.basis === 'rda_percent' ? 'RDA %' : t('results.unknownBasis')}</span>}</div>
                <div className="consumer-row-status" role="cell"><span className={`consumer-field-state ${uncertain ? 'needs-review' : field.status === 'user_corrected' ? 'is-edited' : ''}`}>{field.manual_entry && field.value == null ? t('results.missing') : uncertain ? t('results.review') : field.status === 'user_corrected' ? t('results.corrected') : t('results.ocr')}</span>{isEditing ? <button type="button" className="consumer-edit-toggle" onClick={() => finishEditing(index)}>{t('results.done')}</button> : <button type="button" className="consumer-edit-toggle" aria-label={`${label} ${t('results.tapToEdit')}`} onClick={() => setEditingIndex(index)}>{t('results.edit')}</button>}</div>
              </div>;
            })}
          </div> : <div className="consumer-no-nutrients"><CircleHelp size={20} /><p>{t('results.noValues')}</p><strong>{t('results.noValuesZero')}</strong></div>}
          <p className="consumer-basis-footnote">{t('results.noValuesZero')}</p>
          <button className="consumer-button consumer-button-outline consumer-add-row" onClick={() => { setEditingIndex(analysis.fields.length); onAddMissing(); }}><Plus size={16} />{t('results.addRow')}</button>
          {analysis.warnings.length > 0 && <div className="consumer-warnings">{analysis.warnings.map((warning, index) => <p key={`${warning}-${index}`}><CircleHelp size={16} />{translatedWarning(warning, language)}</p>)}</div>}
          {savingDisabled && <p className="consumer-validation" role="alert">{t('common.invalidNumber')}</p>}
        </section>
        <NutritionInterpretation analysis={analysis} valuesReviewed={reviewConfirmed} onCategoryChange={onCategoryChange} />
          {analysis.allergens && <div className="consumer-allergen-note"><ShieldCheck size={17} /><p>{t('results.allergenWarning')} {(() => { const terms = [...analysis.allergens.contains, ...analysis.allergens.may_contain, ...analysis.allergens.potential_from_ingredients].join(', '); return terms ? t('results.allergenFound', { terms }) : t('results.allergenNone'); })()}</p></div>}
      </div>
      <aside className="consumer-evidence-panel">
        <div className="consumer-evidence-top"><FileImage size={18} /><div><h2>{t('results.original')}</h2><span>{analysis.lines.length} {t('results.detected')}</span></div></div>
        {analysis.lines.length ? <div className="consumer-evidence-list">{analysis.lines.map((line, index) => <div className="consumer-evidence-line" key={`${index}-${line.text}`}><p>{line.text}</p><small>{Math.round(line.confidence * 100)}%</small></div>)}</div> : <p className="consumer-no-evidence">{t('results.noValue')}</p>}
        <details className="consumer-ocr-raw"><summary>{t('results.original')}</summary><pre>{analysis.lines.map(line => line.text).join('\n')}</pre></details>
        {analysis.ocr_passes && analysis.ocr_passes.length > 0 && <details className="consumer-ocr-raw"><summary>{t('results.passDetails')}</summary>{analysis.ocr_passes.map(pass => <div key={pass.id}><strong>{pass.preprocessing}</strong><p>{pass.lines.length} {t('results.detected')} ? {(pass.processing_ms / 1000).toFixed(1)} s</p></div>)}<p>{t('results.auditSaved')}</p></details>}
        <div className="consumer-save-form"><label className="consumer-review-confirm"><input type="checkbox" checked={reviewConfirmed} onChange={event => onReviewChange(event.target.checked)} />{t('results.confirmReview')}</label><p>{t('results.reviewBeforeSave')}</p><label htmlFor="scan-name">{t('results.name')}</label><input id="scan-name" value={scanName} placeholder={t('results.namePlaceholder')} onChange={event => onNameChange(event.target.value)} /><button className="consumer-button consumer-button-primary" disabled={savingDisabled} onClick={onSave}><Check size={17} />{t('results.save')}</button></div>
      </aside>
    </div>
  </section>;
}

function NutritionInterpretation({ analysis, valuesReviewed, onCategoryChange }: {
  analysis: Analysis; valuesReviewed: boolean; onCategoryChange: (category: FoodCategory | undefined) => void;
}) {
  const { language, t } = useLanguage();
  const key = (name: string) => name as Parameters<typeof t>[0];
  const statusFor = (field: Field) => {
    const readiness = getFieldReadiness(field, valuesReviewed);
    if (readiness === 'missing_value') return t('report.status.missing');
    if (readiness === 'missing_unit') return t('report.status.unitMissing');
    if (readiness === 'missing_basis') return t('report.status.basisMissing');
    if (readiness === 'verified' && field.review_required) return t('report.status.originallyUncertain');
    if (readiness === 'verified') return t('report.status.verified');
    return t('report.status.provisional');
  };
  const valueFor = (field: Field) => {
    if (field.value === null) return t('report.status.missing');
    return `${field.value}${field.unit ? ` ${field.unit}` : ` · ${t('report.status.unitMissing')}`}`;
  };
  const basisFor = (basis: string) => basis === 'per_100_g' ? t('results.per100g')
    : basis === 'per_100_ml' ? t('results.per100ml')
      : basis === 'per_serving' ? t('results.perServing')
        : basis === 'per_package' ? t('results.perPackage')
          : basis === 'rda_percent' ? 'RDA %' : t('results.unknownBasis');
  const servings = getServingRows(analysis.fields);
  const assessment = getAssessmentReadiness(analysis.fields, valuesReviewed);
  const nutrients = [...new Set(analysis.fields.map(field => field.nutrient))];
  const attention = ['total_sugars', 'saturated_fat', 'trans_fat', 'sodium'] as const;
  const categories = FOOD_CATEGORIES;
  const sources = Object.values(NUTRITION_SOURCES);
  const servingEvidence = analysis.lines.filter(line => /serv(?:ing|e)|serving\s+size|\bsize\s*:/i.test(line.text));
  const packageCountEvidence = analysis.lines.filter(line => /servings?\s+per\s+package/i.test(line.text));
  const evidenceText = (lines: typeof analysis.lines) => lines.length
    ? `${lines.map(line => line.text).join(' · ')} (${Math.round(Math.min(...lines.map(line => line.confidence)) * 100)}%)`
    : t('report.metadataNoEvidence');
  const fieldDetails = (fields: Field[]) => fields.length ? fields.map((field, index) => <span className="consumer-report-field-detail" key={`${field.nutrient}-${field.basis}-${index}`}>
    {valueFor(field)} · {basisFor(field.basis)} · {statusFor(field)}
  </span>) : <span className="consumer-report-unavailable">{t('report.notListed')}</span>;

  return <section className="consumer-insights" aria-labelledby="nutrition-interpretation-title">
    <div className="consumer-insights-head"><div><span className="consumer-eyebrow">{t('report.eyebrow')}</span><h2 id="nutrition-interpretation-title">{t('report.title')}</h2></div>
      <p>{t('report.educationOnly')}</p></div>
    <div className={`consumer-report-review ${valuesReviewed ? 'is-reviewed' : 'needs-review'}`} role="status">
      <p>{valuesReviewed ? t('report.reviewed') : t('report.reviewPending')}</p>
    </div>

    <section className="consumer-report-subsection" aria-labelledby="report-overview-title">
      <h3 id="report-overview-title">{t('report.overview')}</h3>
      {analysis.fields.length ? <div className="consumer-report-overview-list">{analysis.fields.map((field, index) => {
        const prediction = analysis.predictions?.[index];
        const status = statusFor(field);
        return <article className="consumer-report-overview-item" key={`${field.nutrient}-${field.basis}-${index}`}>
          <div><strong>{nutrientLabel(field.nutrient, language, formatNutrient(field.nutrient))}</strong><span className={`consumer-report-status ${field.value === null || !field.unit || field.basis === 'not_detected' || (!valuesReviewed && field.review_required) ? 'needs-review' : ''}`}>{status}</span></div>
          <p>{valueFor(field)} · {basisFor(field.basis)}</p>
          {field.review_required && <small>{t('report.status.originallyUncertain')}{prediction ? ` · ${prediction.source_text} (${Math.round(prediction.confidence * 100)}%)` : field.source_text ? ` · ${field.source_text} (${Math.round(field.confidence * 100)}%)` : ''}</small>}
        </article>;
      })}</div> : <p className="consumer-report-unavailable">{t('results.noValues')} {t('results.noValuesZero')}</p>}
    </section>

    <section className="consumer-report-subsection" aria-labelledby="report-meaning-title">
      <h3 id="report-meaning-title">{t('report.nutrientMeaning')}</h3>
      {nutrients.length ? <div className="consumer-report-explainer-grid">{nutrients.map(nutrient => {
        const nutrientKey = `report.nutrient.${nutrient}`;
        const nutrientFields = analysis.fields.filter(field => field.nutrient === nutrient);
        return <article className="consumer-report-explainer" key={nutrient}>
          <h4>{nutrientLabel(nutrient, language, formatNutrient(nutrient))}</h4>
          <p>{t(key(nutrientKey))}</p>
          <div>{fieldDetails(nutrientFields)}</div>
        </article>;
      })}</div> : <p className="consumer-report-unavailable">{t('results.noValues')}</p>}
    </section>

    <section className="consumer-report-subsection" aria-labelledby="report-attention-title">
      <h3 id="report-attention-title">{t('report.attention')}</h3>
      <div className="consumer-report-attention-grid">{attention.map(nutrient => {
        const nutrientFields = analysis.fields.filter(field => field.nutrient === nutrient);
        return <article className="consumer-report-attention" key={nutrient}>
          <h4>{nutrientLabel(nutrient, language, formatNutrient(nutrient))}</h4>
          <p>{t(key(`report.attention.${nutrient === 'total_sugars' ? 'sugars' : nutrient}`))}</p>
          <div>{fieldDetails(nutrientFields)}</div>
        </article>;
      })}</div>
    </section>

    <section className="consumer-report-subsection" aria-labelledby="report-serving-title">
      <h3 id="report-serving-title">{t('report.serving')}</h3>
      <div className="consumer-serving-meta">
        <p><strong>{t('report.servingSize')}:</strong> {analysis.metadata?.serving_size_value != null && analysis.metadata.serving_size_unit ? `${analysis.metadata.serving_size_value} ${analysis.metadata.serving_size_unit}` : t('report.notPrinted')}<small>{t('report.readFromPhoto')}: {evidenceText(servingEvidence)}</small></p>
        <p><strong>{t('report.servingsPerPack')}:</strong> {analysis.metadata?.servings_per_package != null ? analysis.metadata.servings_per_package : t('report.notPrinted')}<small>{t('report.readFromPhoto')}: {evidenceText(packageCountEvidence)}</small></p>
      </div>
      {servings.length ? <div className="consumer-serving-table" role="table" aria-label={t('report.serving')}>
        <div className="consumer-serving-header" role="row"><span role="columnheader">{t('results.nutrient')}</span><span role="columnheader">{t('results.per100g')}</span><span role="columnheader">{t('results.per100ml')}</span><span role="columnheader">{t('report.perServing')}</span></div>
        {servings.map((row, index) => <div className="consumer-serving-row" role="row" key={`${row.nutrient}-${index}`}>
          <strong role="cell">{nutrientLabel(row.nutrient, language, formatNutrient(row.nutrient))}</strong>
          <span role="cell" data-label={t('results.per100g')}>{fieldDetails(row.per100g)}</span>
          <span role="cell" data-label={t('results.per100ml')}>{fieldDetails(row.per100ml)}</span>
          <span role="cell" data-label={t('report.perServing')}>{fieldDetails(row.perServing)}</span>
        </div>)}
      </div> : <p className="consumer-report-unavailable">{t('report.notListed')}</p>}
      <p className="consumer-report-caution">{t('report.basesDiffer')} {t('report.portionGuidance')}</p>
    </section>

    <section className="consumer-report-subsection" aria-labelledby="report-practical-title">
      <h3 id="report-practical-title">{t('report.practical')}</h3>
      <p>{t('report.practicalBody')}</p><p className="consumer-report-caution">{t('report.noFrequency')}</p>
    </section>

    <section className="consumer-report-subsection" aria-labelledby="report-alternatives-title">
      <h3 id="report-alternatives-title">{t('report.alternatives')}</h3>
      <label className="consumer-category-label" htmlFor="food-category">{t('report.category')}</label>
      <select id="food-category" className="consumer-category-select" value={analysis.consumer_category ?? ''} onChange={event => onCategoryChange((event.target.value || undefined) as FoodCategory | undefined)}>
        <option value="">{t('report.categoryNone')}</option>
        {categories.map(category => <option key={category} value={category}>{t(key(`report.category.${category}`))}</option>)}
      </select>
      <p>{analysis.consumer_category ? t(key(`report.alt.${analysis.consumer_category}`)) : t('report.categoryUnselected')}</p>
      <p className="consumer-report-caution">{t('report.alternativesNote')}</p>
    </section>

    <section className="consumer-report-subsection" aria-labelledby="report-meal-title">
      <h3 id="report-meal-title">{t('report.meal')}</h3>
      <p>{analysis.consumer_category ? t(key(`report.meal.${analysis.consumer_category}`)) : t('report.mealGeneral')}</p>
    </section>

    <section className="consumer-report-subsection" aria-labelledby="report-assessment-title">
      <h3 id="report-assessment-title">{t('report.evidence')}</h3>
      <p>{t('report.evidenceUnavailable')}</p>
      <ul className="consumer-assessment-reasons">{assessment.reasons.map(reason => <li key={reason}>{t(key(`report.reason.${reason}`))}</li>)}</ul>
    </section>

    <section className="consumer-report-subsection" aria-labelledby="report-sources-title">
      <h3 id="report-sources-title">{t('report.sources')}</h3><p>{t('report.sourcesNote')}</p>
      <ul className="consumer-report-sources">{sources.map(source => <li key={source.id}><a href={source.url} target="_blank" rel="noreferrer">{source.title}</a><span>{source.publisher} · {source.supports.join('; ')}</span></li>)}</ul>
      <small>{NUTRITION_SOURCES.icmrNin.title}: 2024 edition. The report uses general dietary variety guidance only and does not apply the document’s quantitative targets as product thresholds.</small>
    </section>
  </section>;
}

function HistoryPage({ records, onOpen, onDelete, onClearAll, onStart }: { records: Product[]; onOpen: (product: Product) => void; onDelete: (product: Product) => void; onClearAll: () => void; onStart: () => void }) {
  const { language, t } = useLanguage();
  const dateFormat = language === 'hi' ? 'hi-IN' : 'en-IN';
  return <section className="consumer-page consumer-history-page">
    <div className="consumer-history-heading"><div className="consumer-page-heading"><span className="consumer-eyebrow">{t('nav.history')}</span><h1>{t('history.title')}</h1><p>{t('history.subtitle')}</p></div><div className="consumer-history-exports"><button className="consumer-button consumer-button-outline" disabled={!records.length} onClick={() => exportScans(records)}><ArrowDownToLine size={16} />{t('history.exportCsv')}</button><button className="consumer-button consumer-button-outline" disabled={!records.length} onClick={() => download('labellens-scans.json', JSON.stringify(records, null, 2), 'application/json')}><ArrowDownToLine size={16} />{t('history.exportJson')}</button><button className="consumer-button consumer-button-text" disabled={!records.length} onClick={onClearAll}><Trash2 size={16} />{t('history.clearAll')}</button></div></div>
    <p className="consumer-export-note">{t('history.exportNote')}</p>
    {records.length ? <div className="consumer-history-list">{records.map(record => {
      const date = new Date(record.createdAt);
      const dateText = Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(dateFormat, { dateStyle: 'medium' }).format(date);
      const nutrientPreview = record.fields.slice(0, 2).map(field => `${nutrientLabel(field.nutrient, language, formatNutrient(field.nutrient))} ${field.value} ${field.unit}`.trim()).join(' · ');
      return <article className="consumer-history-item" key={record.id}>
        <div className="consumer-history-date"><span><FileImage size={18} /></span><time dateTime={record.createdAt}>{dateText}</time></div>
        <div className="consumer-history-details"><h2>{record.name || t('history.untitled')}</h2><p>{nutrientPreview || t('history.noNutrients')}</p><small>{record.fields.length} {t('results.detected')}</small></div>
        <div className="consumer-history-actions"><button className="consumer-button consumer-button-outline" onClick={() => onOpen(record)}>{t('history.open')}<ChevronRight size={16} /></button><button className="consumer-icon-button consumer-delete-button" aria-label={`${t('history.delete')}: ${record.name}`} onClick={() => onDelete(record)}><Trash2 size={17} /></button></div>
      </article>;
    })}</div> : <div className="consumer-history-empty"><span><FileImage size={23} /></span><h2>{t('history.emptyTitle')}</h2><p>{t('history.emptyBody')}</p><button className="consumer-button consumer-button-primary" onClick={onStart}><ScanLine size={17} />{t('history.start')}</button></div>}
  </section>;
}

function InfoPage({ page, onResearch, onScan }: { page: 'how' | 'about' | 'privacy' | 'help'; onResearch: () => void; onScan: () => void }) {
  const { t } = useLanguage();
  const items = page === 'how' ? ['page.how.capture', 'page.how.read', 'page.how.save'] : page === 'privacy' ? ['page.privacy.local', 'page.privacy.images', 'page.privacy.requests', 'page.privacy.controls'] : [];
  return <section className="consumer-page consumer-info-page"><button className="consumer-back-link" onClick={onScan}><ArrowLeft size={16} />{t('nav.scan')}</button><div className="consumer-page-heading"><span className="consumer-eyebrow">LabelLens</span><h1>{t(`page.${page}.title`)}</h1>{page === 'how' && <p>{t('page.how.intro')}</p>}{page === 'about' && <p>{t('page.about.body')}</p>}</div>
    {items.length > 0 && <div className="consumer-info-cards">{items.map(key => <article className="consumer-info-card" key={key}><h2>{t(`${key}.title` as Parameters<typeof t>[0])}</h2><p>{t(`${key}.body` as Parameters<typeof t>[0])}</p></article>)}</div>}
    {page === 'how' && <article className="consumer-info-card"><h2>{t('page.how.basis.title')}</h2><p>{t('results.basisExplanation')}</p></article>}
    {page === 'about' && <><article className="consumer-info-card"><h2>{t('common.prototype')}</h2><p>{t('page.about.prototype')}</p></article><button className="consumer-button consumer-button-outline" onClick={onResearch}><FlaskConical size={16} />{t('page.about.research')}</button></>}
    {page === 'help' && <div className="consumer-info-cards">{[1,2,3,4,5,6].map(number => <details className="consumer-faq" key={number}><summary>{t(`page.help.q${number}` as Parameters<typeof t>[0])}</summary><p>{t(`page.help.a${number}` as Parameters<typeof t>[0])}</p></details>)}</div>}
    <div className="consumer-info-footer"><p>{t('common.prototypeNotice')}</p><button className="consumer-button consumer-button-primary" onClick={onScan}><ScanLine size={16} />{t('home.scan')}</button></div>
  </section>;
}
