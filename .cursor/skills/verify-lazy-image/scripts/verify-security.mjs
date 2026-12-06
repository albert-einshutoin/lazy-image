// Security defaults: metadata stripping, GPS handling, ICC handling, and the
// strict / public-upload policy effects. Metadata is checked by parsing the
// output JPEG bytes (APP1 Exif / APP2 ICC_PROFILE), not by trusting metrics.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { check, expectError, fixture, loadLazyImage, outputDir, skip, summary } from './lib/harness.mjs';
import { exifGpsPointer, exifIfd0Entries, jpegExif, jpegIcc, jpegWithIcc, minimalIccProfile } from './lib/image-probe.mjs';

const { ImageEngine, getErrorCategory, ErrorCategory } = loadLazyImage();
const out = outputDir('security-defaults');
const exifBuffer = readFileSync(fixture('test_with_exif.jpg'));
const profile = minimalIccProfile();
const iccBuffer = jpegWithIcc(readFileSync(fixture('test_100KB_1057x1057.jpg')), profile);

const exifInputTiff = jpegExif(exifBuffer);
const inputGps = exifInputTiff ? exifGpsPointer(exifInputTiff) : null;

await check('fixtures carry the metadata under test', async () => {
  assert.ok(inputGps > 0, 'test_with_exif.jpg must have a non-zero GPS IFD pointer');
  assert.ok(jpegIcc(iccBuffer)?.equals(profile), 'synthesized input must carry the ICC profile');
  assert.ok(!jpegIcc(readFileSync(fixture('test_100KB_1057x1057.jpg'))), 'base JPEG must have no ICC');
  return `input GPS IFD pointer=${inputGps}, input ICC=${profile.length} bytes`;
});

await check('default output strips EXIF and ICC', async () => {
  const fromExif = await ImageEngine.from(exifBuffer).toBuffer('jpeg', 85);
  const fromIcc = await ImageEngine.from(iccBuffer).toBufferWithMetrics('jpeg', 85);
  assert.equal(jpegExif(fromExif), null, 'EXIF present in default output');
  assert.equal(jpegIcc(fromIcc.data), null, 'ICC present in default output');
  assert.equal(fromIcc.metrics.iccOutcome, 'policy-stripped');
});

await check('keepMetadata({ exif: true }) keeps EXIF but zeroes the GPS pointer', async () => {
  const data = await ImageEngine.from(exifBuffer).keepMetadata({ exif: true }).toBuffer('jpeg', 85);
  const tiff = jpegExif(data);
  assert.ok(tiff, 'EXIF missing');
  assert.equal(exifGpsPointer(tiff), 0, 'GPS pointer not zeroed');
  return `IFD0 tags: ${exifIfd0Entries(tiff).map((e) => '0x' + e.tag.toString(16)).join(',')}`;
});

await check('keepMetadata({ exif: true, stripGps: false }) keeps the GPS pointer', async () => {
  const file = path.join(out, 'gps-kept.jpg');
  const data = await ImageEngine.from(exifBuffer).keepMetadata({ exif: true, stripGps: false }).toBuffer('jpeg', 85);
  writeFileSync(file, data);
  const tiff = jpegExif(data);
  assert.ok(tiff, 'EXIF missing');
  assert.equal(exifGpsPointer(tiff), inputGps);
});

await check('keepMetadata({ icc: true }) preserves the exact ICC profile', async () => {
  const { data, metrics } = await ImageEngine.from(iccBuffer).keepMetadata({ icc: true }).toBufferWithMetrics('jpeg', 85);
  assert.ok(jpegIcc(data)?.equals(profile), 'output ICC differs from input');
  assert.equal(metrics.iccOutcome, 'preserved');
});

await check('public-upload keeps a valid ICC profile', async () => {
  const { data, metrics } = await ImageEngine.from(iccBuffer).sanitize({ policy: 'public-upload' }).toBufferWithMetrics('jpeg', 85);
  assert.ok(jpegIcc(data)?.equals(profile), 'ICC not preserved');
  assert.equal(metrics.iccOutcome, 'preserved');
});

await check('public-upload strips EXIF even with keepMetadata({ exif: true, stripGps: false })', async () => {
  const data = await ImageEngine.from(exifBuffer)
    .keepMetadata({ exif: true, stripGps: false })
    .sanitize({ policy: 'public-upload' })
    .toBuffer('jpeg', 85);
  assert.equal(jpegExif(data), null);
});

await check('public-upload limits cannot be loosened or disabled (E400, UserError)', async () => {
  const loosen = await expectError(() => ImageEngine.from(exifBuffer).sanitize({ policy: 'public-upload' }).limits({ maxPixels: 50_000_000 }));
  assert.equal(loosen.errorCode, 'E400');
  assert.equal(getErrorCategory(loosen), ErrorCategory.UserError);
  assert.match(loosen.message, /can only be tightened/);
  const disable = await expectError(() => ImageEngine.from(exifBuffer).sanitize({ policy: 'public-upload' }).limits({ maxBytes: 0 }));
  assert.equal(disable.errorCode, 'E400');
  assert.equal(getErrorCategory(disable), ErrorCategory.UserError);
  assert.match(disable.message, /cannot be disabled/);
});

await check('strict strips EXIF even with keepMetadata({ exif: true })', async () => {
  const data = await ImageEngine.from(exifBuffer).keepMetadata({ exif: true }).sanitize({ policy: 'strict' }).toBuffer('jpeg', 85);
  assert.equal(jpegExif(data), null);
});

await check('strict rejects an embedded ICC profile with E123 (ResourceLimit)', async () => {
  const err = await expectError(() => ImageEngine.from(iccBuffer).sanitize({ policy: 'strict' }).toBuffer('jpeg', 85));
  assert.equal(err.errorCode, 'E123');
  assert.equal(getErrorCategory(err), ErrorCategory.ResourceLimit);
  assert.match(err.message, /ICC/);
});

await check('exiftool cross-check of GPS retention (optional tool)', async () => {
  const probe = spawnSync('exiftool', ['-ver'], { encoding: 'utf8' });
  if (probe.error?.code === 'ENOENT') return skip('exiftool not installed');
  if (probe.error) throw new Error(`exiftool is installed but could not be launched: ${probe.error.code ?? ''} ${probe.error.message}`);
  assert.equal(probe.status, 0, `exiftool -ver exited ${probe.status}: ${probe.stderr}`);
  const result = spawnSync('exiftool', ['-j', '-GPS:all', path.join(out, 'gps-kept.jpg')], { encoding: 'utf8' });
  assert.equal(result.status, 0, `exiftool failed: ${result.stderr}`);
  const [tags] = JSON.parse(result.stdout);
  assert.ok(Object.keys(tags).some((k) => k.startsWith('GPS')), 'exiftool found no GPS tags');
});

summary();
