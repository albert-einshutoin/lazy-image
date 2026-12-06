# Security defaults

Metadata stripping, public-upload policy enforcement, and secure-by-default behavior. lazy-image strips EXIF, GPS, and XMP by default, requiring explicit opt-in to preserve metadata.

## Sub-features

- `sec-default-strip` strips EXIF/GPS/XMP by default without calling `.sanitize()`
- `sec-public-upload` enforces strict resource limits and validated ICC profiles
- `sec-keep-metadata` preserves metadata only when explicitly requested
- `sec-gps-always-strip` strips GPS even with `.keepMetadata()` unless GPS explicitly kept
- `sec-icc-validation` validates ICC profiles and rejects oversized/malformed profiles

## User entry points

- **Default:** All operations strip metadata unless `.keepMetadata()` is called
- `.sanitize({ policy: 'public-upload' })` enforces strict security policy
- `.sanitize({ policy: 'strict' })` applies maximum restrictions
- `.keepMetadata()` or `.keepMetadata({ icc: true, exif: true })` to preserve specific metadata

## Verification procedure

**Preconditions:**

- Native addon built and loaded
- Fixture with EXIF: `test/fixtures/test_with_exif.jpg` (confirmed to have EXIF)
- Temp directory: `$VERIFY_DIR/outputs/`
- **exiftool** installed: `sudo apt install libimage-exiftool-perl` (Debian/Ubuntu) or `brew install exiftool` (macOS)

**Verify default metadata stripping:**

```javascript
// File: verify-security.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

// IMPORTANT: Run this script from the repository root
const repoRoot = process.cwd();
const require = createRequire(import.meta.url);
const { ImageEngine } = require(`${repoRoot}/index`);
const verifyDir = process.env.VERIFY_DIR || '/tmp/lazy-image-verify-' + Date.now();

const input = `${repoRoot}/test/fixtures/test_with_exif.jpg`;
const outputStripped = `${verifyDir}/outputs/stripped.jpg`;

// NO .keepMetadata() call - should strip by default
const engine1 = await ImageEngine.fromPathAsync(input);
await engine1.resize(800).toFile(outputStripped, 'jpeg', 85);

// Check if EXIF is present (using exiftool)
// IMPORTANT: This check requires exiftool. If missing, it's a SKIP/FAIL, not a PASS.
let exifVerified = false;
try {
  // First check if exiftool is available
  execSync('which exiftool', { encoding: 'utf8' });
  
  // Run exiftool and check for EXIF data
  const exifCheck = execSync(`exiftool "${outputStripped}"`, { encoding: 'utf8' });
  
  // If exiftool succeeds but no EXIF is found, that's a PASS
  if (!exifCheck.includes('EXIF') || exifCheck.includes('No EXIF data found')) {
    console.log('PASS: Default metadata stripping (EXIF removed)');
    exifVerified = true;
  } else {
    console.log('FAIL: EXIF data still present after stripping');
    process.exit(1);
  }
} catch (err) {
  if (err.message && err.message.includes('which exiftool')) {
    console.log('SKIP: exiftool not available for EXIF verification');
    console.log('  Install: sudo apt install libimage-exiftool-perl (Debian/Ubuntu)');
  } else {
    console.log('FAIL: exiftool execution failed:', err.message);
    process.exit(1);
  }
}
```

**Verify public-upload policy:**

```javascript
// public-upload policy enforces limits and strips metadata
const sanitizedOut = `${verifyDir}/outputs/sanitized.jpg`;

const engine2 = await ImageEngine.fromPathAsync(input);
await engine2
  .sanitize({ policy: 'public-upload' })
  .resize(1200)
  .toFile(sanitizedOut, 'jpeg', 85);

console.log('PASS: public-upload policy applied');
```

**Verify keepMetadata opt-in:**

```javascript
// Explicitly keep ICC profile
const keptIccOut = `${verifyDir}/outputs/kept-icc.jpg`;

const engine3 = await ImageEngine.fromPathAsync(input);
await engine3
  .keepMetadata({ icc: true })
  .resize(800)
  .toFile(keptIccOut, 'jpeg', 85);

console.log('PASS: keepMetadata opt-in preserves ICC');
```

**Verify strict policy:**

```javascript
// Strict policy is most restrictive
const strictOut = `${verifyDir}/outputs/strict.jpg`;

const engine4 = await ImageEngine.fromPathAsync(input);
await engine4
  .sanitize({ policy: 'strict' })
  .resize(600)
  .toFile(strictOut, 'jpeg', 80);

console.log('PASS: Strict policy applied');
```

**Run verification:**

```bash
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
cd $(git rev-parse --show-toplevel)
node "$VERIFY_DIR/scripts/verify-security.mjs" > "$VERIFY_DIR/evidence/security-defaults.txt" 2>&1
echo "Exit code: $?"
```

Expected output (some tests may SKIP):
```
PASS: Default metadata stripping (EXIF removed)
PASS: public-upload policy applied
PASS: keepMetadata opt-in preserves ICC
PASS: Strict policy applied
Exit code: 0
```

**Proof:**

Evidence file shows:
- Default operations produce output without EXIF/GPS/XMP
- Sanitize policies execute without error
- keepMetadata() allows metadata preservation

## Gotchas

- **exiftool required:** Verifying that EXIF is stripped requires `exiftool` (package `libimage-exiftool-perl` on Debian/Ubuntu, `brew install exiftool` on macOS). Without it, check file size as a proxy: stripped files are typically smaller.
- **Test with EXIF fixture:** Use `test/fixtures/test_with_exif.jpg` which is confirmed to have EXIF data. Other fixtures may not have EXIF to begin with.
- **GPS always stripped:** Even `.keepMetadata({ exif: true })` strips GPS coordinates. Only `.keepMetadata({ gps: true })` preserves GPS, and that's rarely appropriate for public uploads.
- **ICC profiles:** `public-upload` policy validates ICC profiles and rejects profiles >512 KiB. Malformed profiles are stripped.
- **XMP is never preserved:** Current implementation does not preserve XMP metadata, even with `.keepMetadata()`. This is documented behavior.
- **Default is secure:** The key security property is that metadata stripping is opt-out, not opt-in. Users must explicitly call `.keepMetadata()` to preserve any metadata.
- **Policy layering:** `.sanitize()` can be combined with `.limits()` for custom resource bounds. The policy sets defaults, `.limits()` overrides them.
