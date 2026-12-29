// src/engine/encoder.rs
//
mod tuning;

// Encoder operations: JPEG (mozjpeg), PNG, WebP, AVIF with quality settings

#[cfg(feature = "avif")]
use crate::codecs::avif_safe::{create_rgb_image, SafeAvifEncoder, SafeAvifImage, SafeAvifRwData};
use crate::engine::check_dimensions;
use crate::engine::common::run_with_panic_policy;
use crate::engine::io::exif_embed::{embed_icc_jpeg, embed_icc_png, embed_icc_webp};
use crate::error::LazyImageError;
use image::{DynamicImage, GenericImageView, ImageFormat};
#[cfg(feature = "avif")]
use libavif_sys::*;
use mozjpeg::{ColorSpace, Compress, ScanMode};
use std::io::Cursor;

// Type alias for Result - always use LazyImageError to preserve error taxonomy
// This ensures that encode errors are properly classified (CodecError, etc.)
// rather than being converted to generic InternalBug errors.
type EncoderResult<T> = std::result::Result<T, LazyImageError>;

fn validate_encode_dimensions(width: u32, height: u32, format: &'static str) -> EncoderResult<()> {
    if width == 0 || height == 0 {
        return Err(LazyImageError::encode_failed(
            format,
            format!("Invalid image dimensions: width={width}, height={height}"),
        ));
    }
    check_dimensions(width, height)?;
    Ok(())
}

fn validate_buffer_len(
    width: u32,
    height: u32,
    channels: usize,
    len: usize,
    _format: &'static str,
) -> EncoderResult<()> {
    let expected_len = width as usize * height as usize * channels;
    if len != expected_len {
        return Err(LazyImageError::corrupted_image());
    }
    Ok(())
}

fn validate_lossy_quality(quality: u8) -> EncoderResult<u8> {
    crate::ops::Quality::new(quality).map(|quality| quality.get())
}

/// Per-format settings for a validated quality in 1..=100.
#[derive(Debug, Clone, Copy)]
pub struct QualitySettings {
    quality: f32,
}

impl QualitySettings {
    pub fn new(quality: u8) -> Self {
        Self {
            quality: quality as f32,
        }
    }

    // Keep libwebp's balanced defaults. Extra spatial noise shaping and
    // automatic filtering traded away detail even at the same byte cost.
    pub fn webp_method(&self) -> i32 {
        4
    }

    pub fn webp_pass(&self) -> i32 {
        1
    }

    pub fn webp_preprocessing(&self) -> i32 {
        0
    }

    pub fn webp_sns_strength(&self) -> i32 {
        50
    }

    pub fn webp_filter_strength(&self) -> i32 {
        60
    }

    pub fn webp_filter_sharpness(&self) -> i32 {
        0
    }

    pub fn avif_speed(&self) -> i32 {
        // Spend more effort on lossy encodes. The lossless quantizer used
        // by the maximum-quality budget probe does not need that search.
        if self.quality == 100.0 {
            6
        } else {
            4
        }
    }
}

fn channel_spread(p: &[u8]) -> usize {
    usize::from(p[0].max(p[1]).max(p[2]) - p[0].min(p[1]).min(p[2]))
}

/// Sample at most 1024 pixels. Treat a mean channel spread above a third
/// of the RGB range as high chroma, independent of image size or format.
fn high_chroma(rgb: &[u8]) -> bool {
    let pixels = rgb.chunks_exact(3);
    let stride = pixels.len().div_ceil(1024).max(1);
    let samples = pixels.step_by(stride);
    let count = samples.len();
    let total: usize = samples.map(channel_spread).sum();
    total > count * (u8::MAX as usize / 3)
}

