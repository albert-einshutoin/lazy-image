const assert = require('node:assert/strict');
const { selectMatches } = require('../benchmarks/quality-matched.bench');
const { resolveRoot } = require('../helpers/paths');
const { calculateQualityMetrics } = require('../helpers/quality');
const { ImageEngine } = require('../../index');
const sharp = require('sharp');

const candidates = [
  { quality: 20, bytes: 110, ssim: 0.91 },
  { quality: 40, bytes: 90, ssim: 0.92 },
  { quality: 60, bytes: 100, ssim: 0.94 },
  { quality: 80, bytes: 120, ssim: 0.99 },
];
// Non-monotonic size/quality must not make a binary search skip the best candidate.
assert.deepEqual(selectMatches(candidates, 0.92, 100), {
  qualityMatched: candidates[1], byteMatched: candidates[2],
});
assert.deepEqual(selectMatches(candidates, 1, 89), {
  qualityMatched: null, byteMatched: null,
});
assert.deepEqual(selectMatches([], 0.9, 100), { qualityMatched: null, byteMatched: null });
assert.throws(() => selectMatches([{ bytes: 1, ssim: NaN }], 0.9, 100), /candidate/);
assert.throws(() => selectMatches(candidates, NaN, 100), /target/);
assert.throws(() => selectMatches(candidates, 0.9, 0), /target/);
console.log('quality-matched selection checks passed');
const { distribution } = require('../helpers/benchmark-corpus');
assert.deepEqual(distribution([9,1,3]), {samples:[9,1,3],p50:3,p90:9,worst:9});
assert.throws(()=>distribution([NaN]), /measurement/);
assert.throws(()=>distribution([]), /measurement/);
// ssim.js can overshoot 1 by one ULP for an exact match; keep the raw measurement.
assert.equal(selectMatches([{bytes:1,ssim:1+Number.EPSILON}],1,1).qualityMatched.ssim,1+Number.EPSILON);
assert.throws(()=>selectMatches([{bytes:1,ssim:1.001}],1,1),/candidate/);

async function checkEncodeTargets() {
  const { entries } = require('../benchmarks/corpus/release-manifest.json');
  for (const id of ['alpha-1', 'alpha-2', 'transparent-avif']) {
    const input = resolveRoot(entries.find(entry => entry.id === id).path);
    const reference = await sharp(input).rotate().resize(320, null, { withoutEnlargement: true })
      .flatten({ background: '#fff' }).png().toBuffer();
    const output = await ImageEngine.from(reference).toBuffer('avif', 100);
    const anchor = await sharp(reference).avif({ quality: 60 }).toBuffer();
    const actual = await calculateQualityMetrics(output, reference);
    const target = await calculateQualityMetrics(anchor, reference);
    assert.ok(actual.ssim >= target.ssim, `${id} AVIF SSIM ${actual.ssim} < ${target.ssim}`);
    if (id === 'transparent-avif') {
      assert.ok(output.length <= anchor.length, 'tiny AVIF exceeds the anchor');
      const jpeg = await ImageEngine.from(reference).toBuffer('jpeg', 80);
      const jpegAnchor = await sharp(reference).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
      assert.ok(jpeg.length <= jpegAnchor.length, 'tiny JPEG exceeds the anchor');
      assert.equal((await calculateQualityMetrics(jpeg, reference)).ssim, 1);
    }
  }
}
checkEncodeTargets().catch(error => { console.error(error); process.exitCode = 1; });
