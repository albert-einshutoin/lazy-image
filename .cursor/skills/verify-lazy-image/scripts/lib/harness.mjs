// Shared setup and reporting for the verify-lazy-image scripts.
// Every check prints exactly one PASS, FAIL or SKIP line. A check only
// prints PASS after its assertions ran; a thrown error prints FAIL and makes
// the process exit 1; returning skip(reason) prints SKIP and does not fail.
import { mkdirSync } from 'node:fs';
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

/** Return a fresh output directory under $VERIFY_DIR/outputs/<feature>. */
export function outputDir(feature) {
  const verifyDir = process.env.VERIFY_DIR;
  if (!verifyDir) {
    throw new Error('VERIFY_DIR is not set; export it before running (see SKILL.md)');
  }
  const dir = path.join(verifyDir, 'outputs', feature);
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

/** Expect `fn` to reject/throw; return the error for further assertions. */
export async function expectError(fn) {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected an error, but the call succeeded');
}

export function summary() {
  console.log(`SUMMARY: ${counts.PASS} pass, ${counts.FAIL} fail, ${counts.SKIP} skip`);
}
