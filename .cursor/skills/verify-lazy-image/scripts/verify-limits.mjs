// Resource limits: maxPixels enforcement (E123, ResourceLimit) and the
// public-upload preset's fixed ceiling.
import assert from 'node:assert/strict';
import { check, expectError, fixture, loadLazyImage, summary } from './lib/harness.mjs';

const { ImageEngine, inspect, getErrorCategory, ErrorCategory } = loadLazyImage();
const large = fixture('test_3.2MB_5000x5000.jpg'); // 25,000,000 pixels
const small = fixture('test_100KB_1057x1057.jpg');
const engine = (file) => ImageEngine.fromPathAsync(file);

const assertBlocked = (err) => {
  assert.equal(err.errorCode, 'E123');
  assert.equal(getErrorCategory(err), ErrorCategory.ResourceLimit);
  assert.match(err.message, /\(25000000 pixels\) exceeds limit of 10000000 pixels/);
};

await check('maxPixels 10M rejects a 25M-pixel image with E123 (ResourceLimit)', async () => {
  assertBlocked(await expectError(async () => (await engine(large)).limits({ maxPixels: 10_000_000 }).resize(100).toBuffer('jpeg', 80)));
});

await check('maxPixels 10M allows a 1.1M-pixel image', async () => {
  const data = await (await engine(small)).limits({ maxPixels: 10_000_000 }).resize(100).toBuffer('jpeg', 80);
  assert.equal(inspect(data).width, 100);
});

await check('maxPixels 30M allows the 25M-pixel image', async () => {
  const data = await (await engine(large)).limits({ maxPixels: 30_000_000 }).resize(100).toBuffer('jpeg', 80);
  assert.equal(inspect(data).width, 100);
});

await check('public-upload (40M ceiling) allows the 25M-pixel image', async () => {
  const data = await (await engine(large)).sanitize({ policy: 'public-upload' }).resize(100).toBuffer('webp', 80);
  assert.equal(inspect(data).format, 'webp');
});

await check('public-upload tightened to 10M rejects the 25M-pixel image with E123', async () => {
  assertBlocked(await expectError(async () => (await engine(large)).sanitize({ policy: 'public-upload' }).limits({ maxPixels: 10_000_000 }).resize(100).toBuffer('webp', 80)));
});

await check('public-upload cannot be raised above its ceiling (E400, UserError)', async () => {
  const err = await expectError(async () => (await engine(small)).sanitize({ policy: 'public-upload' }).limits({ maxPixels: 50_000_000 }));
  assert.equal(err.errorCode, 'E400');
  assert.equal(getErrorCategory(err), ErrorCategory.UserError);
  assert.match(err.message, /can only be tightened/);
});

summary();
