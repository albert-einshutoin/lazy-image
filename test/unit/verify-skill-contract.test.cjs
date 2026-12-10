'use strict';

// Each "past mistake" line is copied verbatim from the verification skill docs
// before a fix landed (commit a6182061, PR #932). The check must keep failing
// on them; the "true" lines are the corrected wording and must pass.

const assert = require('node:assert/strict');
const { checkMarkdown, loadFacts } = require('../../scripts/verify-skill-contract.cjs');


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

// format-conversion.md:155 (quality 30-100) and responsive-images.md:177
// (width order) are not listed: the quality-range and sort-order prose checks
// were dropped (owner decision on #941, option A).
const PAST_MISTAKES = [
  ['features/basic-operations.md:152', '- **Crop bounds:** Crop coordinates must be within the source dimensions. Out-of-bounds crops fail with `E400` user error.', 'operation-error-code'],
  ['features/basic-operations.md:153', '- **Rotation angles:** Only 90, 180, 270 are supported. Other angles fail with `E400`.', 'operation-error-code'],
  ['features/format-conversion.md:21', '- `.encode({ format, quality })` returns `{ data, metrics }`', 'encode-result-shape'],
  ['features/format-conversion.md:156', '- **Input format support:** GIF is not supported for input (fails with `E415` codec error). Animated formats are out of scope.', 'unknown-error-code'],
  ['features/inspection.md:19', '- Throws with `E415` codec error for unsupported/corrupt input', 'unknown-error-code'],
  ['features/resource-limits.md:17', '- Error code: `E413`', 'unknown-error-code'],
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

// Mutations an independent verifier used to fool the check on #941 @95c5688
// (the quality and sort-order mutations went with those checks).

test('mutation 1: a negated code does not exempt a positive claim of the same code', () => {
  assert.deepEqual(rulesFor('GIF input fails with E415. The resource-limit code is E123, not E415.'), ['unknown-error-code']);
});

test('mutation 4: an encode() result without the required data field is flagged', () => {
  assert.deepEqual(rulesFor('- `.encode({ format })` returns `{ metrics? }`'), ['encode-result-shape']);
});

if (failures > 0) {
  console.error(`${failures} verify-skill-contract test(s) failed`);
  process.exit(1);
}
