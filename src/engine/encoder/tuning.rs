//! Encoder search and quantization. Small previews have fewer high-frequency samples
//! and less room for coding overhead than full-size images.
use super::channel_spread;
use mozjpeg::{qtable, Compress};

pub(super) const PREVIEW: u32 = 512;

pub(super) fn saturated<const CHANNELS: usize>(pixels: &[u8]) -> bool {
    let pixels = pixels.chunks_exact(CHANNELS);
    let stride = pixels.len().div_ceil(1024).max(1);
    let sample = pixels.step_by(stride);
    sample.len() * 128 < sample.map(channel_spread).sum::<usize>()
}

#[cfg(feature = "avif")]
pub(super) fn avif(
    encoder: &mut super::SafeAvifEncoder,
    rgba: &image::RgbaImage,
    speed: i32,
) -> super::EncoderResult<(i32, i32)> {
    let preview = rgba.width().max(rgba.height()) <= PREVIEW;
    if rgba.width().max(rgba.height()) <= 256 {
        // A thumbnail fits in a handful of superblock rows. Use one worker
        // and reserve the finer partitions for edges in either direction.
        let w = rgba.width() as usize;
        let pixels = rgba.as_raw().as_chunks::<4>().0;
        let smooth = pixels.iter().enumerate().all(|(i, p)| {
            let similar = |other: &[u8; 4]| (0..4).all(|c| p[c].abs_diff(other[c]) <= 2);
            (i % w == 0 || similar(&pixels[i - 1])) && (i < w || similar(&pixels[i - w]))
        });
        if smooth {
            encoder.color_options(&[(c"color:min-partition-size", c"32")])?;
            if pixels.iter().all(|p| p == &pixels[0]) {
                return Ok((5, 1));
            }
        } else {
            encoder.color_options(&[
                (c"color:enable-filter-intra", c"0"),
                (c"color:enable-flip-idtx", c"0"),
            ])?;
        }
        return Ok((speed, 1));
    }
    let flat = super::has_flat_color(rgba);
    let vivid = saturated::<4>(rgba);
    if flat || (!preview && vivid) {
        // Spend more bits on smooth color transitions that otherwise band.
        encoder.color_options(&[
            (c"color:deltaq-mode", c"6"),
            (c"color:deltaq-strength", c"40"),
        ])?;
    }
    if !preview || (vivid && !flat) {
        return Ok((speed, super::avif_encoder_threads()));
    }
    // Small images have few independent rows. One worker avoids launching
    // idle threads and keeps partition decisions independent of core count.
    if flat {
        // Axis-aligned fills benefit from palettes and variance boost.
        // Avoid the much more expensive directional search here.
        encoder.color_options(&[(c"color:enable-directional-intra", c"0")])?;
    } else {
        encoder.color_options(&[
            (c"color:enable-filter-intra", c"0"),
            (c"color:enable-flip-idtx", c"0"),
        ])?;
    }
    Ok((6, 1))
}

/// Relative step sizes for low and high frequencies, using the JPEG quality
/// curve. Both ends of the curve stay monotone, including a unit step at 100.
fn band(quality: u8, weight: f32) -> f32 {
    let q = f32::from(quality);
    let step = if q < 50.0 {
        50.0 / q
    } else {
        (100.0 - q) / 50.0
    } * weight;
    if step > 1.0 {
        (50.0 / step).max(1.0)
    } else {
        100.0 - step * 50.0
    }
}

pub(super) fn grayscale_jpeg(comp: &mut Compress, quality: u8) {
    comp.set_luma_qtable(
        &qtable::WatsonTaylorBorthwick.scaled(band(quality, 0.76), band(quality, 1.5)),
    );
}

// Sample adjacent pairs without crossing row boundaries.
fn jpeg_pairs(pixels: &[[u8; 3]], width: u32) -> impl Iterator<Item = (&[u8; 3], u8)> {
    let step = pixels.len().div_ceil(1024).max(1);
    (0..pixels.len().saturating_sub(1))
        .step_by(step)
        .filter(move |i| (i + 1) % width as usize != 0)
        .map(|i| {
            let [r, g, b] = pixels[i];
            let [rr, gg, bb] = pixels[i + 1];
            (
                &pixels[i],
                r.abs_diff(rr).max(g.abs_diff(gg)).max(b.abs_diff(bb)),
            )
        })
}

