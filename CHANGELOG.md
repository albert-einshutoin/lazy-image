# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.0.1] - 2026-12-28

### Fixed
- Improve the balance of image quality and file size for JPEG, WebP and AVIF at the requested quality. Native AVIF encoding now uses libaom and preserves saturated colors in small illustrations. Encoded bytes can differ from 2.0.0 (#953, #954).
- Validate compact AVIF output, including alpha and color information, before the compiler accepts it (#953).
- Reduce native package sizes on all six platforms, especially Windows, by removing redundant encoder data and unused resize kernels. Release packaging now checks each archive against its published 2.0.0 size (#955).

## [2.0.0]

### Added
- Preview actual output widths, skipped sizes and budget targets with `planImage()` or `lazy-image plan` before encoding.
- Set an optional per-output `minQuality` (default 30) alongside `maxQuality`. Read the normalized bounds from `manifest.policy.budgets`.
- Inspect files on the worker pool with `inspectFileAsync()`. Compilation now uses asynchronous file inspection and shares the input with placeholder generation.

### Fixed
- Explain invalid budget targets and transparency conflicts in CLI diagnostics. Report secondary cleanup failures during preparation and after processing.
- Use a runnable, tested responsive-image example in both READMEs and explicitly select the maintained npm major.

### Changed (BREAKING)
- Move WebP Wasm assets from the removed `@jsquash/webp` dependency into `@alberteinshutoin/lazy-image-wasm/vendor/webp`. Browser/Worker deployments must update their asset-copy source and replace decoder, baseline encoder, and SIMD encoder together. See the [migration and release notes](docs/history/V2.0.0_RELEASE_NOTES.md). Supported Node versions and compiler policy are unchanged.

### Removed
- Remove deprecated `ImageEngine.preset()` and its now-unused `PresetResult` type (#680). Use `encode({ preset: name })`, `toBufferWithPreset(name)`, or `toFileWithPreset(path, name)`; these output calls leave the caller's pipeline unchanged. `toBufferWithMetricsPreset` and the other non-destructive output APIs remain supported.
- Remove the deprecated TypeScript export `EncodeOptions` (#680). Import `EncodeOptionsInput` for the existing `encode()` / `encodeToFile()` input contract. The internal Rust/N-API input converter remains; it is not a public TypeScript type. Metrics schema stays at 1.1.0.

### Security
- Publish verified tarballs through GitHub Actions OIDC on new matching release tag pushes. Manual runs never publish.
- Reject stale or unverifiable native package versions before addon evaluation. Local/override binaries require the version and SHA-256 sidecar produced by the successful native build; native initialization errors never fall through to an older binary.
- Bound Wasm input admission to 32 MiB / 40 MP by default and inspect JPEG/PNG/static WebP dimensions before decode. Decoded/output dimensions are checked too. The 5-second default timeout is cooperative. The Edge example requires an application authorization decision and reads request streams with a byte cap.
- Include the project MIT license in all eight distributions and compiled-dependency notices in native packages, with source/license hashes checked during staging.
- Rebuild the browser/Edge WebP codecs with libwebp 1.6.0 to include the CVE-2023-4863 fix. The WebP Wasm assets now ship inside the Wasm package; update asset-copy commands accordingly.
- Backport the CVE-2025-48174 and CVE-2025-48175 fixes into the vendored libavif backend, preserving its existing ABI and encoder behavior.
- Update development-only sharp to 0.35.5 or newer for the librsvg CVE-2026-96889 fix. Reassess the compile-time paste advisory exception through 2027-01-20.
- Update the N-API Tokio lockfile dependency to 1.51.6 for the AsyncFd I/O-safety advisory RUSTSEC-2026-0386; no advisory exception is added.

## [1.5.0]

This MINOR release adds a native compiler policy option. Wasm is version-synchronized without new compiler functionality or codec changes. During preparation, a versioned checkout or candidate PASS does not establish publication; install 1.5.0 only after checking its registry availability.

Normal-JPEG output bytes, hashes, sizes, and processing cost can change because the requested quality is now applied correctly. Exact byte-budget search can cost more and return `E123` on tight budgets. Omitting `maxQuality` still means 100; the observed default-policy timeouts remain unresolved. The public-upload five-second limit is checked at processing boundaries, not by forcibly stopping a codec, and is not an SLA. Strict compiler failures do not publish unsuitable artifacts.

Use an explicit ceiling after checking representative inputs, for example with API `compileImage({ inputPath, outputDir, policy })` or the same JSON through `lazy-image compile input.jpg --out-dir out --policy policy.json`:

```json
{
  "widths": [1600],
  "formats": ["jpeg"],
  "placeholder": false,
  "budgets": [{ "width": 1600, "format": "jpeg", "maxBytes": 93782, "maxQuality": 90 }]
}
```

`maxQuality` accepts integers 30–100, defaults to 100, and retains a lower bound of 30. The compiler selects the highest byte-fitting quality in that range. A ceiling excludes higher-quality candidates even if they fit; it does not guarantee latency, perceptual quality, or acceptance of every input. The dated checkout evaluations below are not measurements of published npm 1.5.0. Read the [release notes](docs/history/V1.5.0_RELEASE_NOTES.md) before updating.

### Added
- Add opt-in `policy.budgets[].maxQuality` to `compileImage()` and CLI policy JSON. Omission and explicit 100 retain the existing canonical policy/fingerprint semantics; other ceilings are distinct (#889/#890).
- Add a manifest-to-static-HTML adoption example. Technical reproduction is covered; this is not evidence of real-user adoption or market fit (#881/#882).

### Changed
- Synchronize the main package, six native platform packages, and Wasm package to 1.5.0. Wasm runtime and codec dependencies are unchanged.
- Preserve native compiler quality/cost evaluations, unmet outcomes, and bounded upload/build guidance (#883/#884, #887/#888, #889/#890).
- Retain Wasm alongside native candidate tarballs with version/content hashes and publish that verified tarball; extend installed native API/CLI smoke to check maxQuality and invalid-policy non-publication (#891).

### Fixed
- Preserve the requested normal-JPEG quality/chroma/progression settings by applying them after mozjpeg defaults initialization (#885/#886). Correctly requested quality can produce larger files and take longer than the prior incorrectly lower-quality output.
- Select the highest byte-budget quality without assuming monotonic encoded sizes; preserve strict failure without publishing unsuitable artifacts. Retain the minimum-size candidate for standalone best-effort results and keep `budgetMet: false` explicit.
- Include all byte-budget probes in cumulative `totalMs`/CPU/peak-RSS metrics while retaining the selected candidate's encode/output information. The metrics shape/version is unchanged.

### Performance
- The low-level corrected search can attempt up to 100 encodes and retains cumulative resource limits; compiler budgets search 30..maxQuality. In the [2026-10-12 upload/build evaluation](docs/history/target-bytes-operational-20261012/EVALUATION.md), byte-feasible JPEG1600 and AVIF320 compiler budgets without an explicit ceiling timed out in all three API trials on one M4. The [maxQuality evaluation](docs/history/compiler-budget-max-quality-20261012/EVALUATION.md) accepted those selected conditions with explicit ceilings in three API and three CLI trials each. These bounded observations do not establish a general speedup, compression advantage, or time guarantee.

## [1.4.3] - 2026-10-09

Update with `npm install @alberteinshutoin/lazy-image@1.4.3 @alberteinshutoin/lazy-image-wasm@1.4.3`. The six native platform packages use the same version and are selected as optional dependencies of the main package.

### Changed
- Updated `libc` to 0.2.189 in the native and Fuzz lockfiles. The [saved compatibility evaluation](https://github.com/albert-einshutoin/lazy-image/blob/37777bbc0b4988e888390e72a9093f602b8908ea/docs/history/libc-0.2.189-evaluation/README.md) preserved platform lock/flock and resource-usage checks on the measured environments and did not reproduce a prior UB or crash. These checks do not claim a product bug fix or a general speedup.
- Added platform-layer regression coverage for exclusive-lock contention and finite Unix resource-usage metrics that exercise the libc-backed flock and getrusage paths used by the engine.
- Recorded the prior v1.4.2 publication verification separately from this release. Wasm implementation and codec dependencies are unchanged; its package version and `VERSION` are synchronized to 1.4.3.

`oxipng` remains 10.1.1 in native and Fuzz; #833 remains on hold. #777, #835, #739, and other unevaluated Dependabot updates are excluded and require separate evaluation. This patch contains a dependency and verification update without a public contract change under the [SemVer policy](https://github.com/albert-einshutoin/lazy-image/blob/37777bbc0b4988e888390e72a9093f602b8908ea/docs/SEMVER_POLICY.md).

## [1.4.2] - 2026-10-02

Update with `npm install @alberteinshutoin/lazy-image@1.4.2 @alberteinshutoin/lazy-image-wasm@1.4.2`. The six native platform packages use the same version and are selected as optional dependencies of the main package.

### Changed
- Updated `fast_image_resize` to 6.1.0 in the native and Fuzz lockfiles, with native `bytemuck` 1.25.2. Fuzz retains `bytemuck` 1.25.1 and the existing FIR feature selection. The [saved adoption comparison](https://github.com/albert-einshutoin/lazy-image/blob/873d46ec230c70abc699783d47fff1f21572905c/docs/history/fast-image-resize-6.1.0-evaluation/README.md) preserved output compatibility and found no repeatable major speed regression for the measured images on macOS arm64 and Linux x64 AVX2. These samples do not establish a general speedup.
- Updated development-only `@napi-rs/cli` to 3.9.0 and regenerated its native loader. Public APIs and default image-processing behavior remain unchanged.
- Updated CI maintenance pins for Codecov 7.0.0, checkout 7.0.1, setup-node 7.0.0, cache/cache-save 6.1.0; synchronized Fuzz pins, npm preparation, and Rust LCOV checks.
- Recorded the prior v1.4.1 publication verification separately from this release. Wasm implementation and codec dependencies are unchanged; its package version and `VERSION` are synchronized to 1.4.2.

`oxipng` remains 10.1.1 in native and Fuzz; #833 remains on hold. #790, #777, #835, and #739 are excluded and require separate evaluation. This patch contains dependency/tooling/documentation updates without a public contract change under the [SemVer policy](https://github.com/albert-einshutoin/lazy-image/blob/873d46ec230c70abc699783d47fff1f21572905c/docs/SEMVER_POLICY.md).

## [1.4.1] - 2026-09-26

Update with `npm install @alberteinshutoin/lazy-image@1.4.1 @alberteinshutoin/lazy-image-wasm@1.4.1`. The six native platform packages are selected as optional dependencies of the main package.

The release verifies native candidates on six platforms with Node.js 22 and 24, including ordinary release-binding Worker load/exit and `ImageEngine` method chaining in full CI. The post-publication checks cover normal npm installs on those 12 runtimes and a Chrome Worker default-load check for Wasm. The v1.4.1 verification record identifies actual results and limits.

### Changed
- Updated the native binding runtime and generation dependencies to `napi` 3.12.2 and `napi-derive` 3.6.3, including backend 6.1.2 and `convert_case` 0.11.0. These incorporate upstream fixes; no prior-version crash was reproduced in lazy-image.
- Updated development-only `sharp` to 0.35.4 and `js-yaml` to 4.3.2. The sharp comparison evidence is recorded separately from release validation; no prior-version vulnerability was reproduced in lazy-image.

### Fixed
- Repaired the Windows CI check for saved Wasm Markdown line endings.

## [1.4.0] - 2026-09-25

Upgrade both packages with `npm install @alberteinshutoin/lazy-image@1.4.0 @alberteinshutoin/lazy-image-wasm@1.4.0` to receive the updated Worker diagnostics. The native platform packages use the same version.

### Added
- Wasm resize codec failures now have `E503` (`CodecError`,
  `recoverable: false`). This adds a structured code where the underlying
  resize exception was previously returned without one.

### Fixed
- Decode `E131` and encode `E300` retain their existing `code`, `category`,
  and `recoverable` values while guiding callers to distinguish Wasm delivery
  from image or codec processing failures. Check the selected `.wasm` beside
  `worker.js`, then its request URL, HTTP status, and response in DevTools
  Network. The API does not observe or report the codec fetch URL/status itself.
- Explicit `wasmModules` compilation and initialization failures now return
  the code and diagnostic for the affected decode, resize, or encode codec.
- The Worker now returns a cloneable diagnostic even when the original throw
  value has no usable message or cannot itself be cloned.

## [1.3.1] - 2026-09-24

### Fixed
- Corrected native package builds for macOS x64, Linux arm64 GNU, and Linux x64 musl. The v1.3.0 packages for these platforms contain an incompatible binary; affected users should update to 1.3.1.
- Release packaging now rejects binaries with the wrong CPU or Linux libc dependencies and requires API/CLI smoke tests of all six platform candidates on Node.js 22 and 24 before publishing those exact tarballs.

## [1.3.0] - 2026-09-11

### Added
- Added the `lazy-image compile` CLI for JSON policies, verified artifact sets,
  manifest JSON output, and cancellation through the existing compiler API.
- Added a small compiler regression corpus with license/checksum validation and
  machine-readable E2E, budget, and sampled memory evidence. Broad real-image
  evidence now includes licensed photos and labelled synthetic workload categories.
- Added source-reference SSIM-floor and strict-byte-cap comparisons against
  sharp for JPEG, WebP, and AVIF, with three isolated measurement trials,
  category coverage and scheduled JSON artifact retention. Results preserve unmet
  targets and do not establish broad perceptual-quality claims.

### Changed
- Aligned JPEG performance explanations with the canonical historical benchmark
  scenarios; these are not new measurements of the release candidate.

### Fixed
- Corrected ICC chunk placement and the ICC flag in transparent WebP outputs so
  standard decoders can read public-upload artifacts.
- Hardened `compileImage()` verification for transparent AVIF artifacts.
- Distinguished absent EXIF Orientation from unparseable or over-budget input
  during upload preflight while retaining fail-closed behavior.

### Performance
- Replaced byte-at-a-time JPEG container verification I/O with bounded-buffer
  reads while preserving complete scan validation and cleanup guarantees.

---

## [1.2.0] - 2026-09-05

### Added
- Added `toResponsiveSet()` and `toFilesResponsive()` for generating
  deduplicated responsive variants and ready-to-use `srcset` values.
- Added `toPlaceholder()` for WebP, JPEG, and PNG LQIP data URLs with bounded
  dimensions, aspect-ratio preservation, and encoded byte counts.
- Added TypeScript types, integration coverage, API examples, and README
  guidance for responsive output and UI placeholders.

### Fixed
- Extreme-aspect-ratio resize and extract operations now clamp a derived
  short edge to one pixel instead of failing with zero dimensions.

## [1.1.0] - 2026-09-02

### Added
- Deterministic `compileArtifactPlan()` policy compilation for responsive
  artifacts, byte budgets, placeholders, fingerprints, and cache keys.
- Transactional native `compileImage()` for deterministic public-upload
  artifacts, optional placeholder data URLs, verified hashes, and atomic
  directory publication. Existing output directories are never overwritten.

---

## [1.0.1] - 2026-08-27

### Changed
- Updated development-only `js-yaml` and `sharp` dependencies to versions
  without the advisories reported after v1.0.0.
- Simplified the README around installation, common tasks, supported platforms,
  and the canonical public APIs.

### Fixed
- Synchronized the v1.x documentation with the published Wasm MVP and removed
  stale references to planned or unavailable package entrypoints.
- Clarified that deprecated output conveniences remain available throughout
  v1.x, and removed stale documentation for metrics aliases removed before v1.

---

## [1.0.0] - 2026-08-22

### Added
- **Public upload firewall policy**: `sanitize({ policy: 'public-upload' })`
  combines the strict 32 MiB / 40 MP / 5-second limits with validated ICC
  preservation up to 512 KiB, while forcing EXIF/GPS/XMP removal regardless of
  `keepMetadata()` call order. Metrics now report `iccOutcome`.
- **Authoritative upload preflight traits**: `inspect()` and `inspectFile()` now
  report `hasAlpha`, `isAnimated`, and optional EXIF `orientation` for
  JPEG/PNG/WebP without decoding pixels. Unknown or malformed traits fail
  through the typed error contract instead of being treated as safe defaults.
- **Event-loop-safe file input**: `ImageEngine.fromPathAsync()` moves file open,
  read, and mmap setup off the Node.js main thread while preserving the same
  locking, memory limits, and typed errors as `fromPath()`.

### Changed
- **BREAKING (Node.js runtime)**: dropped EOL Node.js 18 and 20. The native and
  Wasm packages now require Node.js 22 or newer, with CI coverage on Node.js 22
  and 24. Upgrade your runtime to Node.js 22 or 24 before updating lazy-image.
- **BREAKING (Wasm error contract)**: aligned
  `@alberteinshutoin/lazy-image-wasm` with the native error taxonomy. Categories
  are now `UserError`, `CodecError`, `ResourceLimit`, and `InternalBug`.
  Remapped codes: `E101→E400`, `E102→E131`, `E103→E111`, `E104→E123`,
  `E105→E122`, fit-related `E202→E203/E204`, `E201→E502`, abort
  `E204→E500`, timeout `E205→E123`, `E301/E302→E400`, encode
  `E303→E300`, unavailable Blob `E303→E501`, and validation `E402→E400`.

### Fixed
- **Preset output isolation**: self-contained preset output methods no longer
  mutate the source pipeline or affect later outputs from the same engine.

### Performance
- **Native target-byte file output**: `toFileTargetBytes()` keeps the selected
  encoded candidate in Rust and writes it atomically without copying the full
  result through a V8 `Buffer`.

### Security
- Removed an unused vulnerable EXIF dependency and its affected transitive
  packages without changing the existing metadata implementation.

---

## [0.16.0] - 2026-06-06

### Added
- **Wasm upload-preflight workspace package**: added `@alberteinshutoin/lazy-image-wasm`
  with browser, Edge, shared policy, and worker entrypoints for upload-safe
  resizing, metadata stripping, target-byte search, and metrics.
- **Wasm strategy and benchmark docs**: added package API, strategy, and browser /
  Edge benchmark guidance so runtime claims stay evidence-backed.
- **Codec bake-off harnesses**: added reproducible JPEG jpegli and AVIF backend
  bake-off tooling, corpus manifests, package-impact reporting, and tracked
  benchmark evidence.
- **Reliability hardening coverage**: expanded malformed-input seed corpus,
  benchmark/fuzz alignment, and NAPI boundary stress coverage across clone,
  malformed corpus, and target-byte paths.

### Changed
- **Benchmark claims are narrower and evidence-backed**: README and benchmark docs
  now scope size claims to measured JPEG workloads and keep AVIF/WebP claims
  workload-specific.
- **Release publishing now includes the Wasm package**: tag releases publish
  platform packages, `@alberteinshutoin/lazy-image-wasm`, and then the main
  package.
- **Release policy is guarded**: `npm run release:check` rejects non-major
  releases that contain `BREAKING` or `Removed` changelog entries.

### Internal
- Rust engineering hardening: `Quality` newtype (1..=100 enforced at construction),
  `RotationAngle` enum, `MetadataPolicy` sum type (makes "keep GPS without EXIF"
  unrepresentable), `OutputFormat` parsing now returns the typed `LazyImageError`
  (correct error codes at the NAPI boundary), crate-wide
  `#![deny(unsafe_op_in_unsafe_fn)]` with documented SAFETY contracts, a shared
  work-steal batch helper, and assorted allocation/concurrency cleanups.

### Fixed
- Kept in-range PNG `quality` arguments accepted and ignored for 0.x compatibility
  while preserving `E400` validation for out-of-range quality values.

---

## [0.15.0] - 2026-05-28

### Added
- **Memory-pressure streaming tests**: Added comprehensive tests for streaming API under memory constraints (#480).

### Changed
- **Engine module refactoring**: Refactored `engine.rs` and `io.rs` into focused submodules for improved maintainability:
  - Modularized I/O layer: split `io.rs` into `source/`, `icc/`, and `exif/` submodules (#609)
  - Modularized API: split `engine/api.rs` into focused submodules (#610)
  - Modularized pipeline: split `engine/pipeline.rs` into focused submodules (#611)
  - Modularized memory: split `memory.rs` into submodules (#608)
  - Modularized tasks: split `tasks.rs` into submodules (#607)
- **Encode context**: Bundled encode parameters into `EncodeContext` and `BatchFileContext` for cleaner internal APIs (#606).
- **File I/O helpers**: Unified atomic file-write helpers for code deduplication (#605).
- **Public API visibility**: Restricted pub re-exports in `engine.rs` to public API surface only (#557).
- **Code optimization**: Added Send assertions, dropped dead code, and trimmed AVIF allocations (#564).
- **Resize calculations**: Deduplicated `calc_cover_resize_dimensions` logic (#559).
- **TypeScript types**: Cleaned up exported TypeScript types for clarity (#563).

### Fixed
- **Test re-exports**: Include fuzz-target helpers in test-only re-exports (#557).

---

## [0.14.0] - 2026-05-10

### Added
- **TypeScript guide**: added `docs/TYPESCRIPT.md` with CommonJS, ESM, and type-safety usage patterns.
- **Runnable JavaScript examples**: added example scripts and an examples README for common lazy-image workflows.
- **Project governance metadata**: added CODEOWNERS, funding metadata, editor configuration, Cargo package metadata, and a Contributor Covenant code of conduct.

### Changed
- **Engine internals**: split validation, metadata, resize, and task logic into smaller modules while preserving the public API.
- **Preset model**: replaced preset format strings with a typed `PresetFormat` enum and a data-driven preset table.
- **Metadata helpers**: deduplicated ICC and EXIF extraction/embedding paths behind shared traits.
- **Test organization**: moved large error and PNG helper coverage into focused test modules/utilities.
- **Documentation**: refreshed README architecture/MSRV details and removed stale ICC version wording.
- **CI**: added Rust dependency caching and pinned the fuzzing nightly toolchain.

### Fixed
- Removed a stale test import introduced during branch synchronization.
- Documented the current cargo audit exceptions so unresolved upstream advisories are explicit instead of hidden.

---

## [0.13.0] - 2026-04-02

### Added
- **Unified encode API**: `encode()` and `encodeToFile()` methods accepting an options object with `format`, `quality`, `fastMode`, `preset`, and `metrics` fields.
- **Target-bytes encoding**: `toBufferTargetBytesNative()` performs binary search over quality entirely in Rust, eliminating ~7 JS↔NAPI round-trips per call.
- **File output with metrics**: `toFileWithMetrics()` returns `{ bytesWritten, metrics }` alongside file writes.
- **ESM support**: `index.mjs` and `package.json` exports field for native ES module consumption.
- **EXIF preservation for PNG/WebP**: `keepMetadata({ exif: true })` now works for PNG and WebP outputs in addition to JPEG.
- **Batch concurrency info**: `BatchResult` now exposes `effectiveConcurrency` and `autoConcurrency`.
- **Test coverage**: format conversion matrix (JPEG/PNG/WebP → all output formats), `normalizePixelFormat()` tests, streaming API tests (multi-op, PNG/AVIF output, abort/destroy, empty input), NAPI-boundary leak stress tests, error code matrix tests.
- **Documentation**: adoption guide for serverless/upload pipelines/observability, benchmark claims cross-reference with classification and update checklist.

### Changed
- **Lazy metadata extraction**: ICC profile and EXIF metadata extraction are now deferred until first use (true lazy evaluation), reducing construction overhead.
- **MetadataPolicy struct**: replaced boolean metadata flags with a structured `MetadataPolicy` for clearer intent.
- **JS helpers extraction**: postbuild-fixup helpers moved to `lib/helpers.js` for maintainability.
- **encodeWithinByteBudget**: binary search logic moved from JS to Rust for better performance (#489).
- npm package no longer includes `docs/` and `spec/` directories, reducing install size.
- All GitHub Actions pinned to commit SHAs for supply chain security.

### Fixed
- cgroup v2 path parser loop correction (#476).
- Base dimension/pixel limits now enforced at decode time, not only in `sanitize()` (#499).
- Oversized memory request handling improved in backpressure semaphore (#497).
- `TargetBytesOptions` and related types now properly exported (#482).
- `toFileWithMetrics` format type corrected.
- `prepublishOnly` script updated for current napi cli.

### Performance
- Lazy ICC/EXIF extraction reduces `from()`/`fromPath()` construction cost.
- Eliminated unnecessary `clone()` in `fast_resize` path.
- O(n) `optimize_ops` pass clarified and verified.

---

## [0.12.0] - 2026-03-14

### Changed
- Release preparation for v0.12.0:
  - npm package now includes public docs/spec/security materials referenced from README.
  - Added `npm pack` contract verification to catch missing README link targets before release.
  - Tightened public TypeScript API literals (`OutputFormat`, `PresetName`) and updated type tests to validate exported definitions.
  - Reduced default GitHub Actions token permissions to read-only outside the publish job.

---

## [0.11.0] - 2026-02-16

### Added
- Optional AVIF Cargo feature (`avif`) to support lean builds and environment-specific packaging.
- Benchmark suite expansion: AVIF comparison, memory tracking, cold-start benchmarks, and benchmark regression check tooling.
- ROI calculator documentation and interactive HTML artifact for cost/performance estimation.
- New fuzz targets for AVIF decode and EXIF parse paths.

### Changed
- CI baseline updates for benchmark regression workflow and dependency/tooling refresh (including `actions/setup-node@v6`).
- Security and robustness improvements in decode/firewall path (dimension/pixel checks and EXIF limit enforcement flow).
- Internal task pipeline refactor to remove redundant `EncodeTask` reconstruction in NAPI tasks.
- Documentation updates across architecture, zero-copy, benchmark guidance, and compatibility notes.

### Fixed
- Preserve `io::Error` context chain and kind when cloning `LazyImageError`.
- Prevent OOM-oriented decode paths by enforcing decode safety limits earlier.
- Ensure stress benchmark suite behaves correctly when AVIF feature is disabled.

### Removed
- Deprecated API surface removed (including legacy aliases and deprecated `ensureRgb` path) as part of API cleanup.

### Notes
- This release includes API-affecting changes. Consumers should validate TypeScript/runtime compatibility before upgrading in production.

---

## [0.10.2] - 2026-02-11

### Changed
- Release 0.10.2 (version bump / パッケージ更新).

---

## [0.10.1] - 2026-02-10

### Changed
- Release 0.10.1 (version bump).

---

## [0.10.0] - 2026-01-30

### Added
- EXIF metadata preservation with `keepMetadata({ exif: true })` (#207)
  - GPS coordinates stripped by default for privacy protection (`stripGps: true`)
  - EXIF Orientation auto-reset to 1 after auto-orient to prevent double-rotation
  - Zero-copy EXIF sanitization via direct TIFF byte manipulation
  - Currently supports JPEG output; PNG/WebP/AVIF planned for future releases
- Fused Extract operation (resize+crop) with zero-allocation pipeline path and memory model support (#240)
- Benchmarks for resize+crop vs sharp plus JS integration tests covering fusion path (#240)
- Docs: Documented deprecation plan for `ProcessingMetrics` legacy aliases (`decodeTime`, `processTime`, `encodeTime`, `memoryPeak`, `inputSize`, `outputSize`). Marked as `@deprecated` in `index.d.ts`; scheduled for removal in v2.0.0. Migrate to `decodeMs`, `opsMs`, `encodeMs`, `peakRss`, `bytesIn`, `bytesOut`.

### Performance
- Optimized codec backends (PNG decode via zune-png, WebP decode via libwebp)
  - Faster PNG/WebP decoding with SIMD/native codecs
  - Fallback to image crate for large PNGs (>16,384px) and animated WebP to preserve compatibility
  - Added safety checks to keep MAX_DIMENSION enforcement consistent

### Changed
- Memory semaphore switched to `parking_lot` mutex/condvar for reduced contention under load; added contention benchmark (#241)
- Added ColorState tracking for pipeline operations (color space / bit depth / transfer / ICC) to prepare for safer color-handling (#169)
- Docs: Clarified `createStreamingPipeline()` is disk-backed bounded-memory (not true chunk streaming); name retained for compatibility (#260)
- Documentation corrected: AVIF now preserves ICC profiles in v0.9.0+ via libavif-sys; pre-0.9.0 ravif-only builds still drop ICC (#256)
- API: `processBatch()` now uses an options object `{ format, quality?, fastMode?, concurrency? }`; legacy positional signature remains but is deprecated and scheduled for removal in v2.0.0 (wasm). Starting v0.9.1, new options will only be added to the options object (positional signature is frozen) (#258)
- Ops: Added operation contracts, validator, and `docs/OPERATIONS.md` documenting prerequisites/effects (#201)
- Docs: README positioning strengthened with security defaults, zero-copy definition, and measurable RSS/heap targets (#195)
- Docs: README fully English; added `README.ja.md` for Japanese summary (#255)
- Docs: SECURITY policy expanded with CVE/dependency update guidance (#197)
- Docs: Added `spec/` directory for resize/metadata/errors/limits/quality semantics (#193)
- API: Added `normalizePixelFormat()` and deprecated legacy `ensureRgb()` alias to clarify pixel-format-only normalization (no color space conversion) (#259)
- Docs: README Benchmark section replaced with Performance & Trade-offs (lazy-image vs sharp summary table, Which one to choose, Philosophy)

---

## [0.9.0] - 2026-01-21

### Added
- Streaming architecture for bounded-memory processing (#228, #239)
  - Added `createStreamingPipeline()` function for disk-backed streaming processing
  - Supports processing huge images without loading into memory
  - Ideal for serverless and memory-constrained environments
- EXIF auto-orientation enabled by default (#231)
  - Images are automatically rotated based on EXIF orientation tag
  - Use `autoOrient(false)` to opt-out
- Image Firewall for production-ready input sanitization (#213, #175)
  - Strict and lenient policies for protecting against decompression bombs
  - Configurable limits for pixels, bytes, and processing time
  - Automatic rejection of malicious images
- Quality metrics (SSIM/PSNR) for image quality assessment (#173, #235)
  - Added quality metrics calculation for benchmarking
  - SSIM ≥ 0.995 and PSNR ≥ 40 dB quality gates
- Metrics API v1.0.0 for production monitoring (#194, #234, #225, #182)
  - Unified metrics schema with versioning
  - Comprehensive performance tracking (decode, process, encode times)
  - Memory usage and compression ratio tracking
- Memory estimate model for intelligent resource management (#174, #233)
  - Predicts memory usage before processing
  - Helps prevent OOM in constrained environments
- Weighted semaphore for memory backpressure (#227, #232)
  - Prevents memory exhaustion during batch processing
  - Automatic concurrency adjustment based on available memory
- Golden test suite for regression testing (#230, #236)
  - Ensures consistent output quality across versions
  - Validates file size and visual quality
- Parallel resize with Rayon for improved performance (#222)
  - SIMD-accelerated parallel resizing
  - Better utilization of multi-core CPUs
- PNG compression with oxipng (#224, #148)
  - Improved PNG file size optimization
  - Better compression ratios for PNG outputs
- Quality/effort/speed mapping for optimal encoder settings (#223, #185)
  - Intelligent quality parameter mapping
  - Format-specific optimization strategies
- Unified format detection (#238)
  - Consistent format detection across all entry points
  - Improved reliability and performance
- Cgroup detection for container memory limits (#191, #237)
  - Automatic detection of container memory constraints
  - Better concurrency management in Docker/Kubernetes
- Fuzzing CI integration (#214, #179)
  - Automated fuzzing tests in CI pipeline
  - Improved security and stability
- Property-based testing with proptest (#219, #177)
  - Comprehensive test coverage
  - Better edge case detection

### Changed
- Project positioning and documentation updates (#221, #160)
  - Clarified positioning vs sharp
  - Updated compatibility matrix
- Improved error handling and error taxonomy (#171)
  - Structured error codes for better error handling
  - Clear error categories (UserError, CodecError, ResourceLimit, InternalBug)
- Specified previously unspecified behavior (#220, #178)
  - Documented edge cases and undefined behavior
  - Improved API consistency

### Fixed
- Changed EXIF parser dependency to `kamadak-exif` from crates.io to ensure build reproducibility (#231)
- Fixed PNG ICC profile tests (#218, #164)
- Fixed tests that were always passing (#217, #216)

---

## [0.8.7] - 2026-01-13

### Added
- Telemetry metrics for performance monitoring (#86)
- Added `toBufferWithMetrics()` method to return processing metrics
- Added preset convenience methods: `toBufferWithPreset()`, `toBufferWithMetricsPreset()`, `toFileWithPreset()`
  - Added `ProcessingMetrics` interface with decode time, process time, encode time, memory peak, CPU time, and compression ratio
  - Added `OutputWithMetrics` interface combining output data and metrics
- Smart concurrency with auto memory cap detection (#85)
  - Automatic detection of container memory limits (cgroup v1/v2 support)
  - Memory-aware concurrency adjustment for `processBatch()` to prevent OOM kills
  - Automatic thread pool sizing based on available memory in constrained environments

### Changed
- Performance optimizations (#156)
  - Optimized AVIF encoding speed preset
  - Added JPEG fast mode support
  - Improved jemalloc configuration with `disable_initial_exec_tls` flag

---

## [0.8.6] - 2026-01-13

### Changed
- Version bump to 0.8.6

---

## [0.8.5] - 2026-01-12

### Fixed
- Fixed CI compilation errors when building with `--no-default-features`
- Made imports conditional for NAPI-dependent types to support compilation without default features
- Fixed missing export of `run_stress_iteration` from engine module for stress testing

### Changed
- Updated conditional compilation attributes to properly handle `--no-default-features` builds
- Improved test module imports in `engine.rs` for better feature flag compatibility

---

## [0.8.4] - 2026-01-12

### Added
- Zero-copy memory mapping implementation (#128)
  - `fromPath()` now uses memory mapping (mmap) for zero-copy file access
  - `processBatch()` uses memory mapping for efficient batch processing
  - Bypasses Node.js heap entirely, ideal for processing large images in memory-constrained environments
  - Added `MmapFailed` error type for accurate error reporting

### Changed
- Improved zero-copy implementation: eliminated unnecessary buffer copies for memory-mapped sources
- Updated `BatchTask` to use memory mapping instead of `fs::read` for zero-copy access
- Enhanced documentation in README.md with detailed zero-copy memory mapping information
- Added Windows file locking notes in README.md (memory-mapped files cannot be deleted while mapped on Windows)

### Fixed
- Fixed issue where `Source::load()` was converting Mapped→Vec, defeating zero-copy purpose
- Removed dead code: `Source::Path` variant and `source_bytes` field

---

## [0.8.3] - 2026-01-12

### Documentation
- Updated README.md to document zero-copy memory mapping for `processBatch()`
  - Added clarification that `processBatch()` uses memory mapping (mmap) for zero-copy file access
  - Updated Memory Management section to explicitly mention both `fromPath()` and `processBatch()` use zero-copy memory mapping
  - This makes it clear that batch processing bypasses the Node.js heap entirely, ideal for memory-constrained environments

---

## [0.8.2] - 2026-01-08

### Changed
- Updated benchmark results in README.md with actual Docker environment data
  - AVIF: 6.3x faster than sharp (was 1.70x) for large files
  - JPEG: 20-25% smaller files (was 46%)
  - Added WebP benchmark results
  - Clarified resize method: 800×600 (fit inside) instead of 800px width
- Added reference to [lazy-image-test](https://github.com/albert-einshutoin/lazy-image-test) Docker repository for reproducible benchmarks

### Added
- Type-safe API definitions for API freeze preparation (#84)
  - `InputFormat`, `OutputFormat`, `PresetName` type definitions
  - Case-insensitive input support for better developer experience
- Cross-platform CI testing: Rust tests now run on both Ubuntu and macOS

### Fixed
- Fixed alignment error handling for fast_image_resize v5 (#109)
- Removed unnecessary `num_cpus` dependency, using standard library instead (#110)

### Improved
- CI: Rust tests now use matrix strategy (ubuntu-latest + macos-14) for better cross-platform coverage

---

## [0.8.1] - 2026-01-01

### Performance
- Optimized WebP encoding settings to match sharp performance
  - Changed method from 5-6 to 4 (balanced, sharp-equivalent)
  - Changed pass from 3-5 to 1 (single pass, ~3-5x faster)
  - Changed preprocessing from 1-3 to 0 (disabled, ~10-15% faster)
  - Expected ~4x speed improvement while maintaining quality parity with sharp

### Fixed
- Resolves issue #74: WebP encoding speed optimization

---

## [0.8.0] - 2025-12-28

### Changed
- Updated benchmark results with latest comparison against sharp v0.34.x
- README.md benchmark section now reflects current performance characteristics
- Improved benchmark test image (66MB PNG with complex patterns)

### Deprecated
- `toColorspace()` method: Strengthened deprecation warning. **Will be removed in v1.0**. This method only ensures RGB/RGBA format, not true color space conversion.

---

## [0.7.9] - 2025-12-09

### Changed
- Documentation and project improvements

## [0.7.8] - 2025-12-01

### Changed
- CI/CD improvements: skip napi prepublish auto-publish, use manual package generation

## [0.7.7] - 2025-12-01

### Changed
- CI/CD improvements for more reliable platform package publishing

## [0.7.6] - 2025-11-30

### Fixed
- Fixed napi prepublish: create skeleton package.json for each platform before running prepublish

## [0.7.5] - 2025-11-30

### Fixed
- Fixed platform-specific package publishing (robust CI/CD workflow)

## [0.7.4] - 2025-11-30

### Fixed
- Fixed platform-specific package publishing (CI/CD improvements)

## [0.7.3] - 2025-11-30

### Added
- Batch processing concurrency control (limit parallel workers)

### Changed
- `processBatch()` now accepts optional `concurrency` parameter

## [0.7.2] - 2025-11-30

### Added
- Format-specific default quality settings
  - JPEG: 85 (balanced quality/size)
  - WebP: 80 (optimal for WebP compression)
  - AVIF: 60 (high efficiency, lower value still looks great)

### Changed
- Quality parameter is now optional in `toBuffer()`, `toFile()`, `toBufferWithMetrics()`

## [0.7.1] - 2025-11-30

### Changed
- Platform-specific packages (reduced download from 42MB to ~6-9MB)
- Only download binary for current platform

## [0.7.0] - 2025-11-30

### Added
- Built-in presets: `thumbnail`, `avatar`, `hero`, `social`
- `preset()` method returns recommended output settings

## [0.6.0] - 2025-11-30

### Added
- Performance metrics with `toBufferWithMetrics()`
- Batch processing with `processBatch()`
- Color space API with `toColorspace()`
- Adaptive encoder settings based on quality level

## [0.5.0] - 2025-11-28

### Added
- Memory-efficient file I/O
  - `ImageEngine.fromPath()` - read directly from filesystem
  - `toFile()` - write directly to filesystem
  - `inspectFile()` - get metadata without loading into memory

### Changed
- Recommended API for server-side processing now uses file-based methods

## [0.4.0] - 2025-11-28

### Added
- ICC color profile preservation
- `hasIccProfile()` method to check for embedded profiles
- Automatic ICC extraction from JPEG, PNG, WebP inputs
- ICC embedding in JPEG, PNG, WebP outputs

### Notes
- AVIF format does not currently preserve ICC profiles (ravif limitation)

## [0.3.1] - 2025-11-28

### Added
- Fast metadata inspection with `inspect()` function
- Header-only parsing for instant dimension checks

## [0.3.0] - 2025-11-28

### Added
- AVIF format support via ravif encoder
- Next-gen image format for maximum compression

### Performance
- AVIF produces 30% smaller files than WebP
- lazy-image's AVIF is 46% smaller than sharp's AVIF

## [0.2.0] - 2025-11-28

### Added
- Cross-platform CI/CD pipeline
- Support for macOS (Intel + Apple Silicon), Windows, Linux (glibc + musl)

## [0.1.0] - 2025-11-28

### Added
- Initial release
- Core image processing engine with Rust + NAPI-RS
- JPEG encoding with mozjpeg (progressive, optimized Huffman tables)
- WebP encoding with libwebp
- PNG encoding
- Pipeline operations: resize, crop, rotate, flip, grayscale, brightness, contrast
- Fluent API with method chaining
- Lazy pipeline execution
- Async/Promise-based API

---

[Unreleased]: https://github.com/albert-einshutoin/lazy-image/compare/v1.4.3...HEAD
[1.5.0]: https://github.com/albert-einshutoin/lazy-image/compare/v1.4.3...release/1.5.0
[1.4.3]: https://github.com/albert-einshutoin/lazy-image/compare/v1.4.2...v1.4.3
[1.4.2]: https://github.com/albert-einshutoin/lazy-image/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/albert-einshutoin/lazy-image/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/albert-einshutoin/lazy-image/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/albert-einshutoin/lazy-image/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/albert-einshutoin/lazy-image/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/albert-einshutoin/lazy-image/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/albert-einshutoin/lazy-image/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/albert-einshutoin/lazy-image/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.16.0...v1.0.0
[0.16.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.10.2...v0.11.0
[0.10.2]: https://github.com/albert-einshutoin/lazy-image/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/albert-einshutoin/lazy-image/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.8.7...v0.9.0
[0.8.7]: https://github.com/albert-einshutoin/lazy-image/compare/v0.8.6...v0.8.7
[0.8.6]: https://github.com/albert-einshutoin/lazy-image/compare/v0.8.5...v0.8.6
[0.8.5]: https://github.com/albert-einshutoin/lazy-image/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/albert-einshutoin/lazy-image/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/albert-einshutoin/lazy-image/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/albert-einshutoin/lazy-image/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/albert-einshutoin/lazy-image/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.9...v0.8.0
[0.7.9]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.8...v0.7.9
[0.7.8]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.7...v0.7.8
[0.7.7]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.6...v0.7.7
[0.7.6]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.5...v0.7.6
[0.7.5]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.4...v0.7.5
[0.7.4]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/albert-einshutoin/lazy-image/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/albert-einshutoin/lazy-image/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/albert-einshutoin/lazy-image/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/albert-einshutoin/lazy-image/releases/tag/v0.1.0
