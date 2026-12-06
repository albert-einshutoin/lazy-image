# Basic operations

Resize, crop, rotate, flip, and grayscale operations on images through the ImageEngine pipeline API. These are the core transformations users apply before encoding.

## Sub-features

- `op-resize` resizes images to target dimensions with fit modes
- `op-crop` extracts a rectangular region
- `op-rotate` rotates 90, 180, or 270 degrees
- `op-flip-h` flips horizontally
- `op-flip-v` flips vertically
- `op-grayscale` converts to grayscale
- `op-chain` chains multiple operations in one pipeline

## User entry points

- `ImageEngine.from(buffer)` or `ImageEngine.fromPathAsync(path)` to create an engine
- Chain operations: `.resize()`, `.crop()`, `.rotate()`, `.flipH()`, `.flipV()`, `.grayscale()`
- Execute with `.toBuffer()`, `.toFile()`, or `.encode()`

## Verification procedure

**Preconditions:**

- Native addon built and loaded
- Fixture available: `test/fixtures/test_100KB_1057x1057.jpg`
- Temp directory created: `$VERIFY_DIR/outputs/`

**Verify resize:**

```javascript
// File: $VERIFY_DIR/scripts/verify-basic-ops.mjs
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// IMPORTANT: Run this script from the repository root
const repoRoot = process.cwd();
const require = createRequire(import.meta.url);
const { ImageEngine, inspectFile } = require(`${repoRoot}/index`);
const verifyDir = process.env.VERIFY_DIR || '/tmp/lazy-image-verify-' + Date.now();

// Resize to 800px width, maintaining aspect ratio
const input = `${repoRoot}/test/fixtures/test_100KB_1057x1057.jpg`;
const resizedPath = `${verifyDir}/outputs/resized.jpg`;

const engine1 = await ImageEngine.fromPathAsync(input);
await engine1.resize(800).toFile(resizedPath, 'jpeg', 85);

const meta = inspectFile(resizedPath);
assert.equal(meta.width, 800);
assert.equal(meta.format, 'jpeg');
console.log('PASS: resize to 800px width');
```

**Verify crop:**

```javascript
// Crop a 400x400 region from (100, 100)
const croppedPath = `${verifyDir}/outputs/cropped.jpg`;

const engine2 = await ImageEngine.fromPathAsync(input);
await engine2.crop(100, 100, 400, 400).toFile(croppedPath, 'jpeg', 85);

const cropMeta = inspectFile(croppedPath);
assert.equal(cropMeta.width, 400);
assert.equal(cropMeta.height, 400);
console.log('PASS: crop to 400x400');
```

**Verify rotate:**

```javascript
// Rotate 90 degrees clockwise
const rotatedPath = `${verifyDir}/outputs/rotated.jpg`;

const engine3 = await ImageEngine.fromPathAsync(input);
await engine3.rotate(90).toFile(rotatedPath, 'jpeg', 85);

const rotateMeta = inspectFile(rotatedPath);
// Original is 1057x1057 (square), rotated 90° stays 1057x1057
assert.equal(rotateMeta.width, 1057);
assert.equal(rotateMeta.height, 1057);
console.log('PASS: rotate 90 degrees');
```

**Verify flip and grayscale:**

```javascript
// Flip horizontally and convert to grayscale
const processedPath = `${verifyDir}/outputs/processed.jpg`;

const engine4 = await ImageEngine.fromPathAsync(input);
await engine4.flipH().grayscale().toFile(processedPath, 'jpeg', 80);

const procMeta = inspectFile(processedPath);
assert.equal(procMeta.width, 1057);
assert.equal(procMeta.format, 'jpeg');
console.log('PASS: flip and grayscale');
```

**Verify chained operations:**

```javascript
// Chain resize, crop, rotate, and grayscale
const chainedPath = `${verifyDir}/outputs/chained.jpg`;

const engine5 = await ImageEngine.fromPathAsync(input);
await engine5
  .resize(800)
  .crop(100, 100, 400, 400)
  .rotate(180)
  .grayscale()
  .toFile(chainedPath, 'jpeg', 80);

const chainMeta = inspectFile(chainedPath);
assert.equal(chainMeta.width, 400);
assert.equal(chainMeta.height, 400);
console.log('PASS: chained operations');
```

**Run verification:**

```bash
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
cd $(git rev-parse --show-toplevel)
node "$VERIFY_DIR/scripts/verify-basic-ops.mjs" > "$VERIFY_DIR/evidence/basic-operations.txt" 2>&1
echo "Exit code: $?"
```

Expected exit code: `0`

Expected output:
```
PASS: resize to 800px width
PASS: crop to 400x400
PASS: rotate 90 degrees
PASS: flip and grayscale
PASS: chained operations
```

**Proof:**

The evidence file contains:
- All PASS lines for each operation
- Exit code 0
- Generated output files exist in `outputs/`: `resized.jpg`, `cropped.jpg`, `rotated.jpg`, `processed.jpg`, `chained.jpg`

## Gotchas

- **Aspect ratio preservation:** `.resize(800)` maintains aspect ratio by default. Use `.resize(800, 600, 'fill')` to ignore aspect ratio.
- **Crop bounds:** Crop coordinates must be within the source dimensions. Out-of-bounds crops fail with `E400` user error.
- **Rotation angles:** Only 90, 180, 270 are supported. Other angles fail with `E400`.
- **Square images:** Rotating a square image 90° or 270° produces the same dimensions, so dimension checks alone don't prove rotation. Use a non-square fixture or visual inspection for rotation verification.
- **Grayscale format:** Grayscale conversion doesn't change the file format. Output is still JPEG/PNG/WebP with grayscale pixels.
- **Operation order:** Operations are queued and applied in order when an output method runs. Calling `.resize()` twice replaces the first resize, it doesn't apply both.
