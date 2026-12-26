const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { ImageEngine, compileImage } = require('../../index');
const { createRgbaPng } = require('../helpers/png-helpers');

async function main() {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'lazy-image-alpha-'));
  try {
    for (const [format, alpha, icc] of [['png', 128, false], ['webp', 128, false], ['png', 0, false], ['png', 255, false], ['png', 128, true]]) {
      const inputPath = path.join(parent, `input-${alpha}-${icc}.${format}`);
      let png = createRgbaPng(32, 24, [255, 0, 0, alpha]);
      if (icc) {
        png = await sharp(png).withIccProfile('srgb').png().toBuffer();
      }
      await fs.writeFile(inputPath, format === 'png' ? png : await ImageEngine.from(png).toBuffer('webp', 80, false));
      const outputDir = path.join(parent, `output-${format}-${alpha}-${icc}`);
      const manifest = await compileImage({ inputPath, outputDir,
        policy: { widths: [32], formats: ['webp', 'avif'], placeholder: false } });
      assert.equal(manifest.artifacts.length, 2);
      for (const artifact of manifest.artifacts) {
        // Buffer input prevents libvips from retaining file handles that block Windows cleanup.
        const encoded = await fs.readFile(path.join(outputDir, artifact.path));
        const { data, info } = await sharp(encoded).raw().toBuffer({ resolveWithObject: true })
          .catch((error) => { throw new Error(`${format}/${alpha}/${icc}/${artifact.format}: ${error.message}`); });
        assert.equal(info.channels, alpha === 255 ? 3 : 4);
        assert.equal(artifact.iccOutcome, icc ? 'preserved' : 'absent');
        assert.equal(info.width, 32);
        assert.equal(info.height, 24);
        if (alpha !== 255) for (let i = 3; i < data.length; i += 4) assert.ok(Math.abs(data[i] - alpha) <= 1);
      }
    }

    // Cross the full-chroma cutoff and the first AV1 level boundary with alpha.
    for (const [width, height, profileLevel] of [[256, 128, 0x20], [257, 128, 0], [512, 289, 1]]) {
      const inputPath = path.join(parent, `boundary-${width}.png`);
      const outputDir = path.join(parent, `boundary-${width}`);
      await fs.writeFile(inputPath, createRgbaPng(width, height, [10, 100, 210, 128]));
      const { artifacts } = await compileImage({ inputPath, outputDir,
        policy: { widths: [width], formats: ['avif'], placeholder: false } });
      const encoded = await fs.readFile(path.join(outputDir, artifacts[0].path));
      assert.equal(encoded[encoded.indexOf('av1C') + 5], profileLevel);
      const decoded = await sharp(encoded).raw().toBuffer({ resolveWithObject: true });
      assert.equal(decoded.info.channels, 4);
      assert.ok(Math.abs(decoded.data[3] - 128) <= 1);
    }

    // Exercise both the compact opaque item and a regular item with separate alpha and ICC.
    for (const input of ['input-255-false.png', 'input-128-true.png']) {
      const outputDir = path.join(parent, `max-${input}`);
      const manifest = await compileImage({ inputPath: path.join(parent, input), outputDir,
        policy: { widths: [32], formats: ['avif'], placeholder: false,
          budgets: [{ width: 32, format: 'avif', minQuality: 100, maxBytes: 4096 }] } });
      const [artifact] = manifest.artifacts;
      const bytes = await fs.readFile(path.join(outputDir, artifact.path));
      const info = await sharp(bytes).metadata();
      assert.equal(artifact.quality, 100);
      assert.equal(info.hasAlpha, input === 'input-128-true.png');
      assert.equal(info.hasProfile, info.hasAlpha);
      assert.equal(bytes.readUInt32BE(0), info.hasAlpha ? 32 : 24);
    }

    const inputPath = path.join(parent, 'input-128-false.png');
    const mutations = [
      ['alpha-item-id', 'infe', 1, (b, o) => b.writeUInt16BE(3, o + 8)],
      ['alpha-item-type', 'infe', 1, (b, o) => b.write('Exif', o + 12)],
      ['alpha-name', 'infe', 1, (b, o) => b.write('GPS!!', o + 16)],
      ['aux-target', 'auxl', 0, (b, o) => b.writeUInt16BE(2, o + 8)],
      ['aux-source', 'auxl', 0, (b, o) => b.writeUInt16BE(1, o + 4)],
      ['aux-property', 'auxC', 0, (b, o) => { b[o + 10] ^= 1; }],
      ['alpha-channels', 'pixi', 1, (b, o) => { b[o + 8] = 3; }],
      ['alpha-config', 'av1C', 1, (b, o) => { b[o + 6] = 0x0c; }],
      ['alpha-association', 'ipma', 0, (b, o) => { b[o + 24] = 0x83; }],
      ['extent-swap', 'iloc', 0, (b, o) => {
        const color = Buffer.from(b.subarray(o + 18, o + 26));
        b.copy(b, o + 18, o + 32, o + 40);
        color.copy(b, o + 32);
      }],
      ['extent-overlap', 'iloc', 0, (b, o) => b.writeUInt32BE(b.readUInt32BE(o + 18), o + 32)],
      ['extent-gap', 'iloc', 0, (b, o) => b.writeUInt32BE(b.readUInt32BE(o + 32) + 1, o + 32)],
      ['extent-oob', 'iloc', 0, (b, o) => b.writeUInt32BE(0xffffffff, o + 32)],
      ['extent-length', 'iloc', 0, (b, o) => b.writeUInt32BE(0xffffffff, o + 36)],
      ['item-count', 'iinf', 0, (b, o) => b.writeUInt16BE(1, o + 8)],
      ['unknown-box', 'auxC', 0, (b, o) => b.write('junk', o)],
      ['truncated-box', 'auxC', 0, (b, o) => b.writeUInt32BE(7, o - 4)],
      ['missing-reference', 'iref', 0, (b, o) => b.write('iprp', o)],
      ['compact-handler', 'hdlr', 0, (b, o) => { b[o + 28] = 1; }],
      ['compact-name', 'infe', 0, (b, o) => { b[o + 16] = 1; }],
      ['compact-profile', 'av1C', 0, (b, o) => b.writeUInt16BE(0x3f00, o + 5)],
      ['compact-sequence-mismatch', 'mdat', 0, (b, o) => { b[o + 9] ^= 0x40; }],
      ['compact-frame-type', 'mdat', 0, (b, o) => { b[o + 8 + b[o + 7]] = 0x2a; }],
      ['compact-frame-length', 'mdat', 0, (b, o) => { b[o + 9 + b[o + 7]] ^= 1; }],
      ...[1, 28, 29, 30].map(level => [`compact-level-${level}`, 'av1C', 0, (b, o) => {
        // Matching forged levels must fail even when the field is not reserved.
        const sequence = b.indexOf('mdat') + 8;
        b[o + 5] = (b[o + 5] & 0xe0) | level;
        b.writeUInt16BE((b.readUInt16BE(sequence) & ~(31 << 6)) | (level << 6), sequence);
      }]),
      ['compact-association', 'ipma', 0, (b, o) => { b[o + 17] = 4; }],
    ];
    for (const [name, type, occurrence, mutate] of mutations) {
      const outputDir = path.join(parent, name);
      const original = ImageEngine.prototype.toFileWithMetrics;
      let injected = false;
      ImageEngine.prototype.toFileWithMetrics = async function (...args) {
        const result = await original.apply(this, args);
        if (args[1] === 'avif') {
          const data = await fs.readFile(args[0]);
          let offset = -1;
          for (let i = 0; i <= occurrence; i += 1) offset = data.indexOf(Buffer.from(type), offset + 1);
          assert.ok(offset >= 0, name);
          mutate(data, offset);
          await fs.writeFile(args[0], data);
          injected = true;
        }
        return result;
      };
      try {
        const source = name.startsWith('compact-') ? path.join(parent, 'input-255-false.png') : inputPath;
        await assert.rejects(() => compileImage({ inputPath: source, outputDir,
          policy: { widths: [32], formats: ['webp', 'avif'], placeholder: false } }),
        (error) => error.phase === 'verification' && error.errorCode === 'E900', name);
        assert.ok(injected, name);
        assert.equal(await fs.stat(outputDir).catch(() => null), null, name);
        assert.deepEqual((await fs.readdir(parent)).filter((entry) => entry.includes('staging')), [], name);
      } finally {
        ImageEngine.prototype.toFileWithMetrics = original;
      }
    }
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
}
main().then(() => console.log('artifact compiler alpha contract passed'), (error) => {
  console.error(error);
  process.exitCode = 1;
});
