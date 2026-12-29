# Quality / Effort / Speed Mapping

The native encoders map quality values from 1 to 100 to format-specific settings.

## JPEG (mozjpeg)
- `fast_mode: false` (default) enables aggressive quality optimizations.
- `fast_mode: true` selects the faster JPEG configuration; it does not guarantee another engine's speed.
- Nonuniform progressive JPEG previews up to 512 pixels per side sample up to 1024
  neighboring pixel pairs. Edge density and color spread select low- and
  high-frequency luma and chroma quantization weights. This can trade
  chroma detail and PSNR for luminance structure and fewer bytes.
  Colorful texture (over 12.5% edges and mean channel spread above 85)
  uses coarser chroma steps and the default progressive
  scan order without searching alternatives. An edge is a change greater
  than 8 in any channel between horizontally adjacent pixels. Fixed scans
  are also used for muted edges (over 2% through 12.5% edges and mean
  channel spread below 25.5).
- For larger images with sampled mean channel spread above 128, the default
  uses PSNR-HVS for luma when at least half the sampled adjacent pairs
  differ by at most one level in every channel. More textured images use
  Watson–Taylor–Borthwick. A single grayscale component uses its own
  Watson–Taylor–Borthwick scaling. With color spread above 85
  through 128 it uses smoothing 1 below quality 90. Otherwise smoothing is 0.
- Fast mode uses 90+ → 0, 70-89 → 5, 60-69 → 10, 1-59 → 18.

## WebP
- `method: 4`, `pass: 1`, `preprocessing: 0` are fixed (sharp-equivalent).
- Spatial noise shaping is 50, filter strength is 60 and filter sharpness is 0.
- Automatic filter adjustment is disabled.

## AVIF (libaom via libavif)
- Qualities 1–99 start at speed 4. Quality 100 uses speed 6.
- Lossy 4:4:4 thumbnails use one worker. When all adjacent channels
  differ by at most two levels, the minimum partition is 32 pixels and
  solid colors use speed 5. Other thumbnails disable filter intra and
  flipped identity transforms. In the default native npm build, libaom
  may terminate at an unsplit block when distortion is low.
- For 4:2:0 previews up to 512 pixels per side, flat saturated fills use
  speed 6 without directional intra search. Other previews with sampled
  mean channel spread above 128 retain speed 4 and the normal thread
  limit. In the native npm build, the speed 4 preview search can stop
  splitting a valid low-distortion block, with a tighter bound at finer
  quantizers. Remaining previews use speed 6 without filter intra or flipped
  identity transforms. Both speed 6 preview paths use one worker.
- Use 4:4:4 for quality 100 and for images up to 256 pixels on both axes.
  Other encodes use 4:2:0. RGB conversion can still introduce rounding.
- For 4:2:0 graphics with large saturated fills, libaom's color-plane variance
  boost (delta-Q mode 6, strength 40) spends more bits in smooth areas. The
  requested base quality and alpha options stay the same. This can
  increase file size. The decision samples at most 1024 opaque or transparent
  2×2 blocks. Only uniform opaque blocks contribute their RGB channel spread.
  The average must exceed 255/6 and the sampled colors must vary. Larger
  4:2:0 images also use variance boost when mean channel spread exceeds 128.

## Preprocessing

Reductions by a factor of at least four on both axes use
Catmull-Rom in the native fast resize path. Smaller reductions keep Lanczos3. Fused crops
use the scale before cropping. Grayscale converts sRGB channels to linear light, computes
relative luminance, and encodes it back to an 8-bit sRGB gray plane.
For a large inside reduction of opaque RGB8 or RGBA8 followed by grayscale,
the engine resamples the luminance plane. See [processing order](ARCHITECTURE.md#still-image-processing).

## Choosing quality

See [quality guidance](./QUALITY_SEMANTICS.md) for size and latency tradeoffs.
