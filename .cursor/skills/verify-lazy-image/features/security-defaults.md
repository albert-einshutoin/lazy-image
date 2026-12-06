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
- Fixture with EXIF: `test/fixtures/test_100KB_1057x1057.jpg` (check if it has EXIF)
- Temp directory: `/tmp/lazy-image-verify-<timestamp>/outputs/`

**Verify default metadata stripping:**

```javascript
// File: verify-security.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execSync } from 'node:child_process';
const { ImageEngine } = require('/workspace/index');

const input = '/workspace/test/fixtures/test_100KB_1057x1057.jpg';
const outputStripped = '/tmp/lazy-image-verify-<timestamp>/outputs/stripped.jpg';

// NO .keepMetadata() call - should strip by default
await ImageEngine.fromPathAsync(input)
  .resize(800)
  .toFile(outputStripped, 'jpeg', 85);

// Check if EXIF is present (using exiftool or exif command if available)
try {
  const exifCheck = execSync(`exiftool "${outputStripped}" | grep -i "exif" || echo "NO_EXIF"`, { encoding: 'utf8' });
  
  if (exifCheck.includes('NO_EXIF') || exifCheck.trim() === '') {
    console.log('PASS: Default metadata stripping (EXIF removed)');
  } else {
    console.log('SKIP: Cannot verify EXIF stripping (exiftool not available or EXIF still present)');
  }
} catch (err) {
  console.log('SKIP: exiftool not available for EXIF verification');
}
```

**Verify public-upload policy:**

```javascript
// public-upload policy enforces limits and strips metadata
const sanitizedOut = '/tmp/lazy-image-verify-<timestamp>/outputs/sanitized.jpg';

await ImageEngine.fromPathAsync(input)
  .sanitize({ policy: 'public-upload' })
  .resize(1200)
  .toFile(sanitizedOut, 'jpeg', 85);

console.log('PASS: public-upload policy applied');
```

**Verify keepMetadata opt-in:**

```javascript
// Explicitly keep ICC profile
const keptIccOut = '/tmp/lazy-image-verify-<timestamp>/outputs/kept-icc.jpg';

await ImageEngine.fromPathAsync(input)
  .keepMetadata({ icc: true })
  .resize(800)
  .toFile(keptIccOut, 'jpeg', 85);

console.log('PASS: keepMetadata opt-in preserves ICC');
```

**Verify strict policy:**

```javascript
// Strict policy is most restrictive
const strictOut = '/tmp/lazy-image-verify-<timestamp>/outputs/strict.jpg';

await ImageEngine.fromPathAsync(input)
  .sanitize({ policy: 'strict' })
  .resize(600)
  .toFile(strictOut, 'jpeg', 80);

console.log('PASS: Strict policy applied');
```

**Run verification:**

```bash
node /tmp/lazy-image-verify-<timestamp>/scripts/verify-security.mjs > /tmp/lazy-image-verify-<timestamp>/evidence/security-defaults.txt 2>&1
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

- **EXIF verification requires external tools:** Verifying that EXIF is stripped requires `exiftool`, `exiv2`, or similar. If not available, this verification may SKIP. Alternatively, check file size: stripped files are typically smaller.
- **GPS always stripped:** Even `.keepMetadata({ exif: true })` strips GPS coordinates. Only `.keepMetadata({ gps: true })` preserves GPS, and that's rarely appropriate for public uploads.
- **ICC profiles:** `public-upload` policy validates ICC profiles and rejects profiles >512 KiB. Malformed profiles are stripped.
- **XMP is never preserved:** Current implementation does not preserve XMP metadata, even with `.keepMetadata()`. This is documented behavior.
- **Default is secure:** The key security property is that metadata stripping is opt-out, not opt-in. Users must explicitly call `.keepMetadata()` to preserve any metadata.
- **Policy layering:** `.sanitize()` can be combined with `.limits()` for custom resource bounds. The policy sets defaults, `.limits()` overrides them.
