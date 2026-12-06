# lazy-image verification feature map

This directory maps user-facing lazy-image features to their verification procedures. Read this index before verifying to understand scope and coverage.

## Baseline preconditions

- Working directory: Repository root (run `cd $(git rev-parse --show-toplevel)` to get there)
- Native addon built: `npm run build` completed successfully
- Node.js 22+ installed and on PATH
- Test fixtures available: `test/fixtures/test_100KB_1057x1057.jpg`, `test_100KB_1188x1188.png`, `test_3.2MB_5000x5000.jpg`
- Verification runs in isolated temp directories: `$VERIFY_DIR` (default: `/tmp/lazy-image-verify-<timestamp>/`)
- Verification scripts run from repository root with `cd $(git rev-parse --show-toplevel)` before execution

## Driving conventions

- **API verification:** Resolve addon from repo root using `createRequire` in ES modules: `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); const { ImageEngine } = require(\`\${repoRoot}/index\`);`
- **CLI verification:** Invoke from repo root: `node "$REPO_ROOT/bin/lazy-image.js"`
- **Isolation:** Each feature verification uses a fresh temp directory for outputs
- **Fixtures:** Use existing fixtures from `test/fixtures/`, never modify them
- **Evidence:** Capture to `/tmp/lazy-image-verify-<timestamp>/evidence/<feature>.txt`
- **Timing:** Record operation timing only for performance-critical claims
- **Errors:** Verify error codes, categories, and messages for failure paths

## Proof and reporting standards

- **Real execution:** Run actual Rust codecs, not mocked or stubbed operations
- **User paths:** Exercise the public API as documented in README and docs/API.md
- **Observable state:** Verify output files, buffers, dimensions, formats, and metadata
- **Side effects:** Check file writes, manifest generation, and cleanup behavior
- **Security defaults:** Confirm metadata stripping and resource limits without explicit opt-in
- **Report format:** Each feature reports `PASS`, `FAIL`, or `SKIP` with evidence path

## Feature entry contract

Each feature file uses this structure:

1. **H1 title:** Short feature name
2. **One paragraph:** User-visible behavior description
3. **Sub-features:** List of behavior IDs
4. **User entry points:** How users access this feature
5. **Verification procedure:** Exact commands and expected outcomes
6. **Gotchas:** Known traps that can invalidate verification

## Features

### Core functionality

- [Native build](./native-build.md) — Rust compilation, N-API binding generation, platform binaries
- [Basic operations](./basic-operations.md) — Resize, crop, rotate, flip, grayscale pipeline operations
- [Format conversion](./format-conversion.md) — JPEG, PNG, WebP, AVIF encoding and decoding
- [Inspection API](./inspection.md) — Header-only metadata extraction with `inspectFile()`

### CLI and compilation

- [CLI compilation](./cli-compile.md) — Command-line artifact generation with policies
- [Responsive images](./responsive-images.md) — Multi-width output, srcset, and placeholder generation

### Security and limits

- [Security defaults](./security-defaults.md) — Metadata stripping, public-upload policy, ICC validation
- [Resource limits](./resource-limits.md) — maxPixels enforcement, timeout handling, memory bounds

## Coverage summary

**What is verified:**
- Native addon builds and loads
- All documented API methods produce expected outputs
- CLI generates valid manifests and artifacts
- Security defaults strip EXIF/GPS/XMP by default
- Resource limits reject oversized images
- Multiple output formats encode correctly
- Responsive image sets match declared widths

**What is NOT verified by this skill:**
- Performance benchmarks (use `npm run test:bench` for codec comparisons)
- Fuzz testing (use `npm run test:fuzz` for fuzzing)
- Cross-platform native builds (use CI for multi-platform matrix)
- Memory leak detection (use `npm run test:stress:napi` for stress testing)
- Internal Rust implementation details (use `cargo test` for unit tests)

## Maintenance

When adding or changing features in lazy-image:

1. Update the relevant feature file with new entry points or changed behavior
2. Run verification for affected features and update expected outcomes
3. Add new feature files for capabilities not yet mapped
4. Keep the coverage summary accurate

Report verification results with evidence paths so changes can be audited.
