const assert = require('node:assert/strict');
const { selectMatches, qualities } = require('../benchmarks/quality-matched.bench');
const { checkJointMatches } = require('../benchmarks/release-evidence');
const { resolveRoot } = require('../helpers/paths');
const { calculateQualityMetrics } = require('../helpers/quality');
const { ImageEngine } = require('../../index');
const sharp = require('sharp');

const targetFor = (ssim, maxBytes, quality = 80) => ({ ssim, maxBytes, quality });
const candidates = [
  { quality: 20, bytes: 110, ssim: 0.91 },
  { quality: 40, bytes: 90, ssim: 0.92 },
  { quality: 60, bytes: 100, ssim: 0.94 },
  { quality: 80, bytes: 120, ssim: 0.99 },
];
// Non-monotonic size/quality must not make a binary search skip the best candidate.
assert.deepEqual(selectMatches(candidates, targetFor(0.92, 100)), {
  qualityMatched: candidates[1], byteMatched: candidates[2], jointMatched: candidates[2], fixedQualityMatched: null,
});
assert.deepEqual(selectMatches(candidates, targetFor(1, 89)), {
  qualityMatched: null, byteMatched: null, jointMatched: null, fixedQualityMatched: null,
});
assert.deepEqual(selectMatches([], targetFor(0.9, 100)), { qualityMatched: null, byteMatched: null, jointMatched: null, fixedQualityMatched: null });
// Distinct files can satisfy each constraint separately while the pair is impossible.
assert.deepEqual(selectMatches(candidates, targetFor(0.99, 100)), {
  qualityMatched: candidates[3], byteMatched: candidates[2], jointMatched: null, fixedQualityMatched: null,
});
assert.equal(selectMatches(candidates, targetFor(0.94, 100)).jointMatched, candidates[2]);
// Replay a complete grid through the release gate. Passing the two
// independent checks must not certify an output that misses either limit.
{
  const referenceSha256 = 'a'.repeat(64);
  const measurements = {
    lazy: { referenceSha256, candidates: qualities.map(quality => quality < 80
      ? { quality, bytes: 90, ssim: 0.90 } : { quality, bytes: 110, ssim: 0.96 }) },
    sharp: { referenceSha256, candidates: qualities.map(quality => ({ quality, bytes: 100, ssim: 0.95 })) },
  };
  const target = { ssim: 0.95, maxBytes: 100, source: 'sharp-anchor', quality: 80 };
  const matches = Object.fromEntries(Object.entries(measurements).map(([engine, data]) =>
    [engine, selectMatches(data.candidates, target)]));
  const row = { id: 'split', format: 'jpeg', measurements, target, matches };
  assert.deepEqual(checkJointMatches({ rows: [row] }), ['split/jpeg/lazy']);
  assert.throws(() => checkJointMatches({ rows: [{ ...row, target: { ...target, maxBytes: 110 } }] }), /split\/jpeg/);
  matches.lazy.jointMatched = matches.lazy.qualityMatched;
  assert.throws(() => checkJointMatches({ rows: [row] }), /incorrect matches/);
  // A higher quality can meet both constraints while the requested one fails.
  measurements.lazy.candidates.find(c => c.quality === 90).bytes = 95;
  matches.lazy = selectMatches(measurements.lazy.candidates, target);
  assert.equal(matches.lazy.jointMatched.quality, 90);
  assert.deepEqual(checkJointMatches({ rows: [row] }), ['split/jpeg/lazy/q80']);
  measurements.lazy.candidates.find(c => c.quality === 80).bytes = 100;
  matches.lazy = selectMatches(measurements.lazy.candidates, target);
  assert.deepEqual(checkJointMatches({ rows: [row] }), []);
  measurements.lazy.candidates.pop();
  assert.throws(() => checkJointMatches({ rows: [row] }), /quality grid/);
}
assert.throws(() => selectMatches([{ bytes: 1, ssim: NaN }], targetFor(0.9, 100)), /candidate/);
assert.throws(() => selectMatches(candidates, targetFor(NaN, 100)), /target/);
assert.throws(() => selectMatches(candidates, targetFor(0.9, 0)), /target/);
console.log('quality-matched selection checks passed');
const { distribution } = require('../helpers/benchmark-corpus');
assert.deepEqual(distribution([9,1,3]), {samples:[9,1,3],p50:3,p90:9,worst:9});
assert.throws(()=>distribution([NaN]), /measurement/);
assert.throws(()=>distribution([]), /measurement/);
// ssim.js can overshoot 1 by one ULP for an exact match; keep the raw measurement.
assert.equal(selectMatches([{bytes:1,ssim:1+Number.EPSILON}], targetFor(1, 1)).qualityMatched.ssim,1+Number.EPSILON);
assert.throws(()=>selectMatches([{bytes:1,ssim:1.001}], targetFor(1, 1)),/candidate/);

async function checkEncodeTargets() {
  const { entries } = require('../benchmarks/corpus/release-manifest.json');
  for (const [id, format, quality] of [['jpeg-verification-io', 'jpeg', 80], ['coffee', 'jpeg', 80],
    ['coffee', 'avif', 60], ['ui-2', 'avif', 60],
    ['illustration-1', 'avif', 60], ['illustration-2', 'avif', 60]]) {
    const input = resolveRoot(entries.find(entry => entry.id === id).path);
    const reference = await sharp(input).rotate().resize(320, null, { withoutEnlargement: true })
      .flatten({ background: '#fff' }).png().toBuffer();
    const output = await ImageEngine.from(reference).toBuffer(format, quality);
    const anchor = await sharp(reference).toFormat(format, format === 'jpeg' ? { quality, mozjpeg: true } : { quality }).toBuffer();
    const actual = await calculateQualityMetrics(output, reference);
    const target = await calculateQualityMetrics(anchor, reference);
    assert.ok(actual.ssim >= target.ssim && output.length <= anchor.length,
      `${id}/${format}: SSIM ${actual.ssim} vs ${target.ssim}, bytes ${output.length} vs ${anchor.length}`);
    if (format === 'jpeg') {
      assert.equal((await sharp(output).metadata()).isProgressive, true, `${id} must stay progressive`);
      const standard = await sharp(reference).jpeg({ quality }).toBuffer();
      assert.ok(output.length <= standard.length && actual.ssim >= (await calculateQualityMetrics(standard, reference)).ssim,
        `${id} JPEG regressed against sharp defaults`);
    }
    if (format === 'avif') {
      assert.ok(output.length > 512);
      assert.equal(output.readUInt32BE(0), 24, 'opaque AVIF should use compact brands');
    }
  }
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
      assert.equal((await sharp(jpeg).metadata()).isProgressive, false, 'tiny JPEG must stay sequential');
      const jpegAnchor = await sharp(reference).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
      assert.ok(jpeg.length <= jpegAnchor.length, 'tiny JPEG exceeds the anchor');
      assert.equal((await calculateQualityMetrics(jpeg, reference)).ssim, 1);
    }
  }
}
checkEncodeTargets().catch(error => { console.error(error); process.exitCode = 1; });
