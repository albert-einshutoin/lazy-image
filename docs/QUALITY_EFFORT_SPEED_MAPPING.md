# Quality / Effort / Speed Mapping

The native encoders map quality values from 1 to 100 to format-specific settings.

## JPEG (mozjpeg)
- `fast_mode: false` (default) enables aggressive quality optimizations.
- `fast_mode: true` selects the faster JPEG configuration; it does not guarantee another engine's speed.
- For progressive JPEG below quality 90, the default uses smoothing 1 only
  when the sampled mean RGB channel spread exceeds 85. Otherwise it uses 0.
- Fast mode uses 90+ → 0, 70-89 → 5, 60-69 → 10, 1-59 → 18.

## WebP
- `method: 4`, `pass: 1`, `preprocessing: 0` are fixed (sharp-equivalent).
- Spatial noise shaping is 50, filter strength is 60 and filter sharpness is 0.
- Automatic filter adjustment is disabled.

## AVIF (libaom via libavif)
- Qualities 1–99 use speed 4. The maximum-quality budget probe uses speed 6.
- Use 4:4:4 for quality 100 and for images up to 256 pixels on both axes.
  Other encodes use 4:2:0. RGB conversion can still introduce rounding.
- For 4:2:0 graphics with large saturated fills, libaom's color-plane variance
  boost (delta-Q mode 6, strength 40) spends more bits in smooth areas. The
  requested base quality, alpha settings and speed stay the same. This can
  increase file size. The decision samples at most 1024 opaque or transparent
  2×2 blocks. Only uniform opaque blocks contribute their RGB channel spread.
  The average must exceed 255/6 and the sampled colors must vary.

## Choosing quality

See [quality guidance](./QUALITY_SEMANTICS.md) for size and latency tradeoffs.
