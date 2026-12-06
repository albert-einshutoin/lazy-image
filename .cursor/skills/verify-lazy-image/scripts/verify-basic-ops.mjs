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
const wideInput = fixture('test_38kb_input.jpg'); // 1250x937
const source = decodePng(readFileSync(pngInput));

// Non-square region so a 90° rotation must swap width and height.
const REGION = { x: 100, y: 50, width: 300, height: 200 };
const engine = () => ImageEngine.fromPathAsync(pngInput);
const regionPng = async (chain) => decodePng(await chain((await engine()).crop(REGION.x, REGION.y, REGION.width, REGION.height)).toBuffer('png'));
const region = await regionPng((e) => e);

await check('resize keeps aspect ratio (1250x937 -> 800x600 JPEG)', async () => {
  const src = inspectFile(wideInput);
  assert.deepEqual([src.width, src.height], [1250, 937], 'input must be non-square');
  const file = path.join(out, 'resized.jpg');
  await (await ImageEngine.fromPathAsync(wideInput)).resize(800).toFile(file, 'jpeg', 85);
  const meta = inspectFile(file);
  assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 800, Math.round((937 * 800) / 1250)]);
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

// Chain on the lossless PNG. Each step is checked against references built with
// separate calls: the output must equal (resize -> grayscale) of the source,
// cropped at CHAIN_CROP and turned 90° clockwise, pixel for pixel.
const CHAIN_WIDTH = 594; // 1188 / 2
const CHAIN_CROP = { x: 100, y: 50, width: 300, height: 200 };
await check('chained resize -> crop -> rotate 90 -> grayscale applies every step', async () => {
  const run = async (chain) => decodePng(await chain(await engine()).toBuffer('png'));
  const chained = await run((e) => e.resize(CHAIN_WIDTH).crop(CHAIN_CROP.x, CHAIN_CROP.y, CHAIN_CROP.width, CHAIN_CROP.height).rotate(90).grayscale());
  const resizedGray = await run((e) => e.resize(CHAIN_WIDTH).grayscale());
  const fullGray = await run((e) => e.grayscale());
  const resizedColor = await run((e) => e.resize(CHAIN_WIDTH));
  assert.deepEqual([resizedGray.width, resizedGray.height], [CHAIN_WIDTH, CHAIN_WIDTH]);
  // rotate: dimensions swap; crop: size equals the crop box.
  assert.deepEqual([chained.width, chained.height], [CHAIN_CROP.height, CHAIN_CROP.width]);
  // out(x, y) = cropped(y, H-1-x), cropped(u, v) = resized(u + cx, v + cy)
  const map = (x, y) => [y + CHAIN_CROP.x, CHAIN_CROP.height - 1 - x + CHAIN_CROP.y];
  assert.equal(countMismatches(chained, resizedGray, map), 0, 'chained output differs from crop+rotate of resize+grayscale');
  // Guards: each alternative must give a different image, so the match above
  // proves resize, the crop offset, the rotation and grayscale all took effect.
  assert.notEqual(countMismatches(chained, fullGray, map), 0, 'resize had no visible effect at the crop');
  assert.notEqual(countMismatches(chained, resizedGray, (x, y) => [y, CHAIN_CROP.height - 1 - x]), 0, 'crop offset had no visible effect');
  const counterClockwise = (x, y) => [CHAIN_CROP.width - 1 - y + CHAIN_CROP.x, x + CHAIN_CROP.y];
  assert.notEqual(countMismatches(chained, resizedGray, counterClockwise), 0, 'rotation direction is not distinguishable');
  assert.ok(isGrayscale(chained), 'chained output still has colored pixels');
  assert.ok(hasColor(resizedColor), 'resized source must contain color for the grayscale step to mean anything');
  return `${chained.width}x${chained.height}, every pixel equals the step-by-step reference`;
});

summary();
