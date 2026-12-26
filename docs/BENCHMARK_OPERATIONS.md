# Benchmark Operations Guide

This document defines how benchmark regression monitoring is operated.

## Workflow

- Workflow file: `.github/workflows/benchmark-regression.yml`
- Triggers:
  - `workflow_dispatch` (manual)
  - `schedule` (weekly, Monday 03:00 UTC)
- Main execution command set:
  - `npm run test:bench:compare`
  - `npm run test:bench:extended`
- Main CI quality gate:
  - `.github/workflows/CI.yml` now runs `npm run test:bench:extended` as part of the `quality` job.
- Wasm upload-preflight evidence command:
  - `npm run test:bench:wasm`
- Optional JPEG backend bake-off command:
  - `npm run test:bench:jpegli`
- Optional AVIF backend bake-off command:
  - `npm run test:bench:avif-backends`

## Baseline Source

- Baseline file: `.github/benchmarks/baseline.json`
- Result comparison input: `artifacts/benchmark/sharp-comparison.json`
- Source-reference quality gate: `artifacts/benchmark/sharp-comparison-quality.json`
- Result summary outputs:
  - `artifacts/benchmark/regression-summary.md`
  - `artifacts/benchmark/regression-summary.json`
- Wasm upload report outputs:
  - `artifacts/benchmark/wasm-upload-summary.md`
  - `artifacts/benchmark/wasm-upload-summary.json`
- JPEG backend bake-off outputs:
  - `artifacts/benchmark/jpegli-bakeoff.md`
  - `artifacts/benchmark/jpegli-bakeoff.json`
- AVIF backend bake-off outputs:
  - `artifacts/benchmark/avif-backend-bakeoff.md`
  - `artifacts/benchmark/avif-backend-bakeoff.json`

The baseline file is the single source of truth for threshold comparison.

## Baseline update strategy

- Baseline updates are intentional/manual today and must be done in a dedicated PR so claim changes and numbers are reviewable.
- When a release, dependency bump, or optimizer-path change justifies new baseline numbers, follow this sequence:
  - Run `npm run test:bench:compare` in a clean environment.
  - Run `npm run test:bench:extended` to refresh the extended suite outputs.
  - Re-run `node scripts/bench/check-regression.js --baseline .github/benchmarks/baseline.json --current artifacts/benchmark/sharp-comparison.json --mode warn` to verify the new measurements.
  - Update `.github/benchmarks/baseline.json` only if changes are intentional and add a short rationale in the PR summary.
  - Update downstream benchmark artifacts/docs (`docs/TRUE_BENCHMARKS.md`, `docs/BENCHMARK_CLAIMS.md`) in the same PR before merging.

## Threshold Policy

- Speed regression threshold: `+15%` (default)
- Output-size regression threshold: `+5%` (default)
- You can override both thresholds on manual runs (`workflow_dispatch` inputs).

Regression means "current metric value is higher than baseline by more than threshold".

## Bounded matched diagnostic (#913)

The manual `matched_diagnostic: true` option in `benchmark-regression.yml` compares the patched
`a0db8d7f` reference and the selected workflow revision in one Linux job. It runs
`npm ci` and the canonical native build in separate checkouts/target directories,
then delegates to `npm run test:bench:paired -- --base <checkout> --candidate
<checkout> --output <new-directory>`. It does not update the historical baseline
or change the scheduled workflow's warning policy.

The wrapper applies the same canonical measurement runner to both checkouts and
records that overlay separately from each product revision. Five sequential AB/BA
pairs each run one first-use suite and three warm suites in a fresh process. The
first-use timers exclude module loading, fixture hashing, and reference creation;
they are not OS-cold or process-startup measurements. Warm timings use the three
suite median per process. Every suite, output hash/metadata/quality result, actual
loaded binding hash, toolchain/host context and pair ratio is retained.

JPEG, AVIF and complex-pipeline lazy-image timings use the existing +15% threshold.
An exploratory seeded paired-median bootstrap interval must lie entirely below
that boundary to pass. A straddling interval permits one additional five-pair
batch, up to ten pairs; unresolved uncertainty fails the diagnostic. Sharp and
WebP remain recorded controls. This small experiment is not a universal latency
guarantee, and a successful warn-mode historical comparison is a separate result.

