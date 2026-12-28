// Native build: run `npm run build`, then check the artifacts it produces and
// that the tracked loader files (index.js, index.d.ts) are left unchanged.
// The build log goes to $VERIFY_DIR/evidence/native-build.log. Honors SDKROOT
// and the rest of the caller's environment (see SKILL.md "Common issues").
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, fixture, loadLazyImage, repoRoot, summary } from './lib/harness.mjs';
import { countMismatches, decodePng, hasColor } from './lib/image-probe.mjs';

const BUILD_TIMEOUT_MS = 30 * 60 * 1000;
if (!process.env.VERIFY_DIR) throw new Error('VERIFY_DIR is not set; export it before running (see SKILL.md)');
const evidence = path.join(process.env.VERIFY_DIR, 'evidence');
mkdirSync(evidence, { recursive: true });
const logFile = path.join(evidence, 'native-build.log');
const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

let built = false;
await check('npm run build exits 0', async () => {
  const run = spawnSync('npm', ['run', 'build'], { cwd: repoRoot, encoding: 'utf8', timeout: BUILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  writeFileSync(logFile, `${run.stdout ?? ''}\n--- stderr ---\n${run.stderr ?? ''}`);
  assert.equal(run.error, undefined, `build did not finish: ${run.error?.message}`);
  assert.equal(run.status, 0, `exit ${run.status}; see ${logFile}`);
  built = true;
  return `log: ${logFile}`;
});

const requireBuild = () => assert.ok(built, 'build did not succeed');

await check('tracked index.js and index.d.ts are non-empty and unchanged vs HEAD (staged or not)', async () => {
  requireBuild();
  for (const file of ['index.js', 'index.d.ts']) assert.ok(statSync(path.join(repoRoot, file)).size > 0, `${file} empty`);
  // `git status --porcelain` compares the index and the working tree with HEAD,
  // so staged-only, unstaged and deleted changes all count.
  const status = spawnSync('git', ['status', '--porcelain', '--', 'index.js', 'index.d.ts'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(status.status, 0, `git status failed: ${status.stderr}`);
  assert.equal(status.stdout, '', `index.js / index.d.ts differ from HEAD:\n${status.stdout}`);
});

const platform = process.platform === 'darwin' ? `darwin-${process.arch}`
  : process.platform === 'win32' ? `win32-${process.arch}-msvc` : null;

await check('platform .node binary is a native library and its .json sha256/version match', async () => {
  requireBuild();
  assert.ok(platform, `this check covers macOS/Windows names; on Linux run: ls lazy-image.linux-*.node`);
  const nodeFile = path.join(repoRoot, `lazy-image.${platform}.node`);
  const bytes = readFileSync(nodeFile);
  const magic = bytes.readUInt32BE(0);
  const isNative = [0xcffaedfe, 0xcefaedfe, 0xcafebabe, 0x7f454c46].includes(magic) || bytes.subarray(0, 2).toString() === 'MZ';
  assert.ok(isNative, `unexpected magic 0x${magic.toString(16)}`);
  const meta = JSON.parse(readFileSync(`${nodeFile}.json`, 'utf8'));
  assert.equal(meta.version, pkg.version);
  assert.equal(meta.sha256, createHash('sha256').update(bytes).digest('hex'));
  return `${path.basename(nodeFile)}: ${(bytes.length / 1024 / 1024).toFixed(1)} MiB`;
});

await check('addon loads and exposes the public API', async () => {
  requireBuild();
  const li = loadLazyImage();
  for (const name of ['ImageEngine', 'inspect', 'inspectFile', 'inspectFileAsync', 'planImage', 'compileImage', 'getErrorCategory']) {
    assert.equal(typeof li[name], 'function', name);
  }
  assert.equal(li.ErrorCategory.ResourceLimit, 2);
  assert.equal(li.version(), pkg.version);
});

await check('addon decodes and re-encodes real pixels (PNG fixture round-trip is pixel-equal)', async () => {
  requireBuild();
  const input = fixture('test_100KB_1188x1188.png');
  const source = decodePng(readFileSync(input));
  assert.ok(hasColor(source), 'fixture must contain color for a pixel comparison to mean anything');
  const { ImageEngine } = loadLazyImage();
  const output = decodePng(await (await ImageEngine.fromPathAsync(input)).toBuffer('png'));
  assert.deepEqual([output.width, output.height], [source.width, source.height]);
  assert.equal(countMismatches(output, source, (x, y) => [x, y]), 0, 'decoded pixels differ from the source');
  return `${output.width}x${output.height}, every RGB pixel equal`;
});

summary();
