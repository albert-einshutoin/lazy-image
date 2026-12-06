# Native build

Build the Rust native addon and verify it loads in Node.js. This is the foundation for all other verification: if the native addon doesn't build or load, nothing else works.

## Sub-features

- `build-compile` compiles the Rust crate and generates N-API bindings
- `build-artifacts` produces `index.js`, `index.d.ts`, and platform `.node` binaries
- `build-load` confirms the addon loads without ABI errors
- `build-exports` verifies the public API surface exports expected symbols

## User entry points

- Run `npm run build` from the repository root
- The build script (`scripts/build-native.cjs`) invokes `cargo build` and NAPI-RS tooling

## Verification procedure

**Preconditions:**

- Repository cloned and `npm install` completed
- Rust 1.88+ installed: `cargo --version` (if build fails with edition2024 errors, run `rustup update stable` to get current stable Rust with edition2024 support)
- NASM installed: `nasm --version` (required for AVIF/rav1e encoding)
- Node.js 22+ installed: `node --version`
- Build toolchain available (gcc/clang on Linux/macOS, MSVC on Windows)

**Build the addon:**

```bash
cd $(git rev-parse --show-toplevel)  # or your repo root
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
mkdir -p "$VERIFY_DIR/evidence"
rm -rf index.js index.d.ts lazy-image.*.node
npm run build > "$VERIFY_DIR/evidence/native-build.log" 2>&1
echo "Build exit code: $?"
```

Expected: exit code `0`, no fatal errors in log

**Check generated artifacts:**

```bash
ls -lh index.js index.d.ts
file lazy-image.*.node || file lazy-image-*.node || echo "No .node file found"
```

Expected:
- `index.js` exists, 10-50KB
- `index.d.ts` exists, 5-20KB
- At least one `.node` binary exists for the current platform (1-5MB)

**Verify addon loads:**

```bash
node -e "
const { ImageEngine, compileImage, inspectFile, ErrorCategory } = require('./index');
console.log('ImageEngine:', typeof ImageEngine);
console.log('compileImage:', typeof compileImage);
console.log('inspectFile:', typeof inspectFile);
console.log('ErrorCategory:', typeof ErrorCategory);
"
```

Expected output:
```
ImageEngine: function
compileImage: function
inspectFile: function
ErrorCategory: object
```

**Check a simple operation:**

```bash
node -e "
const { inspectFile } = require('./index');
const meta = inspectFile('test/fixtures/test_100KB_1057x1057.jpg');
console.log('Format:', meta.format);
console.log('Dimensions:', meta.width, 'x', meta.height);
"
```

Expected output:
```
Format: jpeg
Dimensions: 1057 x 1057
```

**Proof:**

Capture build log, artifact listing, load verification, and simple operation output to `evidence/native-build.txt`:

```bash
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
mkdir -p "$VERIFY_DIR/evidence"
{
  echo "=== Build ==="
  cat "$VERIFY_DIR/evidence/native-build.log"
  echo ""
  echo "=== Artifacts ==="
  ls -lh index.js index.d.ts lazy-image*.node 2>&1 || ls -lh lazy-image-*.node 2>&1
  echo ""
  echo "=== Load test ==="
  node -e "const api = require('./index'); console.log(Object.keys(api).join(', '))"
  echo ""
  echo "=== Simple operation ==="
  node -e "const { inspectFile } = require('./index'); console.log(inspectFile('test/fixtures/test_100KB_1057x1057.jpg'))"
} > "$VERIFY_DIR/evidence/native-build.txt" 2>&1
```

## Gotchas

- **Edition 2024 requirement:** Cargo.toml declares `rust-version = "1.88"`, but dependencies (specifically ravif 0.13.0) require Rust with edition2024 support. If build fails with "feature `edition2024` is required", run `rustup update stable` to get current stable Rust.
- **Missing NASM:** Build fails with "NASM build failed" if `nasm` is not installed. Install with `sudo apt install nasm` (Linux), `brew install nasm` (macOS), or download from https://nasm.us (Windows).
- **Post-build permissions:** NAPI-RS post-build may fail with `EACCES: permission denied, mkdtemp`. Workaround: manually copy the `.node` file from `target/` and generate the `.json` metadata (see main SKILL.md for the script).
- **ABI mismatch:** Rebuilding after a Node.js version change requires a full rebuild. `npm run build` does not always detect ABI changes; use `rm -rf index.js index.d.ts lazy-image*.node` before rebuilding.
- **Missing toolchain:** On Linux, build failures often come from missing `build-essential`. On macOS, Xcode Command Line Tools are required. On Windows, Visual Studio Build Tools with C++ workload are required.
- **Git LFS:** Test fixtures may not be present if the repo was cloned without LFS. Run `git lfs pull` to fetch them.
- **Platform binaries:** The `.node` file naming varies by platform and NAPI-RS configuration. Some builds produce `lazy-image.linux-x64-gnu.node`, others `lazy-image-linux-x64-gnu.node`. Both are valid.
- **Incremental builds:** `npm run build` is incremental. If Rust code changes don't appear, run `cargo clean` first.
