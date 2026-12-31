import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Image as ImageIcon,
  Loader2,
  RotateCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { TranslationDict } from '../i18n/translations';
import { formatTranslation } from '../i18n/translations';
import type { ImageOutputFormat } from '../types/scanner';
import { generateId, triggerDownload } from '../utils/canvasEngine';
import {
  convertImageFile,
  type ConvertedImageResult,
  detectBrowserImageFormatSupport,
  downloadConvertedBatchAsZip,
  formatExtensionFromMime,
} from '../utils/imageConverter';
import { formatBytes, sanitizeFilename } from '../utils/pdfUtils';
import {
  MAX_IMAGE_FILE_BYTES,
  validateConverterImageFiles,
} from '../utils/uploadValidation';

interface ImageConverterViewProps {
  t: TranslationDict;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', msg: string) => void;
}

interface QueueItem {
  id: string;
  file: File;
  originalUrl: string;
  status: 'pending' | 'processing' | 'done' | 'error';
  result?: ConvertedImageResult;
  errorMsg?: string;
}

export function ImageConverterView({ t, onNotify }: ImageConverterViewProps) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [outputFormat, setOutputFormat] = useState<ImageOutputFormat>('image/webp');
  const [quality, setQuality] = useState(0.86);
  const [resizeWidth, setResizeWidth] = useState('');
  const [resizeHeight, setResizeHeight] = useState('');
  const [keepAspect, setKeepAspect] = useState(true);
  const [bgColor, setBgColor] = useState('#ffffff');
  const [rotateDeg, setRotateDeg] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const cancelRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const support = useMemo(() => detectBrowserImageFormatSupport(), []);

  // Cleanup object URLs on unmount
  const itemsRef = useRef<QueueItem[]>([]);
  itemsRef.current = items;
  useEffect(() => {
    return () => {
      itemsRef.current.forEach((it) => {
        URL.revokeObjectURL(it.originalUrl);
        if (it.result) URL.revokeObjectURL(it.result.previewUrl);
      });
    };
  }, []);

  const addFiles = (files: File[]) => {
    const validation = validateConverterImageFiles(
      files,
      items.map((item) => item.file),
    );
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
    const valid = validation.accepted;
    if (valid.length === 0) {
      if (validation.rejected.length === 0) onNotify('error', t.dashboard.invalidFile);
      return;
    }
    const additions: QueueItem[] = valid.map((file) => ({
      id: generateId('conv'),
      file,
      originalUrl: URL.createObjectURL(file),
      status: 'pending',
    }));
    setItems((prev) => [...prev, ...additions]);
  };

  const removeItem = (id: string) => {
    setItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) {
        URL.revokeObjectURL(target.originalUrl);
        if (target.result) URL.revokeObjectURL(target.result.previewUrl);
      }
      return prev.filter((i) => i.id !== id);
    });
  };

  const clearAll = () => {
    items.forEach((it) => {
      URL.revokeObjectURL(it.originalUrl);
      if (it.result) URL.revokeObjectURL(it.result.previewUrl);
    });
    setItems([]);
  };

  const runConvertAll = async () => {
    if (items.length === 0) return;
    setConverting(true);
    cancelRef.current = false;
    setProgress({ current: 0, total: items.length });

    const w = resizeWidth.trim() ? Number(resizeWidth) : undefined;
    const h = resizeHeight.trim() ? Number(resizeHeight) : undefined;

    let okCount = 0;
    let fallbackActualExt: string | null = null;
    for (let idx = 0; idx < items.length; idx++) {
      if (cancelRef.current) break;
      const currentItem = items[idx];
      setProgress({ current: idx + 1, total: items.length });
      setItems((prev) =>
        prev.map((it) => (it.id === currentItem.id ? { ...it, status: 'processing', errorMsg: undefined } : it)),
      );

      try {
        const res = await convertImageFile(currentItem.file, {
          format: outputFormat,
          quality,
          width: w && w > 0 ? w : undefined,
          height: h && h > 0 ? h : undefined,
          keepAspectRatio: keepAspect,
          backgroundColor: bgColor,
          rotateDeg,
          flipH,
          flipV,
        });
        if (res.mime !== outputFormat) {
          fallbackActualExt = res.ext.toUpperCase();
        }
        okCount++;
        setItems((prev) =>
          prev.map((it) => {
            if (it.id !== currentItem.id) return it;
            if (it.result) URL.revokeObjectURL(it.result.previewUrl);
            return { ...it, status: 'done', result: res };
          }),
        );
      } catch {
        setItems((prev) =>
          prev.map((it) =>
            it.id === currentItem.id ? { ...it, status: 'error', errorMsg: t.converter.convertFailed } : it,
          ),
        );
      }
    }

    setConverting(false);
    if (cancelRef.current) {
      onNotify('info', t.converter.cancelled);
    } else if (okCount > 0) {
      onNotify('success', `${t.converter.doneCount}: ${okCount}`);
      if (fallbackActualExt) {
        onNotify(
          'warning',
          formatTranslation(t.converter.formatFallbackWarning, {
            requested: formatExtensionFromMime(outputFormat).toUpperCase(),
            actual: fallbackActualExt,
          }),
        );
      }
    }
  };

  const handleDownloadZip = async () => {
    const done = items.filter((i): i is QueueItem & { result: ConvertedImageResult } => Boolean(i.result));
    if (done.length === 0) return;
    await downloadConvertedBatchAsZip(
      done.map((i) => ({ originalName: i.file.name, ext: i.result.ext, blob: i.result.blob })),
      `ching-jang-${formatExtensionFromMime(outputFormat)}`,
    );
    onNotify('success', t.converter.zipReady);
  };

  const opaqueTarget = outputFormat === 'image/jpeg' || outputFormat === 'image/bmp';
  const doneItems = items.filter((i) => i.status === 'done' && i.result);
  const totalOrigBytes = items.reduce((s, i) => s + i.file.size, 0);
  const totalOutBytes = doneItems.reduce((s, i) => s + (i.result?.bytes ?? 0), 0);

  return (
    <div className="flex-1 overflow-y-auto cj-scroll">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6">
        <div>
          <h1 className="cj-page-title font-bold text-slate-950 dark:text-white">
            {t.converter.title}
          </h1>
          <p className="cj-page-subtitle mt-1 text-slate-600 dark:text-slate-400">{t.converter.subtitle}</p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/bmp,image/avif,image/tiff"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 0) addFiles(files);
            e.target.value = '';
          }}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Controls Panel */}
          <aside className="lg:col-span-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                {t.converter.outputFormat}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { mime: 'image/png', label: 'PNG', enabled: support.png },
                    { mime: 'image/jpeg', label: 'JPG', enabled: support.jpeg },
                    { mime: 'image/webp', label: 'WebP', enabled: support.webp },
                    { mime: 'image/bmp', label: 'BMP', enabled: support.bmp },
                    { mime: 'image/avif', label: 'AVIF', enabled: support.avif },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.mime}
                    type="button"
                    disabled={!fmt.enabled}
                    onClick={() => setOutputFormat(fmt.mime)}
                    title={!fmt.enabled ? t.converter.unsupportedFormat : fmt.label}
                    className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      outputFormat === fmt.mime
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : fmt.enabled
                          ? 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          : 'border-slate-200 dark:border-slate-800 text-slate-400 opacity-50 cursor-not-allowed'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {opaqueTarget ? t.converter.opaqueNote : t.converter.transparencyNote}
              </p>
              {!support.avif && (
                <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                  {t.converter.tiffAvifNote}
                </p>
              )}
            </div>

            {outputFormat !== 'image/png' && outputFormat !== 'image/bmp' && (
              <div>
                <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  <span>{t.converter.quality}</span>
                  <span className="font-mono tabular-nums">{Math.round(quality * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.01}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full cj-slider"
                />
              </div>
            )}

            {opaqueTarget && (
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.converter.bgColor}
                </label>
                <div className="flex items-center gap-2">
                  {['#ffffff', '#000000', '#f1f5f9'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setBgColor(c)}
                      aria-label={`Background ${c}`}
                      className={`w-6 h-6 rounded-full border-2 ${
                        bgColor === c ? 'border-blue-600 scale-110' : 'border-slate-300'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                    aria-label={t.converter.bgColor}
                    className="w-7 h-7 rounded cursor-pointer border border-slate-300 dark:border-slate-700 bg-transparent"
                  />
                </div>
              </div>
            )}

            {/* Resize */}
            <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t.converter.resizeOptional}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  max={8000}
                  value={resizeWidth}
                  onChange={(e) => setResizeWidth(e.target.value)}
                  placeholder={t.converter.widthPx}
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
                <input
                  type="number"
                  min={1}
                  max={8000}
                  value={resizeHeight}
                  onChange={(e) => setResizeHeight(e.target.value)}
                  placeholder={t.converter.heightPx}
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepAspect}
                  onChange={(e) => setKeepAspect(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>{t.converter.keepAspect}</span>
              </label>
            </div>

            {/* Quick Transform */}
            <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t.converter.transform}
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setRotateDeg((d) => (d + 90) % 360)}
                  className="inline-flex items-center justify-center gap-1 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span className="font-mono tabular-nums">{rotateDeg}°</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFlipH((v) => !v)}
                  className={`inline-flex items-center justify-center gap-1 py-2 text-xs font-medium rounded-lg border ${
                    flipH
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                  <span>H</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFlipV((v) => !v)}
                  className={`inline-flex items-center justify-center gap-1 py-2 text-xs font-medium rounded-lg border ${
                    flipV
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <FlipVertical2 className="w-3.5 h-3.5" />
                  <span>V</span>
                </button>
              </div>
            </div>

            {/* Primary Actions */}
            <div className="space-y-2 pt-2">
              {converting ? (
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-white"
                >
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {progress.current}/{progress.total} · {t.common.cancel}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={items.length === 0}
                  onClick={runConvertAll}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-45"
                >
                  <ImageIcon className="w-4 h-4" />
                  <span>{t.converter.convertBtn}</span>
                </button>
              )}

              {doneItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleDownloadZip}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                >
                  <Archive className="w-4 h-4" />
                  <span>
                    {t.converter.downloadZip} ({doneItems.length})
                  </span>
                </button>
              )}
            </div>
          </aside>

          {/* Dropzone & Queue */}
          <div className="lg:col-span-8 space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                addFiles(Array.from(e.dataTransfer.files));
              }}
              className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
                isDragging
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
              }`}
            >
              <Upload className="w-8 h-8 mx-auto text-blue-600 dark:text-blue-400" />
              <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                {t.converter.dropTitle}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t.converter.dropSubtitle}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <Upload className="w-4 h-4" />
                  <span>{t.converter.chooseImages}</span>
                </button>
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={clearAll}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                  >
                    <X className="w-4 h-4" />
                    <span>{t.common.clear}</span>
                  </button>
                )}
              </div>
            </div>

            {items.length > 0 && (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-medium tabular-nums">
                    {items.length} {t.converter.filesLoaded} · {formatBytes(totalOrigBytes)}
                  </span>
                  {doneItems.length > 0 && (
                    <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                      → {formatBytes(totalOutBytes)}
                    </span>
                  )}
                </div>

                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                  {items.map((item) => {
                    const origExt = item.file.name.split('.').pop()?.toUpperCase() || 'IMG';
                    return (
                      <li key={item.id} className="p-3 sm:p-4 flex items-center gap-3 sm:gap-4">
                        <div className="w-14 h-14 sm:w-16 sm:h-16 shrink-0 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 cj-canvas-bg flex items-center justify-center">
                          <img
                            src={item.result?.previewUrl || item.originalUrl}
                            alt={item.file.name}
                            className="w-full h-full object-contain"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.file.name}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>
                              {origExt} · {formatBytes(item.file.size)}
                            </span>
                            {item.status === 'processing' && (
                              <span className="inline-flex items-center gap-1 text-blue-600">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                {t.common.loading}
                              </span>
                            )}
                            {item.result && (
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                → {item.result.ext.toUpperCase()} · {formatBytes(item.result.bytes)} ·{' '}
                                {item.result.width}×{item.result.height}
                              </span>
                            )}
                            {item.errorMsg && (
                              <span className="text-red-600 dark:text-red-400">{item.errorMsg}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.result && (
                            <button
                              type="button"
                              onClick={() => {
                                const base = sanitizeFilename(item.file.name.replace(/\.[^.]+$/, ''));
                                triggerDownload(item.result!.blob, `${base}.${item.result!.ext}`);
                              }}
                              aria-label={t.common.download}
                              title={t.common.download}
                              className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/50"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            aria-label={t.common.delete}
                            title={t.common.delete}
                            className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
