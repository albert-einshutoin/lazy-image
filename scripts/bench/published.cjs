'use strict';

// Every measured library gets a separate, fresh Node process. In particular
// corpus preparation and SSIM both import sharp, so keep them in the parent.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');

const pkg = '@alberteinshutoin/lazy-image';
const versions = ['2.0.0', '2.0.1'];
const root = process.cwd();
const install = v => path.join(root, '.tmp', 'npm-' + v);
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = data => createHash('sha256').update(data).digest('hex');
const digest = file => hash(fs.readFileSync(file));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value) + '\n');

async function measure({ engine, input, format, quality, kind, save }) {
  const isSharp = engine.startsWith('sharp');
  const local = createRequire(path.join(versions.includes(engine) ? install(engine) : root, 'package.json'));
  const source = kind === 'codec' ? fs.readFileSync(input) : input;
  const start = performance.now();
  const api = local(isSharp ? 'sharp' : engine === 'candidate' ? './index.js' : pkg);
  const load = performance.now() - start;
  const ms = [], results = [];
  for (let op = 0; op < 4; op++) {
    const t = performance.now();
    let output;
    if (isSharp) {
      let pipeline = api(source);
      if (kind !== 'codec') pipeline = pipeline.resize(800, null, { withoutEnlargement: true });
      if (kind === 'complex') pipeline = pipeline.rotate(90).greyscale();
      const opts = format === 'jpeg' && engine === 'sharp' ? { quality, mozjpeg: true } : { quality };
      output = await pipeline.toFormat(format, opts).toBuffer();
    } else {
      let pipeline = kind === 'codec' ? api.ImageEngine.from(source) : api.ImageEngine.fromPath(source).resize(800, null);
      if (kind === 'complex') pipeline = pipeline.rotate(90).grayscale();
      output = await pipeline.toBuffer(format, quality);
    }
    ms.push(performance.now() - t);
    results.push(output);
  }
  assert.ok(results[0].length && results.every(b => b.equals(results[0])), 'non-repeatable output');
  assert.ok([load, ...ms].every(v => Number.isFinite(v) && v > 0));
  const files = Object.keys(require.cache).filter(p => p.endsWith('.node'));
  assert.equal(files.length, 1);
  if (save) fs.writeFileSync(save, results[0], { flag: 'wx' });
  return { load, ms, sha256: hash(results[0]), binding: path.relative(root, files[0]),
    binaryHash: digest(files[0]), version: isSharp ? api.versions.sharp : api.version() };
}

function installed(platform) {
  const packages = {};
  for (const version of versions) {
    const lock = json(path.join(install(version), 'package-lock.json'));
    packages[version] = {};
    for (const name of [pkg, pkg + '-' + platform]) {
      const key = 'node_modules/' + name;
      const { resolved, integrity, version: actual } = lock.packages[key];
      assert.equal(actual, version);
      assert.equal(resolved, 'https://registry.npmjs.org/' + name + '/-/' + name.split('/')[1] + '-' + version + '.tgz');
      assert.match(integrity, /^sha512-/);
      const dir = path.join(install(version), key);
      const data = json(path.join(dir, 'package.json'));
      assert.equal(data.name, name);
      assert.equal(data.version, version);
      packages[version][name] = { resolved, integrity, entry: data.main, entryHash: digest(path.join(dir, data.main)) };
    }
  }
  return packages;
}

