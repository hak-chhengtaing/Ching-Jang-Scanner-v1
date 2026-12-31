import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Loader2, Share2, X } from 'lucide-react';
import type { TranslationDict } from '../i18n/translations';
import {
  type PageEditState,
  type ReviewExportFormat,
  type ReviewExportResolution,
  type ReviewExportSettings,
  DEFAULT_REVIEW_EXPORT_SETTINGS,
} from '../types/scanner';
import { detectBrowserImageFormatSupport } from '../utils/imageConverter';
import {
  canShareImageFiles,
  downloadScanImage,
  isExportFormatSupported,
  planScanExport,
  shareScanImage,
} from '../utils/imageExport';
import { formatBytes } from '../utils/pdfUtils';

interface SaveImageModalProps {
  open: boolean;
  t: TranslationDict;
  item: {
    originalDataUrl: string;
    originalWidth: number;
    originalHeight: number;
  };
  edits: PageEditState;
  pageIndex: number;
  fileNameBase?: string;
  onClose: () => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', msg: string) => void;
}

const FORMAT_OPTIONS: Array<{ value: ReviewExportFormat; labelKey: 'jpg' | 'png' | 'webp' }> = [
  { value: 'image/jpeg', labelKey: 'jpg' },
  { value: 'image/png', labelKey: 'png' },
  { value: 'image/webp', labelKey: 'webp' },
];

const RESOLUTION_OPTIONS: Array<{
  value: ReviewExportResolution;
  labelKey: 'resolutionOriginal' | 'resolutionHigh' | 'resolutionStandard';
}> = [
  { value: 'original', labelKey: 'resolutionOriginal' },
  { value: 'high', labelKey: 'resolutionHigh' },
  { value: 'standard', labelKey: 'resolutionStandard' },
];

type QualityPreset = 'high' | 'standard' | 'custom';

function qualityPresetOf(quality: number): QualityPreset {
  if (quality >= 0.9) return 'high';
  if (Math.abs(quality - 0.82) < 0.04) return 'standard';
  return 'custom';
}

function formatKeyFor(format: ReviewExportFormat): 'jpg' | 'png' | 'webp' {
  if (format === 'image/png') return 'png';
  if (format === 'image/webp') return 'webp';
  return 'jpg';
}

