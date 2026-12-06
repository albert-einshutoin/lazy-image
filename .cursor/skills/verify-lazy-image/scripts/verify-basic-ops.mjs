// Basic operations: resize, crop, rotate, flipH, flipV, grayscale, chaining.
// Pixel checks use the PNG fixture and PNG output (lossless), decoded by
// image-probe.mjs, so each geometric claim is checked pixel by pixel.
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { check, expectError, fixture, loadLazyImage, outputDir, summary } from './lib/harness.mjs';
import { countMismatches, decodePng, hasColor, isGrayscale } from './lib/image-probe.mjs';

const { ImageEngine, inspectFile, getErrorCategory, ErrorCategory } = loadLazyImage();
const out = outputDir('basic-operations');
const jpegInput = fixture('test_100KB_1057x1057.jpg');
const pngInput = fixture('test_100KB_1188x1188.png');
const source = decodePng(readFileSync(pngInput));

// Non-square region so a 90° rotation must swap width and height.
const REGION = { x: 100, y: 50, width: 300, height: 200 };
const engine = () => ImageEngine.fromPathAsync(pngInput);
const regionPng = async (chain) => decodePng(await chain((await engine()).crop(REGION.x, REGION.y, REGION.width, REGION.height)).toBuffer('png'));
const region = await regionPng((e) => e);

await check('resize keeps aspect ratio (1057x1057 -> 800x800 JPEG)', async () => {
  const file = path.join(out, 'resized.jpg');
  await (await ImageEngine.fromPathAsync(jpegInput)).resize(800).toFile(file, 'jpeg', 85);
  const meta = inspectFile(file);
  assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 800, 800]);
});

await check('resize fill forces exact box (600x300)', async () => {
  const file = path.join(out, 'resized-fill.jpg');
  await (await ImageEngine.fromPathAsync(jpegInput)).resize(600, 300, 'fill').toFile(file, 'jpeg', 85);
  const meta = inspectFile(file);
  assert.deepEqual([meta.width, meta.height], [600, 300]);
});

await check('crop returns the exact source region (pixel-equal)', async () => {
  assert.deepEqual([region.width, region.height], [REGION.width, REGION.height]);
  assert.equal(countMismatches(region, source, (x, y) => [x + REGION.x, y + REGION.y]), 0);
});

await check('crop out of bounds is rejected with E200 (UserError)', async () => {
  const err = await expectError(async () => (await engine()).crop(1000, 1000, 400, 400).toBuffer('png'));
  assert.equal(err.errorCode, 'E200');
  assert.equal(getErrorCategory(err), ErrorCategory.UserError);
});

await check('rotate 90 swaps dimensions and turns pixels clockwise', async () => {
  const rotated = await regionPng((e) => e.rotate(90));
  assert.deepEqual([rotated.width, rotated.height], [REGION.height, REGION.width]);
  assert.equal(countMismatches(rotated, region, (x, y) => [y, region.height - 1 - x]), 0);
});

await check('rotate 180 maps every pixel to the opposite corner', async () => {
  const rotated = await regionPng((e) => e.rotate(180));
  assert.deepEqual([rotated.width, rotated.height], [REGION.width, REGION.height]);
  assert.equal(countMismatches(rotated, region, (x, y) => [region.width - 1 - x, region.height - 1 - y]), 0);
});

await check('rotate 45 is rejected with E202 (UserError)', async () => {
  const err = await expectError(async () => (await engine()).rotate(45).toBuffer('png'));
  assert.equal(err.errorCode, 'E202');
  assert.equal(getErrorCategory(err), ErrorCategory.UserError);
});

await check('flipH mirrors pixels left-right', async () => {
  // Guard: the region must not already be left-right symmetric.
  assert.notEqual(countMismatches(region, region, (x, y) => [region.width - 1 - x, y]), 0);
  const flipped = await regionPng((e) => e.flipH());
  assert.equal(countMismatches(flipped, region, (x, y) => [region.width - 1 - x, y]), 0);
});

await check('flipV mirrors pixels top-bottom', async () => {
  assert.notEqual(countMismatches(region, region, (x, y) => [x, region.height - 1 - y]), 0);
  const flipped = await regionPng((e) => e.flipV());
  assert.equal(countMismatches(flipped, region, (x, y) => [x, region.height - 1 - y]), 0);
});

await check('grayscale removes all color (R=G=B for every pixel)', async () => {
  assert.ok(hasColor(region), 'source region must contain color for this check to mean anything');
  const gray = await regionPng((e) => e.grayscale());
  assert.deepEqual([gray.width, gray.height], [REGION.width, REGION.height]);
  assert.ok(isGrayscale(gray), 'output still has colored pixels');
});

await check('chained resize -> crop -> rotate 90 -> grayscale', async () => {
  const file = path.join(out, 'chained.png');
  await (await ImageEngine.fromPathAsync(jpegInput)).resize(800).crop(100, 100, 400, 300).rotate(90).grayscale().toFile(file, 'png');
  const result = decodePng(readFileSync(file));
  assert.deepEqual([result.width, result.height], [300, 400]);
  assert.ok(isGrayscale(result), 'chained output still has colored pixels');
});

summary();