// Aggregate improvements must not hide a single regression. Pair timings
// by round, as in summarize(), without rounding before the comparison.
function compareCase(engines, rounds) {
  const { median } = require('./paired-comparison.cjs');
  const { candidate, sharp, '2.0.1': previous, '2.0.0': base } = engines;
  const vs = ref => candidate.bytes <= ref.bytes && candidate.ssim >= ref.ssim;
  const checks = {
    standard: vs(engines['sharp-default'] ?? sharp), mozjpeg: vs(sharp),
    bytes: candidate.bytes <= previous.bytes, ssim: candidate.ssim >= previous.ssim,
    psnr: Number(candidate.psnrDb) >= Number(previous.psnrDb),
  };
  const ratios = {};
  if (rounds > 1) {
    assert.equal(base.samples.length, rounds);
    assert.equal(candidate.samples.length, rounds);
    for (const [phase, time] of Object.entries({
      first: ms => ms[0], warm: ms => median(ms.slice(1)),
      second: ms => ms[1], third: ms => ms[2], fourth: ms => ms[3],
    })) {
      ratios[phase] = median(candidate.samples.map(({ round, ms }, i) => {
        assert.equal(round, base.samples[i].round);
        const ratio = time(ms) / time(base.samples[i].ms);
        assert.ok(Number.isFinite(ratio) && ratio > 0);
        return ratio;
      }));
      checks[phase] = ratios[phase] <= 1;
    }
  }
  const unmet = Object.keys(checks).filter(k => !checks[k]);
  return { ratios, unmet, verdict: unmet.length ? 'FAIL' : rounds > 1 ? 'PASS' : 'PROBE' };
}

function summarize(rows, rounds) {
  const { median, interval } = require('./paired-comparison.cjs');
  const result = {};
  for (const name of ['codec', 'jpeg', 'webp', 'avif', 'resize', 'complex']) {
    const group = rows.filter(r => r.kind === name || (r.kind === 'codec' && r.format === name));
    const sum = fn => group.reduce((total, { engines: e }) => total + fn(e), 0);
    const stats = result[name] = {
      count: group.length,
      standard: sum(e => {
        const ref = e['sharp-default'] ?? e.sharp;
        return e.candidate.bytes <= ref.bytes && e.candidate.ssim >= ref.ssim;
      }),
      mozjpeg: sum(e => e.candidate.joint),
      bytes: sum(e => e.candidate.bytes), previousBytes: sum(e => e['2.0.1'].bytes),
      ssim: sum(e => e.candidate.ssim) / group.length, previousSsim: sum(e => e['2.0.1'].ssim) / group.length,
    };
    stats.vsPrevious = {
      lowerSsim: sum(e => e.candidate.ssim < e['2.0.1'].ssim),
      larger: sum(e => e.candidate.bytes > e['2.0.1'].bytes),
      bothWorse: sum(e => e.candidate.bytes > e['2.0.1'].bytes && e.candidate.ssim < e['2.0.1'].ssim),
      maintained: stats.bytes <= stats.previousBytes && stats.ssim >= stats.previousSsim,
    };
    for (const phase of ['first', 'warm']) {
      const times = engine => Array.from({ length: rounds }, (_, i) => sum(e => {
        const { ms } = e[engine].samples[i];
        return phase === 'first' ? ms[0] : median(ms.slice(1));
      }));
      const base = times('2.0.0'), candidate = times('candidate');
      const ratios = candidate.map((time, i) => time / base[i]);
      stats[phase] = { baseMs: median(base), candidateMs: median(candidate),
        ratio: median(ratios), interval95: interval(ratios) };
    }
  }
  return result;
}

