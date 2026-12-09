'use strict';

// Each "past mistake" line is copied verbatim from the verification skill docs
// before a fix landed (commit a6182061, PR #932). The check must keep failing
// on them; the "true" lines are the corrected wording and must pass.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkMarkdown, loadFacts, SOURCES } = require('../../scripts/verify-skill-contract.cjs');

const REPO = path.resolve(__dirname, '../..');

const facts = loadFacts();
let failures = 0;

function rulesFor(line) {
  return checkMarkdown(line, facts).map((finding) => finding.rule);
}

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`not ok - ${name}\n${error.message}`);
  }
}

const PAST_MISTAKES = [
  ['features/basic-operations.md:152', '- **Crop bounds:** Crop coordinates must be within the source dimensions. Out-of-bounds crops fail with `E400` user error.', 'operation-error-code'],
  ['features/basic-operations.md:153', '- **Rotation angles:** Only 90, 180, 270 are supported. Other angles fail with `E400`.', 'operation-error-code'],
  ['features/format-conversion.md:21', '- `.encode({ format, quality })` returns `{ data, metrics }`', 'encode-result-shape'],
  ['features/format-conversion.md:155', '- **Quality bounds:** Quality must be 30-100 (inclusive). Values outside this range fail with `E400`.', 'quality-range'],
  ['features/format-conversion.md:156', '- **Input format support:** GIF is not supported for input (fails with `E415` codec error). Animated formats are out of scope.', 'unknown-error-code'],
  ['features/inspection.md:19', '- Throws with `E415` codec error for unsupported/corrupt input', 'unknown-error-code'],
  ['features/resource-limits.md:17', '- Error code: `E413`', 'unknown-error-code'],
  ['features/responsive-images.md:177', '- **Width ordering:** Responsive output is sorted by width descending (largest first). srcset strings follow the same order.', 'responsive-order'],
  ['features/security-defaults.md:154', "- **GPS always stripped:** Even `.keepMetadata({ exif: true })` strips GPS coordinates. Only `.keepMetadata({ gps: true })` preserves GPS, and that's rarely appropriate for public uploads.", 'keep-metadata-option'],
];

for (const [where, line, rule] of PAST_MISTAKES) {
  test(`flags past mistake ${where} as ${rule}`, () => {
    assert.ok(rulesFor(line).includes(rule), `expected ${rule}, got ${JSON.stringify(rulesFor(line))}`);
  });
}

const TRUE_LINES = [
  '- `crop-oob` — out-of-bounds crop fails with `E200` (UserError)',
  '- `rotate-invalid` — other angles (e.g. 45) fail with `E202` (UserError)',
  '- Invalid bytes give `E131`, not E415. Recognized-but-unsupported formats (AVIF, GIF) give `E111 Unsupported image format: <fmt>`.',
  '- The limit error code is `E123`, not E413. `err.code` is `LAZY_IMAGE_RESOURCE_LIMIT`.',
  '- `inspectFile()` of a missing file reports category ResourceLimit (2) with `E101`.',
  'By default lazy-image writes no EXIF, GPS or ICC metadata. `keepMetadata()` opts back in. Its `icc` option defaults to `true`, so `keepMetadata()` and `keepMetadata({ exif: true })` both keep a valid ICC profile; pass `icc: false` to drop it. `{ exif: true }` keeps EXIF but strips GPS, and `{ exif: true, stripGps: false }` keeps GPS.',
  '- `.encode({ format, quality })` returns `{ data, metrics? }`',
  '- Quality must be 1-100. Values outside this range fail with `E400`.',
  '- Output order is input order. Sort `widths` yourself if you want an ascending srcset.',
];

for (const line of TRUE_LINES) {
  test(`accepts true line: ${line.slice(0, 60)}`, () => {
    assert.deepEqual(rulesFor(line), []);
  });
}

test('flags a wrong category next to a code', () => {
  assert.deepEqual(rulesFor('- crop out of bounds fails with `E200` (CodecError)'), ['error-category']);
});

test('flags a wrong keepMetadata default', () => {
  assert.deepEqual(rulesFor('`keepMetadata()`: the `stripGps` option defaults to `false`.'), ['keep-metadata-default']);
});

// Mutations an independent verifier used to fool the check on #941 @95c5688.

test('mutation 1: a negated code does not exempt a positive claim of the same code', () => {
  assert.deepEqual(rulesFor('GIF input fails with E415. The resource-limit code is E123, not E415.'), ['unknown-error-code']);
});

