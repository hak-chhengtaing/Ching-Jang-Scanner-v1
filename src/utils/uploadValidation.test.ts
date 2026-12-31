import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_IMAGE_FILE_BYTES,
  fileFingerprint,
  isSupportedImageFile,
  validateConverterImageFiles,
  validateScanImageFiles,
} from './uploadValidation';

function makeFile(name: string, type: string, size = 1024): File {
  return new File([new Uint8Array(Math.min(size, 8))], name, { type });
}

function fakeFile(name: string, type: string, size: number): File {
  const file = { name, type, size, lastModified: 1 };
  return file as unknown as File;
}

test('accepts JPG, PNG, and WebP images for scanning', () => {
  const files = [
    fakeFile('a.jpg', 'image/jpeg', 1000),
    fakeFile('b.png', 'image/png', 1000),
    fakeFile('c.webp', 'image/webp', 2000),
  ];
  const result = validateScanImageFiles(files);
  assert.equal(result.accepted.length, 3);
  assert.equal(result.rejected.length, 0);
});

test('reports unsupported types instead of dropping them silently', () => {
  const files = [
    fakeFile('ok.png', 'image/png', 1000),
    fakeFile('anim.gif', 'image/gif', 1000),
    fakeFile('vector.svg', 'image/svg+xml', 1000),
    fakeFile('notes.pdf', 'application/pdf', 1000),
  ];
  const result = validateScanImageFiles(files);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.unsupported.length, 3);
  assert.deepEqual(result.unsupported.map((f) => f.name), ['anim.gif', 'vector.svg', 'notes.pdf']);
});

test('falls back to extension when browser MIME type is blank', () => {
  assert.equal(isSupportedImageFile(fakeFile('photo.JPG', '', 100)), true);
  assert.equal(isSupportedImageFile(fakeFile('photo.png', '', 100)), true);
  assert.equal(isSupportedImageFile(fakeFile('scan.txt', '', 100)), false);
  assert.equal(isSupportedImageFile(fakeFile('photo.jpg', 'image/jpeg', 100)), true);
});

test('rejects oversized and empty files with explicit reasons', () => {
  const files = [
    fakeFile('huge.jpg', 'image/jpeg', MAX_IMAGE_FILE_BYTES + 1),
    fakeFile('empty.png', 'image/png', 0),
    fakeFile('fine.png', 'image/png', 2048),
  ];
  const result = validateScanImageFiles(files);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.tooLarge.length, 1);
  assert.equal(result.rejected.find((r) => r.file.name === 'huge.jpg')?.reason, 'too-large');
  assert.equal(result.rejected.find((r) => r.file.name === 'empty.png')?.reason, 'empty');
});

test('deduplicates files already queued and within the same batch', () => {
  const existing = [fakeFile('doc.png', 'image/png', 500)];
  const files = [
    fakeFile('doc.png', 'image/png', 500),
    fakeFile('new.png', 'image/png', 900),
    fakeFile('new.png', 'image/png', 900),
  ];
  const result = validateScanImageFiles(files, existing);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.duplicates.length, 2);
  assert.equal(fileFingerprint(fakeFile('Doc.PNG', 'image/png', 500)), 'doc.png::500');
});

test('converter keeps broader image support but applies size limits', () => {
  const files = [
    fakeFile('photo.tiff', 'image/tiff', 1000),
    fakeFile('photo.avif', 'image/avif', 1000),
    fakeFile('huge.bmp', 'image/bmp', MAX_IMAGE_FILE_BYTES + 10),
    fakeFile('movie.mp4', 'video/mp4', 1000),
  ];
  const result = validateConverterImageFiles(files);
  assert.deepEqual(result.accepted.map((f) => f.name), ['photo.tiff', 'photo.avif']);
  assert.equal(result.tooLarge.length, 1);
  assert.equal(result.unsupported.length, 1);
});

test('File instances are validated the same way', () => {
  const result = validateScanImageFiles([makeFile('scan.jpg', 'image/jpeg', 1024)]);
  assert.equal(result.accepted.length, 1);
});