/// For saturated full-size images, preserve DC precision and devote
/// proportionally fewer bits to high-frequency chroma.
pub(super) fn saturated_jpeg(comp: &mut Compress, quality: u8, rgb: &[u8], width: u32) {
    // The finer texture table can waste bits on smooth saturated ramps.
    // Preserve low-frequency precision there with the PSNR-HVS curve.
    let mut pairs = 0;
    let mut smooth = 0;
    for (_, delta) in jpeg_pairs(rgb.as_chunks::<3>().0, width) {
        pairs += 1;
        if delta <= 1 {
            smooth += 1;
        }
    }
    if smooth * 2 >= pairs {
        comp.set_luma_qtable(&qtable::PSNRHVS_Luma.scaled(band(quality, 0.6), band(quality, 1.2)));
        comp.set_chroma_qtable(
            &qtable::AnnexK_Chroma.scaled(band(quality, 1.0), band(quality, 1.4)),
        );
        return;
    }
    comp.set_luma_qtable(
        &qtable::WatsonTaylorBorthwick.scaled(band(quality, 0.75), band(quality, 1.075)),
    );
    comp.set_chroma_qtable(
        &qtable::AnnexK_Chroma.scaled(band(quality, 1.25), band(quality, 1.325)),
    );
}

pub(super) fn jpeg(comp: &mut Compress, rgb: &[u8], width: u32, quality: u8) {
    let pixels = rgb.as_chunks::<3>().0;
    // A solid fill has only DC coefficients. Keep the default tables and
    // their header costs, including for target-byte quality searches.
    if width < 2 || pixels.len() < 2 || pixels.iter().all(|p| p == &pixels[0]) {
        return;
    }
    let (mut samples, mut edges, mut spread) = (0, 0, 0);
    for (pixel, delta) in jpeg_pairs(pixels, width) {
        samples += 1;
        spread += channel_spread(pixel);
        if delta > 8 {
            edges += 1;
        }
    }
    // On smooth gradients protect DC, and on textured photos spend more
    // bits on luminance AC. Broad saturated fills also need chroma detail.
    let (yd, ya, cd, ca, chroma) = if samples == 0 {
        return;
    } else if edges * 8 > samples && spread > samples * 85 {
        // For colorful texture, use fixed progressive scans and coarser
        // chroma steps to offset the extra scan headers. mozjpeg clears
        // the scan script when optimization is disabled, so rebuild it.
        comp.set_optimize_scans(false);
        comp.set_progressive_mode();
        (1.8, 0.775, 2.5, 25.0 / 7.0, &qtable::AnnexK_Chroma)
    } else if edges * 8 > samples {
        (1.575, 0.765, 2.175, 3.125, &qtable::AnnexK_Chroma)
    } else if edges * 50 <= samples {
        if spread > samples * 56 {
            (1.0, 0.85, 1.3, 1.5, &qtable::NRobidoux)
        } else {
            (0.75, 0.8, 1.5, 2.25, &qtable::AnnexK_Chroma)
        }
    } else if spread * 10 < samples * 255 {
        // For muted edges, fixed scans leave enough room for finer luma.
        comp.set_optimize_scans(false);
        comp.set_progressive_mode();
        (1.4, 0.85, 1.9, 2.35, &qtable::AnnexK_Chroma)
    } else {
        (1.35, 0.89, 1.9, 2.35, &qtable::AnnexK_Chroma)
    };
    comp.set_luma_qtable(&qtable::MSSSIM_Luma.scaled(band(quality, yd), band(quality, ya)));
    comp.set_chroma_qtable(&chroma.scaled(band(quality, cd), band(quality, ca)));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn higher_quality_never_coarsens_quantization() {
        for weight in [
            0.6,
            0.75,
            0.76,
            0.765,
            0.775,
            0.8,
            0.85,
            0.89,
            1.0,
            1.075,
            1.2,
            1.25,
            1.3,
            1.325,
            1.35,
            1.4,
            1.5,
            1.575,
            1.8,
            1.9,
            2.175,
            2.25,
            2.35,
            2.5,
            3.125,
            25.0 / 7.0,
        ] {
            for q in 1..100 {
                assert!(band(q, weight) >= 1.0 && band(q, weight) <= band(q + 1, weight));
            }
            assert_eq!(band(100, weight), 100.0);
        }
    }
}