For a six-platform comparison, dispatch `CI.yml` on the candidate branch with
`compare_main: true` and `dry_run: true`. Each runner builds main separately and
times it against the same candidate binding used for the quality checks and
tarballs. The paired command's `--extended` option specifies 20 pairs up front
and one additional 20 only for an inconclusive interval. The output checks,
threshold and failure rules stay the same. Before combining results, verify
both revisions in every `quality-*/paired/summary.json` against the intended
commits, since main can advance between checkouts.

## Failure Handling Policy

- Scheduled runs: `warn` mode (do not fail workflow on regression).
- Manual runs:
  - default is `warn`
  - can be switched to `fail` mode using `fail_on_regression=true`

## Artifacts and Review Flow

- Always upload `benchmark-regression` artifact from workflow run.
- Review `regression-summary.md` in workflow summary first.
- If regressions are expected (intentional change), update `.github/benchmarks/baseline.json` in a dedicated PR.

## Practical Notes

- `test:bench:extended` is now a required quality check in main CI (`quality` job), while full benchmark regression comparison remains in the scheduled workflow.
- Run manually before releases or after significant image pipeline/perf changes.
- Run the Wasm upload benchmark before making browser/Edge upload-preflight claims. See [WASM_BENCHMARKING.md](./WASM_BENCHMARKING.md).
- Run the JPEG backend bake-off before considering a mozjpeg-to-jpegli backend switch.
  The harness compares current lazy-image MozJPEG output against `cjpegli` on the same resized PNG intermediate and records exact package/crate versions, settings, command shape, output bytes, encode time, SSIM, PSNR, and matched-target distance tuning summaries.
- The JPEG bake-off requires `cjpegli` from jpegli. Set `JPEGLI_CJPEGLI=/path/to/cjpegli` or pass `-- --cjpegli /path/to/cjpegli` when the binary is not on `PATH`.
- Do not substitute JPEG XL's `cjxl` for `cjpegli`; `cjxl` produces JPEG XL output, while this bake-off is for JPEG-compatible jpegli output.
- If `cjpegli --version` does not report an exact tag or commit, set `JPEGLI_VERSION=<tag-or-commit>` or pass `-- --jpegli-version <tag-or-commit>` so the artifact remains reproducible.
- The JPEG bake-off sweeps `--distance-candidates` by default and reports both a matched-byte candidate (closest output size to MozJPEG) and a matched-quality candidate (closest SSIM to MozJPEG). Each case also includes its configured baseline distance if it is missing from the requested list. Override with `JPEGLI_DISTANCE_CANDIDATES=0.8,1,1.4,2.2,3.4,5.2,8` or `-- --distance-candidates ...` when tuning a narrower range. Use `--skip-distance-tuning` only for quick wiring smoke checks, not publishable jpegli evidence.
- Cross-platform impact for this harness is limited to benchmark operation: lazy-image runtime and package contents are unchanged, and `cjpegli` is an operator-provided CLI. Any future backend switch proposal must attach macOS, Linux, and Windows build/package-size impact because that would introduce a production build dependency instead of an optional benchmark tool.
- `JPEGLI_ALLOW_MISSING=1 npm run test:bench:jpegli` is only for smoke-checking script wiring in environments without jpegli. Do not use skip-mode output as benchmark evidence.
- Run the AVIF backend bake-off before changing the production libavif backend (currently encoder-only libaom).
  The harness compares the current lazy-image AVIF path against `avifenc --codec rav1e|aom|svt` on the same resized PNG intermediates and records exact package/crate/tool versions, quality, speed, jobs/thread count, YUV/range settings, output bytes, encode/total wall time, peak RSS when observable, SSIM, PSNR, alpha behavior, and ICC preservation.
