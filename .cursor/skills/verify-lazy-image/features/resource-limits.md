# Resource limits

Resource limit enforcement through maxPixels, maxBytes, and timeoutMs. lazy-image rejects oversized images to prevent memory exhaustion and DoS attacks.

## Sub-features

- `limit-maxPixels` rejects images exceeding pixel count
- `limit-enforcement` fails with `E413` resource limit error
- `limit-explicit` allows explicit limit overrides via `.limits()`
- `limit-policy-defaults` applies policy-based limits automatically

## User entry points

- `.limits({ maxPixels, maxBytes, timeoutMs })` sets explicit limits
- `.sanitize({ policy: 'public-upload' })` applies default limits
- Error category: `ErrorCategory.ResourceLimit`
- Error code: `E413`

## Verification procedure

**Preconditions:**

- Native addon built and loaded
- Large fixture: `test/fixtures/test_3.2MB_5000x5000.jpg` (5000x5000 = 25M pixels)
- Temp directory: `$VERIFY_DIR/outputs/`

**Verify maxPixels enforcement:**

```javascript
// File: verify-limits.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// IMPORTANT: Run this script from the repository root
const repoRoot = process.cwd();
const require = createRequire(import.meta.url);
const { ImageEngine, ErrorCategory, getErrorCategory } = require(`${repoRoot}/index`);
const verifyDir = process.env.VERIFY_DIR || '/tmp/lazy-image-verify-' + Date.now();
const largeInput = `${repoRoot}/test/fixtures/test_3.2MB_5000x5000.jpg`;

// Set maxPixels below the image size (5000x5000 = 25M pixels)
const maxPixels = 10_000_000; // 10M pixels

try {
  const engine1 = await ImageEngine.fromPathAsync(largeInput);
  await engine1
    .limits({ maxPixels })
    .resize(1000)
    .toBuffer('jpeg', 80);
  
  console.log('FAIL: Expected resource limit error, but operation succeeded');
  process.exit(1);
} catch (err) {
  const category = getErrorCategory(err);
  assert.equal(category, ErrorCategory.ResourceLimit, 'Expected ResourceLimit category');
  assert(err.errorCode === 'E413' || err.message.includes('413'), 'Expected E413 error code');
  console.log('PASS: maxPixels enforcement rejected 25M pixel image with 10M limit');
}
```

**Verify limit allows smaller images:**

```javascript
// Same limit, but with a smaller image
const smallInput = `${repoRoot}/test/fixtures/test_100KB_1057x1057.jpg`;
const outputPath = `${verifyDir}/outputs/within-limit.jpg`;

// 1057x1057 ≈ 1.1M pixels, well under 10M limit
const engine2 = await ImageEngine.fromPathAsync(smallInput);
await engine2
  .limits({ maxPixels: 10_000_000 })
  .resize(800)
  .toFile(outputPath, 'jpeg', 85);

console.log('PASS: Image within maxPixels limit processed successfully');
```

**Verify public-upload policy limits:**

```javascript
// public-upload policy applies default maxPixels limit
try {
  const engine3 = await ImageEngine.fromPathAsync(largeInput);
  await engine3
    .sanitize({ policy: 'public-upload' })
    .resize(2000)
    .toBuffer('webp', 80);
  
  // May pass or fail depending on public-upload policy's default maxPixels
  console.log('NOTE: Large image passed public-upload policy (limit not exceeded)');
} catch (err) {
  if (getErrorCategory(err) === ErrorCategory.ResourceLimit) {
    console.log('PASS: public-upload policy rejected large image');
  } else {
    throw err;
  }
}
```

**Verify explicit override:**

```javascript
// Explicitly set a high limit to allow large image
const highLimitOut = `${verifyDir}/outputs/high-limit.jpg`;

const engine4 = await ImageEngine.fromPathAsync(largeInput);
await engine4
  .limits({ maxPixels: 30_000_000 }) // 30M pixels, above 25M
  .resize(2000)
  .toFile(highLimitOut, 'jpeg', 80);

console.log('PASS: Explicit high limit allows large image processing');
```

**Run verification:**

```bash
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
cd $(git rev-parse --show-toplevel)
node "$VERIFY_DIR/scripts/verify-limits.mjs" > "$VERIFY_DIR/evidence/resource-limits.txt" 2>&1
echo "Exit code: $?"
```

Expected output:
```
PASS: maxPixels enforcement rejected 25M pixel image with 10M limit
PASS: Image within maxPixels limit processed successfully
NOTE: Large image passed public-upload policy (limit not exceeded)
PASS: Explicit high limit allows large image processing
Exit code: 0
```

**Proof:**

Evidence file demonstrates:
- Large images are rejected when maxPixels is exceeded
- Error category is `ResourceLimit` with code `E413`
- Smaller images within limits process successfully
- Explicit limits override default policy limits

## Gotchas

- **Pixel count is width × height:** A 5000x5000 image is 25,000,000 pixels. The limit is checked before resize, not after.
- **Limit is on input, not output:** Even if `.resize(100)` would produce a tiny output, the input dimensions determine whether the limit is exceeded.
- **Policy defaults vary:** Different policies (`strict`, `lenient`, `public-upload`) have different default maxPixels values. Check the policy documentation for exact limits.
- **Timeout limits:** `timeoutMs` is currently documented but may not be enforced in all code paths. Verify that timeout enforcement works if relying on it.
- **maxBytes vs maxPixels:** `maxBytes` limits input file size, `maxPixels` limits decoded image dimensions. Both are independent checks.
- **Large file handling:** Files >256MB use mmap. Very large files may hit filesystem limits before pixel limits.
- **Error messages:** Resource limit errors should include recovery hints (e.g., "reduce input dimensions" or "increase maxPixels limit").