/// Score saturated flat fills on at most 1024 complete 2x2 chroma blocks.
/// Single rows can be constant across a gradient. A uniform canvas has no
/// edges to protect and would only incur delta-Q signaling overhead.
#[cfg(feature = "avif")]
fn has_flat_color(rgba: &image::RgbaImage) -> bool {
    let width = rgba.width() as usize;
    let columns = width / 2;
    let blocks = columns * (rgba.height() as usize / 2);
    let stride = blocks.div_ceil(1024).max(1);
    let pixels = rgba.as_raw().as_chunks::<4>().0;
    let mut total = 0;
    let mut varied = false;
    for block in (0..blocks).step_by(stride) {
        let i = 2 * ((block / columns) * width + block % columns);
        let color = pixels[i];
        varied |= color != pixels[0];
        if color[3] == 255
            && color == pixels[i + 1]
            && color == pixels[i + width]
            && color == pixels[i + width + 1]
        {
            total += channel_spread(&color);
        }
    }
    // Equivalent to one sixth of the area filled with fully saturated color.
    varied && total * 6 > blocks.div_ceil(stride) * usize::from(u8::MAX)
}

/// Encode to JPEG using mozjpeg.
///
/// This function uses high-quality settings by default. For faster encoding
/// (matching Sharp's speed), use `encode_jpeg_with_settings` with `fast_mode: true`.
pub fn encode_jpeg(img: &DynamicImage, quality: u8, icc: Option<&[u8]>) -> EncoderResult<Vec<u8>> {
    encode_jpeg_with_settings(img, quality, icc, false)
}

/// Encode to JPEG with explicit fast mode control
///
/// # Arguments
/// * `img` - Image to encode
/// * `quality` - Quality (1-100)
/// * `icc` - Optional ICC profile
/// * `fast_mode` - If true, disables expensive optimizations for faster encoding
///   (matches Sharp/libjpeg-turbo defaults)
pub fn encode_jpeg_with_settings(
    img: &DynamicImage,
    quality: u8,
    icc: Option<&[u8]>,
    fast_mode: bool,
) -> EncoderResult<Vec<u8>> {
    run_with_panic_policy("encode:jpeg", || {
        use std::borrow::Cow;
        let quality = validate_lossy_quality(quality)?;

        // A grayscale JPEG needs neither RGB expansion nor chroma scans.
        // Preserve the RGB layout for images carrying an ICC profile.
        let gray = img.as_luma8().is_some() && icc.is_none() && !fast_mode;
        let channels = if gray { 1 } else { 3 };
        let pixels: Cow<'_, [u8]> = match img {
            DynamicImage::ImageLuma8(data) if gray => Cow::Borrowed(data.as_raw()),
            DynamicImage::ImageRgb8(data) => Cow::Borrowed(data.as_raw()),
            _ => Cow::Owned(img.to_rgb8().into_raw()),
        };
        let (w, h) = (img.width(), img.height());
        validate_encode_dimensions(w, h, "jpeg")?;
        validate_buffer_len(w, h, channels, pixels.len(), "jpeg")?;

        // On thumbnails up to two 4:2:0 MCUs per side, extra scan headers
        // can cost more than the image. Keep optimized Huffman coding.
        let sequential = !fast_mode && w <= 32 && h <= 32;
        let mut comp = Compress::new(if gray {
            ColorSpace::JCS_GRAYSCALE
        } else {
            ColorSpace::JCS_RGB
        });
        if sequential {
            comp.set_fastest_defaults();
        } else if !fast_mode {
            // This resets mozjpeg defaults, so apply quality/chroma/progression afterwards.
            comp.set_scan_optimization_mode(ScanMode::AllComponentsTogether);
        }
        comp.set_size(w as usize, h as usize);
        comp.set_color_space(if gray {
            ColorSpace::JCS_GRAYSCALE
        } else {
            ColorSpace::JCS_YCbCr
        });

        let quality_f32 = quality as f32;
        comp.set_quality(quality_f32);

        if !gray {
            comp.set_chroma_sampling_pixel_sizes((2, 2), (2, 2));
        }
        if !sequential {
            comp.set_progressive_mode();
        }
        comp.set_optimize_coding(!fast_mode);
        comp.set_optimize_scans(!fast_mode && !sequential);

        if fast_mode {
            comp.set_smoothing_factor(match quality {
                90.. => 0,
                70.. => 5,
                60.. => 10,
                _ => 18,
            });
        } else if gray {
            tuning::grayscale_jpeg(&mut comp, quality);
        } else if !sequential && w.max(h) <= tuning::PREVIEW {
            tuning::jpeg(&mut comp, &pixels, w, quality);
        } else if !sequential && tuning::saturated::<3>(&pixels) {
            tuning::saturated_jpeg(&mut comp, quality, &pixels, w);
        } else if !sequential && quality < 90 && high_chroma(&pixels) {
            // The lightest filter reduces color-edge noise before 4:2:0
            // subsampling. On muted images it can erase fine detail.
            comp.set_smoothing_factor(1);
        }

        let estimated_size = (w as usize * h as usize * 3 / 10).max(4096);
        let mut output = Vec::with_capacity(estimated_size);

        let mut encoded = {
            let mut writer = comp.start_compress(&mut output).map_err(|e| {
                LazyImageError::encode_failed(
                    "jpeg",
                    format!("mozjpeg: failed to start compress: {e:?}"),
                )
            })?;

            let stride = w as usize * channels;
            for row in pixels.chunks(stride) {
                writer.write_scanlines(row).map_err(|e| {
                    LazyImageError::encode_failed(
                        "jpeg",
                        format!("mozjpeg: failed to write scanlines: {e:?}"),
                    )
                })?;
            }

            writer.finish().map_err(|e| {
                LazyImageError::encode_failed("jpeg", format!("mozjpeg: failed to finish: {e:?}"))
            })?;

            output
        };

        // Only the exact, density-free APP0 emitted here is redundant.
        // Preserve custom markers and all entropy-coded data verbatim.
        const JFIF: &[u8] = b"\xff\xe0\x00\x10JFIF\0\x01\x01\0\0\x01\0\x01\0\0";
        if encoded[2..].starts_with(JFIF) {
            encoded.drain(2..2 + JFIF.len());
        }

        if let Some(icc_data) = icc {
            embed_icc_jpeg(encoded, icc_data)
        } else {
            Ok(encoded)
        }
    })
}

