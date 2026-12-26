const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { ImageEngine, compileImage, inspectFile } = require('../../index');
const { compilerFingerprint } = require('../../lib/artifact-compiler');
const { resolveFixture } = require('../helpers/paths');

const INPUT = resolveFixture('test_100KB_1057x1057.jpg');
const NONMONOTONIC_INPUT = path.join(__dirname, '../../docs/history/target-bytes-operational-20261012/fixtures/nonmonotonic64.png');

async function withTempParent(run) {
  const parent = await fsp.mkdtemp(path.join(os.tmpdir(), 'lazy-image-compiler-'));
  try {
    return await run(parent);
  } finally {
    await fsp.rm(parent, { recursive: true, force: true });
  }
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function assertRejected(run, check) {
  await assert.rejects(run, (error) => {
    check(error);
    return true;
  });
}

async function withSourceReadBehavior(readBehavior, run) {
  const originalOpen = fsp.open;
  fsp.open = async function instrumentedOpen(filePath, ...args) {
    const handle = await originalOpen.call(this, filePath, ...args);
    if (path.basename(filePath) !== 'source.bin') return handle;
    const read = handle.read.bind(handle);
    handle.read = (...readArgs) => readBehavior(read, readArgs);
    return handle;
  };
  try {
    return await run();
  } finally {
    fsp.open = originalOpen;
  }
}

async function withOutputReadBehavior(readBehaviorFactory, run) {
  const originalOpen = fsp.open;
  const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
  const outputPaths = new Set();
  fsp.open = async function instrumentedOpen(filePath, ...args) {
    const handle = await originalOpen.call(this, filePath, ...args);
    if (!outputPaths.has(filePath)) return handle;
    const read = handle.read.bind(handle);
    const readBehavior = readBehaviorFactory();
    handle.read = (...readArgs) => readBehavior(read, readArgs);
    return handle;
  };
  ImageEngine.prototype.toFileWithMetrics = async function trackedOutput(...args) {
    outputPaths.add(args[0]);
    return originalToFileWithMetrics.apply(this, args);
  };
  try {
    return await run();
  } finally {
    fsp.open = originalOpen;
    ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
  }
}

function limitSourceReads({ maxBytes = Infinity, eofAfterBytes, controller, abortAfterReads } = {}) {
  let totalBytes = 0;
  let readCount = 0;
  return async (read, readArgs) => {
    const available = eofAfterBytes === undefined ? readArgs[2] : eofAfterBytes - totalBytes;
    const length = Math.min(readArgs[2], maxBytes, available);
    if (length <= 0) return { buffer: readArgs[0], bytesRead: 0 };
    const limitedArgs = [...readArgs];
    limitedArgs[2] = length;
    const result = await read(...limitedArgs);
    totalBytes += result.bytesRead;
    readCount += 1;
    if (controller && readCount === abortAfterReads) controller.abort();
    return result;
  };
}

async function writeUnknownOrientationFixture(format, outputPath) {
  const data = await ImageEngine.fromPath(resolveFixture('test_with_exif.jpg'))
    .keepMetadata({ icc: false, exif: true, stripGps: false })
    .toBuffer(format, 80, false);
  const orientationTag = Buffer.from([0x12, 0x01, 0x03, 0x00]);
  const tagOffset = data.indexOf(orientationTag);
  assert.notEqual(tagOffset, -1, `${format} fixture should contain EXIF orientation`);
  data[tagOffset + 8] = 9;
  data[tagOffset + 9] = 0;
  await fsp.writeFile(outputPath, data);
}

async function writeEmptyOrientationFixture(outputPath) {
  const jpeg = await fsp.readFile(INPUT);
  const tiff = Buffer.from('49492a0008000000000000000000', 'hex');
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const segment = Buffer.alloc(4 + exif.length);
  segment[0] = 0xff;
  segment[1] = 0xe1;
  segment.writeUInt16BE(exif.length + 2, 2);
  exif.copy(segment, 4);
  await fsp.writeFile(outputPath, Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]));
}

async function writePostScanExifFixture(outputPath) {
  const jpeg = await fsp.readFile(INPUT);
  const oriented = await fsp.readFile(resolveFixture('test_with_exif.jpg'));
  const markerOffset = oriented.indexOf(Buffer.from([0xff, 0xe1]));
  assert.notEqual(markerOffset, -1, 'oriented fixture should contain an EXIF segment');
  const segmentLength = oriented.readUInt16BE(markerOffset + 2) + 2;
  const segment = oriented.subarray(markerOffset, markerOffset + segmentLength);
  await fsp.writeFile(outputPath, Buffer.concat([
    jpeg.subarray(0, jpeg.length - 2),
    Buffer.alloc(64 * 1024),
    segment,
    jpeg.subarray(jpeg.length - 2),
  ]));
}

async function writeLateExifFixture(outputPath) {
  const jpeg = await fsp.readFile(resolveFixture('test_with_exif.jpg'));
  const malformedSegment = Buffer.from('ffe1000a4578696600000000', 'hex');
  await fsp.writeFile(outputPath, Buffer.concat([
    jpeg.subarray(0, jpeg.length - 2),
    malformedSegment,
    jpeg.subarray(jpeg.length - 2),
  ]));
}