- The AVIF bake-off requires libavif tools with all candidate encoder backends enabled. Set `AVIFENC=/path/to/avifenc` or pass `-- --avifenc /path/to/avifenc` when the binary is not on `PATH`.
- Homebrew's libavif bottle may not include every encoder backend needed for publishable evidence. Confirm `avifenc --version` lists `rav1e`, `aom`, and `svt`, or build libavif tools from source with all three system codecs enabled.
- `AVIF_BACKEND_ALLOW_MISSING=1 npm run test:bench:avif-backends` is only for smoke-checking script wiring in environments without `avifenc`. `--allow-missing-backends` is only for partial local experiments. Do not use skip-mode or partial-backend output as benchmark evidence.
- Cross-platform impact for this harness is limited to benchmark operation: lazy-image runtime and package contents are unchanged, and `avifenc` is an operator-provided CLI. Any future backend switch proposal must attach macOS, Linux, and Windows build/package-size impact because that would introduce a production build dependency instead of an optional benchmark tool.

## Release compiler and constrained-quality evidence (#769)

Run `npm run test:bench:release` after `npm run build`. It runs the existing
compiler and quality runners and validates their combined evidence. The scheduled
Benchmark Regression workflow runs this command and retains `artifacts/benchmark`
with `if: always()`. The outputs are `compile-image-corpus.json`,
`quality-matched.json`, `release-evidence.json`, and `release-evidence.md`.

The checksum-verified `test/benchmarks/corpus/release-manifest.json` contains 15
cases: two CC0 photographs (coffee and Chelsea, from scikit-image), two synthetic
UI workloads, two illustrations, two semi-transparent PNG/WebP boundaries, two
ICC/EXIF orientation/GPS cases, two oversized PNGs, and the three original
#827/#828/#829 regression fixtures. Source URLs, authors, license texts/checksums,
image checksums and policies are recorded. Synthetic inputs are labelled as such;
this small corpus does not represent every camera or Web workload. Regeneration
uses `node test/benchmarks/corpus/generate.js`; generated text rasterization may
vary with installed fonts, so verify and review resulting checksum changes.

Compiler evidence measures three fresh-process trials per input through resolved
publication, then checks published manifests, hashes and private metadata removal.
Normal-input acceptance and strict budgets must both reach 100%; the two hostile
inputs must fail with their specified phase/code and no published directory. The
width-limit case is rejected by planning's source-dimension guard; the pixel-limit
case is rejected by preflight. Expected rejection is never counted as acceptance.
Original transparent-AVIF regression pixels remain exact. New alpha-boundary cases
record the actual maximum alpha delta and require at most 8/255: the current AVIF
encoder uses lossy alpha quality, so these tests do not promise lossless alpha.

Quality evidence independently evaluates all 13 supported inputs as JPEG/WebP/AVIF
using a shared auto-oriented PNG reference, resized to at most 320px and composited
on white. It chooses the smallest candidate meeting a common sharp-anchored SSIM
floor and the highest SSIM within the anchor's strict byte cap. The release check
also requires a single output to meet both targets for every input and format.
It verifies the full quality grid and recomputes matches from the sharp anchors
(q80 for mozjpeg and WebP, q60 for AVIF). It also requires the output at that
exact quality to meet both limits. A different quality can satisfy the grid
search while failing this fixed-quality check. The quality report (schema 4)
records `fixedQualityMatched` per row and `fixedQualityMet` in each summary.
The release report (schema 3) records failures before the command exits with
an error. Every
candidate in the recorded grid is encoded three times in a process isolated per
input/format/engine. JSON retains candidate hashes, raw SSIM, PSNR, timing samples,
nearest-rank p50/p90/worst, RSS, unmet targets, and source/version information.
SSIM range validation allows 1e-12 floating-point roundoff without changing the
measurement or relaxing selection targets; exact PSNR uses the string `Infinity`.

RSS is a 10ms sampled process peak including reference preparation and quality
measurement, not exact encoder-only allocation. Three trials expose variation but
are insufficient for universal speed rankings. Quality comparison composites
alpha; compiler evidence separately checks alpha preservation. A finite grid does
not guarantee globally optimal output. Neither SSIM nor these limited workloads
prove human perceptual equivalence or a blanket advantage over sharp. Existing
README claim checks remain `npm run test:bench`; this suite does not rewrite the
historical benchmark baseline. Consult all per-case results, including unmet and
larger outputs, in the retained release-evidence report.
