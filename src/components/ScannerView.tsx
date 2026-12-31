import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ImagePlus,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { formatTranslation, type TranslationDict } from '../i18n/translations';
import { DEFAULT_EDIT_STATE, type AppLanguage, type ScannedPage } from '../types/scanner';
import {
  detectDocumentEdges,
  generateId,
  processUploadedImageFile,
} from '../utils/canvasEngine';
import {
  MAX_IMAGE_FILE_BYTES,
  type FileIdentity,
  validateScanImageFiles,
} from '../utils/uploadValidation';
import { CameraScanner } from './scanner/CameraScanner';

interface ScannerViewProps {
  t: TranslationDict;
  language: AppLanguage;
  onChangeLanguage: (lang: AppLanguage) => void;
  initialTab?: 'camera' | 'upload';
  onFinishPages: (pages: ScannedPage[]) => void;
  onCancel: () => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', msg: string) => void;
}

export function ScannerView({
  t,
  language,
  onChangeLanguage,
  initialTab = 'camera',
  onFinishPages,
  onCancel,
  onNotify,
}: ScannerViewProps) {
  const [activeTab, setActiveTab] = useState<'camera' | 'upload'>(initialTab);
  const [queue, setQueue] = useState<ScannedPage[]>([]);
  const [autoDetectOnAdd, setAutoDetectOnAdd] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [processingProgress, setProcessingProgress] = useState<{ current: number; total: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Tracks which uploaded file produced each queued page so re-selecting the
  // same file can be detected and skipped as a duplicate.
  const uploadIdentitiesRef = useRef<Map<string, FileIdentity>>(new Map());

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const reportSkippedUploads = useCallback(
    (result: ReturnType<typeof validateScanImageFiles>) => {
      if (result.unsupported.length > 0) {
        onNotify(
          'error',
          formatTranslation(t.common.unsupportedImagesSkipped, { count: result.unsupported.length }),
        );
      }
      if (result.tooLarge.length > 0) {
        onNotify(
          'warning',
          formatTranslation(t.common.tooLargeImagesSkipped, {
            count: result.tooLarge.length,
            max: MAX_IMAGE_FILE_BYTES / (1024 * 1024),
          }),
        );
      }
      const emptyCount = result.rejected.filter((r) => r.reason === 'empty').length;
      if (emptyCount > 0) {
        onNotify(
          'warning',
          formatTranslation(t.common.emptyImagesSkipped, { count: emptyCount }),
        );
      }
      if (result.duplicates.length > 0) {
        onNotify(
          'info',
          formatTranslation(t.common.duplicateImagesSkipped, { count: result.duplicates.length }),
        );
      }
    },
    [
      onNotify,
      t.common.duplicateImagesSkipped,
      t.common.emptyImagesSkipped,
      t.common.tooLargeImagesSkipped,
      t.common.unsupportedImagesSkipped,
    ],
  );

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const existing = Array.from(uploadIdentitiesRef.current.values());
      const validation = validateScanImageFiles(files, existing);
      reportSkippedUploads(validation);
      const valid = validation.accepted;
      if (valid.length === 0) {
        if (validation.rejected.length === 0) {
          onNotify('error', t.dashboard.invalidFile);
        }
        return;
      }

      setProcessing(true);
      setProcessingProgress({ current: 0, total: valid.length });
      try {
        const created: ScannedPage[] = [];
        let detectedCount = 0;
        let multipleCount = 0;
        let failedCount = 0;
        for (let index = 0; index < valid.length; index += 1) {
          const file = valid[index];
          setProcessingProgress({ current: index + 1, total: valid.length });
          try {
            const processed = await processUploadedImageFile(file);
            let quad = DEFAULT_EDIT_STATE.cropQuad;
            if (autoDetectOnAdd) {
              const det = await detectDocumentEdges(processed.originalDataUrl);
              if (det.detected) {
                quad = det.quad;
                detectedCount++;
              }
              if (det.status === 'multiple') multipleCount++;
            }
            const id = generateId('page');
            uploadIdentitiesRef.current.set(id, { name: file.name, size: file.size });
            created.push({
              id,
              originalDataUrl: processed.originalDataUrl,
              thumbnailDataUrl: processed.thumbnailDataUrl,
              width: processed.width,
              height: processed.height,
              edits: {
                ...DEFAULT_EDIT_STATE,
                adjustments: { ...DEFAULT_EDIT_STATE.adjustments },
                cropQuad: quad.map((p) => ({ ...p })) as typeof quad,
                cropApplied: false,
                annotations: [],
              },
              sourceMime: file.type || undefined,
              sourceBytes: file.size,
              createdAt: Date.now(),
            });
          } catch {
            failedCount += 1;
          }
        }
        if (created.length > 0) {
          setQueue((prev) => [...prev, ...created]);
        }
        if (failedCount > 0) {
          onNotify('error', t.common.error);
        }
        if (autoDetectOnAdd && created.length > 0) {
          if (multipleCount > 0) {
            onNotify('warning', t.editor.crop.multipleDetected);
          } else if (detectedCount > 0) {
            onNotify('success', `${t.editor.crop.autoDetected} (${detectedCount}/${created.length})`);
          } else {
            onNotify('info', t.editor.crop.autoDetectFallback);
          }
        }
      } catch {
        onNotify('error', t.common.error);
      } finally {
        setProcessing(false);
        setProcessingProgress(null);
      }
    },
    [
      autoDetectOnAdd,
      onNotify,
      reportSkippedUploads,
      t.common.error,
      t.dashboard.invalidFile,
      t.editor.crop.autoDetectFallback,
      t.editor.crop.autoDetected,
      t.editor.crop.multipleDetected,
    ],
  );

  const replaceQueue = useCallback((updater: (prev: ScannedPage[]) => ScannedPage[]) => {
    setQueue((prev) => {
      const next = updater(prev);
      const liveIds = new Set(next.map((page) => page.id));
      for (const pageId of uploadIdentitiesRef.current.keys()) {
        if (!liveIds.has(pageId)) uploadIdentitiesRef.current.delete(pageId);
      }
      return next;
    });
  }, []);

  const moveQueueItem = (index: number, delta: -1 | 1) => {
    setQueue((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handlePickUploadFromCamera = async (files: File[]) => {
    await handleFilesSelected(files);
    setActiveTab('upload');
  };

  if (activeTab === 'camera') {
    return (
      <CameraScanner
        t={t}
        language={language}
        onChangeLanguage={onChangeLanguage}
        pages={queue}
        onAddPage={(page) => setQueue((prev) => [...prev, page])}
        onReplacePages={(pages) => replaceQueue(() => pages)}
        onRemovePage={(id) => replaceQueue((prev) => prev.filter((page) => page.id !== id))}
        onClearPages={() => replaceQueue(() => [])}
        onFinish={(finalPages) => onFinishPages(finalPages)}
        onClose={onCancel}
        onPickUpload={(files) => void handlePickUploadFromCamera(files)}
        onUploadTab={() => setActiveTab('upload')}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50 dark:bg-slate-950">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) void handleFilesSelected(files);
          e.target.value = '';
        }}
      />

      {/* Header bar */}
      <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 sm:px-6 sm:py-4">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onCancel}
              aria-label={t.common.back}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="cj-page-title min-w-0 truncate font-semibold text-slate-900 dark:text-slate-100">
              {t.scanner.title}
            </h1>
          </div>

          <div
            className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
            role="tablist"
            aria-label={t.scanner.title}
          >
            <button
              type="button"
              role="tab"
              aria-selected={false}
              onClick={() => setActiveTab('camera')}
              className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            >
              <Camera className="h-4 w-4 shrink-0" />
              <span>{t.scanner.cameraTab}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected
              className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-lg bg-white px-3 text-xs font-medium text-slate-900 shadow-sm transition-colors dark:bg-slate-900 dark:text-white"
            >
              <Upload className="h-4 w-4 shrink-0" />
              <span>{t.scanner.uploadTab}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Upload content */}
      <div className="cj-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-5 lg:grid-cols-12 lg:gap-6">
          <div className="min-w-0 lg:col-span-8">
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 sm:px-4">
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {t.scanner.cropTip}
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('camera')}
                className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Camera className="h-4 w-4" />
                <span>{t.scanner.cameraTab}</span>
              </button>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                void handleFilesSelected(Array.from(e.dataTransfer.files));
              }}
              className={`mt-4 flex min-h-[240px] flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-colors sm:min-h-[360px] sm:p-8 ${
                isDragging
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
                  : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
              }`}
            >
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                {processing ? (
                  <Loader2 className="h-7 w-7 animate-spin" />
                ) : (
                  <ImagePlus className="h-7 w-7" />
                )}
              </div>
              <h2 className="mt-4 text-balance text-base font-semibold text-slate-900 dark:text-slate-100 sm:text-lg">
                {t.scanner.dropImagesTitle}
              </h2>
              <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                {t.scanner.dropImagesSubtitle}
              </p>
              {processingProgress && (
                <p
                  role="status"
                  aria-live="polite"
                  className="mt-3 text-sm font-medium tabular-nums text-blue-700 dark:text-blue-300"
                >
                  {formatTranslation(t.common.processingFileProgress, {
                    current: processingProgress.current,
                    total: processingProgress.total,
                  })}
                </p>
              )}
              <button
                type="button"
                disabled={processing}
                onClick={() => fileInputRef.current?.click()}
                className="mt-6 inline-flex min-h-12 items-center gap-2 rounded-xl bg-blue-600 px-6 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                {processing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                <span>{t.scanner.chooseFiles}</span>
              </button>

              <label className="mt-5 inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-2 text-sm font-medium text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={autoDetectOnAdd}
                  onChange={(e) => setAutoDetectOnAdd(e.target.checked)}
                  className="h-5 w-5 rounded border-slate-300 text-blue-600 accent-blue-600 focus:ring-blue-500"
                />
                <span>{t.scanner.autoDetect}</span>
              </label>
            </div>
          </div>

          {/* Captured Queue */}
          <aside className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t.scanner.capturedPages}
                </h2>
                <p className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {queue.length} {queue.length === 1 ? t.common.page : t.common.pages}
                </p>
              </div>
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => replaceQueue(() => [])}
                  className="min-h-11 shrink-0 rounded-lg px-2.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  {t.scanner.clearQueue}
                </button>
              )}
            </div>

            {queue.length === 0 ? (
              <div className="flex flex-1 items-center justify-center py-12 text-center">
                <p className="max-w-[220px] text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {t.scanner.noCapturedYet}
                </p>
              </div>
            ) : (
              <div className="cj-scroll mt-3 grid max-h-[420px] grid-cols-2 gap-3 overflow-y-auto pr-1">
                {queue.map((page, idx) => (
                  <div
                    key={page.id}
                    className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <div className="relative aspect-[3/4]">
                      <img
                        src={page.thumbnailDataUrl}
                        alt={`${t.scanner.review.pageLabel} ${idx + 1}`}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute left-1.5 top-1.5 rounded bg-slate-900/75 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-white">
                        {idx + 1}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-slate-200 px-1 py-1 dark:border-slate-700">
                      <div className="flex items-center">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveQueueItem(idx, -1)}
                          aria-label={t.common.movePageEarlier}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 dark:hover:bg-slate-700 dark:hover:text-white"
                        >
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === queue.length - 1}
                          onClick={() => moveQueueItem(idx, 1)}
                          aria-label={t.common.movePageLater}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 dark:hover:bg-slate-700 dark:hover:text-white"
                        >
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => replaceQueue((q) => q.filter((p) => p.id !== page.id))}
                        aria-label={t.scanner.removeFromQueue}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 flex flex-col gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {t.scanner.addMoreImages}
              </button>
              <button
                type="button"
                disabled={queue.length === 0 || processing}
                onClick={() => onFinishPages(queue)}
                className="min-h-12 w-full rounded-xl bg-blue-600 px-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-45"
              >
                {t.scanner.finishAndEdit}
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
