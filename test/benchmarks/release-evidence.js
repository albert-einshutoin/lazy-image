const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRoot } = require('../helpers/paths');
const { sha256 } = require('../helpers/benchmark-corpus');
const { selectMatches, qualities } = require('./quality-matched.bench');

function checkJointMatches(quality) {
  const unmet = [];
  for (const row of quality.rows) {
    const key = `${row.id}/${row.format}`;
    const { sharp, lazy } = row.measurements;
    assert.match(sharp.referenceSha256, /^[a-f0-9]{64}$/, key);
    assert.equal(lazy.referenceSha256, sharp.referenceSha256, key);
    const anchorQuality = row.format === 'avif' ? 60 : 80;
    const anchor = sharp.candidates.find(c => c.quality === anchorQuality);
    assert.ok(anchor, `missing sharp anchor: ${key}`);
    assert.deepEqual(row.target, { ssim: anchor.ssim, maxBytes: anchor.bytes, source: 'sharp-anchor', quality: anchorQuality }, key);
    for (const engine of ['lazy', 'sharp']) {
      const candidates = row.measurements[engine].candidates;
      assert.deepEqual(candidates.map(c => c.quality), qualities, `quality grid: ${key}`);
      const matches = selectMatches(candidates, row.target);
      assert.deepEqual(row.matches[engine], matches, `incorrect matches: ${key}/${engine}`);
      if (!matches.jointMatched) unmet.push(`${key}/${engine}`);
      else if (!matches.fixedQualityMatched) unmet.push(`${key}/${engine}/q${anchorQuality}`);
    }
  }
  return unmet;
}

function validateEvidence(compiler, quality) {
  const entries = compiler.corpus.entries;
  for (const category of ['photo','ui','illustration','alpha','metadata','hostile']) {
    assert.ok(entries.filter(e=>e.category===category).length >= 2, `missing category coverage: ${category}`);
  }
  assert.equal(quality.corpus.manifestSha256, compiler.corpus.manifestSha256, 'corpus must match');
  assert.equal(compiler.summary.acceptanceRate, 1, 'supported input acceptance regression');
  assert.equal(compiler.summary.strictBudget.rate, 1, 'compiler budget regression');
  assert.equal(compiler.results.length, entries.length);
  for (const entry of entries) {
    const result = compiler.results.find(r=>r.id===entry.id);
    assert.ok(result, `missing compiler case ${entry.id}`);
    assert.equal(result.trials.length, 3);
    for (const trial of result.trials) {
      if (entry.expectations.expectedError) {
        assert.equal(trial.status, 'expected-rejection');
        assert.equal(trial.failure.errorCode, entry.expectations.expectedError);
        assert.equal(trial.checks.rejectedWithoutPublication, true);
      } else {
        assert.equal(trial.accepted, true);
        assert.equal(trial.publication.manifestVerified, true);
        if (trial.strictBudget) assert.equal(trial.strictBudget.met, true);
      }
    }
  }
  const expected = entries.filter(e=>!e.expectations.expectedError).flatMap(e=>['jpeg','webp','avif'].map(f=>`${e.id}/${f}`)).sort();
  assert.deepEqual(quality.rows.map(r=>`${r.id}/${r.format}`).sort(), expected, 'all supported format comparisons required');
  return checkJointMatches(quality);
}

function writeReport(compiler, quality) {
  const unmet = validateEvidence(compiler, quality);
  const lines = [`# v${require('../../package.json').version} release evidence`, '',
    `Revision: ${quality.environment.revision}; dirty: ${quality.environment.dirty}.`, '',
    `Compiler: ${compiler.summary.accepted}/${compiler.summary.supportedCases} supported inputs accepted; ${compiler.summary.expectedRejections} expected rejections.`,
    `Strict compiler budgets: ${compiler.summary.strictBudget.met}/${compiler.summary.strictBudget.cases}.`,
    `Compiler E2E ms: p50 ${compiler.summary.e2eMs.p50}, p90 ${compiler.summary.e2eMs.p90}, worst ${compiler.summary.e2eMs.worst}.`, '',
    'Three trials in fresh processes; sampled RSS includes process overhead. Timing is local evidence, not a universal speed ranking.',
    'Quality uses common source pixels composited on white and a finite grid. Unmet is retained; SSIM does not establish human perceptual equivalence.', '',
    `Same-output SSIM and byte targets met by lazy-image: ${quality.rows.filter(r=>r.matches.lazy.jointMatched).length}/${quality.rows.length}.`, '',
    `At the same quality setting as sharp: ${quality.rows.filter(r=>r.matches.lazy.fixedQualityMatched).length}/${quality.rows.length}.`, '',
    '| Case | Format | SSIM-floor bytes lazy / sharp | Byte-cap SSIM lazy / sharp | Joint lazy q / bytes / SSIM | Fixed lazy q / bytes / SSIM |',
    '|---|---|---:|---:|---:|---:|'];
  const describe = c => c ? [c.quality, c.bytes, c.ssim].join(' / ') : 'unmet';
  for (const row of quality.rows) {
    const values = ['lazy','sharp'].map(e=>row.matches[e]);
    lines.push(`| ${row.id} | ${row.format} | ${values.map(v=>v.qualityMatched?.bytes ?? 'unmet').join(' / ')} | ${values.map(v=>v.byteMatched?.ssim.toFixed(5) ?? 'unmet').join(' / ')} | ${describe(values[0].jointMatched)} | ${describe(values[0].fixedQualityMatched)} |`);
  }
  const dir = resolveRoot('artifacts/benchmark');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(`${dir}/release-evidence.md`,lines.join('\n')+'\n');
  fs.writeFileSync(`${dir}/release-evidence.json`,JSON.stringify({schemaVersion:3,passed:unmet.length===0,unmet,
    compiler:compiler.summary,quality:quality.summary,
    evidenceHashes:Object.fromEntries(['compile-image-corpus.json','quality-matched.json'].map(name=>[name,sha256(fs.readFileSync(`${dir}/${name}`))])),
  },null,2)+'\n');
  assert.equal(unmet.length, 0, `joint or fixed-quality SSIM/byte targets unmet: ${unmet.join(', ')}`);
}
if (require.main === module) {
  writeReport(JSON.parse(fs.readFileSync(resolveRoot('artifacts/benchmark/compile-image-corpus.json'))),
    JSON.parse(fs.readFileSync(resolveRoot('artifacts/benchmark/quality-matched.json'))));
}
module.exports = {validateEvidence, writeReport, checkJointMatches};