export function SaveImageModal({
  open,
  t,
  item,
  edits,
  pageIndex,
  fileNameBase,
  onClose,
  onNotify,
}: SaveImageModalProps) {
  const copy = t.scanner.save;
  const [settings, setSettings] = useState<ReviewExportSettings>({ ...DEFAULT_REVIEW_EXPORT_SETTINGS });
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  const [success, setSuccess] = useState<{ title: string; note: string; detail?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const formatSupport = useMemo(() => detectBrowserImageFormatSupport(), []);
  const shareSupported = useMemo(() => canShareImageFiles(), []);

  useEffect(() => {
    if (!open) return;
    setSuccess(null);
    setError(null);
    setBusy(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  const plan = useMemo(
    () => planScanExport(item, edits, settings.resolution),
    [item, edits, settings.resolution],
  );

  if (!open) return null;

  const isPng = settings.format === 'image/png';
  const qualityPreset = qualityPresetOf(settings.quality);
  const activeFormatSupported = isExportFormatSupported(settings.format);

  const updateSettings = (next: ReviewExportSettings) => {
    setSettings(next);
    setSuccess(null);
    setError(null);
  };

  const setFormat = (format: ReviewExportFormat) => {
    if (format === 'image/webp' && !formatSupport.webp) return;
    updateSettings({ ...settings, format });
  };

  const setQualityPreset = (preset: QualityPreset) => {
    if (preset === 'high') updateSettings({ ...settings, quality: 0.94 });
    else if (preset === 'standard') updateSettings({ ...settings, quality: 0.82 });
    else updateSettings({ ...settings, quality: 0.72 });
  };

  const formatNote =
    settings.format === 'image/png'
      ? copy.pngLossless
      : settings.format === 'image/webp'
        ? copy.webpNote
        : copy.jpgNote;

  const qualityLabel =
    qualityPreset === 'high'
      ? copy.qualityHigh
      : qualityPreset === 'standard'
        ? copy.qualityStandard
        : copy.qualityCustom;

  const exportOptions = { fileNameBase, includeAnnotations: true };

  const handleSave = async () => {
    if (busy) return;
    setBusy('save');
    setError(null);
    setSuccess(null);
    try {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 30));
      const res = await downloadScanImage(item, edits, settings, pageIndex, exportOptions);
      setSuccess({
        title: copy.savedTitle,
        note: copy.savedNote,
        detail: `${res.fileName} · ${res.width} × ${res.height} px · ${formatBytes(res.bytes)}`,
      });
      onNotify('success', `${copy.savedTitle}: ${res.fileName}`);
    } catch {
      setError(copy.saveFailed);
      onNotify('error', copy.saveFailed);
    } finally {
      setBusy(null);
    }
  };

  const handleShare = async () => {
    if (busy) return;
    setBusy('share');
    setError(null);
    setSuccess(null);
    try {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 30));
      const result = await shareScanImage(item, edits, settings, pageIndex, exportOptions);
      if (result === 'shared') {
        setSuccess({ title: copy.shareImage, note: copy.savedNote });
        onNotify('success', copy.shareImage);
      } else if (result === 'unsupported') {
        // Browsers without file sharing still get a working direct download.
        const res = await downloadScanImage(item, edits, settings, pageIndex, exportOptions);
        setSuccess({
          title: copy.savedTitle,
          note: copy.savedNote,
          detail: `${res.fileName} · ${res.width} × ${res.height} px · ${formatBytes(res.bytes)}`,
        });
        onNotify('success', `${copy.savedTitle}: ${res.fileName}`);
      }
    } catch {
      setError(copy.saveFailed);
      onNotify('error', copy.saveFailed);
    } finally {
      setBusy(null);
    }
  };

  const presetButton = (active: boolean) =>
    `min-h-11 rounded-lg border px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
      active
        ? 'border-blue-600 bg-blue-600 text-white'
        : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cj-save-image-title"
      onClick={() => !busy && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="cj-save-image-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              {copy.title}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{copy.subtitle}</p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={onClose}
            aria-label={t.common.close}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto cj-scroll px-5 sm:px-6 py-5 space-y-5">
          {success && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3"
            >
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                  {success.title}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
                  {success.note}
                </p>
                {success.detail && (
                  <p className="mt-1 break-all font-mono text-[11px] text-emerald-700/90 dark:text-emerald-300/90">
                    {success.detail}
                  </p>
                )}
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs font-medium leading-relaxed text-amber-800 dark:text-amber-200"
            >
              {error}
            </div>
          )}

          <section>
            <h3 className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-400">
              {copy.format}
            </h3>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label={copy.format}>
              {FORMAT_OPTIONS.map(({ value, labelKey }) => {
                const unsupported = value === 'image/webp' && !formatSupport.webp;
                const active = settings.format === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    disabled={unsupported}
                    onClick={() => setFormat(value)}
                    className={`${presetButton(active)} min-h-12 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    {copy[labelKey]}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {settings.format === 'image/webp' && !formatSupport.webp
                ? copy.webpUnsupported
                : formatNote}
            </p>
          </section>

          <section>
            <h3 className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-400">
              {copy.resolution}
            </h3>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label={copy.resolution}>
              {RESOLUTION_OPTIONS.map(({ value, labelKey }) => {
                const active = settings.resolution === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateSettings({ ...settings, resolution: value })}
                    className={`${presetButton(active)} min-h-12 text-[11px] leading-tight`}
                  >
                    {copy[labelKey]}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              <span className="text-slate-500 dark:text-slate-400">{copy.outputDims}: </span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                {plan.outputWidth} × {plan.outputHeight} px
              </span>
              {edits.cropApplied && (
                <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">
                  ({item.originalWidth} × {item.originalHeight} px {t.scanner.review.original.toLowerCase()})
                </span>
              )}
            </p>
          </section>

          {!isPng && (
            <section>
              <h3 className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-400">
                {copy.quality}
              </h3>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label={copy.quality}>
                {(['high', 'standard', 'custom'] as QualityPreset[]).map((preset) => {
                  const active = qualityPreset === preset;
                  const label =
                    preset === 'high'
                      ? copy.qualityHigh
                      : preset === 'standard'
                        ? copy.qualityStandard
                        : copy.qualityCustom;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setQualityPreset(preset)}
                      className={`${presetButton(active)} min-h-12 text-[11px] leading-tight`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {qualityPreset === 'custom' && (
                <label className="mt-3 block rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                  <span className="mb-2 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span>{copy.qualityValue}</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {Math.round(settings.quality * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={1}
                    step={0.01}
                    value={settings.quality}
                    onChange={(e) => updateSettings({ ...settings, quality: Number(e.target.value) })}
                    className="w-full accent-blue-600"
                    aria-label={copy.qualityValue}
                  />
                </label>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {qualityLabel} · {Math.round(settings.quality * 100)}%
              </p>
            </section>
          )}
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 px-5 sm:px-6 py-4 space-y-2.5">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={Boolean(busy) || !activeFormatSupported}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {busy === 'save' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>
              {busy === 'save'
                ? copy.exporting
                : `${copy.saveImage} (${copy[formatKeyFor(settings.format)]})`}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleShare()}
            disabled={Boolean(busy) || !activeFormatSupported}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-sm font-medium text-slate-800 dark:text-slate-100 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            {busy === 'share' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Share2 className="h-4 w-4" />
            )}
            <span>{copy.shareImage}</span>
          </button>

          {shareSupported ? (
            <p className="text-center text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {copy.directSaveNote}
            </p>
          ) : (
            <p className="text-center text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {copy.shareFallbackNote}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
