# Security defaults

By default lazy-image writes no EXIF, GPS or ICC metadata. `keepMetadata()` opts back in. Its `icc` option defaults to `true`, so `keepMetadata()` and `keepMetadata({ exif: true })` both keep a valid ICC profile; pass `icc: false` to drop it. `{ exif: true }` keeps EXIF but strips GPS (the GPS IFD pointer is zeroed), and `{ exif: true, stripGps: false }` keeps GPS. Firewall policies override this: `strict` strips all metadata and rejects inputs with an embedded ICC profile (`E123`); `public-upload` strips EXIF/GPS, keeps a valid ICC profile, and its limits can only be tightened.

## Sub-features

- `meta-default-strip` — no APP1 Exif and no APP2 ICC_PROFILE in default output
- `meta-exif-gps-stripped` — `keepMetadata({ exif: true })` keeps EXIF, GPS pointer = 0
- `meta-gps-kept` — `keepMetadata({ exif: true, stripGps: false })` keeps the GPS pointer
- `meta-icc-kept` — `keepMetadata({ icc: true })` keeps the identical profile, `iccOutcome: 'preserved'`
- `policy-public-upload` — keeps valid ICC, strips EXIF even when asked to keep it, limits cannot be loosened (`E400 … can only be tightened`) or disabled (`E400 … cannot be disabled`)
- `policy-strict` — strips EXIF even with `keepMetadata`, rejects embedded ICC with `E123` (ResourceLimit)
- `exiftool-crosscheck` — optional independent GPS check with exiftool

## User entry points

- `.keepMetadata({ icc?, exif?, stripGps? })`
- `.sanitize({ policy: 'strict' | 'lenient' | 'public-upload' })`, `.limits({...})`
- `.toBufferWithMetrics()` → `metrics.iccOutcome`

## Verification procedure

From the repository root, with `VERIFY_DIR` exported:

```bash
node .cursor/skills/verify-lazy-image/scripts/verify-security.mjs; echo "exit=$?"
```

Metadata is checked by parsing the output JPEG segments with `scripts/lib/image-probe.mjs`. The EXIF input is `test/fixtures/test_with_exif.jpg` (orientation 6, GPS IFD pointer 38). The ICC input is the 1057px fixture with a minimal valid 132-byte profile inserted as APP2 (the same construction as `test/integration/firewall.test.js`), so the ICC checks always run on an input that really has a profile. Expected output (exit 0):

```
PASS: fixtures carry the metadata under test
PASS: default output strips EXIF and ICC
PASS: keepMetadata({ exif: true }) keeps EXIF but zeroes the GPS pointer
PASS: keepMetadata({ exif: true, stripGps: false }) keeps the GPS pointer
PASS: keepMetadata({ icc: true }) preserves the exact ICC profile
PASS: public-upload keeps a valid ICC profile
PASS: public-upload strips EXIF even with keepMetadata({ exif: true, stripGps: false })
PASS: public-upload limits cannot be loosened or disabled (E400, UserError)
PASS: strict strips EXIF even with keepMetadata({ exif: true })
PASS: strict rejects an embedded ICC profile with E123 (ResourceLimit)
SKIP: exiftool cross-check of GPS retention (optional tool) (exiftool not installed)
SUMMARY: 10 pass, 0 fail, 1 skip
```

The SKIP appears only when launching `exiftool` fails with `ENOENT` (not on PATH). Any other launch error, a nonzero `exiftool -ver`, a failed extraction or no GPS tags is a `FAIL`. With exiftool installed and working the last line is `PASS`.

## Gotchas

- The option is `stripGps: false`, not `gps: true`.
- GPS stripping zeroes the IFD0 GPS pointer (tag 0x8825); the tag entry itself remains. Check the pointer value, not tag presence.
- Under `public-upload`, judge ICC by the output bytes and `metrics.iccOutcome` (`preserved` for a valid profile). `metrics.iccPreserved` is `true` for the valid test profile, and `false` when the profile is stripped as unsafe (`iccOutcome: 'unsafe-stripped'`, e.g. an unknown device class).
- `keepMetadata()` without arguments keeps ICC but not EXIF.
- `strict` rejects (not strips) an input with an embedded ICC profile.
