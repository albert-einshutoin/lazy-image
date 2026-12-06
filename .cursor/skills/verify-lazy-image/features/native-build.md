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
- Rust 1.88+ installed: `cargo --version`
- Node.js 22+ installed: `node --version`
- Build toolchain available (gcc/clang on Linux/macOS, MSVC on Windows)

**Build the addon:**

```bash
cd /workspace
rm -rf index.js index.d.ts lazy-image.*.node
npm run build > /tmp/lazy-image-verify-$(date +%s)/evidence/native-build.log 2>&1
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
{
  echo "=== Build ==="
  cat evidence/native-build.log
  echo ""
  echo "=== Artifacts ==="
  ls -lh index.js index.d.ts lazy-image*.node 2>&1 || ls -lh lazy-image-*.node 2>&1
  echo ""
  echo "=== Load test ==="
  node -e "const api = require('./index'); console.log(Object.keys(api).join(', '))"
  echo ""
  echo "=== Simple operation ==="
  node -e "const { inspectFile } = require('./index'); console.log(inspectFile('test/fixtures/test_100KB_1057x1057.jpg'))"
} > /tmp/lazy-image-verify-$(date +%s)/evidence/native-build.txt 2>&1
```

## Gotchas

- **ABI mismatch:** Rebuilding after a Node.js version change requires a full rebuild. `npm run build` does not always detect ABI changes; use `rm -rf index.js index.d.ts lazy-image*.node` before rebuilding.
- **Missing toolchain:** On Linux, build failures often come from missing `build-essential`. On macOS, Xcode Command Line Tools are required. On Windows, Visual Studio Build Tools with C++ workload are required.
- **Git LFS:** Test fixtures may not be present if the repo was cloned without LFS. Run `git lfs pull` to fetch them.
- **Platform binaries:** The `.node` file naming varies by platform and NAPI-RS configuration. Some builds produce `lazy-image.linux-x64-gnu.node`, others `lazy-image-linux-x64-gnu.node`. Both are valid.
- **Incremental builds:** `npm run build` is incremental. If Rust code changes don't appear, run `cargo clean` first.
