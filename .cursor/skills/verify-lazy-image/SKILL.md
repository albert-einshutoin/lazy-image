---
name: verify-lazy-image
description: Verify lazy-image's native build, Node.js API, CLI, security defaults, and resource limits by exercising real image operations through the public interface. Use when validating lazy-image changes or investigating behavior.
---

# Verify lazy-image

This skill verifies lazy-image end-to-end by building the native addon, exercising the public Node.js API and CLI, and checking that security defaults, resource limits, and output quality match the promises in the README. Use this skill when validating changes to lazy-image or when investigating user-reported behavior.

## Launch

lazy-image is a library, not a service, so there is no persistent process to keep alive. Verification drives the API and CLI directly in isolated Node.js processes.

**Prerequisites:**

- Node.js 22+ installed and on PATH
- Build toolchain: Rust 1.88+, cargo, and native build tools (gcc/clang on Linux/macOS, MSVC on Windows)
- Working directory: repository root (`/workspace` or the lazy-image checkout)

**Build the native addon:**

```bash
npm install
npm run build
```

The build script (`scripts/build-native.cjs`) compiles the Rust crate and generates the N-API bindings. Success means:
- Exit code 0
- Generated artifacts: `index.js`, `index.d.ts`, and platform-specific `.node` binaries in the workspace root or optional dependency packages

**Build verification:**

After `npm run build`, confirm the addon loads:

```bash
node -e "const { ImageEngine } = require('./index'); console.log('loaded:', typeof ImageEngine)"
```

Expected output: `loaded: function`

## Doctor

Run this read-only check before any verification run to confirm the environment is usable:

```bash
# 1. Check Node.js version (must be 22+)
node --version

# 2. Verify native addon loads without error
node -e "const { ImageEngine } = require('./index'); console.log('ImageEngine:', typeof ImageEngine)"

# 3. Check test fixtures exist
ls -la test/fixtures/test_100KB_1057x1057.jpg test/fixtures/test_100KB_1188x1188.png

# 4. Verify CLI is executable
node bin/lazy-image.js 2>&1 | head -1
```

Expected outcomes:
- Node.js version starts with `v22.` or higher
- `ImageEngine: function` printed
- Both fixture files exist
- CLI prints usage line without crashing

## Drive

lazy-image verification drives the **Node.js API** directly and the **CLI** through Node.js child processes. The harness is plain Node.js with `assert` and no additional test frameworks.

**Test fixtures:**

All verification uses existing fixtures from `test/fixtures/`:
- `test_100KB_1057x1057.jpg` — 100KB JPEG, 1057x1057
- `test_100KB_1188x1188.png` — 100KB PNG, 1188x1188
- `test_3.2MB_5000x5000.jpg` — 3.2MB JPEG, 5000x5000 (for resource limit checks)

**Harness structure:**

Each verification is a standalone Node.js script in `/tmp/lazy-image-verify-<timestamp>/`. Scripts import the workspace library directly:

```javascript
const { ImageEngine, compileImage, inspectFile } = require('/workspace/index');
```

**Execution pattern:**

```bash
# Create isolated temp directory
export VERIFY_DIR="/tmp/lazy-image-verify-$(date +%s)"
mkdir -p "$VERIFY_DIR"
cd "$VERIFY_DIR"

# Write verification script
cat > verify-feature.mjs << 'EOF'
import assert from 'node:assert/strict';
// ... test code
EOF

# Run with timeout
timeout 60s node verify-feature.mjs
echo "Exit: $?"
```

**CLI execution:**

```bash
# CLI tests run from workspace root with absolute paths
cd /workspace
timeout 30s node bin/lazy-image.js compile <input> --out-dir <new-dir> --policy <policy.json>
```

**Stable selectors:**

- **API methods:** `ImageEngine.from()`, `ImageEngine.fromPathAsync()`, `compileImage()`, `inspectFile()`
- **Pipeline methods:** `.resize()`, `.crop()`, `.rotate()`, `.flipH()`, `.flipV()`, `.grayscale()`, `.sanitize()`, `.limits()`
- **Output methods:** `.toBuffer()`, `.toFile()`, `.toFilesResponsive()`, `.toPlaceholder()`, `.encode()`
- **CLI command:** `compile <input> --out-dir <dir> --policy <json>`
- **Policy fields:** `widths`, `formats`, `placeholder`, `budgets`

**Error handling:**

Failed operations throw with:
- `error.errorCode` — stable error code (e.g., `E400`, `E413`, `E415`)
- `error.category` — `ErrorCategory.UserError`, `.CodecError`, `.ResourceLimit`, or `.InternalBug`
- `error.message` — human-readable description

