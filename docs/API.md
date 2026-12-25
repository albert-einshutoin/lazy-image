# API Reference

Full API reference for lazy-image. For a quick start, see [README.md](../README.md#quick-start).

This page documents the native Node.js package. The published browser/Edge Wasm
MVP is intentionally narrower and is documented separately in
[WASM_PACKAGE_API.md](./WASM_PACKAGE_API.md).

## Constructors

| Method | Description |
|--------|-------------|
| `ImageEngine.from(buffer)` | Create engine from a Buffer. The bytes cross the V8 boundary and are copied into Rust-owned memory; metadata extraction and full pixel decode are deferred. |
| `await ImageEngine.fromPathAsync(path)` | **Recommended for servers**: performs file open/read/mmap setup on an N-API worker so a ≤256 MB source read does not block the Node.js event loop. It uses the same SIGBUS-safe source policy and error codes as `fromPath()`. |
| `ImageEngine.fromPath(path)` | Synchronous compatibility API (bypasses V8 heap but not the event loop). Files ≤ 256 MB are synchronously read into Rust-owned memory on the calling thread; files > 256 MB use `mmap` with an advisory lock and retained fd. **Note**: On Windows, mapped files cannot be deleted while open. See [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#windows-file-locking) and [ZERO_COPY.md](./ZERO_COPY.md). |

See [LAZY_SEMANTICS.md](./LAZY_SEMANTICS.md) for the exact deferred vs eager contract.

```javascript
const engine = await ImageEngine.fromPathAsync('input.jpg');
const bytes = await engine.resize(800).toFile('output.jpg', 'jpeg', 80);
```

## Pipeline Operations (chainable)

| Method | Description |
|--------|-------------|
| `.resize(options)` / `.resize(width?, height?, fit?)` | Resize image (`fit`: `'inside'` default, `'cover'` to crop + fill, `'fill'` to ignore aspect ratio) |
| `.crop(x, y, width, height)` | Crop a region |
| `.rotate(degrees)` | Rotate (90, 180, 270) |
| `.flipH()` | Flip horizontally |
| `.flipV()` | Flip vertically |
| `.grayscale()` | Convert to grayscale |
| `.keepMetadata(options?)` | Preserve ICC and EXIF metadata. GPS stripped by default for privacy. XMP is not currently preserved. See [METADATA_SUPPORT.md](./METADATA_SUPPORT.md). |
| `.brightness(value)` | Adjust brightness (-100 to 100) |
| `.contrast(value)` | Adjust contrast (-100 to 100) |
| `.normalizePixelFormat()` | Normalize pixel format to RGB/RGBA without color space conversion. |
| `.sanitize({ policy? })` | Image Firewall: apply `strict`, `lenient`, or `public-upload`. The public-upload policy keeps strict resource limits, preserves only validated ICC up to 512 KiB, and always strips EXIF/GPS/XMP. See [METADATA_SUPPORT.md](./METADATA_SUPPORT.md). |
| `.limits({ maxPixels?, maxBytes?, timeoutMs? })` | Override firewall limits. |

In 2.0.0, the deprecated mutating `.preset(name)` method and its `PresetResult`
type are removed. Use a self-contained preset output call instead; it leaves
the engine's queued operations unchanged for later outputs:

```javascript
const { data } = await ImageEngine.fromPath('photo.jpg').encode({ preset: 'thumbnail' });
const buffer = await ImageEngine.fromPath('photo.jpg').toBufferWithPreset('thumbnail');
const bytes = await ImageEngine.fromPath('photo.jpg').toFileWithPreset('thumb.webp', 'thumbnail');
```

## Output

| Method | Description |
|--------|-------------|
| `.encode({ format?, quality?, fastMode?, preset?, metrics? })` | Unified encode-to-buffer API. Use `preset` for self-contained preset output; when `preset` is set it takes precedence over `format`, `quality`, and `fastMode`. Returns `{ data, metrics? }`. |
| `.encodeToFile(path, { format?, quality?, fastMode?, preset?, metrics? })` | Unified encode-to-file API. Same options as `.encode()`, returning `{ bytesWritten, metrics? }`. |
| `.toBuffer(format, quality?)` | Encode to Buffer. Format: `'jpeg'`, `'png'`, `'webp'`, `'avif'` (AVIF requires build feature `avif`). Default quality: JPEG=85, WebP=80, AVIF=60. |
| `.toBufferWithPreset(name)` | Self-contained preset buffer output without changing queued operations. |
| `.toBufferProfile(format, profile, quality?)` | Encode using high-level profile: `'size-first'`, `'balanced'`, `'speed-first'`. |
| `.toBufferWithMetrics(format, quality?)` | Encode with performance metrics. Returns `{ data: Buffer, metrics: ProcessingMetrics }`. |
| `.toBufferWithMetricsPreset(name)` | Self-contained preset buffer output with metrics. Returns `{ data: Buffer, metrics: ProcessingMetrics }`. |
| `.toBufferWithMetricsProfile(format, profile, quality?)` | Profile-based encode with metrics. |
| `.toFile(path, format, quality?)` | **Recommended**: Write directly to file (memory-efficient). Returns bytes written. |
| `.toFileWithPreset(path, name)` | Self-contained preset file output without changing queued operations. |
| `.toFileWithMetrics(path, format, quality?)` | File output with metrics. Returns `{ bytesWritten, metrics }`. |
| `.toBufferTargetBytes(format, options)` | Searches quality to stay under a byte budget. Returns `{ data, quality, bytesOut, budgetMet, targetBytes, metrics }`. |
| `.toFileTargetBytes(path, format, options)` | Native file variant of byte-budget encoding. Search candidates stay Rust-owned and the winner is atomically written without crossing V8 as a Buffer. Returns metadata only: `{ bytesWritten, quality, budgetMet, targetBytes, metrics }`. The current byte/count contract is `u32`; outputs above 4 GiB fail explicitly. |
| `.toFileProfile(path, format, profile, quality?)` | Profile-based file encode. |
| `.processBatch(inputs, outDir, { format, quality?, fastMode?, concurrency? })` | Process multiple images in parallel. Returns array of `BatchResult`. `concurrency`: workers (0 = CPU cores). |
| `.processBatchWithMetrics(inputs, outDir, { format, quality?, fastMode?, concurrency? })` | Batch processing with per-item metrics and a summary. |
| `processBatchChunked(inputs, outDir, { format, quality?, fastMode?, concurrency?, chunkSize?, onProgress?, signal? })` | Top-level batch helper that splits inputs into native `processBatch()` chunks. Reports progress after each chunk and checks `AbortSignal` before starting the next chunk. |
| `.clone()` | Clone the engine for multi-output (e.g. same pipeline to JPEG + WebP + AVIF). |

### Responsive output helpers

Use the responsive helpers when a caller needs a small set of variants without
writing its own `clone()` loop. The input engine is not consumed, and any
queued operations (for example `grayscale()` or `crop()`) are inherited by
every variant.

```javascript
const variants = await ImageEngine.fromPath('hero.jpg').toResponsiveSet({
  widths: [320, 768, 1280],
  format: 'webp',
  quality: 80,
});

const output = await ImageEngine.fromPath('hero.jpg').toFilesResponsive(
  'dist/hero-{width}.webp',
  { widths: [320, 768, 1280], format: 'webp' },
);
console.log(output.srcset);
```

`widths` must contain positive integers; duplicate values are removed while
preserving input order. `toFilesResponsive()` requires a `{width}` placeholder
and returns the generated paths plus a ready-to-use `srcset` string. When the
output pattern is an absolute filesystem path, pass a third `srcsetPattern`
argument (for example, `/images/hero-{width}.webp`) so private filesystem
paths are never exposed to browsers. Each
variant is decoded and encoded independently, so CPU and memory scale with the
number of requested widths. Widths larger than the source image are enlarged;
there is no `withoutEnlargement` option in this initial helper. For a
privacy-safe artifact set with deterministic library-owned names, use
`compileImage()` instead.

### Placeholder output

`toPlaceholder()` creates a small data URL for UI placeholders such as
Next.js `blurDataURL`. The long edge defaults to 16 pixels and must be between
4 and 64 pixels; the source aspect ratio is preserved.

```javascript
const { dataUrl, width, height, bytes } = await ImageEngine
  .fromPath('hero.jpg')
  .toPlaceholder({ format: 'webp', size: 16, quality: 20 });

// <Image src="/hero.jpg" placeholder="blur" blurDataURL={dataUrl} ... />
```

Supported formats are WebP, JPEG, and PNG. PNG is lossless, so `quality` is
ignored and is not passed to the native encoder. The source engine is not
consumed, and the returned `bytes` count is measured before base64 conversion.
For the privacy-safe placeholder inside a deterministic artifact set, use
`compileImage()` instead.

### Transactional public-upload compilation

`compileImage()` is the high-level native Node.js entrypoint for one untrusted
local image. It consumes the deterministic `compileArtifactPlan()` contract,
writes plan-owned artifacts and an optional 16px WebP placeholder into a
private sibling staging directory, verifies hashes/metadata, and publishes by
one directory rename. Existing output directories are rejected; failures and
abort signals trigger cleanup of the unpublished staging set.

```javascript
const { compileImage } = require('@alberteinshutoin/lazy-image');

const manifest = await compileImage({
  inputPath: '/srv/uploads/upload.bin',
  outputDir: '/srv/public/images/version-1',
  policy: { widths: [320, 640], formats: ['webp'], placeholder: true },
});
```

The input is content-sniffed (the filename is not trusted), artifact filenames
are library-owned, and full artifact bytes never cross into a V8 `Buffer`.
`manifest.json` is deterministic for the same source, policy, and compiler
identity. The output parent must be trusted and on the same filesystem as the
staging directory; portable Node.js has no cross-platform no-replace directory
rename primitive, so another process must not replace that parent concurrently.
Source-snapshot cleanup completes before publication. An additional cleanup
failure is attached to the API rejection as `error.cleanupError`. The CLI warns
without disclosing temporary paths. See
[adoption failure handling](./ADOPTION_GUIDE.md#start-with-a-public-artifact-set).

### Preview the outputs

`await planImage({ inputPath, policy, signal })` uses the compiler's source
snapshot, container validation, display orientation and policy normalization.
Omit `outputDir`. The result includes `source.displayWidth`, `policy.widths`,
`omittedWidths` (requests wider than the display width), `artifacts` and
`cacheKey`. The CLI equivalent is `lazy-image plan input.jpg --policy policy.json`.
Both refuse invalid budget targets and JPEG for alpha inputs. Planning cleans up
its private snapshot without encoding or creating an output directory. It cannot
predict byte feasibility, image quality or timeouts. Compilation always reads
and validates the current input again.

### Compiler policy

`policy` is a plain object. Unknown keys are rejected. This is narrower than
`ImageEngine` output options; PNG output and arbitrary fixed encoder quality are
not compiler policy fields. Budget entries can set the quality ceiling below.

| Field | Default | Contract |
|---|---|---|
| `preset` | `'publicUpload'` | Only supported preset |
| `widths` | `[320, 640, 1280]` | Up to 8 unique widths, integers 16–8192; normalized in ascending order |
| `formats` | `['webp']` | JPEG, WebP, AVIF; JPEG is rejected for alpha inputs |
| `placeholder` | `true` | Include a 16px-wide WebP placeholder using strip-all metadata |
| `budgets` | `[]` | Entries `{ width, format, maxBytes, minQuality?, maxQuality? }` for actual artifacts. Integer bounds are 1 byte through 32 MiB and `30 ≤ minQuality ≤ maxQuality ≤ 100` (defaults 30 and 100) |

Requested widths above the display width are omitted. If all are above it, the
source display width is used, provided it is at least 16px. A budget pointing at
a width removed by normalization is invalid. Inputs must be static JPEG/PNG/WebP
within 32 MiB, 40 million pixels and the dimension guard; malformed or unsupported
inputs fail rather than producing an assumed-safe artifact.

A requested byte budget must be met for publication. This differs from standalone
target-byte APIs that return `budgetMet` for the caller to check. Budget compliance
is not a perceptual-quality guarantee. The compiler uses JPEG 85, WebP 80 and AVIF
60 defaults for artifacts without budgets; see [adoption](./ADOPTION_GUIDE.md) for API/CLI usage.

For each budget, search qualities `minQuality` through `maxQuality` and return the highest
quality whose encoded bytes fit. Encoded size need not be monotonic. Qualities
outside that range are not candidates; no fitting candidate is a strict failure.
The manifest records the selected quality and normalized `policy.budgets`.
Default bounds are omitted so explicit defaults and omission keep the same
fingerprint and cache key. Non-default bounds affect both. The plan's `quality`
applies only to artifacts without a budget.

```js
const policy = {
  widths: [1600], formats: ['jpeg'], placeholder: false,
  budgets: [{ width: 1600, format: 'jpeg', maxBytes: 93782, maxQuality: 90 }],
};
```

The quality bounds constrain encoder settings. Visual quality requires
independent evaluation. Each output has a cooperative processing timeout.
Queueing, file operations, verification and the remaining outputs can extend
the total job time. CLI `--policy` JSON uses the same contract.

## Utilities

| Method | Description |
|--------|-------------|
| `inspect(buffer)` | Inspect JPEG/PNG/WebP header traits without decoding pixels |
| `inspectFileAsync(path)` | Inspect on the native worker pool without copying encoded bytes into the Node.js heap |
| `inspectFile(path)` | Synchronous file inspection for scripts |
| `.dimensions()` | Get `{ width, height }` (requires decode) |
| `.hasIccProfile()` | Returns ICC profile size in bytes, or null if none |
| `resolveEncodeProfile(format, profile, quality?)` | Resolve profile into concrete `{ format, quality, fastMode }` options. |
| `compilerIdentity()` | Return the stable native codec/build identity used by artifact fingerprints. |
| `createStreamingPipeline({ format, quality, ops, onMetrics? })` | Disk-backed bounded-memory pipeline. Not a true chunk-by-chunk transform stream. Optional `onMetrics` callback receives `ProcessingMetrics` after file output completes. |

### Upload preflight contract

`inspect()` and `inspectFile()` use format-specific JPEG, PNG, and WebP header
readers. They never decode pixel buffers. On every successful call:

- `hasAlpha` is authoritative: `false` means the supported container was
  confirmed opaque, not that an unknown state was coerced to false.
- `isAnimated` is authoritative: APNG and animated WebP return `true`; JPEG is
  always static.
- `orientation` is the EXIF Orientation value `1` through `8`, or `undefined`
  when the tag is absent, invalid, cannot be parsed, or is not found within the
  64 KiB preflight scan budget.
- `width` and `height` are the encoded dimensions. They are not swapped for
  Orientation values such as `6` or `8`.

Malformed supported headers reject with the typed decode error `E131`.
Unsupported containers reject with `E111`; callers must not invent safe trait
values after either failure. `inspectFile()` uses filesystem readers for header
and EXIF inspection, so encoded image bytes do not cross the V8 boundary as a
`Buffer`. Successful preflight proves these container traits, not that every
entropy-coded payload or animation frame will decode; upload pipelines must
still decode and re-encode before publishing an artifact.

---

## Chunked Batch Progress

Use `processBatchChunked()` when a large build-time batch needs chunk-level
progress or a safe stop point between native batch calls:

```javascript
const { processBatchChunked } = require('@alberteinshutoin/lazy-image');

const controller = new AbortController();
const results = await processBatchChunked(files, './optimized', {
  format: 'webp',
  quality: 80,
  concurrency: 4,
  chunkSize: 16,
  signal: controller.signal,
  onProgress: ({ completed, total, failed }) => {
    console.log(`${completed}/${total} complete (${failed} failed)`);
  },
});
```

`chunkSize` defaults to `16`. For long-running native batches, start with roughly
`concurrency * 2` to `concurrency * 4`; very small chunks add synchronization
overhead and can leave native workers idle.

`signal.aborted` is checked only before each chunk starts. Aborting does not
cancel work already running inside native `processBatch()`, and files written by
completed chunks remain on disk. If `onProgress` throws, lazy-image logs the
callback error and continues processing the next chunk.

---

## Quality Settings (v0.7.2+)

| Format | Default Quality | Recommended Range |
|--------|-----------------|-------------------|
| **JPEG** | 85 | 70-95 |
| **WebP** | 80 | 70-90 |
| **AVIF** | 60 | 50-80 |

See [QUALITY_EFFORT_SPEED_MAPPING.md](./QUALITY_EFFORT_SPEED_MAPPING.md) for encoder parameter mapping; equal numeric quality is not perceptual equivalence.

---

## Return Types

```typescript
interface ImageMetadata {
  width: number;
  height: number;
  format?: InputFormat;
  hasAlpha: boolean;
  isAnimated: boolean;
  orientation?: number;
}

interface Dimensions {
  width: number;
  height: number;
}

interface ResizeOptions {
  width?: number;
  height?: number;
  fit?: 'inside' | 'cover' | 'fill';
}

type CaseInsensitive<T extends string> = T | Uppercase<T> | Capitalize<T>;
type OutputFormat = CaseInsensitive<'jpeg' | 'jpg' | 'png' | 'webp' | 'avif'>;
type PresetName = CaseInsensitive<'thumbnail' | 'avatar' | 'hero' | 'social'>;

interface EncodeOptionsInput {
  format?: OutputFormat;
  quality?: number;
  fastMode?: boolean;
  preset?: PresetName;
  metrics?: boolean;
}

interface EncodeResult {
  data: Buffer;
  metrics?: ProcessingMetrics;
}

interface FileEncodeResult {
  bytesWritten: number;
  metrics?: ProcessingMetrics;
}

interface ProcessingMetrics {
  version: string;
  decodeMs: number;
  opsMs: number;
  encodeMs: number;
  totalMs: number;
  peakRss: number;
  cpuTime: number;
  processingTime: number;
  bytesIn: number;
  bytesOut: number;
  compressionRatio: number;
  formatIn?: string | null;
  formatOut: string;
  iccPreserved: boolean;
  iccOutcome: 'absent' | 'preserved' | 'unsafe-stripped' | 'policy-stripped' | 'unsupported';
  metadataStripped: boolean;
  policyViolations: string[];
}

interface OutputWithMetrics {
  data: Buffer;
  metrics: ProcessingMetrics;
}

interface FileOutputWithMetrics {
  bytesWritten: number;
  metrics: ProcessingMetrics;
}

interface TargetBytesOptions {
  // Positive integer; current native contract is capped at u32::MAX (4,294,967,295).
  targetBytes?: number;
  maxBytes?: number;
  minQuality?: number;
  maxQuality?: number;
  fastMode?: boolean;
  qualityFloorPolicy?: 'best-effort' | 'strict';
  strict?: boolean;
}

interface BufferTargetBytesResult {
  data: Buffer;
  quality: number;
  bytesOut: number;
  budgetMet: boolean;
  targetBytes: number;
  metrics: ProcessingMetrics;
}

interface FileTargetBytesResult {
  bytesWritten: number;
  quality: number;
  budgetMet: boolean;
  targetBytes: number;
  metrics: ProcessingMetrics;
}

interface BatchResult {
  source: string;
  success: boolean;
  error?: string;
  outputPath?: string;
  errorCode?: string;
  errorCategory?: ErrorCategory;
  effectiveConcurrency?: number;
  autoConcurrency?: boolean;
}

interface BatchResultWithMetrics extends BatchResult {
  metrics?: ProcessingMetrics;
}

interface BatchMetricsSummary {
  totalItems: number;
  successfulItems: number;
  failedItems: number;
  effectiveConcurrency: number;
  autoConcurrency: boolean;
  totalBytesIn: number;
  totalBytesOut: number;
  totalDecodeMs: number;
  totalOpsMs: number;
  totalEncodeMs: number;
  totalCpuTime: number;
  totalWallMs: number;
}

interface BatchOutputWithMetrics {
  items: BatchResultWithMetrics[];
  summary: BatchMetricsSummary;
}
```

Metrics payloads are versioned. See [metrics-api.md](./metrics-api.md) and [metrics-schema.json](./metrics-schema.json).

Only the canonical fields above are part of the v1.x contract. Legacy metric
aliases removed before v1 are not returned.

---

## Quality Metrics (SSIM/PSNR)

Benchmark helpers can report SSIM/PSNR against sharp outputs for local comparison. These metrics are benchmark-only helpers; there is no public API for them yet, and public performance claims should cite the scenario-specific data in [TRUE_BENCHMARKS.md](./TRUE_BENCHMARKS.md).

---

## Error Handling

Errors use structured codes (E1xx–E9xx). All errors include `message`, and may include `errorCode` and `recoveryHint`.

| Category | Range | Description |
|----------|-------|-------------|
| **E1xx** | 100-199 | Input Errors |
| **E2xx** | 200-299 | Processing Errors |
| **E3xx** | 300-399 | Output Errors |
| **E4xx** | 400-499 | Configuration Errors |
| **E9xx** | 900-999 | Internal Errors |

**Full list**: [ERROR_CODES.md](./ERROR_CODES.md).

### Example (JavaScript/TypeScript)

```javascript
try {
  await ImageEngine.fromPath('input.jpg').resize(800).toBuffer('jpeg', 85);
} catch (error) {
  const errorCode = error.message.match(/\[E\d+\]/)?.[0];
  if (error.errorCode) { /* use error.errorCode, error.recoveryHint */ }
}
```

### Recoverable vs non-recoverable

- **Recoverable**: Invalid path, crop bounds, rotation angle, etc. — fix input and retry.
- **Non-recoverable**: Unsupported format, encode failure — do not retry with same input.

See [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#error-recovery) for common cases.
