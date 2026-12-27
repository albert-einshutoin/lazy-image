# Responsive images

`toFilesResponsive(pattern, { widths, format, quality }, srcsetPattern?)` writes one file per width and returns `{ files: [{ width, path, bytesWritten }], srcset }`. Files and srcset entries keep the order of the `widths` array — they are not sorted. `toPlaceholder({ size? })` returns a tiny WebP data URL that fits inside a 16x16 box by default, keeping the aspect ratio (a 1250x937 input gives 16x12). `planImage({ inputPath, policy })` previews the normalized `publicUpload` artifact plan (`policy.widths`, `omittedWidths`, `artifacts`, `cacheKey`) without encoding outputs or creating an output directory (it snapshots the input to a private temporary file under `os.tmpdir()` and deletes it before returning); `compileImage({ inputPath, outputDir, policy })` is the API form of the CLI compile and returns the manifest it writes.

## Sub-features

- `responsive-files` — one file per width, each decodes to that width
- `responsive-order` — `files` and `srcset` follow input order
- `placeholder-default` / `placeholder-size` — the script base64-decodes the data URL and inspects the image itself: 16x16 WebP (the input is the square 1057x1057 fixture) with fewer than 1024 image bytes; `size: 32` gives a 32x32 WebP. The returned `width` / `height` / `bytes` must agree with the decoded image.
- `compile-manifest` — artifact and placeholder files match the reported sha256 and widths; `manifest.json` on disk deep-equals the returned manifest
- `plan-preview` — `planImage` reports normalized `policy.widths`, `omittedWidths`, and a 64-character hex `cacheKey` matching `compileImage`, and rejects `outputDir` with `E400` (UserError)
- `compile-budgets` — `budgets` entries enforce `30 <= minQuality <= maxQuality <= 100` and `maxBytes`, record normalized `policy.budgets` in the manifest, and fail strictly with `E300` (CodecError) without creating `outputDir` when a budget can only be met below `minQuality`
- `compile-plan-failure` — `widths: []` fails with `E400` and creates no directory

## User entry points

- `.toFilesResponsive()`, `.toPlaceholder()`
- `planImage()`, `compileImage()`

## Verification procedure

From the repository root, with `VERIFY_DIR` exported:

```bash
node .cursor/skills/verify-lazy-image/scripts/verify-responsive.mjs; echo "exit=$?"
```

The script requests widths `[1024, 320, 640]` (deliberately unsorted). Expected output (exit 0):

```
PASS: toFilesResponsive writes one file per width, in input order
  srcset: /images/hero-1024.webp 1024w, /images/hero-320.webp 320w, /images/hero-640.webp 640w
PASS: toPlaceholder() returns a 16x16 WebP data URL whose image is under 1 KB
  104 image bytes, data URL 163 chars
PASS: toPlaceholder({ size: 32 }) returns a 32x32 WebP (decoded from the data URL)
  200 image bytes
PASS: compileImage writes the artifacts, placeholder and manifest it reports
PASS: planImage previews normalized widths, omittedWidths and 64-hex cacheKey, and rejects outputDir with E400
PASS: compileImage enforces budget minQuality..maxQuality bounds and rejects budgets only met below minQuality with E300
  64px WebP q30=464B, q50=546B, q70=650B; 464B budget with 50..70 rejected with E300
PASS: compileImage with widths [] fails with E400 and publishes nothing
SUMMARY: 7 pass, 0 fail, 0 skip
```

## Gotchas

- `toFilesResponsive` output order is input order. Sort `widths` yourself if you want an ascending srcset. `planImage` and `compileImage` are different: they sort widths ascending, drop duplicates and drop widths wider than the source (`[640, 320, 2000]` on the 1057px fixture gives `policy.widths` `[320, 640]` and `omittedWidths` `[2000]`).
- `toFilesResponsive` needs the parent directory to exist; otherwise it fails with `E400 … parent directory does not exist`.
- `compileImage` needs an output directory that does not exist yet; the script removes its own previous output first. `planImage` forbids `outputDir` (`E400`).
- `planImage` and `compileImage` copy the input into a private snapshot under `os.tmpdir()` (`TMPDIR`) and delete it during cleanup; when the temporary directory does not exist or is not writable, preflight fails with `E101` (ResourceLimit).
