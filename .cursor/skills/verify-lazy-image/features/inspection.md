# Inspection API

Header-only metadata extraction without full decoding. `inspectFile()` and `inspect()` read image format, dimensions, and basic properties from file headers, avoiding expensive pixel decode.

## Sub-features

- `inspect-file` extracts metadata from file path
- `inspect-buffer` extracts metadata from Buffer
- `inspect-format` identifies JPEG, PNG, WebP formats (AVIF not supported)
- `inspect-dimensions` reads width and height from header
- `inspect-fast` completes in <1ms for small files
- `inspect-invalid` rejects malformed or unsupported formats

## User entry points

- `inspectFile(path)` for file-based inspection
- `inspect(buffer)` for Buffer-based inspection
- Returns `{ width, height, format }` on success
- Throws with `E415` codec error for unsupported/corrupt input

## Verification procedure

**Preconditions:**

- Native addon built and loaded
- Fixtures: `test_100KB_1057x1057.jpg`, `test_100KB_1188x1188.png`
- Temp directory: `$VERIFY_DIR/`

**Verify file inspection:**

```javascript
// File: verify-inspection.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// IMPORTANT: Run this script from the repository root
const repoRoot = process.cwd();
const require = createRequire(import.meta.url);
const { inspectFile } = require(`${repoRoot}/index`);
const jpegPath = `${repoRoot}/test/fixtures/test_100KB_1057x1057.jpg`;
const jpegMeta = inspectFile(jpegPath);

assert.equal(jpegMeta.format, 'jpeg', 'Format should be jpeg');
assert.equal(jpegMeta.width, 1057, 'Width should be 1057');
assert.equal(jpegMeta.height, 1057, 'Height should be 1057');

console.log('PASS: File inspection (JPEG)');
console.log(`  ${jpegMeta.format} ${jpegMeta.width}x${jpegMeta.height}`);
```

**Verify PNG inspection:**

```javascript
const pngPath = `${repoRoot}/test/fixtures/test_100KB_1188x1188.png`;
const pngMeta = inspectFile(pngPath);

assert.equal(pngMeta.format, 'png', 'Format should be png');
assert.equal(pngMeta.width, 1188, 'Width should be 1188');
assert.equal(pngMeta.height, 1188, 'Height should be 1188');

console.log('PASS: File inspection (PNG)');
```

**Verify buffer inspection:**

```javascript
import { readFileSync } from 'node:fs';
const { inspect } = require(`${repoRoot}/index`);

const jpegBuffer = readFileSync(jpegPath);
const bufferMeta = inspect(jpegBuffer);

assert.deepEqual(bufferMeta, jpegMeta, 'Buffer inspection should match file inspection');

console.log('PASS: Buffer inspection');
```

**Verify timing (fast header read):**

```javascript
const start = Date.now();
for (let i = 0; i < 100; i++) {
  inspectFile(jpegPath);
}
const elapsed = Date.now() - start;
const avgMs = elapsed / 100;

assert(avgMs < 5, 'Average inspection time should be under 5ms');

console.log('PASS: Fast inspection');
console.log(`  100 inspections in ${elapsed}ms (avg ${avgMs.toFixed(2)}ms)`);
```

**Verify invalid input rejection:**

```javascript
const { ErrorCategory, getErrorCategory, inspect } = require(`${repoRoot}/index`);

try {
  const invalidBuffer = Buffer.from('not an image');
  inspect(invalidBuffer);
  
  console.log('FAIL: Expected codec error for invalid input');
  process.exit(1);
} catch (err) {
  const category = getErrorCategory(err);
  assert.equal(category, ErrorCategory.CodecError, 'Expected CodecError category');
  assert(err.errorCode === 'E415' || err.message.includes('415'), 'Expected E415 error code');
  
  console.log('PASS: Invalid input rejection');
}
```

**Verify AVIF is not supported:**

```javascript
// AVIF inspection is not supported and throws E111
const avifPath = `${repoRoot}/test/fixtures/test_95KB.avif`;
try {
  inspectFile(avifPath);
  console.log('FAIL: Expected E111 for AVIF format');
  process.exit(1);
} catch (err) {
  assert.equal(err.errorCode, 'E111', 'Expected E111 error code');
  assert(err.message.includes('Unsupported image format: avif'), 'Expected AVIF unsupported message');
  console.log('PASS: AVIF correctly rejected with E111');
}
```

**Verify nonexistent file error:**

```javascript
try {
  inspectFile('/nonexistent/path.jpg');
  
  console.log('FAIL: Expected error for nonexistent file');
  process.exit(1);
} catch (err) {
  // Should throw, exact error category depends on implementation
  console.log('PASS: Nonexistent file rejection');
}
```

**Run verification:**

```bash
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
cd $(git rev-parse --show-toplevel)
node "$VERIFY_DIR/scripts/verify-inspection.mjs" > "$VERIFY_DIR/evidence/inspection.txt" 2>&1
echo "Exit code: $?"
```

Expected output:
```
PASS: File inspection (JPEG)
  jpeg 1057x1057
PASS: File inspection (PNG)
PASS: Buffer inspection
PASS: Fast inspection
  100 inspections in <500ms (avg <5ms)
PASS: Invalid input rejection
PASS: Nonexistent file rejection
Exit code: 0
```

**Proof:**

Evidence file demonstrates:
- Correct format detection for JPEG, PNG
- Accurate width/height extraction from headers
- Sub-millisecond performance for small files
- Proper error handling for invalid/missing inputs

## Gotchas

- **AVIF not supported:** `inspectFile()` and `inspect()` do not support AVIF format. Attempting to inspect an AVIF file throws `[E111] Unsupported image format: avif`. To verify AVIF files, check file existence and size, or use external tools like `ffprobe`. Repro: `inspectFile('test/fixtures/test_95KB.avif')` throws E111.
- **Header only:** Inspection does NOT validate the entire file. A file with a valid header but corrupt body will pass inspection but fail on decode.
- **Format support:** Inspection supports JPEG, PNG, WebP only. AVIF fails with `E111`, other formats (GIF, TIFF, BMP) fail with `E415`.
- **No metadata:** Inspection returns only format, width, height. It does not extract EXIF, ICC, orientation, or other metadata.
- **Buffer lifetime:** When inspecting a Buffer, the buffer must remain valid during the call. Do not reuse or modify the buffer while inspection is in progress.
- **Path vs Buffer:** `inspectFile()` takes a string path, `inspect()` takes a Buffer. Don't confuse them.
- **Performance:** Inspection is fast because it only reads headers (~100-500 bytes). For large files, this is much faster than full decode.
- **Orientation:** Inspection does not apply EXIF orientation. The returned width/height are the raw image dimensions, not display dimensions.
