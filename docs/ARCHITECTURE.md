# Architecture & Technical Details

## Why Smaller Files?

1. **mozjpeg** — Normal mode uses optimized Huffman tables. Images up to 32×32 use a single sequential scan to reduce overhead. Larger images use progressive scans.
2. **libwebp** — Method 4 (balanced), single-pass encoding (v0.8.1+ optimized for speed)
3. **libavif** — A single still color payload can use a compact header when the AV1 stream already signals the same color information. Images with ICC profiles, separate alpha, transforms or light-level metadata retain the full header.
4. **Chroma subsampling** — Color JPEG uses 4:2:0. In normal mode, 8-bit grayscale input without an ICC profile uses one JPEG component. AVIF uses libaom with 4:4:4 at quality 100 or when both dimensions are at most 256 pixels, preserving detail at color boundaries. Larger lossy images use 4:2:0. RGB conversion can still introduce rounding.
5. **Adaptive preprocessing** — JPEG: compression optimization; WebP (v0.8.1+): speed optimization

### Still-image processing

When an inside resize reduces both dimensions by at least 4× and the next color operation is grayscale, the engine computes source luminance before resampling a single plane. Rotations, flips and zero brightness or contrast adjustments may intervene. This applies to opaque RGB8 and RGBA8 inputs and changes pixel values, particularly along saturated edges. If any pixel is translucent, the engine keeps alpha through the resize.

Native npm builds with the repository toolchain require CMake 3.19 or newer for deferred target configuration. The toolchain generates the AV1 partition search unit in the build directory from the pinned libaom source. For lossy 4:4:4 stills and speed 4 previews up to 512 pixels per side, it can end the search at a valid unsplit block when distortion is low. Review the source hash, search conditions and measured output when updating libaom. Direct Cargo builds and builds overriding the toolchain do not install this optimization.

## Memory Management (V8-heap bypass + Copy-on-Write)

lazy-image uses a **Copy-on-Write (CoW)** design and avoids the V8 (JS) heap on the input path:

1. **Deferred pixel decode** — constructors set up the source and extract lightweight metadata, but full decode waits until `toBuffer()`/`toFile()`.
2. **V8-heap bypass for file inputs** — `fromPath()` and `processBatch()` never copy the source file into the Node.js heap. Implementation is size-tiered to eliminate SIGBUS/SIGSEGV risk:
   - **Files ≤ 256 MB**: read once into a Rust-owned buffer (no mmap).
   - **Files > 256 MB**: opened via `mmap` with an advisory lock + fd retained for the engine lifetime.
   The size threshold (`MMAP_SIZE_THRESHOLD`) lives in [`src/engine/io/mod.rs`](../src/engine/io/mod.rs).
3. **Zero-copy conversions** — Format conversion without resize/crop reuses the decoded buffer (no extra pixel buffer).
4. **Clone** — `.clone()` is cheap and does not allocate until a destructive op runs.
5. **Verification** — See [ZERO_COPY.md](./ZERO_COPY.md). Run `node --expose-gc docs/scripts/measure-zero-copy.js` to check heap/RSS.
6. **mmap contract** — For the > 256 MB tier, do not modify or delete the source file while the engine is alive. On Windows, mapped files cannot be deleted until the engine is dropped. Files in the ≤ 256 MB tier are read once and the disk handle is closed, so concurrent mutation does not affect them.

See [LAZY_SEMANTICS.md](./LAZY_SEMANTICS.md) for the exact boundary between eager constructor work and deferred execution.

## Color Management

**AVIF**: ICC preserved in v0.9.0+ (libavif-sys). On older or alternate AVIF backend builds, ICC may be dropped — convert to sRGB before encoding if needed.

| Format | ICC |
|--------|-----|
| JPEG   | ✅ Extracted and embedded |
| PNG    | ✅ iCCP chunk |
| WebP   | ✅ ICCP chunk |
| AVIF   | ✅ v0.9.0+ libavif-sys; may be dropped on older/alternate backend builds |

## Platform Notes

### Windows file locking