## Evidence

Capture these artifacts for each verified feature:

**1. Operation proof:**
- Input parameters (file path, dimensions, format, quality)
- Output verification (file size, dimensions, format)
- Exit codes and error categories
- Timing if relevant to performance claims

**2. Security defaults:**
- Metadata presence check (EXIF should be stripped by default)
- Resource limit enforcement (maxPixels rejection)
- Policy adherence (public-upload sanitization)

**3. CLI output:**
- stdout (should contain only manifest JSON on success)
- stderr (diagnostics and errors)
- Exit code (0 = success, 1 = operation failure, 2 = usage/policy error)

**4. File structure:**
- For `compileImage()` and CLI `compile`: verify manifest.json and all artifact files exist
- Check that failed compilations do NOT publish partial output directories

**Artifact location:**

All verification artifacts go to `/tmp/lazy-image-verify-<timestamp>/evidence/`:

```
/tmp/lazy-image-verify-<timestamp>/
├── evidence/
│   ├── native-build.log
│   ├── basic-resize.txt
│   ├── format-conversion.txt
│   ├── cli-compile.txt
│   ├── security-defaults.txt
│   ├── resource-limits.txt
│   └── manifest-samples/
│       └── example-manifest.json
├── outputs/
│   └── (generated images for inspection)
└── scripts/
    └── (verification scripts)
```

**Proof standards:**

- **Exercise the real user path:** Use the public API and CLI as documented, not internal test helpers
- **Capture action and state:** Show both the operation and its result (e.g., resize parameters + inspected output dimensions)
- **Verify side effects:** Check files written, dimensions, formats, and metadata removal
- **No mocks:** All codec operations run against real Rust implementation
- **Isolated state:** Each verification uses a fresh temp directory; no shared state between runs

## Cleanup

After verification completes (success or failure), clean up temporary directories and processes:

```bash
# Remove temp directories (keep evidence)
rm -rf /tmp/lazy-image-verify-*/outputs
rm -rf /tmp/lazy-image-verify-*/scripts

# Evidence is retained at /tmp/lazy-image-verify-*/evidence/
```

**What cleanup does NOT remove:**

- Evidence artifacts under `evidence/`
- Build artifacts in the workspace (`.node` binaries, `index.js`, `index.d.ts`)
- Test fixtures in `test/fixtures/`

**Process cleanup:**

No persistent processes to kill. All Node.js invocations are short-lived and exit on their own.

## Helpers

This skill includes no helper scripts. All verification uses standard Node.js with the assert module and CLI invocations through bash.

## Feature map

The feature map lives in [`.cursor/skills/verify-lazy-image/features/`](./features/) and documents how to verify each user-facing capability. Read the feature map README before running verification to understand scope and coverage.

Top-level features:
- [Native build](./features/native-build.md) — Rust compilation and N-API binding generation
- [Basic operations](./features/basic-operations.md) — Resize, crop, rotate, flip, grayscale
- [Format conversion](./features/format-conversion.md) — JPEG, PNG, WebP, AVIF encoding/decoding
- [CLI compilation](./features/cli-compile.md) — Command-line artifact generation
- [Security defaults](./features/security-defaults.md) — Metadata stripping, public-upload policy
- [Resource limits](./features/resource-limits.md) — maxPixels enforcement, file size bounds
- [Responsive images](./features/responsive-images.md) — Multi-width output, placeholder generation
- [Inspection API](./features/inspection.md) — Header-only metadata extraction

## Verification workflow

1. **Build:** Run `npm run build` and verify the native addon loads
2. **Doctor:** Run the doctor checks to confirm environment readiness
3. **Pick features:** Choose features from the map to verify (or verify all)
4. **Drive:** Execute verification scripts for selected features
5. **Capture:** Collect evidence (logs, outputs, timings)
6. **Report:** Summarize pass/fail/skip for each feature with evidence paths

## Common issues

**Native build fails:**
- Check Rust version: `cargo --version` (need 1.88+)
- Check Node.js version: `node --version` (need 22+)
- On Linux: install `build-essential` or equivalent
- On macOS: install Xcode Command Line Tools
- On Windows: install Visual Studio Build Tools with C++ workload

**Addon fails to load:**
- Run `node -e "require('./index')"` to see the exact error
- Check for ABI mismatches (rebuild after Node.js version change)
- Verify platform-specific `.node` file exists

**Fixture files missing:**
- Clone with LFS: `git lfs pull`
- Or download fixtures manually from the repository

**Permission errors during cleanup:**
- On Windows, mapped files cannot be deleted while open
- Wait for Node.js processes to exit before cleanup
- Use `taskkill` or restart if processes are stuck
