import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  FilePlus2,
  Loader2,
  Lock,
  LockOpen,
  RotateCw,
  Scissors,
  Trash2,
  Upload,
} from 'lucide-react';
import type { TranslationDict } from '../i18n/translations';
import { formatTranslation } from '../i18n/translations';
import {
  DEFAULT_PDF_SETTINGS,
  type PdfCompression,
  type PdfToolTab,
  type SavedSignature,
} from '../types/scanner';
import { triggerDownload } from '../utils/canvasEngine';
import {
  MAX_IMAGE_FILE_BYTES,
  validateScanImageFiles,
} from '../utils/uploadValidation';
import {
  compressPdfFile,
  convertImageFilesToPdf,
  downloadImagesAsZip,
  getPdfPageCount,
  loadPdfForOrganizing,
  mergePdfFiles,
  type OrganizePageSpec,
  renderPdfToImages,
  saveOrganizedPdf,
  splitPdfByIndices,
  splitPdfEachPageToZip,
  unlockPasswordPdfFile,
} from '../utils/pdfEngine';
import {
  estimatePdfSizeBytes,
  formatBytes,
  getCompressionPreset,
  parsePageRanges,
  sanitizeFilename,
} from '../utils/pdfUtils';
import { SignPdfView } from './SignPdfView';

interface PdfToolsViewProps {
  t: TranslationDict;
  initialTab?: PdfToolTab;
  signatures: SavedSignature[];
  onSaveSignature: (sig: SavedSignature) => Promise<void>;
  onDeleteSignature: (id: string) => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', msg: string) => void;
}

const TOOL_TABS: PdfToolTab[] = [
  'images-to-pdf',
  'pdf-to-images',
  'merge',
  'split',
  'extract',
  'organize',
  'edit-sign',
  'compress',
  'unlock',
];

