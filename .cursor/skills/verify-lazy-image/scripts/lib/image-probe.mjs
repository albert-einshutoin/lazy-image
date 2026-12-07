// Independent byte-level probes used by the verify-lazy-image procedures.
// They read encoded output without going through lazy-image, so a check
// cannot pass just because lazy-image agrees with itself.
import { inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS_BY_COLOR_TYPE = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilter(raw, stride, height, bpp) {
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? out[dst + x - bpp] : 0;
      const up = y > 0 ? out[dst - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[dst - stride + x - bpp] : 0;
      const value = raw[src + x];
      const predictors = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)];
      if (predictors[filter] === undefined) throw new Error(`Unsupported PNG filter ${filter}`);
      out[dst + x] = (value + predictors[filter]) & 0xff;
    }
  }
  return out;
}

function readChunks(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Not a PNG');
  const chunks = [];
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    chunks.push({ type, body: buf.subarray(offset + 8, offset + 8 + length) });
    if (type === 'IEND') break;
    offset += 12 + length;
  }
  return chunks;
}

function unpackSamples(rows, width, height, bitDepth, samplesPerPixel) {
  if (bitDepth === 8) return rows;
  const rowBytes = Math.ceil((width * samplesPerPixel * bitDepth) / 8);
  const out = Buffer.alloc(width * height * samplesPerPixel);
  const mask = (1 << bitDepth) - 1;
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < width * samplesPerPixel; i++) {
      const bit = i * bitDepth;
      const byte = rows[y * rowBytes + (bit >> 3)];
      out[y * width * samplesPerPixel + i] = (byte >> (8 - bitDepth - (bit & 7))) & mask;
    }
  }
  return out;
}

/**
 * Decode a non-interlaced PNG (gray, RGB, palette, gray+alpha, RGBA; 1-8 bit)
 * into { width, height, channels, data } with 8-bit samples. Palette images
 * are expanded to RGB, or RGBA when a tRNS chunk is present.
 */
export function decodePng(buf) {
  const chunks = readChunks(buf);
  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (!ihdr) throw new Error('PNG has no IHDR');
  const width = ihdr.body.readUInt32BE(0);
  const height = ihdr.body.readUInt32BE(4);
  const bitDepth = ihdr.body[8];
  const colorType = ihdr.body[9];
  const interlace = ihdr.body[12];
  const samples = CHANNELS_BY_COLOR_TYPE[colorType];
  if (bitDepth > 8 || interlace !== 0 || samples === undefined) {
    throw new Error(`Unsupported PNG layout: depth=${bitDepth} color=${colorType} interlace=${interlace}`);
  }
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.body)));
  const bpp = Math.max(1, (samples * bitDepth) >> 3);
  const rowBytes = Math.ceil((width * samples * bitDepth) / 8);
  const rows = unfilter(raw, rowBytes, height, bpp);
  const unpacked = unpackSamples(rows, width, height, bitDepth, samples);

  if (colorType === 3) {
    const plte = chunks.find((c) => c.type === 'PLTE');
    if (!plte) throw new Error('Palette PNG has no PLTE');
    const trns = chunks.find((c) => c.type === 'tRNS');
    const channels = trns ? 4 : 3;
    const data = Buffer.alloc(width * height * channels);
    for (let i = 0; i < width * height; i++) {
      const index = unpacked[i];
      data[i * channels] = plte.body[index * 3];
      data[i * channels + 1] = plte.body[index * 3 + 1];
      data[i * channels + 2] = plte.body[index * 3 + 2];
      if (trns) data[i * channels + 3] = index < trns.body.length ? trns.body[index] : 255;
    }
    return { width, height, channels, data };
  }
  if (bitDepth < 8) {
    const scale = 255 / ((1 << bitDepth) - 1);
    return { width, height, channels: samples, data: Buffer.from(unpacked.map((v) => Math.round(v * scale))) };
  }
  return { width, height, channels: samples, data: unpacked };
}

/** Drop alpha and expand gray so two decoded PNGs can be compared as RGB. */
export function toRgb(image) {
  const data = Buffer.alloc(image.width * image.height * 3);
  for (let i = 0; i < image.width * image.height; i++) {
    const src = i * image.channels;
    const gray = image.channels <= 2;
    data[i * 3] = image.data[src];
    data[i * 3 + 1] = gray ? image.data[src] : image.data[src + 1];
    data[i * 3 + 2] = gray ? image.data[src] : image.data[src + 2];
  }
  return { width: image.width, height: image.height, channels: 3, data };
}

/** Return the pixel at (x, y) as an array of channel values. */
export function pixelAt(image, x, y) {
  const start = (y * image.width + x) * image.channels;
  return Array.from(image.data.subarray(start, start + image.channels));
}

