// Format conversion: JPEG/PNG/WebP/AVIF output, lossless PNG, quality bounds,
// encode() shape, and the supported input set (AVIF is output-only).
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { check, expectError, fixture, loadLazyImage, outputDir, summary } from './lib/harness.mjs';
import { countMismatches, decodePng, isobmffBrands } from './lib/image-probe.mjs';

const li = loadLazyImage();
const { ImageEngine, inspectFile, inspect, getErrorCategory, ErrorCategory } = li;
const out = outputDir('format-conversion');
const jpegInput = fixture('test_100KB_1057x1057.jpg');
const pngInput = fixture('test_100KB_1188x1188.png');
const avifInput = fixture('test_95KB.avif');
const fromJpeg = () => ImageEngine.fromPathAsync(jpegInput);

await check('JPEG -> WebP (format and size read back from the file)', async () => {
  const file = path.join(out, 'converted.webp');
  await (await fromJpeg()).resize(800).toFile(file, 'webp', 80);
  const meta = inspectFile(file);
  assert.deepEqual([meta.format, meta.width, meta.height], ['webp', 800, 800]);
});

await check('PNG -> JPEG (format and size read back from the file)', async () => {
  const file = path.join(out, 'converted.jpg');
  await (await ImageEngine.fromPathAsync(pngInput)).resize(600).toFile(file, 'jpeg', 85);
  const meta = inspectFile(file);
  assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 600, 600]);
});

await check('JPEG -> AVIF (ISOBMFF ftyp brand is avif)', async () => {
  const data = await (await fromJpeg()).resize(400).toBuffer('avif', 60);
  const brands = isobmffBrands(data);
  assert.ok(brands && brands.includes('avif'), `ftyp brands: ${JSON.stringify(brands)}`);
  return `ftyp brands: ${brands.join(',')}`;
});

await check('PNG -> PNG is lossless (every pixel equals the source)', async () => {
  const source = decodePng(readFileSync(pngInput));
  const result = decodePng(await (await ImageEngine.fromPathAsync(pngInput)).toBuffer('png'));
  assert.deepEqual([result.width, result.height], [source.width, source.height]);
  assert.equal(countMismatches(result, source, (x, y) => [x, y]), 0);
});

await check('higher JPEG quality gives a larger file (95 > 40)', async () => {
  const high = await (await fromJpeg()).toBuffer('jpeg', 95);
  const low = await (await fromJpeg()).toBuffer('jpeg', 40);
  assert.ok(high.length > low.length, `q95=${high.length} q40=${low.length}`);
  return `q95=${high.length} bytes, q40=${low.length} bytes`;
});

await check('JPEG quality 20 is accepted (valid range is 1-100)', async () => {
  const data = await (await fromJpeg()).toBuffer('jpeg', 20);
  assert.equal(inspect(data).format, 'jpeg');
});

await check('quality 0 and 101 are rejected with E400 (UserError)', async () => {
  for (const quality of [0, 101]) {
    const err = await expectError(async () => (await fromJpeg()).toBuffer('jpeg', quality));
    assert.equal(err.errorCode, 'E400', `quality ${quality}`);
    assert.equal(getErrorCategory(err), ErrorCategory.UserError, `quality ${quality}`);
  }
});

await check('encode() returns only { data } (no metrics)', async () => {
  const result = await (await fromJpeg()).resize(200).encode({ format: 'webp', quality: 80 });
  assert.deepEqual(Object.keys(result), ['data']);
  assert.equal(inspect(result.data).format, 'webp');
});

await check('supported formats: AVIF is output-only', async () => {
  assert.deepEqual([...li.supportedInputFormats()].sort(), ['jpeg', 'jpg', 'png', 'webp']);
  assert.ok(li.supportedOutputFormats().includes('avif'));
});

await check('decoding an AVIF input fails with E131 (CodecError)', async () => {
  const err = await expectError(async () => (await ImageEngine.fromPathAsync(avifInput)).toBuffer('png'));
  assert.equal(err.errorCode, 'E131');
  assert.equal(getErrorCategory(err), ErrorCategory.CodecError);
});

summary();
