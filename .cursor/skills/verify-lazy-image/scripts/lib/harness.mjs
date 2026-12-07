// Shared setup and reporting for the verify-lazy-image scripts.
// Every check prints exactly one PASS, FAIL or SKIP line. A check only
// prints PASS after its assertions ran; a thrown error prints FAIL and makes
// the process exit 1; returning skip(reason) prints SKIP and does not fail.
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const repoRoot = process.cwd();
const require = createRequire(path.join(repoRoot, 'package.json'));

/** Load the built addon from the repository root (run scripts from there). */
export function loadLazyImage() {
  return require(path.join(repoRoot, 'index'));
}

export function fixture(name) {
  return path.join(repoRoot, 'test', 'fixtures', name);
}

/**
 * Return an empty output directory under $VERIFY_DIR/outputs/<feature>.
 * Earlier runs' files are deleted, so a file check cannot pass on a stale file.
 */
export function outputDir(feature) {
  const verifyDir = process.env.VERIFY_DIR;
  if (!verifyDir) {
    throw new Error('VERIFY_DIR is not set; export it before running (see SKILL.md)');
  }
  const dir = path.join(verifyDir, 'outputs', feature);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

const SKIP = Symbol('skip');
export function skip(reason) {
  return { [SKIP]: true, reason };
}

const counts = { PASS: 0, FAIL: 0, SKIP: 0 };

/** Run one named check; never let one failure hide the others. */
export async function check(name, fn) {
  try {
    const result = await fn();
    if (result && result[SKIP]) {
      counts.SKIP++;
      console.log(`SKIP: ${name} (${result.reason})`);
      return;
    }
    counts.PASS++;
    console.log(`PASS: ${name}`);
    if (typeof result === 'string' && result) console.log(`  ${result}`);
  } catch (error) {
    counts.FAIL++;
    process.exitCode = 1;
    const code = error && error.errorCode ? `[${error.errorCode}] ` : '';
    console.log(`FAIL: ${name}`);
    console.log(`  ${code}${error && error.message ? error.message : String(error)}`);
  }
}

async function catchError(fn) {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected an error, but the call succeeded');
}

/**
 * The only way scripts assert a thrown lazy-image error: `fn` must throw or
 * reject with `err.errorCode === code` AND `getErrorCategory(err)` equal to
 * `ErrorCategory[category]` ('UserError' | 'CodecError' | 'ResourceLimit' |
 * 'InternalBug'). Returns the error for extra assertions (e.g. the message).
 */
export async function expectErrorCode(fn, code, category, label = '') {
  const { getErrorCategory, ErrorCategory } = loadLazyImage();
  const expected = ErrorCategory[category];
  if (typeof expected !== 'number') throw new Error(`unknown ErrorCategory name: ${category}`);
  const error = await catchError(fn);
  const where = label ? ` (${label})` : '';
  if (error.errorCode !== code) {
    throw new Error(`expected errorCode ${code}${where}, got ${error.errorCode}: ${error.message}`);
  }
  const actual = getErrorCategory(error);
  if (actual !== expected) {
    throw new Error(`expected ${code} category ${category} (${expected})${where}, got ${actual}`);
  }
  return error;
}

export function summary() {
  console.log(`SUMMARY: ${counts.PASS} pass, ${counts.FAIL} fail, ${counts.SKIP} skip`);
}