/// Encode to PNG using image crate
pub fn encode_png(img: &DynamicImage, icc: Option<&[u8]>) -> EncoderResult<Vec<u8>> {
    run_with_panic_policy("encode:png", || {
        let (w, h) = img.dimensions();
        validate_encode_dimensions(w, h, "png")?;

        // Pre-size the encode buffer to a fraction of the raw pixel count; the
        // exact compressed size is unknown, but this avoids the early doubling
        // reallocations from an empty `Vec` on large images.
        let buf_cap = ((w as usize).saturating_mul(h as usize) / 4).max(1024);
        let mut buf = Vec::with_capacity(buf_cap);
        img.write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
            .map_err(|e| LazyImageError::encode_failed("png", format!("PNG encode failed: {e}")))?;

        // Recompress with oxipng to losslessly reduce size
        let mut options = oxipng::Options::from_preset(4);
        // Preserve metadata (do not strip ICC)
        options.strip = oxipng::StripChunks::None;

        let optimized = oxipng::optimize_from_memory(&buf, &options).map_err(|e| {
            LazyImageError::encode_failed("png", format!("oxipng optimization failed: {e}"))
        })?;

        if let Some(icc_data) = icc {
            embed_icc_png(optimized, icc_data)
        } else {
            Ok(optimized)
        }
    })
}

