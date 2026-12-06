# Format conversion

Encode and decode JPEG, PNG, WebP, and AVIF images through the public API. lazy-image uses mozjpeg for JPEG, libwebp for WebP, and libavif/rav1e for AVIF encoding.

## Sub-features

- `fmt-jpeg-decode` decodes JPEG input
- `fmt-jpeg-encode` encodes to JPEG with quality control
- `fmt-png-decode` decodes PNG input
- `fmt-png-encode` encodes to PNG (quality ignored, lossless)
- `fmt-webp-decode` decodes WebP input (lossy and lossless)
- `fmt-webp-encode` encodes to WebP with quality control
- `fmt-avif-encode` encodes to AVIF with quality control
- `fmt-cross-convert` converts between formats

## User entry points

- `ImageEngine.from(buffer)` or `ImageEngine.fromPathAsync(path)` accepts JPEG, PNG, WebP input
- `.toBuffer(format, quality)` encodes to `'jpeg'`, `'png'`, `'webp'`, or `'avif'`
- `.toFile(path, format, quality)` writes encoded output
- `.encode({ format, quality })` returns `{ data, metrics }`

## Verification procedure

**Preconditions:**

- Native addon built and loaded
- Fixtures available: `test_100KB_1057x1057.jpg`, `test_100KB_1188x1188.png`
- Temp directory: `/tmp/lazy-image-verify-<timestamp>/outputs/`

**Verify JPEG to WebP:**

```javascript
// File: verify-formats.mjs
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
const { ImageEngine, inspectFile } = require('/workspace/index');

const jpegInput = '/workspace/test/fixtures/test_100KB_1057x1057.jpg';
const webpOut = '/tmp/lazy-image-verify-<timestamp>/outputs/converted.webp';

await ImageEngine.fromPathAsync(jpegInput)
  .resize(800)
  .toFile(webpOut, 'webp', 80);

const meta = inspectFile(webpOut);
assert.equal(meta.format, 'webp');
assert.equal(meta.width, 800);
console.log('PASS: JPEG to WebP conversion');
```

**Verify PNG to JPEG:**

```javascript
const pngInput = '/workspace/test/fixtures/test_100KB_1188x1188.png';
const jpegOut = '/tmp/lazy-image-verify-<timestamp>/outputs/png-to-jpeg.jpg';

await ImageEngine.fromPathAsync(pngInput)
  .resize(600)
  .toFile(jpegOut, 'jpeg', 85);

const jpegMeta = inspectFile(jpegOut);
assert.equal(jpegMeta.format, 'jpeg');
assert.equal(jpegMeta.width, 600);
console.log('PASS: PNG to JPEG conversion');
```

**Verify AVIF encoding:**

```javascript
const avifOut = '/tmp/lazy-image-verify-<timestamp>/outputs/output.avif';

await ImageEngine.fromPathAsync(jpegInput)
  .resize(400)
  .toFile(avifOut, 'avif', 60);

const avifMeta = inspectFile(avifOut);
assert.equal(avifMeta.format, 'avif');
assert.equal(avifMeta.width, 400);
console.log('PASS: AVIF encoding');
```

**Verify PNG encoding (lossless):**

```javascript
const pngOut = '/tmp/lazy-image-verify-<timestamp>/outputs/output.png';

// PNG ignores quality parameter (always lossless)
await ImageEngine.fromPathAsync(jpegInput)
  .resize(500)
  .toFile(pngOut, 'png');

const pngMeta = inspectFile(pngOut);
assert.equal(pngMeta.format, 'png');
assert.equal(pngMeta.width, 500);
console.log('PASS: PNG encoding (lossless)');
```

**Verify quality control:**

```javascript
// High quality (95) vs low quality (40)
const highQPath = '/tmp/lazy-image-verify-<timestamp>/outputs/high-q.jpg';
const lowQPath = '/tmp/lazy-image-verify-<timestamp>/outputs/low-q.jpg';

const highQBytes = await ImageEngine.fromPathAsync(jpegInput)
  .resize(800)
  .toFile(highQPath, 'jpeg', 95);

const lowQBytes = await ImageEngine.fromPathAsync(jpegInput)
  .resize(800)
  .toFile(lowQPath, 'jpeg', 40);

assert(highQBytes > lowQBytes, 'High quality should produce larger files');
console.log('PASS: Quality control affects output size');
console.log(`  High (q=95): ${highQBytes} bytes`);
console.log(`  Low (q=40): ${lowQBytes} bytes`);
```

**Run verification:**

```bash
node /tmp/lazy-image-verify-<timestamp>/scripts/verify-formats.mjs > /tmp/lazy-image-verify-<timestamp>/evidence/format-conversion.txt 2>&1
echo "Exit code: $?"
```

Expected exit code: `0`

Expected output:
```
PASS: JPEG to WebP conversion
PASS: PNG to JPEG conversion
PASS: AVIF encoding
PASS: PNG encoding (lossless)
PASS: Quality control affects output size
  High (q=95): <bytes> bytes
  Low (q=40): <bytes> bytes
```

**Proof:**

Evidence file contains all PASS lines, exit code 0, and generated output files exist with correct formats verified by `inspectFile()`.

## Gotchas

- **AVIF encoding is slow:** AVIF uses rav1e encoder which is significantly slower than JPEG/WebP. Expect 1-5 seconds for 800x800 images at quality 60.
- **PNG ignores quality:** PNG is always lossless. The quality parameter is accepted but ignored. File size is controlled by compression level (internal, not exposed).
- **WebP quality semantics:** WebP quality 80-90 is visually comparable to JPEG quality 85-95 due to different codec characteristics.
- **Format detection:** `inspectFile()` reads only the file header. It doesn't validate that the entire file is well-formed.
- **Quality bounds:** Quality must be 30-100 (inclusive). Values outside this range fail with `E400`.
- **Input format support:** GIF is not supported for input (fails with `E415` codec error). Animated formats are out of scope.