function makeIccProfile(shared) {
  const profile = Buffer.alloc(shared ? 164 : 132);
  profile.writeUInt32BE(profile.length, 0);
  profile.write('ADBE', 4, 'ascii');
  profile[8] = 2;
  profile.write('mntr', 12, 'ascii');
  profile.write('RGB ', 16, 'ascii');
  profile.write('XYZ ', 20, 'ascii');
  profile.write('acsp', 36, 'ascii');
  if (shared) {
    profile.writeUInt32BE(2, 128);
    profile.write('rXYZ', 132, 'ascii');
    profile.writeUInt32BE(156, 136);
    profile.writeUInt32BE(8, 140);
    profile.write('gXYZ', 144, 'ascii');
    profile.writeUInt32BE(156, 148);
    profile.writeUInt32BE(8, 152);
    profile.write('curv', 156, 'ascii');
  }
  return profile;
}

async function writeIccFixture(outputPath, { shared, split }) {
  const base = await ImageEngine.fromPath(INPUT).toBuffer('jpeg', 80, false);
  const profile = makeIccProfile(shared);
  const parts = split ? [profile.subarray(0, 80), profile.subarray(80)] : [profile];
  const segments = parts.map((part, index) => {
    const payload = Buffer.concat([
      Buffer.from('ICC_PROFILE\0', 'ascii'),
      Buffer.from([index + 1, parts.length]),
      part,
    ]);
    const segment = Buffer.concat([Buffer.from([0xff, 0xe2, 0, 0]), payload]);
    segment.writeUInt16BE(segment.length - 2, 2);
    return segment;
  });
  const sos = base.indexOf(Buffer.from([0xff, 0xda]));
  await fsp.writeFile(outputPath, Buffer.concat([base.subarray(0, sos), ...segments, base.subarray(sos)]));
}