On Windows, memory-mapped files **cannot be deleted** while mapped. Keep the `ImageEngine` in a block and delete the file only after the block ends, or use `ImageEngine.from(buffer)` (heap path) if you must delete immediately. See [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#windows-file-locking). Linux and macOS are not affected.

### Supported platforms

| Platform | Architecture | Status |
|----------|-------------|--------|
| macOS | x64, arm64 | ✅ |
| Windows | x64 | ✅ |
| Linux | x64 (glibc), arm64 (glibc), x64 (musl/Alpine) | ✅ |

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                      Node.js (JavaScript)                   │
├─────────────────────────────────────────────────────────────┤
│                     NAPI-RS Bridge                          │
├─────────────────────────────────────────────────────────────┤
│                         Rust Core                           │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────────┐  │
│  │ mozjpeg  │  │ libwebp  │  │ libavif  │  │ fast_image  │  │
│  │ (JPEG)   │  │ (WebP)   │  │ (AVIF)   │  │ _resize     │  │
│  └──────────┘  └──────────┘  └──────────┘  └─────────────┘  │
│  ┌──────────┐  ┌──────────┐                                 │
│  │img-parts │  │  flate2  │  ← ICC profile handling         │
│  │ (ICC)    │  │ (zlib)   │                                 │
│  └──────────┘  └──────────┘                                 │
└─────────────────────────────────────────────────────────────┘
```

---

## Security

### Transactional public-upload compilation

The native-only `compileImage()` API keeps the public artifact set private
until every plan item, placeholder, hash, dimension, byte budget, and metadata
invariant has passed. It uses a random sibling staging directory, executes the
immutable `compileArtifactPlan()` sequentially through `ImageEngine.clone()`,
writes `manifest.json` last, then renames the directory into place. Existing
files, directories, and symlinks are never overwritten. Abort or any failure
before the rename removes the current staging directory; the returned manifest
is assembled before the rename so no filesystem work follows a successful
commit.

The output parent is an application-owned trust boundary. Node.js does not
offer a portable no-replace directory rename, so the application must prevent
another process from replacing that parent during compilation.

For vulnerability reporting and supported versions, see [SECURITY.md](../SECURITY.md).

### Rust memory safety

- No buffer overflows; no use-after-free; no data races (enforced by the type system).
- Image libraries in C/C++ have had many CVEs; Rust removes whole classes of bugs by design.

### Decompression bomb protection

- Always-on decode limits: 32,768 pixels per side and 100 MP total, even when
  Image Firewall sanitization is not enabled.
- Progressive decode aborts on invalid data.
- Allocation bounded by the Rust runtime.

### Metadata handling

Defaults are security-first and go beyond typical image libs:

- **Default**: All metadata (EXIF/XMP/ICC) stripped. Use `.keepMetadata({ icc: true, exif: true })` to preserve.
- **GPS**: Stripped by default for privacy; set `stripGps: false` to keep.
- **Orientation**: Auto-reset to 1 to avoid double-rotation.

```typescript
// Default: strip all
await ImageEngine.from(buffer).toBuffer('jpeg');

// Preserve ICC + EXIF, strip GPS
await ImageEngine.from(buffer)
  .keepMetadata({ icc: true, exif: true })
  .toBuffer('jpeg');
```

### Image Firewall mode (strict / lenient)

Input sanitization for untrusted images (decompression bombs, slowloris-style inputs, oversized metadata). Use `.sanitize({ policy: 'strict' | 'lenient' })`.

| Limit       | Strict   | Lenient  | No firewall   |
|------------|----------|----------|----------------|
| Max pixels | 40 MP    | 75 MP    | 100 MP         |
| Max bytes  | 32 MB    | 48 MB    | Unlimited      |
| Timeout¹   | 5 s      | 30 s     | Unlimited      |
| ICC        | Blocked  | 512 KB   | Allowed        |

¹ **Best-effort, inter-stage.** Timeout is checked between decode → process → encode stages, not during them. A single slow codec call (e.g. large AVIF encode) can exceed the limit. For hard wall-clock guarantees wrap the call in an external watchdog (`setTimeout` / `AbortController`).

The no-firewall column removes the policy-specific input-byte and timeout
limits; it does not disable the always-on 100 MP total-pixel limit or the
32,768-pixel per-side decode limit. `.limits({ maxPixels: 0 })` disables only
the additional custom policy limit, not these global decode safety limits.

Override with `.limits({ maxPixels, maxBytes, timeoutMs })`. Violations throw with clear messages and recovery hints.

**When to use**: User avatars / social uploads → `strict`; admin or internal → `lenient` or none; slow AVIF → `lenient` + custom timeout.