// Copy the source-of-truth files into a scratch root, apply one edit, load facts.
function factsWithSourceEdit(relative, ...edits) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-contract-'));
  try {
    for (const source of Object.values(SOURCES)) {
      fs.mkdirSync(path.dirname(path.join(root, source)), { recursive: true });
      fs.copyFileSync(path.join(REPO, source), path.join(root, source));
    }
    const target = path.join(root, relative);
    let text = fs.readFileSync(target, 'utf8');
    for (const [from, to] of edits) {
      assert.ok(text.includes(from), `scratch edit: ${relative} no longer contains ${from}`);
      text = text.replaceAll(from, to);
    }
    fs.writeFileSync(target, text);
    return loadFacts(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('mutation 2: changing only the sanitize_quality predicate fails closed', () => {
  assert.throws(
    () => factsWithSourceEdit(SOURCES.validation, ['!(1..=100).contains', '!(30..=100).contains']),
    /enforces 30\.\.=100 but its message says "must be 1-100"/,
  );
});

test('an unparseable sanitize_quality fails closed', () => {
  assert.throws(
    () => factsWithSourceEdit(SOURCES.validation, ['pub fn sanitize_quality', 'pub fn renamed_quality']),
    /could not read sanitize_quality\(\)/,
  );
});

test('quality range follows the predicate when predicate and message agree', () => {
  const edited = factsWithSourceEdit(
    SOURCES.validation,
    ['!(1..=100).contains', '!(30..=100).contains'],
    ['"must be 1-100"', '"must be 30-100"'],
  );
  assert.deepEqual(edited.qualityRange, { min: 30, max: 100 });
  assert.deepEqual(
    checkMarkdown('- Quality must be 1-100. Values outside this range fail with `E400`.', edited).map((f) => f.rule),
    ['quality-range'],
  );
});

test('mutation 3: claiming toFilesResponsive() sorts ascending is flagged', () => {
  assert.deepEqual(rulesFor('`toFilesResponsive()` sorts widths ascending before encoding.'), ['responsive-order']);
});

test('toFilesResponsive "not sorted" wording still passes', () => {
  assert.deepEqual(rulesFor('`toFilesResponsive(...)` writes one file per width in input order; they are not sorted.'), []);
});

test('mutation 4: an encode() result without the required data field is flagged', () => {
  assert.deepEqual(rulesFor('- `.encode({ format })` returns `{ metrics? }`'), ['encode-result-shape']);
});

test('caller-side sorting in another sentence is not an API sort claim', () => {
  assert.deepEqual(rulesFor('`toFilesResponsive()` keeps input order. For ascending srcset, sort the widths before calling it.'), []);
});

test('quality range stated as "an integer N–M" is checked', () => {
  assert.deepEqual(rulesFor('Lossy quality is an integer 1–100; PNG output is lossless.'), []);
  assert.deepEqual(rulesFor('Lossy quality is an integer 30–100; PNG output is lossless.'), ['quality-range']);
});

test('quality range stated as "between N and M" is checked', () => {
  assert.deepEqual(rulesFor('Quality must be between 1 and 100.'), []);
  assert.deepEqual(rulesFor('Quality must be between 30 and 100.'), ['quality-range']);
});

test('API sort claim with a parenthetical is read (verifier @dff2ed7 miss)', () => {
  assert.deepEqual(rulesFor('`toFilesResponsive()`, by default, sorts srcset widths in ascending order.'), ['responsive-order']);
});

test('two separate quality values are not read as a range (verifier @dff2ed7 false positive)', () => {
  assert.deepEqual(rulesFor('For samples A and B, JPEG quality is 40 and 95, respectively.'), []);
});

test('caller-side sorting before passing widths to the API is not an API claim', () => {
  assert.deepEqual(rulesFor('Sort widths ascending before passing them to `toFilesResponsive()`.'), []);
});

test('accepted quality and rejected values are not read as a range', () => {
  assert.deepEqual(rulesFor('- `quality-range` — quality 20 is accepted; 0 and 101 fail with `E400` (UserError)'), []);
  assert.deepEqual(rulesFor('PASS: quality 0 and 101 are rejected with E400 (UserError)'), []);
  assert.deepEqual(rulesFor('- **WebP quality semantics:** WebP quality 80-90 is visually comparable to JPEG quality 85-95.'), []);
});

if (failures > 0) {
  console.error(`${failures} verify-skill-contract test(s) failed`);
  process.exit(1);
}
