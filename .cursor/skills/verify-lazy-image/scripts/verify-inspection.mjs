// Inspection: header-only metadata via inspect(buffer) and inspectFile(path),
// including EXIF orientation and the error codes for bad input.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, expectError, fixture, loadLazyImage, outputDir, summary } from './lib/harness.mjs';

const { inspect, inspectFile, getErrorCategory, ErrorCategory } = loadLazyImage();
const out = outputDir('inspection');
const jpeg = fixture('test_100KB_1057x1057.jpg');
const png = fixture('test_100KB_1188x1188.png');

await check('inspectFile reads JPEG and PNG dimensions and format', async () => {
  const j = inspectFile(jpeg);
  const p = inspectFile(png);
  assert.deepEqual([j.format, j.width, j.height], ['jpeg', 1057, 1057]);
  assert.deepEqual([p.format, p.width, p.height], ['png', 1188, 1188]);
  return `jpeg: ${JSON.stringify(j)}`;
});

await check('inspect(buffer) returns the same result as inspectFile(path)', async () => {
  assert.deepEqual(inspect(readFileSync(jpeg)), inspectFile(jpeg));
});

await check('inspectFile is header-only fast (< 5 ms average over 100 calls)', async () => {
  const start = process.hrtime.bigint();
  for (let i = 0; i < 100; i++) inspectFile(jpeg);
  const avgMs = Number(process.hrtime.bigint() - start) / 1e6 / 100;
  assert.ok(avgMs < 5, `${avgMs.toFixed(3)} ms`);
  return `average ${avgMs.toFixed(3)} ms`;
});

await check('inspectFile reports EXIF orientation 6 for test_with_exif.jpg', async () => {
  const meta = inspectFile(fixture('test_with_exif.jpg'));
  assert.equal(meta.orientationKnown, true);
  assert.equal(meta.orientation, 6);
});

await check('inspect of non-image bytes fails with E131 (CodecError)', async () => {
  const err = await expectError(() => inspect(Buffer.from('not an image')));
  assert.equal(err.errorCode, 'E131');
  assert.equal(getErrorCategory(err), ErrorCategory.CodecError);
});

await check('inspectFile of AVIF and GIF fails with E111 (CodecError)', async () => {
  const gif = path.join(out, 'tiny.gif');
  writeFileSync(gif, Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
  for (const file of [fixture('test_95KB.avif'), gif]) {
    const err = await expectError(() => inspectFile(file));
    assert.equal(err.errorCode, 'E111', file);
    assert.equal(getErrorCategory(err), ErrorCategory.CodecError, file);
  }
});

await check('inspectFile of a missing path fails with E101', async () => {
  const err = await expectError(() => inspectFile(path.join(out, 'does-not-exist.jpg')));
  assert.equal(err.errorCode, 'E101');
});

summary();