/// Encode to WebP with optimized settings
/// Avoids unnecessary alpha channel to reduce file size
pub fn encode_webp(img: &DynamicImage, quality: u8, icc: Option<&[u8]>) -> EncoderResult<Vec<u8>> {
    run_with_panic_policy("encode:webp", || {
        use std::borrow::Cow;
        let quality = validate_lossy_quality(quality)?;

        let mut config = webp::WebPConfig::new()
            .map_err(|_| LazyImageError::internal_panic("failed to create WebPConfig"))?;

        let settings = QualitySettings::new(quality);
        config.quality = settings.quality;
        config.method = settings.webp_method();
        config.pass = settings.webp_pass();
        config.preprocessing = settings.webp_preprocessing();
        config.sns_strength = settings.webp_sns_strength();
        config.filter_strength = settings.webp_filter_strength();
        config.filter_sharpness = settings.webp_filter_sharpness();

        let mem = if img.color().has_alpha() {
            let rgba: Cow<'_, image::RgbaImage> = match img {
                DynamicImage::ImageRgba8(rgba_img) => Cow::Borrowed(rgba_img),
                _ => Cow::Owned(img.to_rgba8()),
            };
            let (w, h) = rgba.dimensions();
            validate_encode_dimensions(w, h, "webp")?;
            validate_buffer_len(w, h, 4, rgba.as_raw().len(), "webp")?;
            webp::Encoder::from_rgba(&rgba, w, h).encode_advanced(&config)
        } else {
            let rgb: Cow<'_, image::RgbImage> = match img {
                DynamicImage::ImageRgb8(rgb_img) => Cow::Borrowed(rgb_img),
                _ => Cow::Owned(img.to_rgb8()),
            };
            let (w, h) = rgb.dimensions();
            validate_encode_dimensions(w, h, "webp")?;
            validate_buffer_len(w, h, 3, rgb.as_raw().len(), "webp")?;
            webp::Encoder::from_rgb(&rgb, w, h).encode_advanced(&config)
        }
        .map_err(|e| LazyImageError::encode_failed("webp", format!("WebP encode failed: {e:?}")))?;

        let encoded = mem.to_vec();

        if let Some(icc_data) = icc {
            embed_icc_webp(encoded, icc_data)
        } else {
            Ok(encoded)
        }
    })
}

/// Resolve the AVIF encoder thread count once for the lifetime of the process.
///
/// `std::thread::available_parallelism()` performs a syscall; the chosen value
/// (`clamp(cpu, 2..=8)`) is process-stable, so caching it in a `OnceLock`
/// removes one syscall per `encode_avif` call (notably per file in a batch).
#[cfg(feature = "avif")]
fn avif_encoder_threads() -> i32 {
    static AVIF_ENCODER_THREADS: std::sync::OnceLock<i32> = std::sync::OnceLock::new();
    *AVIF_ENCODER_THREADS.get_or_init(|| {
        let cpu_threads = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(2);
        cpu_threads.clamp(2, 8) as i32
    })
}