async function main() {
  const esm = await import('../../index.mjs');
  assert.equal(typeof esm.compileImage, 'function');
  assert.deepEqual(await esm.inspectFileAsync(INPUT), inspectFile(INPUT));
  await assert.rejects(esm.inspectFileAsync(INPUT + '.absent'), { errorCode: 'E101' });
  await assert.rejects(esm.planImage({ inputPath: INPUT, policy: {}, outputDir: 'forbidden' }), { errorCode: 'E400' });
  await withTempParent(async parent => {
    const options = { inputPath: path.join(__dirname, '../benchmarks/corpus/images/hostile-2.png'), policy: {} };
    const expected = { errorCode: 'E123', phase: 'preflight' };
    await assert.rejects(esm.planImage(options), expected);
    await assert.rejects(compileImage({ ...options, outputDir: path.join(parent, 'oversized') }), expected);
    assert.deepEqual(await fsp.readdir(parent), []);
  });
  await withTempParent(async parent => {
    const options = { inputPath: INPUT, policy: { widths: [64, 1280], formats: ['jpeg'],
      budgets: [{ width: 64, format: 'jpeg', maxBytes: 100000, minQuality: 70, maxQuality: 90 }] } };
    const plan = await esm.planImage(options);
    assert.deepEqual(plan.omittedWidths, [1280]);
    assert.deepEqual(plan.policy.widths, [64]);
    assert.deepEqual(await fsp.readdir(parent), []);
    const manifest = await compileImage({ ...options, outputDir: path.join(parent, 'valid') });
    assert.equal(manifest.cacheKey, plan.cacheKey);
    assert.deepEqual(manifest.policy.budgets, options.policy.budgets);
    const budget = { ...options.policy.budgets[0], minQuality: 90, maxBytes: manifest.artifacts[0].bytes - 1 };
    await assert.rejects(compileImage({ ...options, outputDir: path.join(parent, 'invalid'),
      policy: { ...options.policy, budgets: [budget] } }), { errorCode: 'E300' });
    assert.deepEqual(await fsp.readdir(parent), ['valid']);
  });

  for (const prefix of ['lazy-image-source-', '.out.lazy-image-staging-']) {
    await withTempParent(async parent => {
      const { chmod, rm } = fsp;
      let failedDir;
      const cleanupFailure = new Error('cleanup denied');
      try {
        fsp.chmod = async (dir, mode) => {
          if (!path.basename(dir).startsWith(prefix)) return chmod(dir, mode);
          failedDir = dir;
          throw new Error('preparation denied');
        };
        fsp.rm = async (dir, options) => {
          if (dir === failedDir) throw cleanupFailure;
          return rm(dir, options);
        };
        await assertRejected(() => compileImage({ inputPath: INPUT, policy: {}, outputDir: path.join(parent, 'out') }), error => {
          assert.equal(error.cleanupError, cleanupFailure);
          assert.equal(error.errorCode, prefix.startsWith('.') ? 'E301' : 'E101');
          assert.match(require('../../bin/lazy-image').formatDiagnostic(error), /Cleanup failed/);
        });
      } finally {
        Object.assign(fsp, { chmod, rm });
        if (failedDir) await rm(failedDir, { recursive: true, force: true });
      }
    });
  }
  assert.notEqual(
    compilerFingerprint('1.0.1', { build: 'codec-a' }),
    compilerFingerprint('1.0.1', { build: 'codec-b' }),
    'compiler build identity must participate in the cache fingerprint',
  );

  await withTempParent(async (parent) => {
    const outputDir = path.join(parent, 'published');
    const manifest = await compileImage({
      inputPath: INPUT,
      outputDir,
      policy: { widths: [320], formats: ['webp'], placeholder: true },
    });

    assert.equal(manifest.schemaVersion, 1);
    assert.deepEqual(manifest.policy.widths, [320]);
    assert.deepEqual(manifest.policy.formats, ['webp']);
    assert.equal(manifest.artifacts.length, 1);
    assert.deepEqual(Object.keys(manifest.artifacts[0]), [
      'id', 'path', 'format', 'width', 'height', 'bytes', 'quality', 'iccOutcome', 'sha256',
    ]);
    assert.equal(manifest.artifacts[0].path, 'image-320.webp');
    assert.equal(manifest.placeholder.path, 'placeholder.webp');
    assert.match(manifest.placeholder.dataUrl, /^data:image\/webp;base64,/);
    assert.ok(!JSON.stringify(manifest).includes(INPUT));
    assert.ok(!JSON.stringify(manifest).includes(path.basename(INPUT)));

    const manifestBytes = await fsp.readFile(path.join(outputDir, 'manifest.json'), 'utf8');
    assert.deepEqual(JSON.parse(manifestBytes), manifest);
    assert.equal(manifest.artifacts[0].bytes, (await fsp.stat(path.join(outputDir, manifest.artifacts[0].path))).size);
    assert.equal(manifest.artifacts[0].sha256, await hashFile(path.join(outputDir, manifest.artifacts[0].path)));
    assert.deepEqual((await fsp.readdir(outputDir)).filter((name) => !name.startsWith('.')).sort(), [
      'image-320.webp', 'manifest.json', 'placeholder.webp',
    ]);
  });

  await withTempParent(async (parent) => {
    for (const maxQuality of [30, 60, 100]) {
      const manifest = await compileImage({ inputPath: INPUT, outputDir: path.join(parent, `cap-${maxQuality}`),
        policy: { widths: [64], formats: ['jpeg'], placeholder: false,
          budgets: [{ width: 64, format: 'jpeg', maxBytes: 1_000_000, maxQuality }] } });
      const artifact = manifest.artifacts[0];
      assert.equal(artifact.quality, maxQuality, 'the maximum fitting quality in the requested range wins');
      assert(artifact.bytes <= 1_000_000);
      assert.equal(artifact.sha256, await hashFile(path.join(parent, `cap-${maxQuality}`, artifact.path)));
      assert.deepEqual(JSON.parse(await fsp.readFile(path.join(parent, `cap-${maxQuality}/manifest.json`))), manifest);
    }
  });

  await withTempParent(async (parent) => {
    const encode = quality => ImageEngine.fromPath(NONMONOTONIC_INPUT).sanitize({ policy: 'public-upload' })
      .resize({ width: 64, fit: 'inside' }).toBuffer('jpeg', quality, false);
    const maximum = await encode(100);
    const floor = await encode(30);
    assert(floor.length > maximum.length, 'the known fixture has a smaller higher-quality candidate');
    const policy = { widths: [64], formats: ['jpeg'], placeholder: false,
      budgets: [{ width: 64, format: 'jpeg', maxBytes: maximum.length, maxQuality: 100 }] };
    const manifest = await compileImage({ inputPath: NONMONOTONIC_INPUT, outputDir: path.join(parent, 'maximum'), policy });
    assert.equal(manifest.artifacts[0].quality, 100);
    assert.deepEqual(await fsp.readFile(path.join(parent, 'maximum', manifest.artifacts[0].path)), maximum);
    const cappedOutput = path.join(parent, 'outside-range');
    await assertRejected(() => compileImage({ inputPath: NONMONOTONIC_INPUT, outputDir: cappedOutput,
      policy: { ...policy, budgets: [{ ...policy.budgets[0], maxQuality: 30 }] } }), error => {
      assert.equal(error.errorCode, 'E300'); assert.equal(error.phase, 'processing');
    });
    assert.equal(await fsp.stat(cappedOutput).catch(() => null), null);
    assert.deepEqual((await fsp.readdir(parent)).filter(name => name.includes('staging')), []);
    const before = await fsp.readFile(path.join(parent, 'maximum/manifest.json'));
    await assertRejected(() => compileImage({ inputPath: NONMONOTONIC_INPUT, outputDir: path.join(parent, 'maximum'),
      policy: { ...policy, budgets: [{ ...policy.budgets[0], maxQuality: 30 }] } }), error => assert.equal(error.errorCode, 'E301'));
    assert.deepEqual(await fsp.readFile(path.join(parent, 'maximum/manifest.json')), before);
    assert.deepEqual(await fsp.readFile(path.join(parent, 'maximum', manifest.artifacts[0].path)), maximum);
  });

  for (const quality of [29, 61, 60.5, null, '60', undefined]) await withTempParent(async (parent) => {
    const original = ImageEngine.prototype.toFileTargetBytes;
    ImageEngine.prototype.toFileTargetBytes = async function incorrectQuality(...args) {
      return { ...await original.apply(this, args), quality };
    };
    try {
      await assertRejected(() => compileImage({ inputPath: INPUT, outputDir: path.join(parent, 'unsafe'),
        policy: { widths: [64], formats: ['jpeg'], placeholder: false,
          budgets: [{ width: 64, format: 'jpeg', maxBytes: 1_000_000, maxQuality: 60 }] } }), error => {
        assert.equal(error.phase, 'verification'); assert.equal(error.errorCode, 'E900');
      });
      assert.deepEqual(await fsp.readdir(parent), [], 'an invalid selected quality must never be published');
    } finally { ImageEngine.prototype.toFileTargetBytes = original; }
  });

  await withTempParent(async (parent) => {
    const original = ImageEngine.prototype.toFileTargetBytes;
    ImageEngine.prototype.toFileTargetBytes = async function resourceRefusal() {
      const error = new Error('processing exceeded 5000ms timeout at encode stage');
      error.errorCode = 'E123'; error.category = 2; throw error;
    };
    try {
      await assertRejected(() => compileImage({ inputPath: INPUT, outputDir: path.join(parent, 'timeout'),
        policy: { widths: [64], formats: ['jpeg'], placeholder: false,
          budgets: [{ width: 64, format: 'jpeg', maxBytes: 1_000_000, maxQuality: 60 }] } }), error => {
        assert.equal(error.phase, 'processing'); assert.equal(error.errorCode, 'E123');
      });
      assert.deepEqual(await fsp.readdir(parent), [], 'resource refusal must remove unpublished staging');
    } finally { ImageEngine.prototype.toFileTargetBytes = original; }
  });

  await withTempParent(async (parent) => {
    const originalOpen = fsp.open;
    const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
    const outputPaths = new Set();
    const readsByPath = new Map();
    const sizesByPath = new Map();
    fsp.open = async function countedOpen(filePath, ...args) {
      const handle = await originalOpen.call(this, filePath, ...args);
      if (path.basename(filePath) !== 'source.bin' && !outputPaths.has(filePath)) return handle;
      sizesByPath.set(filePath, (await handle.stat()).size);
      const read = handle.read.bind(handle);
      handle.read = async function countedRead(...readArgs) {
        const reads = readsByPath.get(filePath) || [];
        reads.push(readArgs[2]);
        readsByPath.set(filePath, reads);
        return read(...readArgs);
      };
      return handle;
    };
    ImageEngine.prototype.toFileWithMetrics = async function trackedOutput(...args) {
      outputPaths.add(args[0]);
      return originalToFileWithMetrics.apply(this, args);
    };
    try {
      await compileImage({
        inputPath: INPUT,
        outputDir: path.join(parent, 'jpeg-buffer-output'),
        policy: { widths: [320], formats: ['jpeg'], placeholder: false },
      });
    } finally {
      fsp.open = originalOpen;
      ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
    }
    assert.equal(readsByPath.size, 2, 'JPEG preflight and output verification must use the bounded reader');
    for (const [filePath, reads] of readsByPath) {
      const size = sizesByPath.get(filePath);
      assert.ok(reads.length > 0);
      assert.ok(reads.every((length) => length > 1 && length <= 64 * 1024));
      assert.ok(reads.length <= Math.ceil(size / (64 * 1024)) * 2 + 1, `${filePath} should be read by bounded chunks`);
    }
  });

  await withTempParent(async (parent) => {
    // This fixture has FF sequences crossing 17-byte boundaries; it exercises partial refills without a wall-time threshold.
    await withSourceReadBehavior(limitSourceReads({ maxBytes: 17 }), async () => {
      const manifest = await compileImage({
        inputPath: INPUT,
        outputDir: path.join(parent, 'jpeg-partial-read-output'),
        policy: { widths: [320], formats: ['jpeg'], placeholder: false },
      });
      assert.equal(manifest.artifacts[0].format, 'jpeg');
    });
  });

  await withTempParent(async (parent) => {
    const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
    let injected = false;
    ImageEngine.prototype.toFileWithMetrics = async function patchedJpegScanBoundaries(...args) {
      const result = await originalToFileWithMetrics.apply(this, args);
      if (!injected && args[1] === 'jpeg') {
        injected = true;
        const data = await fsp.readFile(args[0]);
        const eoi = data.lastIndexOf(Buffer.from([0xff, 0xd9]));
        assert.ok(eoi > 0);
        const prefixPaddingLength = (16 - (eoi % 17) + 17) % 17;
        const restart = Buffer.from([0xff, 0xd0]);
        const suffixPadding = Buffer.alloc(15);
        const restartOffset = eoi + prefixPaddingLength;
        const eoiOffset = restartOffset + restart.length + suffixPadding.length;
        assert.equal(restartOffset % 17, 16);
        assert.equal(eoiOffset % 17, 16);
        const mutated = Buffer.concat([
          data.subarray(0, eoi),
          Buffer.alloc(prefixPaddingLength),
          restart,
          suffixPadding,
          data.subarray(eoi),
        ]);
        await fsp.writeFile(args[0], mutated);
        return {
          ...result,
          bytesWritten: mutated.length,
          metrics: { ...result.metrics, bytesOut: mutated.length },
        };
      }
      return result;
    };
    try {
      const manifest = await withOutputReadBehavior(
        () => limitSourceReads({ maxBytes: 17 }),
        () => compileImage({
          inputPath: INPUT,
          outputDir: path.join(parent, 'jpeg-scan-boundary-output'),
          policy: { widths: [320], formats: ['jpeg'], placeholder: false },
        }),
      );
      assert.equal(manifest.artifacts[0].format, 'jpeg');
    } finally {
      ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
    }
  });

  await withTempParent(async (parent) => {
    const outputDir = path.join(parent, 'jpeg-eof-output');
    await assertRejected(
      () => withSourceReadBehavior(
        limitSourceReads({ maxBytes: 64 * 1024, eofAfterBytes: 32 * 1024 }),
        () => compileImage({
          inputPath: INPUT,
          outputDir,
          policy: { widths: [320], formats: ['jpeg'], placeholder: false },
        }),
      ),
      (error) => {
        assert.equal(error.name, 'ArtifactCompilationError');
        assert.equal(error.phase, 'preflight');
        assert.equal(error.errorCode, 'E130');
      },
    );
    assert.equal(await fsp.stat(outputDir).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const inputPath = path.join(parent, 'jpeg-invalid-length.jpg');
    const data = await fsp.readFile(INPUT);
    const eoi = data.lastIndexOf(Buffer.from([0xff, 0xd9]));
    assert.ok(eoi > 0);
    await fsp.writeFile(inputPath, Buffer.concat([
      data.subarray(0, eoi),
      Buffer.from([0xff, 0xe1, 0xff, 0xff]),
      data.subarray(eoi),
    ]));
    const outputDir = path.join(parent, 'jpeg-invalid-length-output');
    await assertRejected(
      () => compileImage({
        inputPath,
        outputDir,
        policy: { widths: [320], formats: ['jpeg'], placeholder: false },
      }),
      (error) => {
        assert.equal(error.name, 'ArtifactCompilationError');
        assert.equal(error.phase, 'preflight');
        assert.equal(error.errorCode, 'E130');
      },
    );
    assert.equal(await fsp.stat(outputDir).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const outputDir = path.join(parent, 'jpeg-abort-output');
    const controller = new AbortController();
    await assertRejected(
      () => withSourceReadBehavior(
        limitSourceReads({ maxBytes: 64 * 1024, controller, abortAfterReads: 1 }),
        () => compileImage({
          inputPath: INPUT,
          outputDir,
          policy: { widths: [320], formats: ['jpeg'], placeholder: false },
          signal: controller.signal,
        }),
      ),
      (error) => {
        assert.equal(error.name, 'AbortError');
        assert.equal(error.phase, 'preflight');
      },
    );
    assert.equal(await fsp.stat(outputDir).catch(() => null), null);
  });

  for (const failure of [
    {
      name: 'eof',
      setup() {
        return {
          readBehaviorFactory: () => limitSourceReads({ maxBytes: 17, eofAfterBytes: 17 }),
        };
      },
      check(error) {
        assert.equal(error.name, 'ArtifactCompilationError');
        assert.equal(error.phase, 'verification');
        assert.equal(error.errorCode, 'E900');
      },
    },
    {
      name: 'abort',
      setup() {
        const controller = new AbortController();
        return {
          signal: controller.signal,
          readBehaviorFactory: () => limitSourceReads({
            maxBytes: 64 * 1024,
            controller,
            abortAfterReads: 1,
          }),
        };
      },
      check(error) {
        assert.equal(error.name, 'AbortError');
        assert.equal(error.phase, 'verification');
      },
    },
  ]) {
    await withTempParent(async (parent) => {
      const outputDir = path.join(parent, `jpeg-verification-${failure.name}-output`);
      const { signal, readBehaviorFactory } = failure.setup();
      const originalMkdtemp = fsp.mkdtemp;
      const sourceSnapshots = [];
      fsp.mkdtemp = async function trackedMkdtemp(...args) {
        const directory = await originalMkdtemp.call(this, ...args);
        if (String(args[0]).endsWith('lazy-image-source-')) sourceSnapshots.push(directory);
        return directory;
      };
      try {
        await assertRejected(
          () => withOutputReadBehavior(
            readBehaviorFactory,
            () => compileImage({
              inputPath: INPUT,
              outputDir,
              policy: { widths: [320], formats: ['jpeg'], placeholder: false },
              ...(signal ? { signal } : {}),
            }),
          ),
          failure.check,
        );
      } finally {
        fsp.mkdtemp = originalMkdtemp;
      }
      assert.equal(await fsp.stat(outputDir).catch(() => null), null);
      assert.deepEqual(await fsp.readdir(parent), [], 'verification failure must remove staging');
      assert.equal(sourceSnapshots.length, 1);
      assert.equal(await fsp.stat(sourceSnapshots[0]).catch(() => null), null, 'verification failure must remove source snapshot');
    });
  }

  await withTempParent(async (parent) => {
    const outputDir = path.join(parent, 'already-there');
    await fsp.mkdir(outputDir);
    await assertRejected(
      () => compileImage({ inputPath: INPUT, outputDir, policy: { widths: [320], formats: ['webp'] } }),
      (error) => {
        assert.equal(error.name, 'ArtifactCompilationError');
        assert.equal(error.phase, 'commit');
        assert.equal(error.errorCode, 'E301');
      },
    );
    assert.deepEqual(await fsp.readdir(outputDir), []);
  });

  for (const fixture of [{ shared: false, split: false }, { shared: true, split: true }]) {
    await withTempParent(async (parent) => {
      const inputPath = path.join(parent, 'icc-input.jpg');
      await writeIccFixture(inputPath, fixture);
      const manifest = await compileImage({
        inputPath,
        outputDir: path.join(parent, 'icc-output'),
        policy: { widths: [320], formats: ['jpeg'], placeholder: false,
          budgets: [{ width: 320, format: 'jpeg', maxBytes: 1_000_000, maxQuality: 60 }] },
      });
      assert.equal(manifest.artifacts[0].iccOutcome, 'preserved');
      assert.equal(manifest.artifacts[0].quality, 60);
    });
  }

  await withTempParent(async (parent) => {
    await assertRejected(
      () => compileImage({
        inputPath: INPUT,
        outputDir: path.join(parent, 'invalid-policy'),
        policy: { unknown: true },
      }),
      (error) => {
        assert.equal(error.name, 'ArtifactCompilationError');
        assert.equal(error.phase, 'planning');
        assert.equal(error.errorCode, 'E400');
        assert.equal(error.category, 0);
      },
    );
  });

  // Keep this impossible-budget check below the cumulative firewall deadline;
  // timeout policy takes precedence when a full quality search exceeds it.
  for (const format of ['webp', 'jpeg']) await withTempParent(async (parent) => {
    const outputDir = path.join(parent, `budget-failure-${format}`);
    await assertRejected(
      () => compileImage({
        inputPath: INPUT,
        outputDir,
        policy: {
          widths: [64],
          formats: [format],
          budgets: [{ width: 64, format, maxBytes: 1 }],
          placeholder: false,
        },
      }),
      (error) => {
        assert.equal(error.name, 'ArtifactCompilationError');
        assert.equal(error.phase, 'processing');
        assert.equal(error.artifactId, `64/${format}`);
        assert.equal(error.errorCode, 'E300');
      },
    );
    assert.equal(await fsp.stat(outputDir).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const outputDir = path.join(parent, 'aborted');
    const controller = new AbortController();
    controller.abort();
    await assertRejected(
      () => compileImage({ inputPath: INPUT, outputDir, policy: { widths: [320], formats: ['webp'] }, signal: controller.signal }),
      (error) => {
        assert.equal(error.name, 'AbortError');
        assert.equal(error.phase, 'preflight');
      },
    );
    assert.equal(await fsp.stat(outputDir).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const outputDir = path.join(parent, 'abort-before-rename');
    const controller = new AbortController();
    const originalUnlink = fsp.unlink;
    fsp.unlink = async function abortAfterMarkerRemoval(filePath) {
      const result = await originalUnlink.call(this, filePath);
      if (path.basename(filePath) === '.lazy-image-staging') controller.abort();
      return result;
    };
    try {
      await assertRejected(
        () => compileImage({
          inputPath: INPUT,
          outputDir,
          policy: { widths: [16], formats: ['webp'], placeholder: false },
          signal: controller.signal,
        }),
        (error) => {
          assert.equal(error.name, 'AbortError');
          assert.equal(error.phase, 'commit');
        },
      );
    } finally {
      fsp.unlink = originalUnlink;
    }
    assert.equal(await fsp.stat(outputDir).catch(() => null), null);
  });

  for (const format of ['png', 'webp']) {
    await withTempParent(async (parent) => {
      const inputPath = path.join(parent, `unknown-orientation.${format}`);
      await writeUnknownOrientationFixture(format, inputPath);
      await assertRejected(
        () => compileImage({
          inputPath,
          outputDir: path.join(parent, 'orientation-output'),
          policy: { widths: [16], formats: ['webp'], placeholder: false },
        }),
        (error) => {
          assert.equal(error.name, 'ArtifactCompilationError');
          assert.equal(error.phase, 'preflight');
          assert.equal(error.errorCode, 'E130');
        },
      );
    });
  }

  await withTempParent(async (parent) => {
    const inputPath = path.join(parent, 'missing-orientation.jpg');
    await writeEmptyOrientationFixture(inputPath);
    const metadata = inspectFile(inputPath);
    assert.equal(metadata.orientation, undefined);
    assert.equal(metadata.orientationKnown, true);
    const manifest = await compileImage({
      inputPath,
      outputDir: path.join(parent, 'orientation-absent-output'),
      policy: { widths: [320], formats: ['webp'], placeholder: false },
    });
    assert.equal(manifest.source.orientation, null);
    assert.equal(manifest.artifacts[0].width, 320);
  });

  await withTempParent(async (parent) => {
    const inputPath = path.join(parent, 'post-scan-orientation.jpg');
    const outputDir = path.join(parent, 'post-scan-orientation-output');
    await writePostScanExifFixture(inputPath);
    assert.equal(inspectFile(inputPath).orientationKnown, false);
    await assertRejected(
      () => compileImage({
        inputPath,
        outputDir,
        policy: { widths: [320], formats: ['webp'], placeholder: false },
      }),
      (error) => {
        assert.equal(error.name, 'ArtifactCompilationError');
        assert.equal(error.phase, 'preflight');
        assert.equal(error.errorCode, 'E130');
      },
    );
    assert.equal(await fsp.stat(outputDir).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const inputPath = path.join(parent, 'late-malformed-exif.jpg');
    const outputDir = path.join(parent, 'late-malformed-exif-output');
    await writeLateExifFixture(inputPath);
    const metadata = inspectFile(inputPath);
    assert.equal(metadata.orientationKnown, true);
    assert.equal(metadata.orientation, 6);
    await assertRejected(
      () => compileImage({
        inputPath,
        outputDir,
        policy: { widths: [320], formats: ['webp'], placeholder: false },
      }),
      (error) => {
        assert.equal(error.name, 'ArtifactCompilationError');
        assert.equal(error.phase, 'preflight');
        assert.equal(error.errorCode, 'E130');
      },
    );
    assert.equal(await fsp.stat(outputDir).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const inputPath = path.join(parent, 'mutable-input.jpg');
    const original = await fsp.readFile(INPUT);
    const mutated = Buffer.from(original);
    mutated[mutated.length - 1] ^= 1;
    await fsp.writeFile(inputPath, original);
    const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
    let changed = false;
    ImageEngine.prototype.toFileWithMetrics = async function patchedToFileWithMetrics(...args) {
      const result = await originalToFileWithMetrics.apply(this, args);
      if (!changed) {
        changed = true;
        await fsp.writeFile(inputPath, mutated);
      }
      return result;
    };
    try {
      await assertRejected(
        () => compileImage({
          inputPath,
          outputDir: path.join(parent, 'mutable-output'),
          policy: { widths: [320, 640], formats: ['webp'], placeholder: false },
        }),
        (error) => {
          assert.equal(error.name, 'ArtifactCompilationError');
          assert.equal(error.errorCode, 'E101');
        },
      );
    } finally {
      ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
    }
    assert.equal(await fsp.stat(path.join(parent, 'mutable-output')).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
    let injected = false;
    ImageEngine.prototype.toFileWithMetrics = async function patchedAvifMetadata(...args) {
      const result = await originalToFileWithMetrics.apply(this, args);
      if (!injected && args[1] === 'avif') {
        injected = true;
        const uuid = Buffer.alloc(12);
        uuid.writeUInt32BE(uuid.length, 0);
        uuid.write('uuid', 4, 'ascii');
        await fsp.appendFile(args[0], uuid);
        return {
          ...result,
          bytesWritten: result.bytesWritten + uuid.length,
          metrics: { ...result.metrics, bytesOut: result.metrics.bytesOut + uuid.length },
        };
      }
      return result;
    };
    try {
      await assertRejected(
        () => compileImage({
          inputPath: INPUT,
          outputDir: path.join(parent, 'avif-metadata-output'),
          policy: { widths: [320], formats: ['avif'], placeholder: false },
        }),
        (error) => {
          assert.equal(error.name, 'ArtifactCompilationError');
          assert.equal(error.phase, 'verification');
          assert.equal(error.errorCode, 'E900');
        },
      );
    } finally {
      ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
    }
    assert.equal(await fsp.stat(path.join(parent, 'avif-metadata-output')).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
    let injected = false;
    ImageEngine.prototype.toFileWithMetrics = async function patchedAvifUnknownBox(...args) {
      const result = await originalToFileWithMetrics.apply(this, args);
      if (!injected && args[1] === 'avif') {
        injected = true;
        const junk = Buffer.alloc(12);
        junk.writeUInt32BE(junk.length, 0);
        junk.write('junk', 4, 'ascii');
        await fsp.appendFile(args[0], junk);
        return {
          ...result,
          bytesWritten: result.bytesWritten + junk.length,
          metrics: { ...result.metrics, bytesOut: result.metrics.bytesOut + junk.length },
        };
      }
      return result;
    };
    try {
      await assertRejected(
        () => compileImage({
          inputPath: INPUT,
          outputDir: path.join(parent, 'avif-unknown-box-output'),
          policy: { widths: [320], formats: ['avif'], placeholder: false },
        }),
        (error) => {
          assert.equal(error.name, 'ArtifactCompilationError');
          assert.equal(error.phase, 'verification');
          assert.equal(error.errorCode, 'E900');
        },
      );
    } finally {
      ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
    }
    assert.equal(await fsp.stat(path.join(parent, 'avif-unknown-box-output')).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
    let injected = false;
    ImageEngine.prototype.toFileWithMetrics = async function patchedJpegMetadataAfterScan(...args) {
      const result = await originalToFileWithMetrics.apply(this, args);
      if (!injected && args[1] === 'jpeg') {
        injected = true;
        const data = await fsp.readFile(args[0]);
        const eoi = data.lastIndexOf(Buffer.from([0xff, 0xd9]));
        assert.ok(eoi > 0);
        const exif = Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
        await fsp.writeFile(args[0], Buffer.concat([data.subarray(0, eoi), exif, data.subarray(eoi)]));
        return {
          ...result,
          bytesWritten: result.bytesWritten + exif.length,
          metrics: { ...result.metrics, bytesOut: result.metrics.bytesOut + exif.length },
        };
      }
      return result;
    };
    try {
      await assertRejected(
        () => compileImage({
          inputPath: INPUT,
          outputDir: path.join(parent, 'jpeg-post-scan-output'),
          policy: { widths: [320], formats: ['jpeg'], placeholder: false },
        }),
        (error) => {
          assert.equal(error.name, 'ArtifactCompilationError');
          assert.equal(error.phase, 'verification');
          assert.equal(error.errorCode, 'E900');
        },
      );
    } finally {
      ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
    }
    assert.equal(await fsp.stat(path.join(parent, 'jpeg-post-scan-output')).catch(() => null), null);
  });

  await withTempParent(async (parent) => {
    const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
    let injected = false;
    ImageEngine.prototype.toFileWithMetrics = async function patchedJpegTrailingData(...args) {
      const result = await originalToFileWithMetrics.apply(this, args);
      if (!injected && args[1] === 'jpeg') {
        injected = true;
        await fsp.appendFile(args[0], Buffer.from([0x00]));
        return {
          ...result,
          bytesWritten: result.bytesWritten + 1,
          metrics: { ...result.metrics, bytesOut: result.metrics.bytesOut + 1 },
        };
      }
      return result;
    };
    try {
      await assertRejected(
        () => compileImage({
          inputPath: INPUT,
          outputDir: path.join(parent, 'jpeg-trailing-output'),
          policy: { widths: [320], formats: ['jpeg'], placeholder: false },
        }),
        (error) => {
          assert.equal(error.name, 'ArtifactCompilationError');
          assert.equal(error.phase, 'verification');
          assert.equal(error.errorCode, 'E900');
        },
      );
    } finally {
      ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
    }
    assert.equal(await fsp.stat(path.join(parent, 'jpeg-trailing-output')).catch(() => null), null);
  });

  for (const format of ['jpeg', 'webp', 'avif']) {
    await withTempParent(async (parent) => {
      const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
      let injected = false;
      ImageEngine.prototype.toFileWithMetrics = async function patchedMalformedIcc(...args) {
        const result = await originalToFileWithMetrics.apply(this, args);
        if (!injected && args[1] === format) {
          injected = true;
          const data = await fsp.readFile(args[0]);
          let mutated;
          if (format === 'jpeg') {
            const eoi = data.lastIndexOf(Buffer.from([0xff, 0xd9]));
            const payload = Buffer.concat([Buffer.from('ICC_PROFILE\0', 'ascii'), Buffer.from([1, 1]), Buffer.from([0, 0, 0, 4])]);
            const segment = Buffer.concat([Buffer.from([0xff, 0xe2]), Buffer.alloc(2), payload]);
            segment.writeUInt16BE(segment.length - 2, 2);
            mutated = Buffer.concat([data.subarray(0, eoi), segment, data.subarray(eoi)]);
          } else if (format === 'webp') {
            const payload = Buffer.from([0, 1, 2, 3]);
            const chunk = Buffer.alloc(8 + payload.length + (payload.length % 2));
            chunk.write('ICCP', 0, 'ascii');
            chunk.writeUInt32LE(payload.length, 4);
            payload.copy(chunk, 8);
            const riff = Buffer.from(data);
            mutated = Buffer.concat([riff, chunk]);
            mutated.writeUInt32LE(mutated.length - 8, 4);
          } else {
            const avif = Buffer.from(data);
            const colr = avif.indexOf(Buffer.from('colr', 'ascii'));
            assert.ok(colr > 4);
            avif.write('prof', colr + 4, 'ascii');
            avif.fill(0, colr + 12, colr + 19);
            mutated = avif;
          }
          await fsp.writeFile(args[0], mutated);
          return {
            ...result,
            bytesWritten: mutated.length,
            metrics: { ...result.metrics, bytesOut: mutated.length },
          };
        }
        return result;
      };
      try {
        const inputPath = format === 'avif' ? path.join(parent, 'with-icc.jpg') : INPUT;
        if (format === 'avif') await writeIccFixture(inputPath, { shared: false, split: false });
        await assertRejected(
          () => compileImage({
            inputPath,
            outputDir: path.join(parent, `${format}-malformed-icc-output`),
            policy: { widths: [320], formats: [format], placeholder: false },
          }),
          (error) => {
            assert.equal(error.name, 'ArtifactCompilationError');
            assert.equal(error.phase, 'verification');
            assert.equal(error.errorCode, 'E900');
          },
        );
      } finally {
        ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
      }
      assert.equal(await fsp.stat(path.join(parent, `${format}-malformed-icc-output`)).catch(() => null), null);
    });
  }

  // Our encoder omits the default APP0. Inject the entire untrusted segment.
  function insertApp0(data, name, extra = '') {
    const payload = Buffer.concat([Buffer.from(name), Buffer.from('00010100000100010000', 'hex'), Buffer.from(extra)]);
    const header = Buffer.from([0xff, 0xe0, 0, payload.length + 2]);
    return Buffer.concat([data.subarray(0, 2), header, payload, data.subarray(2)]);
  }
  for (const mutation of [
    { format: 'jpeg', name: 'jfif-payload', needle: Buffer.from([0xff, 0xd8]),
      mutate: data => insertApp0(data, 'JFIF', 'PRIVATE') },
    { format: 'jpeg', name: 'jfxx-segment', needle: Buffer.from([0xff, 0xd8]),
      mutate: data => insertApp0(data, 'JFXX') },
    { format: 'avif', name: 'ftyp-minor', needle: Buffer.from('ftyp'), mutate(data, offset) {
      const mutated = Buffer.from(data);
      mutated[offset + 8] = 1;
      return mutated;
    } },
    { format: 'avif', name: 'ftyp-brand', needle: Buffer.from('ftyp'), mutate(data, offset) {
      const mutated = Buffer.from(data);
      mutated.write('evil', offset + 12, 'ascii');
      return mutated;
    } },
    { format: 'avif', name: 'hdlr-payload', needle: Buffer.from('libavif\0'), mutate(data, offset) {
      const mutated = Buffer.from(data);
      mutated[offset] = 'x'.charCodeAt(0);
      return mutated;
    } },
    { format: 'avif', name: 'infe-payload', needle: Buffer.from('Color\0'), mutate(data, offset) {
      const mutated = Buffer.from(data);
      mutated[offset] = 'S'.charCodeAt(0);
      return mutated;
    } },
  ]) {
    await withTempParent(async (parent) => {
      const originalToFileWithMetrics = ImageEngine.prototype.toFileWithMetrics;
      let injected = false;
      ImageEngine.prototype.toFileWithMetrics = async function patchedPrivatePayload(...args) {
        const result = await originalToFileWithMetrics.apply(this, args);
        if (!injected && args[1] === mutation.format) {
          injected = true;
          const data = await fsp.readFile(args[0]);
          const offset = data.indexOf(mutation.needle);
          assert.ok(offset >= 0, `${mutation.name} fixture should contain its canonical payload`);
          const mutated = mutation.mutate(data, offset);
          await fsp.writeFile(args[0], mutated);
          return {
            ...result,
            bytesWritten: mutated.length,
            metrics: { ...result.metrics, bytesOut: mutated.length },
          };
        }
        return result;
      };
      try {
        // A color profile forces the named, non-compact AVIF container.
        const inputPath = mutation.format === 'avif' ? path.join(parent, 'with-icc.jpg') : INPUT;
        if (mutation.format === 'avif') await writeIccFixture(inputPath, { shared: false, split: false });
        await assertRejected(
          () => compileImage({
            inputPath,
            outputDir: path.join(parent, `${mutation.name}-output`),
            policy: { widths: [320], formats: [mutation.format], placeholder: false },
          }),
          (error) => {
            assert.equal(error.name, 'ArtifactCompilationError');
            assert.equal(error.phase, 'verification');
            assert.equal(error.errorCode, 'E900');
          },
        );
      } finally {
        ImageEngine.prototype.toFileWithMetrics = originalToFileWithMetrics;
      }
      assert.equal(await fsp.stat(path.join(parent, `${mutation.name}-output`)).catch(() => null), null);
    });
  }
}

main().then(
  () => console.log('artifact compiler contract passed'),
  (error) => {
    console.error(error);
    process.exitCode = 1;
  },
);