/** True when every pixel has equal R, G and B (or the image is stored as gray). */
export function isGrayscale(image) {
  if (image.channels <= 2) return true;
  for (let i = 0; i < image.data.length; i += image.channels) {
    if (image.data[i] !== image.data[i + 1] || image.data[i] !== image.data[i + 2]) return false;
  }
  return true;
}

/** True when the PNG pixels contain at least one non-gray pixel. */
export function hasColor(image) {
  return !isGrayscale(image);
}

/** List JPEG marker segments before SOS as { marker, payload }. */
export function jpegSegments(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('Not a JPEG');
  const segments = [];
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) throw new Error(`Bad JPEG marker at ${offset}`);
    const marker = buf[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    const length = buf.readUInt16BE(offset + 2);
    segments.push({ marker, payload: buf.subarray(offset + 4, offset + 2 + length) });
    offset += 2 + length;
  }
  return segments;
}

/** Return the raw TIFF block of the first JPEG APP1 Exif segment, or null. */
export function jpegExif(buf) {
  const seg = jpegSegments(buf).find(
    (s) => s.marker === 0xe1 && s.payload.subarray(0, 6).toString('latin1') === 'Exif\0\0',
  );
  return seg ? seg.payload.subarray(6) : null;
}

/** List IFD0 entries of an Exif TIFF block as { tag, value } (value = 4-byte field). */
export function exifIfd0Entries(tiff) {
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (little ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o) => (little ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  const ifd = u32(4);
  const count = u16(ifd);
  return Array.from({ length: count }, (_, i) => ({ tag: u16(ifd + 2 + i * 12), value: u32(ifd + 2 + i * 12 + 8) }));
}

export const EXIF_TAG_GPS_IFD = 0x8825;

/**
 * Return the GPS IFD offset from IFD0: null when the tag is absent, 0 when the
 * pointer was zeroed (how lazy-image strips GPS), otherwise the live offset.
 */
export function exifGpsPointer(tiff) {
  const entry = exifIfd0Entries(tiff).find((e) => e.tag === EXIF_TAG_GPS_IFD);
  return entry ? entry.value : null;
}

/** Concatenate JPEG APP2 ICC_PROFILE chunks, or null when absent. */
export function jpegIcc(buf) {
  const chunks = jpegSegments(buf)
    .filter((s) => s.marker === 0xe2 && s.payload.subarray(0, 12).toString('latin1') === 'ICC_PROFILE\0')
    .map((s) => s.payload.subarray(14));
  return chunks.length ? Buffer.concat(chunks) : null;
}

/** Build a minimal ICC profile that lazy-image's validator accepts (132 bytes). */
export function minimalIccProfile() {
  const profile = Buffer.alloc(132);
  profile.writeUInt32BE(132, 0);
  profile.write('TEST', 4, 'ascii');
  profile[8] = 2;
  profile.write('mntr', 12, 'ascii');
  profile.write('RGB ', 16, 'ascii');
  profile.write('XYZ ', 20, 'ascii');
  profile.write('acsp', 36, 'ascii');
  return profile;
}

/** Insert an APP2 ICC_PROFILE segment right after the JPEG SOI marker. */
export function jpegWithIcc(jpeg, profile) {
  const payload = Buffer.concat([Buffer.from('ICC_PROFILE\0', 'latin1'), Buffer.from([1, 1]), profile]);
  const marker = Buffer.alloc(4);
  marker.writeUInt16BE(0xffe2, 0);
  marker.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), marker, payload, jpeg.subarray(2)]);
}

/** Return the ISOBMFF ftyp major + compatible brands, or null when absent. */
export function isobmffBrands(buf) {
  if (buf.length < 16 || buf.toString('latin1', 4, 8) !== 'ftyp') return null;
  const size = buf.readUInt32BE(0);
  const brands = [buf.toString('latin1', 8, 12)];
  for (let o = 16; o + 4 <= Math.min(size, buf.length); o += 4) {
    brands.push(buf.toString('latin1', o, o + 4));
  }
  return brands;
}

/**
 * Count pixels where out(x, y) differs from src(map(x, y)) in RGB. Both images
 * must come from decodePng(); `map` returns the source [x, y] for an output pixel.
 */
export function countMismatches(out, src, map) {
  const a = toRgb(out);
  const b = toRgb(src);
  let mismatches = 0;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const [sx, sy] = map(x, y);
      const i = (y * a.width + x) * 3;
      const j = (sy * b.width + sx) * 3;
      if (a.data[i] !== b.data[j] || a.data[i + 1] !== b.data[j + 1] || a.data[i + 2] !== b.data[j + 2]) {
        mismatches++;
      }
    }
  }
  return mismatches;
}
