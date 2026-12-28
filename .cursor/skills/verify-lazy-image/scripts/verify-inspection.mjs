// Inspection: metadata from the header via inspect(buffer) and inspectFile(path),
// including EXIF orientation and the error codes for bad input.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, expectErrorCode, fixture, loadLazyImage, outputDir, summary } from './lib/harness.mjs';

const { ImageEngine, inspect, inspectFile, inspectFileAsync } = loadLazyImage();
const out = outputDir('inspection');
const jpeg = fixture('test_100KB_1057x1057.jpg');
const png = fixture('test_100KB_1188x1188.png');
const HEADER_BYTES = 4096;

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

await check('inspectFileAsync returns a Promise (even across process.chdir), rejects bad files, and throws E400 sync on blank path', async () => {
  const p1 = inspectFileAsync(jpeg);
  assert.ok(p1 instanceof Promise, 'inspectFileAsync must return a Promise');
  assert.deepEqual(await p1, inspectFile(jpeg));
  const p2 = inspectFileAsync(fixture('test_with_exif.jpg'));
  assert.ok(p2 instanceof Promise, 'inspectFileAsync(exif) must return a Promise');
  assert.deepEqual(await p2, inspectFile(fixture('test_with_exif.jpg')));

  const origCwd = process.cwd();
  let pending;
  try {
    process.chdir(path.dirname(jpeg));
    pending = inspectFileAsync(path.basename(jpeg));
    assert.ok(pending instanceof Promise, 'inspectFileAsync(relative) must return a Promise');
    process.chdir(out);
  } finally {
    process.chdir(origCwd);
  }
  assert.deepEqual(await pending, inspectFile(jpeg));

  let missingPromise;
  try {
    missingPromise = inspectFileAsync(path.join(out, 'does-not-exist.jpg'));
  } catch (syncErr) {
    assert.fail(`inspectFileAsync threw synchronously on missing path: ${syncErr.message}`);
  }
  assert.ok(missingPromise instanceof Promise, 'inspectFileAsync(missing) must return a Promise');
  await expectErrorCode(() => missingPromise, 'E101', 'ResourceLimit');

  let avifPromise;
  try {
    avifPromise = inspectFileAsync(fixture('test_95KB.avif'));
  } catch (syncErr) {
    assert.fail(`inspectFileAsync threw synchronously on AVIF path: ${syncErr.message}`);
  }
  assert.ok(avifPromise instanceof Promise, 'inspectFileAsync(avif) must return a Promise');
  await expectErrorCode(() => avifPromise, 'E111', 'CodecError');

  let emptyThrewSync = false;
  const callBlank = () => { try { inspectFileAsync(' '); } catch (err) { emptyThrewSync = true; throw err; } };
  await expectErrorCode(callBlank, 'E400', 'UserError');
  assert.ok(emptyThrewSync, 'inspectFileAsync(" ") must throw E400 synchronously before returning a Promise');
});

await check('inspect and inspectFile read size from the header alone (first 4 KiB of a 5000x5000 JPEG)', async () => {
  // The truncated bytes hold the JPEG header but almost none of the pixel data:
  // decoding them must fail, while inspection still reports the full size.
  const head = readFileSync(fixture('test_3.2MB_5000x5000.jpg')).subarray(0, HEADER_BYTES);
  const headFile = path.join(out, 'header-only.jpg');
  writeFileSync(headFile, head);
  await expectErrorCode(async () => ImageEngine.from(head).toBuffer('png'), 'E131', 'CodecError', 'truncated bytes must not be decodable');
  for (const meta of [inspect(head), inspectFile(headFile)]) {
    assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 5000, 5000]);
  }
  return `${HEADER_BYTES} of 3.2 MB read; pixel decode of the same bytes fails with E131`;
});

await check('inspectFile averages < 5 ms per call over 100 calls', async () => {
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
  await expectErrorCode(() => inspect(Buffer.from('not an image')), 'E131', 'CodecError');
});

await check('inspectFile of AVIF and GIF fails with E111 (CodecError)', async () => {
  const gif = path.join(out, 'tiny.gif');
  writeFileSync(gif, Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
  for (const file of [fixture('test_95KB.avif'), gif]) {
    await expectErrorCode(() => inspectFile(file), 'E111', 'CodecError', file);
  }
});

await check('inspectFile of a missing path fails with E101 (ResourceLimit)', async () => {
  await expectErrorCode(() => inspectFile(path.join(out, 'does-not-exist.jpg')), 'E101', 'ResourceLimit');
});

summary();
