# Responsive images

`toFilesResponsive(pattern, { widths, format, quality }, srcsetPattern?)` writes one file per width and returns `{ files: [{ width, path, bytesWritten }], srcset }`. Files and srcset entries keep the order of the `widths` array — they are not sorted. `toPlaceholder({ size? })` returns a tiny WebP data URL that fits inside a 16x16 box by default, keeping the aspect ratio (a 1250x937 input gives 16x12). `compileImage({ inputPath, outputDir, policy })` is the API form of the CLI compile and returns the manifest it writes.

## Sub-features

- `responsive-files` — one file per width, each decodes to that width
- `responsive-order` — `files` and `srcset` follow input order
- `placeholder-default` / `placeholder-size` — the script base64-decodes the data URL and inspects the image itself: 16x16 WebP (the input is the square 1057x1057 fixture) with fewer than 1024 image bytes; `size: 32` gives a 32x32 WebP. The returned `width` / `height` / `bytes` must agree with the decoded image.
- `compile-manifest` — artifact and placeholder files match the reported sha256 and widths; `manifest.json` on disk deep-equals the returned manifest
- `compile-plan-failure` — `widths: []` fails with `E400` and creates no directory

## User entry points

- `.toFilesResponsive()`, `.toPlaceholder()`
- `compileImage()`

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
PASS: compileImage with widths [] fails with E400 and publishes nothing
SUMMARY: 5 pass, 0 fail, 0 skip
```

## Gotchas

- `toFilesResponsive` output order is input order. Sort `widths` yourself if you want an ascending srcset. `compileImage` is different: it sorts widths ascending, drops duplicates and drops widths wider than the source (`[640, 320, 2000]` on the 1057px fixture gives artifacts `[320, 640]`).
- `toFilesResponsive` needs the parent directory to exist; otherwise it fails with `E400 … parent directory does not exist`.
- `compileImage` needs an output directory that does not exist yet; the script removes its own previous output first.
