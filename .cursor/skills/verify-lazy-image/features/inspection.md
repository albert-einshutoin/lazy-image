# Inspection API

`inspect(buffer)` and `inspectFile(path)` read image headers without decoding pixels: given only the first 4 KiB of a 3.2 MB 5000x5000 JPEG, they still report 5000x5000, while decoding those bytes fails. They return `{ width, height, format, hasAlpha, isAnimated, orientationKnown, orientation? }`; `orientation` is the EXIF orientation when present.

## Sub-features

- `inspect-dims` — JPEG and PNG width, height and format
- `inspect-buffer-parity` — `inspect(buffer)` equals `inspectFile(path)`
- `inspect-header-only` — the first 4 KiB of the 5000x5000 JPEG (pixel decode of those bytes fails with `E131`) still inspect as `jpeg` 5000x5000, via both `inspect` and `inspectFile`
- `inspect-speed` — `inspectFile` averages under 5 ms per call (timing only)
- `inspect-orientation` — `test_with_exif.jpg` reports `orientation: 6`, `orientationKnown: true`
- `inspect-invalid` — non-image bytes fail with `E131` (CodecError)
- `inspect-unsupported` — AVIF and GIF fail with `E111` (CodecError)
- `inspect-missing` — a missing path fails with `E101` (ResourceLimit)

## User entry points

- `inspect(buffer)`, `inspectFile(path)`

## Verification procedure

From the repository root, with `VERIFY_DIR` exported:

```bash
node .cursor/skills/verify-lazy-image/scripts/verify-inspection.mjs; echo "exit=$?"
```

Expected output (exit 0; the timing detail varies):

```
PASS: inspectFile reads JPEG and PNG dimensions and format
PASS: inspect(buffer) returns the same result as inspectFile(path)
PASS: inspect and inspectFile read size from the header alone (first 4 KiB of a 5000x5000 JPEG)
  4096 of 3.2 MB read; pixel decode of the same bytes fails with E131
PASS: inspectFile averages < 5 ms per call over 100 calls
  average 0.018 ms
PASS: inspectFile reports EXIF orientation 6 for test_with_exif.jpg
PASS: inspect of non-image bytes fails with E131 (CodecError)
PASS: inspectFile of AVIF and GIF fails with E111 (CodecError)
PASS: inspectFile of a missing path fails with E101 (ResourceLimit)
SUMMARY: 8 pass, 0 fail, 0 skip
```

## Gotchas

- The timing check is not evidence of header-only reading; the truncated-file check is.
- Invalid bytes give `E131`, not E415. Recognized-but-unsupported formats (AVIF, GIF) give `E111 Unsupported image format: <fmt>`.
- `inspect()` / `inspectFile()` are synchronous; they throw rather than reject.
- `orientation` is omitted both when it is absent and when it is unknown; read `orientationKnown` to tell them apart. A small file with no EXIF (a 64x64 JPEG, PNG or WebP) reports `orientationKnown: true`. The EXIF scan is capped at 64 KiB, so a larger JPEG with no EXIF segment, such as `test_100KB_1057x1057.jpg`, reports `orientationKnown: false`.
- `inspectFile()` of a missing file reports category ResourceLimit (2) with `E101`.
