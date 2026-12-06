// Responsive output: toFilesResponsive() widths/srcset, toPlaceholder(), and
// compileImage() manifests checked against the files actually written.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { check, expectError, fixture, loadLazyImage, outputDir, summary } from './lib/harness.mjs';

const { ImageEngine, compileImage, inspect, inspectFile, getErrorCategory, ErrorCategory } = loadLazyImage();
const out = outputDir('responsive-images');
const input = fixture('test_100KB_1057x1057.jpg');
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const WIDTHS = [1024, 320, 640]; // deliberately unsorted: output keeps input order

await check('toFilesResponsive writes one file per width, in input order', async () => {
  const dir = path.join(out, 'responsive');
  mkdirSync(dir, { recursive: true }); // the parent directory must already exist
  const result = await (await ImageEngine.fromPathAsync(input)).toFilesResponsive(
    path.join(dir, 'hero-{width}.webp'), { widths: WIDTHS, format: 'webp', quality: 80 }, '/images/hero-{width}.webp');
  assert.deepEqual(result.files.map((f) => f.width), WIDTHS);
  for (const file of result.files) {
    const meta = inspectFile(file.path);
    assert.deepEqual([meta.format, meta.width], ['webp', file.width], file.path);
    assert.equal(readFileSync(file.path).length, file.bytesWritten, file.path);
  }
  assert.equal(result.srcset, WIDTHS.map((w) => `/images/hero-${w}.webp ${w}w`).join(', '));
  return `srcset: ${result.srcset}`;
});

await check('toPlaceholder() returns a 16x16 WebP data URL under 1 KB', async () => {
  const p = await (await ImageEngine.fromPathAsync(input)).toPlaceholder();
  assert.deepEqual([p.width, p.height], [16, 16]);
  assert.ok(p.bytes < 1024, `${p.bytes} bytes`);
  assert.ok(p.dataUrl.startsWith('data:image/webp;base64,'));
  const decoded = inspect(Buffer.from(p.dataUrl.split(',')[1], 'base64'));
  assert.deepEqual([decoded.format, decoded.width, decoded.height], ['webp', 16, 16]);
  return `${p.bytes} bytes`;
});

await check('toPlaceholder({ size: 32 }) returns a 32x32 WebP', async () => {
  const p = await (await ImageEngine.fromPathAsync(input)).toPlaceholder({ size: 32 });
  assert.deepEqual([p.width, p.height], [32, 32]);
});

await check('compileImage writes the artifacts, placeholder and manifest it reports', async () => {
  const dir = path.join(out, 'compiled');
  rmSync(dir, { recursive: true, force: true }); // compileImage requires a new directory
  const manifest = await compileImage({ inputPath: input, outputDir: dir, policy: { widths: [320, 640], formats: ['webp'], placeholder: true } });
  assert.equal(manifest.schemaVersion, 1);
  assert.deepEqual(manifest.artifacts.map((a) => [a.path, a.width]), [['image-320.webp', 320], ['image-640.webp', 640]]);
  for (const artifact of manifest.artifacts) {
    const file = path.join(dir, artifact.path);
    assert.equal(sha256(file), artifact.sha256, artifact.path);
    assert.equal(inspectFile(file).width, artifact.width, artifact.path);
  }
  assert.ok(existsSync(path.join(dir, 'manifest.json')), 'manifest.json missing');
  assert.equal(sha256(path.join(dir, manifest.placeholder.path)), manifest.placeholder.sha256);
  assert.deepEqual([manifest.metadata.exif, manifest.metadata.gps], ['stripped', 'stripped']);
});

await check('compileImage with widths [] fails with E400 and publishes nothing', async () => {
  const dir = path.join(out, 'compiled-empty');
  rmSync(dir, { recursive: true, force: true });
  const err = await expectError(() => compileImage({ inputPath: input, outputDir: dir, policy: { widths: [] } }));
  assert.equal(err.errorCode, 'E400');
  assert.equal(getErrorCategory(err), ErrorCategory.UserError);
  assert.ok(!existsSync(dir), 'output directory was created');
});

summary();