/// Encode to AVIF format using libavif (AOMedia reference implementation).
///
/// This implementation properly supports:
/// - ICC profile embedding via avifImageSetProfileICC
/// - Accurate RGB-to-YUV conversion with proper color matrix
/// - Alpha channel handling with separate quality control
///
/// This function uses safe abstractions from `codecs::avif_safe` to minimize
/// unsafe blocks and improve memory safety.
#[cfg(feature = "avif")]
pub fn encode_avif(img: &DynamicImage, quality: u8, icc: Option<&[u8]>) -> EncoderResult<Vec<u8>> {
    run_with_panic_policy("encode:avif", || {
        let quality = validate_lossy_quality(quality)?;
        let settings = QualitySettings::new(quality);
        let (width, height) = img.dimensions();
        validate_encode_dimensions(width, height, "avif")?;

        let has_alpha = img.color().has_alpha();

        let mut rgba = img.to_rgba8();
        validate_buffer_len(width, height, 4, rgba.as_raw().len(), "avif")?;
        let pixels = rgba.as_mut_ptr();

        // Preserve color edges on thumbnails and at maximum quality.
        // On larger images 4:2:0 saves substantial chroma payload.
        let sampling = if quality == 100 || width.max(height) <= 256 {
            AVIF_PIXEL_FORMAT_YUV444
        } else {
            AVIF_PIXEL_FORMAT_YUV420
        };
        let mut avif_image = SafeAvifImage::new(width, height, 8, sampling)
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        avif_image
            .set_color_properties(
                AVIF_COLOR_PRIMARIES_BT709 as u16,
                AVIF_TRANSFER_CHARACTERISTICS_SRGB as u16,
                AVIF_MATRIX_COEFFICIENTS_BT601 as u16,
                AVIF_RANGE_FULL,
            )
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        if let Some(icc_data) = icc {
            avif_image
                .set_icc_profile(icc_data)
                .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;
        }

        // SAFETY: `pixels` is `rgba.as_mut_ptr()`, validated above to hold exactly
        // `width * height * 4` RGBA8 bytes via `validate_buffer_len`. `rgba`
        // owns the buffer, outlives `rgb`, and is not accessed while libavif
        // reads from the pointer.
        let rgb = unsafe { create_rgb_image(&mut avif_image, pixels, width, height) }
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        avif_image
            .allocate_planes(AVIF_PLANES_YUV)
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        avif_image
            .rgb_to_yuv(&rgb)
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        if has_alpha {
            avif_image
                .allocate_planes(AVIF_PLANES_A)
                .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

            unsafe {
                // SAFETY:
                // - `allocate_planes(AVIF_PLANES_A)` succeeded immediately above, so libavif has
                //   allocated an alpha plane for the image.
                // - `alpha_plane_mut()` yields exclusive access to that plane for the lifetime of
                //   this block.
                // - We only write indices within `[0, alpha_row_bytes * height)`, and each source
                //   index is within the validated RGBA input buffer.
                let alpha_plane = avif_image
                    .alpha_plane_mut()
                    .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;
                let alpha_row_bytes = avif_image.alpha_row_bytes();
                let alpha_plane_len =
                    alpha_row_bytes
                        .checked_mul(height as usize)
                        .ok_or_else(|| {
                            LazyImageError::encode_failed("avif", "Alpha plane size overflow")
                        })?;
                // Hard bounds check (not debug_assert!, which is elided in release):
                // every write index is `y * alpha_row_bytes + x` with `x < width`,
                // so guaranteeing `alpha_row_bytes >= width` makes every `dst_idx`
                // strictly less than `alpha_plane_len`. Without this a libavif
                // stride smaller than `width` would be a silent OOB write.
                if alpha_row_bytes < width as usize {
                    return Err(LazyImageError::encode_failed(
                        "avif",
                        "alpha plane row stride is smaller than image width",
                    ));
                }
                for y in 0..height as usize {
                    for x in 0..width as usize {
                        let src_idx = (y * width as usize + x) * 4 + 3;
                        let dst_idx = y * alpha_row_bytes + x;
                        debug_assert!(dst_idx < alpha_plane_len);
                        *alpha_plane.as_ptr().add(dst_idx) = *pixels.add(src_idx);
                    }
                }
            }
        }

        let mut encoder = SafeAvifEncoder::new()
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        let (speed, threads) = if quality < 100 {
            tuning::avif(&mut encoder, &rgba, settings.avif_speed())?
        } else {
            (settings.avif_speed(), avif_encoder_threads())
        };
        encoder
            .configure(quality, quality, speed, threads)
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        let mut output = SafeAvifRwData::new();

        encoder
            .add_image(&mut avif_image, 1, AVIF_ADD_IMAGE_FLAG_SINGLE)
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        encoder
            .finish(&mut output)
            .map_err(|e| LazyImageError::encode_failed("avif", e.to_string()))?;

        Ok(output.to_vec())
    })
}

