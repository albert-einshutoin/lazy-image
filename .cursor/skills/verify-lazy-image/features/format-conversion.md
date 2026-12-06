# Format conversion

lazy-image decodes JPEG, PNG and WebP and encodes JPEG, PNG, WebP and AVIF. AVIF is output-only. Lossy quality is an integer 1–100; PNG output is lossless.

## Sub-features

- `convert-webp` / `convert-jpeg` — format and size read back from the written file
- `convert-avif` — output is an ISOBMFF file whose `ftyp` brands include `avif`
- `png-lossless` — PNG round trip is pixel-identical
- `quality-size` — higher JPEG quality gives a larger file
- `quality-range` — quality 20 is accepted; 0 and 101 fail with `E400` (UserError)
- `encode-shape` — `encode({ format, quality })` resolves to `{ data }` only
- `input-formats` — `supportedInputFormats()` is jpeg, jpg, png, webp; AVIF input fails with `E131` (CodecError)

## User entry points

- `.toBuffer(format, quality?)`, `.toFile(path, format, quality?)`, `.encode({ format, quality })`
- `supportedInputFormats()`, `supportedOutputFormats()`

## Verification procedure

From the repository root, with `VERIFY_DIR` exported:

```bash
node .cursor/skills/verify-lazy-image/scripts/verify-formats.mjs; echo "exit=$?"
```

Expected output (exit 0; byte counts in the detail lines vary):

```
PASS: JPEG -> WebP (format and size read back from the file)
PASS: PNG -> JPEG (format and size read back from the file)
PASS: JPEG -> AVIF (ISOBMFF ftyp brand is avif)
PASS: PNG -> PNG is lossless (every pixel equals the source)
PASS: higher JPEG quality gives a larger file (95 > 40)
PASS: JPEG quality 20 is accepted (valid range is 1-100)
PASS: quality 0 and 101 are rejected with E400 (UserError)
PASS: encode() returns only { data } (no metrics)
PASS: supported formats: AVIF is output-only
PASS: decoding an AVIF input fails with E131 (CodecError)
SUMMARY: 10 pass, 0 fail, 0 skip
```

## Gotchas

- `inspectFile()` cannot read AVIF (it fails with `E111`), so AVIF output is confirmed from the `ftyp` box instead.
- There is no lower quality floor above 1; do not expect quality 20 to be rejected.
- Metrics come from `toBufferWithMetrics()`, not from `encode()`.
- The repository has AVIF fixtures (`test_95KB.avif`, ...) for benchmarks; lazy-image itself cannot decode them.
