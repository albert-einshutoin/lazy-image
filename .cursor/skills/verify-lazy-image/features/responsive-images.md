# Responsive images

Multi-width responsive image generation, srcset output, and placeholder/LQIP creation. Users provide width breakpoints and get a complete responsive image set with manifest.

## Sub-features

- `resp-multi-width` generates images at multiple declared widths
- `resp-srcset` produces valid HTML `srcset` attribute strings
- `resp-placeholder` creates small base64 LQIP for blur-up loading
- `resp-manifest` returns structured metadata for all generated variants
- `resp-compile` integrates with `compileImage()` for atomic output

## User entry points

- `.toFilesResponsive(pathPattern, { widths, format, quality }, srcsetPattern?)` for API
- `.toPlaceholder({ size?, format?, quality? })` for LQIP generation
- `compileImage({ inputPath, outputDir, policy: { widths, formats, placeholder } })` for transactional compilation
- CLI `compile` with policy JSON for command-line generation

## Verification procedure

**Preconditions:**

- Native addon built and loaded
- Fixture: `test/fixtures/test_100KB_1057x1057.jpg`
- Temp directory: `$VERIFY_DIR/outputs/`

**Verify multi-width generation:**

```javascript
// File: verify-responsive.mjs
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { createRequire } from 'node:module';

// IMPORTANT: Run this script from the repository root
const repoRoot = process.cwd();
const require = createRequire(import.meta.url);
const { ImageEngine, inspectFile } = require(`${repoRoot}/index`);
const verifyDir = process.env.VERIFY_DIR || '/tmp/lazy-image-verify-' + Date.now();

const input = `${repoRoot}/test/fixtures/test_100KB_1057x1057.jpg`;
const outputPattern = `${verifyDir}/outputs/hero-{width}.webp`;
const srcsetPattern = '/images/hero-{width}.webp';

const engine1 = await ImageEngine.fromPathAsync(input);
const result = await engine1.toFilesResponsive(
  outputPattern,
  { widths: [320, 640, 1024], format: 'webp', quality: 80 },
  srcsetPattern
);

// Verify all widths generated
assert.equal(result.files.length, 3, 'Expected 3 output files');
assert.deepEqual(
  result.files.map(f => f.width).sort((a, b) => a - b),
  [320, 640, 1024],
  'Expected widths 320, 640, 1024'
);

// Verify files exist
for (const file of result.files) {
  const filePath = `${verifyDir}/outputs/hero-${file.width}.webp`;
  const stats = await stat(filePath);
  assert(stats.size > 0, `File ${filePath} should have content`);
  
  const meta = inspectFile(filePath);
  assert.equal(meta.width, file.width, `File width should match ${file.width}`);
  assert.equal(meta.format, 'webp', 'Format should be webp');
}

// Verify srcset string
assert.match(result.srcset, /\/images\/hero-320\.webp 320w/, 'srcset should include 320w');
assert.match(result.srcset, /\/images\/hero-640\.webp 640w/, 'srcset should include 640w');
assert.match(result.srcset, /\/images\/hero-1024\.webp 1024w/, 'srcset should include 1024w');

console.log('PASS: Multi-width responsive generation');
console.log(`  srcset: ${result.srcset}`);
```

**Verify placeholder generation:**

```javascript
const engine2 = await ImageEngine.fromPathAsync(input);
const placeholder = await engine2.toPlaceholder();

assert.equal(placeholder.width, 16, 'Default placeholder width is 16');
assert.equal(placeholder.height, 16, 'Default placeholder height is 16');
assert.match(placeholder.dataUrl, /^data:image\/webp;base64,/, 'Placeholder should be base64 data URL');
assert(placeholder.bytes > 0 && placeholder.bytes < 1000, 'Placeholder should be under 1KB');

console.log('PASS: Placeholder generation');
console.log(`  Size: ${placeholder.width}x${placeholder.height}, ${placeholder.bytes} bytes`);
```

**Verify custom placeholder size:**

```javascript
const engine3 = await ImageEngine.fromPathAsync(input);
const largePlaceholder = await engine3.toPlaceholder({ size: 32 });

assert.equal(largePlaceholder.width, 32, 'Custom placeholder width');
assert.equal(largePlaceholder.height, 32, 'Custom placeholder height');
assert(largePlaceholder.bytes > placeholder.bytes, 'Larger placeholder should have more bytes');

console.log('PASS: Custom placeholder size');
```

**Verify compileImage integration:**

```javascript
const { compileImage } = require(`${repoRoot}/index`);

const compileOutput = `${verifyDir}/outputs/compiled`;

const manifest = await compileImage({
  inputPath: input,
  outputDir: compileOutput,
  policy: {
    widths: [320, 640],
    formats: ['webp'],
    placeholder: true
  }
});

// Verify manifest structure
assert(Array.isArray(manifest.artifacts), 'Manifest should have artifacts array');
assert.equal(manifest.artifacts.length, 2, 'Should have 2 artifacts (320w, 640w)');
assert(manifest.placeholder, 'Manifest should include placeholder');
assert.equal(manifest.placeholder.width, 16, 'Placeholder width should be 16');

// Verify files exist
for (const artifact of manifest.artifacts) {
  const artifactPath = `${compileOutput}/${artifact.path}`;
  const stats = await stat(artifactPath);
  assert(stats.size > 0, `Artifact ${artifact.path} should exist`);
}

// Verify manifest.json exists
const manifestPath = `${compileOutput}/manifest.json`;
const manifestStats = await stat(manifestPath);
assert(manifestStats.size > 0, 'manifest.json should exist');

console.log('PASS: compileImage responsive generation');
```

**Run verification:**

```bash
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
cd $(git rev-parse --show-toplevel)
node "$VERIFY_DIR/scripts/verify-responsive.mjs" > "$VERIFY_DIR/evidence/responsive-images.txt" 2>&1
echo "Exit code: $?"
```

Expected output:
```
PASS: Multi-width responsive generation
  srcset: /images/hero-320.webp 320w, /images/hero-640.webp 640w, /images/hero-1024.webp 1024w
PASS: Placeholder generation
  Size: 16x16, <bytes> bytes
PASS: Custom placeholder size
PASS: compileImage responsive generation
Exit code: 0
```

**Proof:**

Evidence file contains:
- All declared widths generated with correct dimensions
- Valid srcset strings with width descriptors
- Placeholder data URLs under 1KB
- compileImage produces complete manifest with all artifacts

## Gotchas

- **Width ordering:** Responsive output is sorted by width descending (largest first). srcset strings follow the same order.
- **Path pattern:** The `{width}` placeholder in the path pattern is replaced with the actual pixel width. Use `{width}` exactly, not `{w}` or `{size}`.
- **srcset pattern vs path pattern:** Path pattern is filesystem location, srcset pattern is public URL. They can differ (e.g., local `/outputs/hero-{width}.webp` vs public `/cdn/images/hero-{width}.webp`).
- **Placeholder format:** Default is WebP. Placeholder can also be JPEG or PNG, but WebP is smallest.
- **Placeholder quality:** Default placeholder quality is optimized for small size, not visual fidelity. It's intended for blur-up loading.
- **compileImage atomicity:** If compilation fails midway (codec error, resource limit), the output directory is not published. Either all artifacts exist or none do.
- **Aspect ratio preservation:** All widths maintain the source aspect ratio. Use `.resize()` with `fit: 'cover'` or `fit: 'fill'` before `.toFilesResponsive()` for custom aspect ratios.