export function PdfToolsView({
  t,
  initialTab,
  signatures,
  onSaveSignature,
  onDeleteSignature,
  onNotify,
}: PdfToolsViewProps) {
  const [activeTab, setActiveTab] = useState<PdfToolTab>(initialTab ?? 'images-to-pdf');

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);
  const [busy, setBusy] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');

  // Images -> PDF
  const [imgFiles, setImgFiles] = useState<File[]>([]);
  const [imgCompression, setImgCompression] = useState<PdfCompression>('medium');
  const [imgPageNums, setImgPageNums] = useState(false);
  const imgInputRef = useRef<HTMLInputElement>(null);

  // PDF -> Images
  const [p2iFile, setP2iFile] = useState<File | null>(null);
  const [p2iFormat, setP2iFormat] = useState<'image/png' | 'image/jpeg'>('image/png');
  const [p2iScale, setP2iScale] = useState(1.8);
  const [p2iResults, setP2iResults] = useState<Array<{ pageNumber: number; dataUrl: string }>>([]);
  const p2iInputRef = useRef<HTMLInputElement>(null);

  // Merge PDFs
  const [mergeList, setMergeList] = useState<Array<{ file: File; pages: number }>>([]);
  const mergeInputRef = useRef<HTMLInputElement>(null);

  // Split PDF
  const [splitFile, setSplitFile] = useState<File | null>(null);
  const [splitTotal, setSplitTotal] = useState(0);
  const [splitRange, setSplitRange] = useState('1');
  const splitInputRef = useRef<HTMLInputElement>(null);

  // Organize PDF
  const [orgFile, setOrgFile] = useState<File | null>(null);
  const [orgSpecs, setOrgSpecs] = useState<OrganizePageSpec[]>([]);
  const [orgWatermark, setOrgWatermark] = useState('');
  const [orgStamp, setOrgStamp] = useState('');
  const [orgNumbers, setOrgNumbers] = useState(false);
  const [orgSign, setOrgSign] = useState(false);
  const orgInputRef = useRef<HTMLInputElement>(null);

  // Compress PDF
  const [compFile, setCompFile] = useState<File | null>(null);
  const [compPages, setCompPages] = useState(0);
  const [compLevel, setCompLevel] = useState<PdfCompression>('medium');
  const [compResult, setCompResult] = useState<{ orig: number; next: number } | null>(null);
  const compInputRef = useRef<HTMLInputElement>(null);

  // Extract PDF (dedicated clean range extractor)
  const [extFile, setExtFile] = useState<File | null>(null);
  const [extTotal, setExtTotal] = useState(0);
  const [extRange, setExtRange] = useState('1');
  const extInputRef = useRef<HTMLInputElement>(null);

  // Unlock PDF (user-supplied password)
  const [unlockFile, setUnlockFile] = useState<File | null>(null);
  const [unlockPassword, setUnlockPassword] = useState('');
  const unlockInputRef = useRef<HTMLInputElement>(null);

  const moveItem = <T,>(arr: T[], idx: number, delta: -1 | 1): T[] => {
    const target = idx + delta;
    if (target < 0 || target >= arr.length) return arr;
    const next = [...arr];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    return next;
  };

  // Handlers
  const runImagesToPdf = async () => {
    if (imgFiles.length === 0) return;
    setBusy(true);
    try {
      const preset = getCompressionPreset(imgCompression);
      await convertImageFilesToPdf(
        imgFiles,
        {
          ...DEFAULT_PDF_SETTINGS,
          compression: imgCompression,
          quality: preset.quality,
          dpi: preset.dpi,
          includePageNumbers: imgPageNums,
        },
        'ching-jang-images',
        (cur, tot) => setProgressMsg(`${cur}/${tot}`),
      );
      onNotify('success', t.pdfTools.success);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
      setProgressMsg('');
    }
  };

  const runPdfToImages = async () => {
    if (!p2iFile) return;
    setBusy(true);
    setP2iResults([]);
    try {
      const buf = await p2iFile.arrayBuffer();
      const rendered = await renderPdfToImages(buf, {
        format: p2iFormat,
        quality: 0.9,
        scale: p2iScale,
        onProgress: (cur, tot) => setProgressMsg(`${t.pdfTools.pdfToImages.rendering} ${cur}/${tot}`),
      });
      setP2iResults(rendered);
      onNotify('success', `${rendered.length} ${t.common.pages}`);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
      setProgressMsg('');
    }
  };

  const handleAddMergeFiles = async (files: File[]) => {
    setBusy(true);
    try {
      const additions: Array<{ file: File; pages: number }> = [];
      for (const file of files) {
        const count = await getPdfPageCount(file);
        additions.push({ file, pages: count });
      }
      setMergeList((prev) => [...prev, ...additions]);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
    }
  };

  const runMerge = async () => {
    if (mergeList.length < 2) {
      onNotify('warning', t.pdfTools.merge.needTwo);
      return;
    }
    setBusy(true);
    try {
      const bytes = await mergePdfFiles(mergeList.map((m) => m.file));
      triggerDownload(new Blob([bytes as BlobPart], { type: 'application/pdf' }), 'merged-document.pdf');
      onNotify('success', t.pdfTools.success);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
    }
  };

  const runSplitRange = async () => {
    if (!splitFile || splitTotal <= 0) return;
    const indices = parsePageRanges(splitRange, splitTotal);
    if (indices.length === 0) {
      onNotify('warning', t.pdfTools.split.invalidRange);
      return;
    }
    setBusy(true);
    try {
      const bytes = await splitPdfByIndices(splitFile, indices);
      const base = sanitizeFilename(splitFile.name.replace(/\.pdf$/i, ''));
      triggerDownload(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${base}-extracted.pdf`);
      onNotify('success', t.pdfTools.success);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
    }
  };

  const runSplitEach = async () => {
    if (!splitFile) return;
    setBusy(true);
    try {
      await splitPdfEachPageToZip(splitFile);
      onNotify('success', t.pdfTools.success);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
    }
  };

  const handleLoadOrganizePdf = async (file: File) => {
    setBusy(true);
    try {
      const specs = await loadPdfForOrganizing(file);
      setOrgFile(file);
      setOrgSpecs(specs);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
    }
  };

  const runSaveOrganized = async () => {
    if (!orgFile || orgSpecs.length === 0) return;
    setBusy(true);
    try {
      const sigUrl = orgSign && signatures[0] ? signatures[0].dataUrl : undefined;
      const bytes = await saveOrganizedPdf(orgFile, orgSpecs, {
        watermarkText: orgWatermark,
        stampText: orgStamp,
        addPageNumbers: orgNumbers,
        signatureDataUrl: sigUrl,
      });
      const base = sanitizeFilename(orgFile.name.replace(/\.pdf$/i, ''));
      triggerDownload(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${base}-edited.pdf`);
      onNotify('success', t.pdfTools.success);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
    }
  };

  const runCompress = async () => {
    if (!compFile) return;
    setBusy(true);
    setCompResult(null);
    try {
      const res = await compressPdfFile(compFile, compLevel, (cur, tot) =>
        setProgressMsg(`${cur}/${tot}`),
      );
      setCompResult({ orig: res.originalBytes, next: res.compressedBytes });
      const base = sanitizeFilename(compFile.name.replace(/\.pdf$/i, ''));
      triggerDownload(
        new Blob([res.bytes as BlobPart], { type: 'application/pdf' }),
        `${base}-compressed.pdf`,
      );
      onNotify(
        res.keptOriginal ? 'warning' : 'success',
        res.keptOriginal ? t.pdfTools.compress.keptOriginalWarning : t.pdfTools.success,
      );
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
      setProgressMsg('');
    }
  };

  const runExtractRange = async () => {
    if (!extFile || extTotal <= 0) return;
    const indices = parsePageRanges(extRange, extTotal);
    if (indices.length === 0) {
      onNotify('warning', t.pdfTools.split.invalidRange);
      return;
    }
    setBusy(true);
    try {
      const bytes = await splitPdfByIndices(extFile, indices);
      const base = sanitizeFilename(extFile.name.replace(/\.pdf$/i, ''));
      triggerDownload(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${base}-pages.pdf`);
      onNotify('success', t.pdfTools.success);
    } catch {
      onNotify('error', t.pdfTools.failed);
    } finally {
      setBusy(false);
    }
  };

  const runUnlockPdf = async () => {
    if (!unlockFile) return;
    if (!unlockPassword.trim()) {
      onNotify('warning', t.pdfTools.unlock.passwordRequired);
      return;
    }
    setBusy(true);
    try {
      const bytes = await unlockPasswordPdfFile(unlockFile, unlockPassword, (cur, tot) =>
        setProgressMsg(`${cur}/${tot}`),
      );
      const base = sanitizeFilename(unlockFile.name.replace(/\.pdf$/i, ''));
      triggerDownload(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${base}-unlocked.pdf`);
      setUnlockPassword('');
      onNotify('success', t.pdfTools.unlock.success);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'PasswordException') {
        onNotify('error', t.pdfTools.unlock.wrongPassword);
      } else {
        onNotify('error', t.pdfTools.failed);
      }
    } finally {
      setBusy(false);
      setProgressMsg('');
    }
  };

  const presetComp = getCompressionPreset(compLevel);
  const estCompBytes = compFile
    ? estimatePdfSizeBytes(Math.max(1, compPages), presetComp.quality, presetComp.dpi, compFile.size)
    : 0;

  return (
    <div className="flex-1 overflow-y-auto cj-scroll">
      <div
        className={`mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 ${
          activeTab === 'edit-sign' ? 'max-w-[1440px]' : 'max-w-5xl'
        }`}
      >
        <h1 className="cj-page-title font-bold text-slate-950 dark:text-white">
          {t.pdfTools.title}
        </h1>
        <p className="cj-page-subtitle mt-1 text-slate-600 dark:text-slate-400">
          {t.pdfTools.subtitle}
        </p>

        {/* Tool Tab Bar */}
        <div className="mt-6 flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto cj-scroll">
          {TOOL_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`min-h-10 px-3.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.pdfTools.tabs[tab]}
            </button>
          ))}
        </div>

        {/* Active Tool Panel */}
        {activeTab === 'edit-sign' ? (
          <div className="mt-6 h-[calc(100dvh-13rem)] min-h-[480px] sm:min-h-[600px]">
            <SignPdfView
              t={t}
              signatures={signatures}
              onSaveSignature={onSaveSignature}
              onDeleteSignature={onDeleteSignature}
              onNotify={onNotify}
              embedded
            />
          </div>
        ) : (
        <div className="mt-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
          {/* IMAGES TO PDF */}
          {activeTab === 'images-to-pdf' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.pdfTools.imagesToPdf.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {t.pdfTools.imagesToPdf.desc}
                </p>
              </div>

              <input
                ref={imgInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  const validation = validateScanImageFiles(files, imgFiles);
                  if (validation.unsupported.length > 0) {
                    onNotify(
                      'error',
                      formatTranslation(t.common.unsupportedImagesSkipped, {
                        count: validation.unsupported.length,
                      }),
                    );
                  }
                  if (validation.tooLarge.length > 0) {
                    onNotify(
                      'warning',
                      formatTranslation(t.common.tooLargeImagesSkipped, {
                        count: validation.tooLarge.length,
                        max: MAX_IMAGE_FILE_BYTES / (1024 * 1024),
                      }),
                    );
                  }
                  if (validation.duplicates.length > 0) {
                    onNotify(
                      'info',
                      formatTranslation(t.common.duplicateImagesSkipped, {
                        count: validation.duplicates.length,
                      }),
                    );
                  }
                  if (validation.accepted.length > 0) {
                    setImgFiles((p) => [...p, ...validation.accepted]);
                  }
                  e.target.value = '';
                }}
              />

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => imgInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Upload className="w-4 h-4" />
                  <span>{t.pdfTools.imagesToPdf.addImages}</span>
                </button>

                <select
                  value={imgCompression}
                  onChange={(e) => setImgCompression(e.target.value as PdfCompression)}
                  className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="low">{t.pdfExport.compLow}</option>
                  <option value="medium">{t.pdfExport.compMedium}</option>
                  <option value="high">{t.pdfExport.compHigh}</option>
                </select>

                <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={imgPageNums}
                    onChange={(e) => setImgPageNums(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>{t.pdfExport.pageNumbers}</span>
                </label>
              </div>

              {imgFiles.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
                  {t.pdfTools.imagesToPdf.empty}
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {imgFiles.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex items-center gap-3">
                        <span className="font-mono tabular-nums text-xs text-slate-400">{i + 1}</span>
                        <span className="text-sm text-slate-800 dark:text-slate-100 truncate">{f.name}</span>
                        <span className="text-xs text-slate-400 tabular-nums shrink-0">{formatBytes(f.size)}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={i === 0}
                          onClick={() => setImgFiles((arr) => moveItem(arr, i, -1))}
                          aria-label={t.pdfTools.imagesToPdf.moveUp}
                          className="p-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 dark:hover:text-white"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={i === imgFiles.length - 1}
                          onClick={() => setImgFiles((arr) => moveItem(arr, i, 1))}
                          aria-label={t.pdfTools.imagesToPdf.moveDown}
                          className="p-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 dark:hover:text-white"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setImgFiles((arr) => arr.filter((_, idx) => idx !== i))}
                          aria-label={t.common.delete}
                          className="p-1.5 text-slate-500 hover:text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={imgFiles.length === 0 || busy}
                  onClick={runImagesToPdf}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  <span>{busy && progressMsg ? progressMsg : t.pdfTools.imagesToPdf.convert}</span>
                </button>
              </div>
            </div>
          )}

          {/* PDF TO IMAGES */}
          {activeTab === 'pdf-to-images' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.pdfTools.pdfToImages.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {t.pdfTools.pdfToImages.desc}
                </p>
              </div>

              <input
                ref={p2iInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setP2iFile(f);
                    setP2iResults([]);
                  }
                  e.target.value = '';
                }}
              />

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => p2iInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FilePlus2 className="w-4 h-4" />
                  <span>{p2iFile ? p2iFile.name : t.pdfTools.pdfToImages.choosePdf}</span>
                </button>

                <select
                  value={p2iFormat}
                  onChange={(e) => setP2iFormat(e.target.value as 'image/png' | 'image/jpeg')}
                  className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="image/png">PNG</option>
                  <option value="image/jpeg">JPG</option>
                </select>

                <select
                  value={p2iScale}
                  onChange={(e) => setP2iScale(Number(e.target.value))}
                  className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value={1.2}>1.2× (Fast)</option>
                  <option value={1.8}>1.8× (Balanced)</option>
                  <option value={2.5}>2.5× (High DPI)</option>
                </select>

                <button
                  type="button"
                  disabled={!p2iFile || busy}
                  onClick={runPdfToImages}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{busy && progressMsg ? progressMsg : t.pdfTools.pdfToImages.render}</span>
                </button>
              </div>

              {p2iResults.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
                  {t.pdfTools.pdfToImages.empty}
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        downloadImagesAsZip(
                          p2iResults,
                          p2iFile ? p2iFile.name.replace(/\.pdf$/i, '') + '-pages' : 'pdf-pages',
                          p2iFormat === 'image/png' ? 'png' : 'jpg',
                        )
                      }
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.pdfTools.pdfToImages.downloadAll}</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    {p2iResults.map((img) => {
                      const ext = p2iFormat === 'image/png' ? 'png' : 'jpg';
                      return (
                        <div
                          key={img.pageNumber}
                          className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800"
                        >
                          <img
                            src={img.dataUrl}
                            alt={`Page ${img.pageNumber}`}
                            className="w-full aspect-[3/4] object-contain bg-white"
                          />
                          <div className="px-2.5 py-2 flex items-center justify-between text-xs border-t border-slate-200 dark:border-slate-700">
                            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              #{img.pageNumber}
                            </span>
                            <a
                              href={img.dataUrl}
                              download={`page-${img.pageNumber}.${ext}`}
                              className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              {t.common.download}
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MERGE PDFs */}
          {activeTab === 'merge' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.pdfTools.merge.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {t.pdfTools.merge.desc}
                </p>
              </div>

              <input
                ref={mergeInputRef}
                type="file"
                accept="application/pdf"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length > 0) handleAddMergeFiles(files);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                onClick={() => mergeInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>{t.pdfTools.merge.addPdfs}</span>
              </button>

              {mergeList.length > 0 && (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {mergeList.map((item, i) => (
                    <li key={`${item.file.name}-${i}`} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex items-center gap-3">
                        <span className="font-mono tabular-nums text-xs text-slate-400">{i + 1}</span>
                        <span className="text-sm text-slate-800 dark:text-slate-100 truncate">
                          {item.file.name}
                        </span>
                        <span className="text-xs text-slate-400 tabular-nums shrink-0">
                          {item.pages} {t.common.pages} · {formatBytes(item.file.size)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={i === 0}
                          onClick={() => setMergeList((arr) => moveItem(arr, i, -1))}
                          className="p-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 dark:hover:text-white"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={i === mergeList.length - 1}
                          onClick={() => setMergeList((arr) => moveItem(arr, i, 1))}
                          className="p-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 dark:hover:text-white"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMergeList((arr) => arr.filter((_, idx) => idx !== i))}
                          className="p-1.5 text-slate-500 hover:text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {mergeList.reduce((s, m) => s + m.pages, 0)} {t.pdfTools.merge.totalPages}
                </span>
                <button
                  type="button"
                  disabled={mergeList.length < 2 || busy}
                  onClick={runMerge}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  <span>{t.pdfTools.merge.mergeBtn}</span>
                </button>
              </div>
            </div>
          )}

          {/* SPLIT PDF */}
          {activeTab === 'split' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.pdfTools.split.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {t.pdfTools.split.desc}
                </p>
              </div>

              <input
                ref={splitInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    try {
                      const count = await getPdfPageCount(f);
                      setSplitFile(f);
                      setSplitTotal(count);
                      setSplitRange(count > 1 ? `1-${Math.min(2, count)}` : '1');
                    } catch {
                      onNotify('error', t.pdfTools.failed);
                    }
                  }
                  e.target.value = '';
                }}
              />

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => splitInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FilePlus2 className="w-4 h-4" />
                  <span>{splitFile ? splitFile.name : t.pdfTools.split.choosePdf}</span>
                </button>
                {splitTotal > 0 && (
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {splitTotal} {t.pdfTools.split.loadedPages}
                  </span>
                )}
              </div>

              {splitFile && (
                <div className="space-y-4 pt-2">
                  <div className="max-w-sm">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      {t.pdfTools.split.rangeLabel}
                    </label>
                    <input
                      type="text"
                      value={splitRange}
                      onChange={(e) => setSplitRange(e.target.value)}
                      placeholder={t.pdfTools.split.rangePlaceholder}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono"
                    />
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={runSplitRange}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                    >
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>{t.pdfTools.split.splitBtn}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={runSplitEach}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-4 h-4" />
                      <span>{t.pdfTools.split.extractEach}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ORGANIZE / EDIT / WATERMARK / SIGN PDF */}
          {activeTab === 'organize' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.pdfTools.organize.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {t.pdfTools.organize.desc}
                </p>
              </div>

              <input
                ref={orgInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleLoadOrganizePdf(f);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                disabled={busy}
                onClick={() => orgInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FilePlus2 className="w-4 h-4" />}
                <span>{orgFile ? orgFile.name : t.pdfTools.organize.choosePdf}</span>
              </button>

              {orgSpecs.length > 0 && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t.pdfTools.organize.watermarkLabel}
                      </label>
                      <input
                        type="text"
                        value={orgWatermark}
                        onChange={(e) => setOrgWatermark(e.target.value)}
                        placeholder={t.pdfExport.watermarkPlaceholder}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {t.pdfTools.organize.stampTextLabel}
                      </label>
                      <input
                        type="text"
                        value={orgStamp}
                        onChange={(e) => setOrgStamp(e.target.value)}
                        placeholder={t.pdfTools.organize.stampTextPlaceholder}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-5 text-sm">
                    <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={orgNumbers}
                        onChange={(e) => setOrgNumbers(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>{t.pdfTools.organize.addPageNumbers}</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={orgSign}
                        disabled={signatures.length === 0}
                        onChange={(e) => setOrgSign(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600 disabled:opacity-40"
                      />
                      <span>{t.pdfTools.organize.applySignature}</span>
                    </label>
                    {signatures.length === 0 && (
                      <span className="text-xs text-slate-400">{t.pdfTools.organize.noSigSaved}</span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    {orgSpecs.map((spec, idx) => (
                      <div
                        key={spec.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800"
                      >
                        <div className="aspect-[3/4] bg-white flex items-center justify-center p-2 overflow-hidden">
                          <img
                            src={spec.thumbnailDataUrl}
                            alt={`Page ${idx + 1}`}
                            style={{ transform: `rotate(${spec.rotation}deg)` }}
                            className="max-w-full max-h-full object-contain transition-transform"
                          />
                        </div>
                        <div className="px-1.5 py-1.5 flex items-center justify-between border-t border-slate-200 dark:border-slate-700">
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 pl-1">
                            {idx + 1}
                          </span>
                          <div className="flex items-center">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => setOrgSpecs((arr) => moveItem(arr, idx, -1))}
                              className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 dark:hover:text-white"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOrgSpecs((arr) =>
                                  arr.map((s) =>
                                    s.id === spec.id ? { ...s, rotation: (s.rotation + 90) % 360 } : s,
                                  ),
                                )
                              }
                              aria-label={t.pdfTools.organize.rotateBtn}
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                            >
                              <RotateCw className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOrgSpecs((arr) => {
                                  const copy = [...arr];
                                  copy.splice(idx + 1, 0, {
                                    ...spec,
                                    id: `${spec.id}_dup_${Date.now()}`,
                                  });
                                  return copy;
                                })
                              }
                              aria-label={t.pdfTools.organize.dupBtn}
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={orgSpecs.length <= 1}
                              onClick={() => setOrgSpecs((arr) => arr.filter((s) => s.id !== spec.id))}
                              aria-label={t.pdfTools.organize.delBtn}
                              className="p-1 text-slate-500 hover:text-red-600 disabled:opacity-30"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={runSaveOrganized}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                    >
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                      <span>{t.pdfTools.organize.saveBtn}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* COMPRESS PDF */}
          {activeTab === 'compress' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.pdfTools.compress.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {t.pdfTools.compress.desc}
                </p>
              </div>

              <input
                ref={compInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    try {
                      const cnt = await getPdfPageCount(f);
                      setCompFile(f);
                      setCompPages(cnt);
                      setCompResult(null);
                    } catch {
                      onNotify('error', t.pdfTools.failed);
                    }
                  }
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                onClick={() => compInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>{compFile ? compFile.name : t.pdfTools.compress.choosePdf}</span>
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-xl">
                {(['low', 'medium', 'high'] as PdfCompression[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setCompLevel(lvl)}
                    className={`px-3 py-2.5 text-xs font-medium rounded-lg border transition-colors ${
                      compLevel === lvl
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {lvl === 'low'
                      ? t.pdfExport.compLow
                      : lvl === 'medium'
                        ? t.pdfExport.compMedium
                        : t.pdfExport.compHigh}
                  </button>
                ))}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
                {t.pdfTools.compress.warning}
              </p>

              {compFile && (
                <div className="pt-2 flex flex-wrap items-center gap-6 text-sm border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="block text-xs text-slate-500">{t.pdfTools.compress.originalSize}</span>
                    <span className="font-mono tabular-nums font-semibold">{formatBytes(compFile.size)}</span>
                  </div>
                  <div>
                    <span className="block text-xs text-slate-500">{t.pdfTools.compress.estimatedSize}</span>
                    <span className="font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">
                      ~{formatBytes(estCompBytes)}
                    </span>
                  </div>
                  {compResult && (
                    <div>
                      <span className="block text-xs text-slate-500">{t.pdfTools.compress.actualSize}</span>
                      <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                        {formatBytes(compResult.next)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div>
                <button
                  type="button"
                  disabled={!compFile || busy}
                  onClick={runCompress}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  <span>{busy && progressMsg ? progressMsg : t.pdfTools.compress.compressBtn}</span>
                </button>
              </div>
            </div>
          )}

          {/* EXTRACT PAGES */}
          {activeTab === 'extract' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.pdfTools.extract.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {t.pdfTools.extract.desc}
                </p>
              </div>

              <input
                ref={extInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    try {
                      const count = await getPdfPageCount(f);
                      setExtFile(f);
                      setExtTotal(count);
                      setExtRange(count > 1 ? `1-${Math.min(2, count)}` : '1');
                    } catch {
                      onNotify('error', t.pdfTools.failed);
                    }
                  }
                  e.target.value = '';
                }}
              />

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => extInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FilePlus2 className="w-4 h-4" />
                  <span>{extFile ? extFile.name : t.pdfTools.split.choosePdf}</span>
                </button>
                {extTotal > 0 && (
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {extTotal} {t.pdfTools.split.loadedPages}
                  </span>
                )}
              </div>

              {extFile && (
                <div className="space-y-4 pt-2">
                  <div className="max-w-sm">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      {t.pdfTools.split.rangeLabel}
                    </label>
                    <input
                      type="text"
                      value={extRange}
                      onChange={(e) => setExtRange(e.target.value)}
                      placeholder={t.pdfTools.split.rangePlaceholder}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={runExtractRange}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Scissors className="w-4 h-4" />}
                    <span>{t.pdfTools.extract.extractBtn}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* UNLOCK PDF + HONEST PROTECT LIMITATION */}
          {activeTab === 'unlock' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.pdfTools.unlock.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {t.pdfTools.unlock.desc}
                </p>
              </div>

              <input
                ref={unlockInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setUnlockFile(f);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                onClick={() => unlockInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>{unlockFile ? unlockFile.name : t.pdfTools.unlock.choosePdf}</span>
              </button>

              {unlockFile && (
                <div className="max-w-sm space-y-3 pt-1">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      {t.pdfTools.unlock.passwordLabel}
                    </label>
                    <input
                      type="password"
                      value={unlockPassword}
                      onChange={(e) => setUnlockPassword(e.target.value)}
                      placeholder={t.pdfTools.unlock.passwordPlaceholder}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={runUnlockPdf}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LockOpen className="w-4 h-4" />}
                    <span>{busy && progressMsg ? progressMsg : t.pdfTools.unlock.unlockBtn}</span>
                  </button>
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 flex gap-2.5 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{t.pdfTools.unlock.encryptLimitNote}</span>
              </div>
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
