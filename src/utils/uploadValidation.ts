export const MAX_IMAGE_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_FILE_MB = Math.round(MAX_IMAGE_FILE_BYTES / (1024 * 1024));

export const SCAN_IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'] as const;
export const SCAN_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';
const SCAN_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)$/i;

export const CONVERTER_IMAGE_MIMES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/avif',
  'image/tiff',
] as const;
const CONVERTER_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|bmp|avif|tiff?)$/i;

export interface FileIdentity {
  name: string;
  size: number;
}

export type UploadRejectReason = 'unsupported-type' | 'too-large' | 'empty' | 'duplicate';

export interface RejectedUpload {
  file: File;
  reason: UploadRejectReason;
}

export interface UploadValidationResult {
  accepted: File[];
  rejected: RejectedUpload[];
  unsupported: File[];
  tooLarge: File[];
  duplicates: File[];
}

export interface ImageValidationOptions {
  /** Files already queued so re-selected duplicates can be skipped. */
  existing?: FileIdentity[];
  maxBytes?: number;
  allowedMimes?: readonly string[];
  extensionPattern?: RegExp;
}

export function formatFileSizeMb(bytes: number): number {
  return Math.max(1, Math.round(bytes / (1024 * 1024)));
}

/**
 * Checks the browser-provided MIME type first and only falls back to the file
 * extension when the MIME type is missing (some mobile browsers leave it blank).
 */
export function isSupportedImageFile(
  file: Pick<File, 'type' | 'name'>,
  allowedMimes: readonly string[] = SCAN_IMAGE_MIMES,
  extensionPattern: RegExp = SCAN_IMAGE_EXTENSIONS,
): boolean {
  const type = (file.type || '').toLowerCase();
  if (type) return allowedMimes.includes(type);
  return extensionPattern.test(file.name || '');
}

export function fileFingerprint(file: FileIdentity): string {
  return `${file.name.trim().toLowerCase()}::${file.size}`;
}

/**
 * Validate a batch of image files against type, size, empty-file, and duplicate
 * rules. Never throws; rejected files are reported with a reason so the UI can
 * tell the user exactly what was skipped instead of failing silently.
 */
export function validateImageFiles(
  files: File[],
  options: ImageValidationOptions = {},
): UploadValidationResult {
  const maxBytes = options.maxBytes ?? MAX_IMAGE_FILE_BYTES;
  const existing = options.existing ?? [];
  const seen = new Set(existing.map(fileFingerprint));
  const accepted: File[] = [];
  const rejected: RejectedUpload[] = [];
  const unsupported: File[] = [];
  const tooLarge: File[] = [];
  const duplicates: File[] = [];

  for (const file of files) {
    if (!isSupportedImageFile(file, options.allowedMimes, options.extensionPattern)) {
      unsupported.push(file);
      rejected.push({ file, reason: 'unsupported-type' });
      continue;
    }
    if (file.size <= 0) {
      rejected.push({ file, reason: 'empty' });
      continue;
    }
    if (file.size > maxBytes) {
      tooLarge.push(file);
      rejected.push({ file, reason: 'too-large' });
      continue;
    }
    const fingerprint = fileFingerprint(file);
    if (seen.has(fingerprint)) {
      duplicates.push(file);
      rejected.push({ file, reason: 'duplicate' });
      continue;
    }
    seen.add(fingerprint);
    accepted.push(file);
  }

  return { accepted, rejected, unsupported, tooLarge, duplicates };
}

export function validateScanImageFiles(
  files: File[],
  existing: FileIdentity[] = [],
  maxBytes: number = MAX_IMAGE_FILE_BYTES,
): UploadValidationResult {
  return validateImageFiles(files, { existing, maxBytes });
}

export function validateConverterImageFiles(
  files: File[],
  existing: FileIdentity[] = [],
  maxBytes: number = MAX_IMAGE_FILE_BYTES,
): UploadValidationResult {
  return validateImageFiles(files, {
    existing,
    maxBytes,
    allowedMimes: CONVERTER_IMAGE_MIMES,
    extensionPattern: CONVERTER_IMAGE_EXTENSIONS,
  });
}