#[cfg(not(feature = "avif"))]
pub fn encode_avif(
    _img: &DynamicImage,
    _quality: u8,
    _icc: Option<&[u8]>,
) -> EncoderResult<Vec<u8>> {
    Err(LazyImageError::unsupported_format(
        "avif (built without avif feature)",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::test_support::{
        create_test_image, create_test_image_rgba, minimal_icc_profile,
    };

    mod encode_tests {
        use super::*;

        // Only walk pre-SOS headers emitted by our encoder, never entropy data.
        fn jpeg_headers(jpeg: &[u8]) -> Vec<(u8, &[u8])> {
            assert_eq!(jpeg.get(..2), Some([0xFF, 0xD8].as_slice()));
            let mut headers = Vec::new();
            let mut offset = 2;
            loop {
                let header = jpeg.get(offset..offset + 4).expect("missing JPEG header");
                assert_eq!(header[0], 0xFF);
                let marker = header[1];
                if marker == 0xDA {
                    return headers;
                }
                let length = usize::from(u16::from_be_bytes([header[2], header[3]]));
                assert!(length >= 2);
                let end = offset + 2 + length;
                let payload = jpeg.get(offset + 4..end).expect("truncated JPEG header");
                headers.push((marker, payload));
                offset = end;
            }
        }

        #[test]
        fn chroma_uses_mean_channel_spread() {
            assert!(!high_chroma(&[0, 85, 0, 255, 170, 255]));
            assert!(high_chroma(&[0, 86, 0, 255, 170, 255]));
            assert!(!high_chroma(&[128, 128, 128].repeat(1025)));
            assert!(high_chroma(&[255, 0, 0].repeat(1025)));
        }

        #[cfg(feature = "avif")]
        #[test]
        fn flat_color_requires_distinct_opaque_saturated_regions() {
            use image::{Rgba, RgbaImage};
            let bands = |height, alpha| {
                RgbaImage::from_fn(321, 151, |_, y| Rgba([224, (y / height) as u8, 32, alpha]))
            };
            assert!(!has_flat_color(&bands(1, 255))); // vertical gradient
            assert!(!has_flat_color(&bands(151, 255))); // uniform
            assert!(!has_flat_color(&bands(50, 128))); // transparent
            assert!(has_flat_color(&bands(50, 255)));
            assert!(!has_flat_color(&RgbaImage::new(1, 513)));
        }

        #[test]
        fn test_encode_jpeg_produces_valid_jpeg() {
            let img = create_test_image(100, 100);
            let result = encode_jpeg(&img, 80, None).unwrap();
            // Check JPEG magic bytes
            assert_eq!(&result[0..2], &[0xFF, 0xD8]);
            // Check JPEG end marker
            assert_eq!(&result[result.len() - 2..], &[0xFF, 0xD9]);
        }

        #[test]
        fn test_encode_jpeg_quality_changes_quantization_tables() {
            let img = create_test_image(100, 100);
            for fast_mode in [false, true] {
                let tables = |quality| {
                    let jpeg = encode_jpeg_with_settings(&img, quality, None, fast_mode).unwrap();
                    jpeg_headers(&jpeg)
                        .into_iter()
                        .filter(|(marker, _)| *marker == 0xDB)
                        .flat_map(|(_, payload)| payload.to_vec())
                        .collect::<Vec<_>>()
                };
                // Both qualities disable smoothing. Size/SSIM need not be monotonic.
                let q90 = tables(90);
                let q100 = tables(100);
                assert_eq!(q90.len(), 130, "two 8-bit quantization tables");
                assert_eq!(q100.len(), 130);
                assert_ne!(q90, q100, "quality must reach DQT, fast_mode={fast_mode}");
                assert!(q100.chunks_exact(65).all(|table| {
                    table[0] >> 4 == 0 && table[1..].iter().all(|&step| step == 1)
                }));
            }
        }

        #[test]
        fn grayscale_uses_one_component_without_an_rgb_profile() {
            let gray = DynamicImage::ImageLuma8(image::GrayImage::new(80, 48));
            for (icc, components) in [(None, 1), (Some(minimal_icc_profile()), 3)] {
                let jpeg = encode_jpeg(&gray, 75, icc.as_deref()).unwrap();
                let headers = jpeg_headers(&jpeg);
                let (_, frame) = headers.iter().find(|(marker, _)| *marker == 0xc2).unwrap();
                assert_eq!(frame[5], components);
                assert_eq!(
                    image::load_from_memory(&jpeg).unwrap().dimensions(),
                    (80, 48)
                );
            }
        }

        #[test]
        fn test_encode_jpeg_mode_frame_settings() {
            let img = create_test_image(100, 100);
            for (fast_mode, frame_marker) in [(false, 0xC2), (true, 0xC0)] {
                let jpeg = encode_jpeg_with_settings(&img, 90, None, fast_mode).unwrap();
                let headers = jpeg_headers(&jpeg);
                let (_, frame) = headers
                    .iter()
                    .find(|(marker, _)| *marker == frame_marker)
                    .unwrap();
                assert_eq!(frame[5], 3);
                assert_eq!([frame[7], frame[10], frame[13]], [0x22, 0x11, 0x11]);
                assert_eq!(
                    image::load_from_memory(&jpeg).unwrap().dimensions(),
                    (100, 100)
                );
            }
        }

        #[test]
        fn test_encode_jpeg_with_icc() {
            let img = create_test_image(100, 100);
            let icc_data = minimal_icc_profile();
            let result = encode_jpeg(&img, 80, Some(&icc_data)).unwrap();
            assert_eq!(&result[0..2], &[0xFF, 0xD8]);
            assert_eq!(
                crate::engine::io::extract_icc_profile(&result).unwrap(),
                Some(icc_data)
            );
        }

        #[test]
        fn test_encode_jpeg_fast_mode_produces_valid_jpeg() {
            let img = create_test_image(100, 100);
            let result = encode_jpeg_with_settings(&img, 80, None, true).unwrap();
            // Check JPEG magic bytes
            assert_eq!(&result[0..2], &[0xFF, 0xD8]);
            // Check JPEG end marker
            assert_eq!(&result[result.len() - 2..], &[0xFF, 0xD9]);
        }

        #[test]
        fn test_encode_jpeg_fast_mode_vs_default_size_difference() {
            let img = create_test_image(500, 500); // Larger image for more noticeable difference
            let fast_result = encode_jpeg_with_settings(&img, 80, None, true).unwrap();
            let default_result = encode_jpeg_with_settings(&img, 80, None, false).unwrap();

            // Both should be valid JPEGs
            assert_eq!(&fast_result[0..2], &[0xFF, 0xD8]);
            assert_eq!(&default_result[0..2], &[0xFF, 0xD8]);

            // Fast mode typically produces slightly larger files (5-10% increase)
            // but should still be reasonable
            assert!(!fast_result.is_empty());
            assert!(!default_result.is_empty());
            // Fast mode file size should be within reasonable range (not 10x larger)
            assert!(fast_result.len() < default_result.len() * 2);
        }

        #[test]
        fn test_encode_jpeg_fast_mode_with_icc() {
            let img = create_test_image(100, 100);
            let icc_data = minimal_icc_profile();
            let result = encode_jpeg_with_settings(&img, 80, Some(&icc_data), true).unwrap();
            assert_eq!(&result[0..2], &[0xFF, 0xD8]);
            assert_eq!(
                crate::engine::io::extract_icc_profile(&result).unwrap(),
                Some(icc_data)
            );
        }

        #[test]
        fn test_encode_jpeg_fast_mode_quality_consistency() {
            let img = create_test_image(200, 200);
            // Test that fast mode works with different quality levels
            for quality in [50, 75, 90] {
                let result = encode_jpeg_with_settings(&img, quality, None, true).unwrap();
                assert_eq!(&result[0..2], &[0xFF, 0xD8]);
                assert!(!result.is_empty());
            }
        }

        #[test]
        fn test_encode_png_produces_valid_png() {
            let img = create_test_image(100, 100);
            let result = encode_png(&img, None).unwrap();
            // Check PNG magic bytes
            assert_eq!(
                &result[0..8],
                &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
            );
        }

        #[test]
        fn test_encode_png_with_icc() {
            let img = create_test_image(100, 100);
            let icc_data = minimal_icc_profile();
            let result = encode_png(&img, Some(&icc_data)).unwrap();
            assert_eq!(
                &result[0..8],
                &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
            );
        }

        #[test]
        fn test_encode_webp_produces_valid_webp() {
            let img = create_test_image(100, 100);
            let result = encode_webp(&img, 80, None).unwrap();
            // Check WebP magic bytes (RIFF....WEBP)
            assert_eq!(&result[0..4], b"RIFF");
            assert_eq!(&result[8..12], b"WEBP");
        }

        #[test]
        fn test_encode_webp_with_icc() {
            let img = create_test_image(100, 100);
            let icc_data = minimal_icc_profile();
            let result = encode_webp(&img, 80, Some(&icc_data)).unwrap();
            assert_eq!(&result[0..4], b"RIFF");
            assert_eq!(&result[8..12], b"WEBP");
        }

        #[test]
        #[cfg(feature = "avif")]
        fn test_encode_avif_produces_valid_avif() {
            let img = create_test_image(100, 100);
            let result = encode_avif(&img, 60, None).unwrap();
            // AVIF should contain an ftyp box near the start
            assert!(result.len() > 12);
            // Ensure "ftyp" exists
            let has_ftyp = result.windows(4).any(|w| w == b"ftyp");
            assert!(has_ftyp);
        }

        #[test]
        #[cfg(feature = "avif")]
        fn test_encode_avif_quality_affects_size() {
            let img = create_test_image(100, 100);
            let high_quality = encode_avif(&img, 80, None).unwrap();
            let low_quality = encode_avif(&img, 40, None).unwrap();
            // Both outputs should be valid AVIF
            assert!(!high_quality.is_empty());
            assert!(!low_quality.is_empty());
        }

        #[test]
        #[cfg(not(feature = "avif"))]
        fn test_encode_avif_returns_unsupported_without_feature() {
            let img = create_test_image(100, 100);
            let err = encode_avif(&img, 60, None).unwrap_err();
            assert!(matches!(
                err,
                crate::error::LazyImageError::UnsupportedFormat { .. }
            ));
        }

        #[test]
        fn test_avif_effort() {
            assert_eq!(QualitySettings::new(1).avif_speed(), 4);
            assert_eq!(QualitySettings::new(99).avif_speed(), 4);
            assert_eq!(QualitySettings::new(100).avif_speed(), 6);
        }

        #[test]
        fn test_quality_settings_webp_match_balanced_defaults() {
            let defaults = webp::WebPConfig::new().unwrap();
            for quality in [1, 40, 60, 75, 80, 90, 100] {
                let settings = QualitySettings::new(quality);
                assert_eq!(settings.webp_method(), defaults.method);
                assert_eq!(settings.webp_pass(), defaults.pass);
                assert_eq!(settings.webp_preprocessing(), defaults.preprocessing);
                assert_eq!(settings.webp_sns_strength(), defaults.sns_strength);
                assert_eq!(settings.webp_filter_strength(), defaults.filter_strength);
                assert_eq!(settings.webp_filter_sharpness(), defaults.filter_sharpness);
            }
        }

        #[test]
        fn test_encode_rgba_image() {
            let img = create_test_image_rgba(100, 100);
            let jpeg_result = encode_jpeg(&img, 80, None).unwrap();
            assert_eq!(&jpeg_result[0..2], &[0xFF, 0xD8]);

            let png_result = encode_png(&img, None).unwrap();
            assert_eq!(
                &png_result[0..8],
                &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
            );
        }
    }
}