async function run(platform, mode) {
  const { readCorpusManifest, verifyCorpusManifest, isolatedCase } = require('../../test/helpers/benchmark-corpus');
  const { prepareReference, selectMatches } = require('../../test/benchmarks/quality-matched.bench');
  const { calculateQualityMetrics } = require('../../test/helpers/quality');
  const sharp = require('sharp');
  const probe = mode === '--probe';
  assert.ok(!mode || (probe && !process.env.GITHUB_SHA));
  const rounds = probe ? 1 : 24;
  const dir = path.resolve('artifacts/benchmark', probe ? 'published-test' : 'published');
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.mkdirSync(dir);
  const manifest = 'test/benchmarks/corpus/release-manifest.json';
  const corpus = verifyCorpusManifest(readCorpusManifest(manifest));
  const { platform: system, arch } = process;
  assert.equal(platform.split('-').slice(0, 2).join('-'), system + '-' + arch);
  const glibc = system === 'linux' ? process.report.getReport().header.glibcVersionRuntime : null;
  if (system === 'linux') assert.equal(platform.endsWith('-gnu'), Boolean(glibc));
  if (platform.endsWith('-musl')) assert.ok(fs.existsSync('/etc/alpine-release'));
  assert.equal(process.version, 'v24.22.1');
  assert.equal(sharp.versions.sharp, '0.35.5');
  assert.ok(!process.env.NAPI_RS_NATIVE_LIBRARY_PATH);
  const big = 'test/fixtures/test_4.5MB_5000x5000.png';
  const report = { status: 'INCOMPLETE', started: new Date(), platform, rounds, sha: process.env.GITHUB_SHA,
    node: process.version, arch, glibc, os: os.version(), cpu: os.cpus()[0].model, cores: os.availableParallelism(),
    uv: process.env.UV_THREADPOOL_SIZE, sharp: sharp.versions, concurrency: sharp.concurrency(), cache: sharp.cache(),
    packages: installed(platform), binaries: {}, runner: digest(__filename), lock: digest('package-lock.json'),
    manifest: digest(manifest), license: corpus.license, additionalLicenses: corpus.additionalLicenses,
    sources: corpus.entries.map(({ absolutePath, ...e }) => e), largeInput: { path: big, sha256: digest(big) }, rows: [] };
  const save = () => write(path.join(dir, 'results.json'), report);
  save();
  const formats = [['jpeg', 80], ['webp', 80], ['avif', 60]];
  const refs = new Map();
  const add = (id, kind, format, quality) => {
    const names = ['candidate', ...versions, 'sharp'];
    if (format === 'jpeg') names.push('sharp-default');
    report.rows.push({ id, kind, format, quality, reference: hash(refs.get(id)),
      engines: Object.fromEntries(names.map(name => [name, { samples: [] }])) });
  };
  for (const entry of corpus.entries) {
    if (entry.expectations.expectedError) continue;
    const ref = await prepareReference(entry);
    refs.set(entry.id, ref);
    fs.writeFileSync(path.join(dir, entry.id + '.png'), ref);
    for (const [format, quality] of formats) add(entry.id, 'codec', format, quality);
  }
  const resized = () => sharp(big).resize(800, null, { withoutEnlargement: true });
  refs.set('resize', await resized().png({ compressionLevel: 0 }).toBuffer());
  refs.set('complex', await resized().rotate(90).greyscale().png().toBuffer());
  for (const [format, quality] of formats) add('resize', 'resize', format, quality);
  add('complex', 'complex', 'jpeg', 75);
  const rows = report.rows;
  assert.equal(rows.length, 43);
  const output = (row, engine) => path.join(dir, row.id + '-' + engine + '.' + row.format);
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < rows.length; i++) {
      // Rotate cases between rounds. Each engine appears equally often in each position.
      const idx = (i + round * 17) % rows.length;
      const row = rows[idx];
      const order = ['candidate', '2.0.0'];
      if ((idx + round) % 2) order.reverse();
      // Only the timed pair needs repetition. Collect both quality references
      // after it, including standard JPEG and the historical mozjpeg profile.
      if (!round) {
        order.push('2.0.1', 'sharp');
        if (row.format === 'jpeg') order.push('sharp-default');
      }
      const input = row.kind === 'codec' ? path.join(dir, row.id + '.png') : big;
      for (const [position, engine] of order.entries()) {
        const data = row.engines[engine];
        const { binding, binaryHash, version, sha256, load, ms } = isolatedCase(__filename, [JSON.stringify({
          engine, kind: row.kind, format: row.format, quality: row.quality, input,
          save: round === 0 ? output(row, engine) : null,
        })]);
        const expected = engine === 'candidate' ? require('../../package.json').version : engine;
        assert.equal(version, engine.startsWith('sharp') ? sharp.versions.sharp : expected);
        if (versions.includes(engine)) {
          const name = pkg + '-' + platform;
          const file = report.packages[engine][name];
          assert.equal(binding, path.relative(root, path.join(install(engine), 'node_modules', name, file.entry)));
          assert.equal(binaryHash, file.entryHash);
        } else if (engine === 'candidate') {
          assert.equal(binding, 'lazy-image.' + platform + '.node');
          assert.equal(binaryHash, digest(binding));
        } else assert.ok(binding.startsWith(path.join('node_modules', '@img', 'sharp-')));
        const identity = { binding, binaryHash, version };
        report.binaries[engine] ??= identity;
        assert.deepEqual(report.binaries[engine], identity);
        data.sha256 ??= sha256;
        assert.equal(data.sha256, sha256);
        data.samples.push({ round, position, load, ms });
      }
    }
    console.log(platform, 'completed round', round + 1, 'of', rounds, new Date().toISOString());
    save();
  }
  for (const row of rows) {
    for (const [engine, data] of Object.entries(row.engines)) {
      const bytes = fs.readFileSync(output(row, engine));
      assert.equal(hash(bytes), data.sha256);
      const { format, compression, width, height } = await sharp(bytes).metadata();
      assert.equal(format === 'heif' && compression === 'av1' ? 'avif' : format, row.format);
      const { ssim, psnr } = await calculateQualityMetrics(bytes, refs.get(row.id));
      assert.ok(Number.isFinite(psnr) || psnr === Infinity);
      Object.assign(data, { bytes: bytes.length, width, height, ssim, psnrDb: psnr === Infinity ? 'Infinity' : psnr });
    }
    for (const name of Object.keys(row.engines)) {
      const data = row.engines[name];
      const ref = row.engines.sharp;
      assert.equal(data.width, ref.width);
      assert.equal(data.height, ref.height);
      data.joint = !!selectMatches([{ quality: row.quality, bytes: data.bytes, ssim: data.ssim }],
        { quality: row.quality, maxBytes: ref.bytes, ssim: ref.ssim }).fixedQualityMatched;
    }
  }
  report.caseFailures = [];
  for (const row of rows) {
    row.comparison = compareCase(row.engines, rounds);
    if (row.comparison.unmet.length) {
      report.caseFailures.push({ id: row.id, format: row.format, unmet: row.comparison.unmet });
    }
  }
  report.caseVerdict = report.caseFailures.length ? 'FAIL' : probe ? 'PROBE' : 'PASS';
  report.summary = summarize(rows, rounds);
  report.unmet = [];
  for (const [name, group] of Object.entries(report.summary)) {
    if (!group.vsPrevious.maintained) report.unmet.push(name + '/v2.0.1-quality-size');
    if (group.standard !== group.count) report.unmet.push(name + '/sharp-standard');
    if (group.mozjpeg !== group.count) report.unmet.push(name + '/sharp-mozjpeg');
    if (!probe) for (const phase of ['first', 'warm']) {
      if (group[phase].ratio > 1) report.unmet.push(name + '/' + phase);
    }
  }
  report.status = 'COMPLETE';
  report.finished = new Date();
  save();
  console.log(JSON.stringify(report.summary, null, 2));
  // Keep the diagnostic for every group visible even when the fixed
  // corpus passes. COMPLETE refers to sample collection, not acceptance.
  console.log('Unmet comparisons', report.unmet);
  console.log('Individual cases', report.caseVerdict, report.caseFailures);
  const { codec, avif } = report.summary;
  assert.equal(codec.standard, 39, 'SSIM or bytes vs standard sharp');
  assert.equal(codec.mozjpeg, 39, 'SSIM or bytes vs sharp with mozjpeg');
  assert.ok(codec.bytes <= codec.previousBytes && codec.ssim >= codec.previousSsim,
    'Fixed-quality corpus regressed vs published 2.0.1');
  if (!probe) for (const group of [codec, avif]) {
    assert.ok(group.first.ratio <= 1 && group.warm.ratio <= 1, 'Slower than published 2.0.0');
  }
}

module.exports = { compareCase };
if (require.main === module) {
  const [arg, next] = process.argv.slice(2);
  const task = arg === '--worker'
    ? measure(JSON.parse(next)).then(sample => process.stdout.write(JSON.stringify(sample)))
    : run(arg, next);
  task.catch(error => { console.error(error); process.exitCode = 1; });
}
