# Basic operations

The `ImageEngine` pipeline applies `resize`, `crop`, `rotate`, `flipH`, `flipV` and `grayscale` lazily and in call order when an output method runs.

## Sub-features

- `resize-aspect` — `resize(width)` keeps aspect ratio (non-square 1250x937 input, so an always-square result fails)
- `resize-fill` — `resize(w, h, 'fill')` forces the exact box
- `crop-region` — `crop(x, y, w, h)` returns exactly that source region
- `crop-oob` — out-of-bounds crop fails with `E200` (UserError)
- `rotate-90` / `rotate-180` — clockwise rotation; the accepted angles are 0, ±90, ±180 and ±270 (`-90` is the same as 270)
- `rotate-invalid` — any other angle (e.g. 45, or 360) fails with `E202` (UserError)
- `flip-h` / `flip-v` — horizontal and vertical mirror
- `grayscale` — every output pixel has R = G = B
- `chain` — `resize -> crop -> rotate 90 -> grayscale` on the PNG equals, pixel for pixel, `resize -> grayscale` of the source cropped and rotated by the expected mapping; skipping resize, ignoring the crop offset or rotating the wrong way gives a different image, and the script checks that too

## User entry points

- `ImageEngine.fromPathAsync(path)` / `ImageEngine.from(buffer)`
- `.resize()`, `.crop()`, `.rotate()`, `.flipH()`, `.flipV()`, `.grayscale()`
- `.toBuffer(format, quality?)`, `.toFile(path, format, quality?)`

## Verification procedure

From the repository root, with `VERIFY_DIR` exported:

```bash
node .cursor/skills/verify-lazy-image/scripts/verify-basic-ops.mjs; echo "exit=$?"
```

Geometric checks crop a non-square 300x200 region from the PNG fixture, encode PNG (lossless) and compare every pixel with the expected mapping using `scripts/lib/image-probe.mjs`. Expected output (exit 0):

```
PASS: resize keeps aspect ratio (1250x937 -> 800x600 JPEG)
PASS: resize fill forces exact box (600x300)
PASS: crop returns the exact source region (pixel-equal)
PASS: crop out of bounds is rejected with E200 (UserError)
PASS: rotate 90 swaps dimensions and turns pixels clockwise
PASS: rotate 180 maps every pixel to the opposite corner
PASS: rotate 45 is rejected with E202 (UserError)
PASS: flipH mirrors pixels left-right
PASS: flipV mirrors pixels top-bottom
PASS: grayscale removes all color (R=G=B for every pixel)
PASS: chained resize -> crop -> rotate 90 -> grayscale applies every step
  200x300, every pixel equals the step-by-step reference
SUMMARY: 11 pass, 0 fail, 0 skip
```

## Gotchas

- A square input cannot show an aspect-ratio bug; the resize check uses `test_38kb_input.jpg` (1250x937).
- Checking rotation on a square image only proves the dimensions did not change; the script uses a 300x200 region and checks pixels.
- Flip and grayscale cannot be proven from dimensions. The script first asserts that the region is not already symmetric and that it contains color, so the pixel checks are meaningful.
- Use PNG output for pixel comparisons. JPEG/WebP are lossy and will not match pixel-for-pixel.
- `rotate(90)` is clockwise: `out(x, y) = src(y, H - 1 - x)`.
