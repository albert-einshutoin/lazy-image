# Inspection API

`inspect(buffer)` and `inspectFile(path)` read image headers without decoding pixels. They return `{ width, height, format, hasAlpha, isAnimated, orientationKnown, orientation? }`; `orientation` is the EXIF orientation when present.

## Sub-features

- `inspect-dims` — JPEG and PNG width, height and format
- `inspect-buffer-parity` — `inspect(buffer)` equals `inspectFile(path)`
- `inspect-speed` — header-only: well under 5 ms per call
- `inspect-orientation` — `test_with_exif.jpg` reports `orientation: 6`, `orientationKnown: true`
- `inspect-invalid` — non-image bytes fail with `E131` (CodecError)
- `inspect-unsupported` — AVIF and GIF fail with `E111` (CodecError)
- `inspect-missing` — a missing path fails with `E101`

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
PASS: inspectFile is header-only fast (< 5 ms average over 100 calls)
PASS: inspectFile reports EXIF orientation 6 for test_with_exif.jpg
PASS: inspect of non-image bytes fails with E131 (CodecError)
PASS: inspectFile of AVIF and GIF fails with E111 (CodecError)
PASS: inspectFile of a missing path fails with E101
SUMMARY: 7 pass, 0 fail, 0 skip
```

## Gotchas

- Invalid bytes give `E131`, not E415. Recognized-but-unsupported formats (AVIF, GIF) give `E111 Unsupported image format: <fmt>`.
- `inspect()` / `inspectFile()` are synchronous; they throw rather than reject.
- `orientation` is omitted when the file has no EXIF orientation (`orientationKnown: false`).
- `inspectFile()` of a missing file reports category ResourceLimit (2) with `E101`.
