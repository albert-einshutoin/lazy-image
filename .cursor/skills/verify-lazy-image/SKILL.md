---
name: verify-lazy-image
description: Verify lazy-image's native build, Node.js API, CLI, security defaults, and resource limits by exercising real image operations through the public interface. Use when validating lazy-image changes or investigating behavior.
---

# Verify lazy-image

This skill builds the native addon and drives the public Node.js API and CLI against real fixtures. Each feature has one script under `scripts/` that prints PASS/FAIL/SKIP per check. The product is the source of truth: when a script and lazy-image disagree, investigate, and fix the script if the product behavior is intended.

## Launch

lazy-image is a library; there is no service to keep running.

**Prerequisites**

- **Node.js**: >= 22 for the published package (Node.js 22+); ^22.14.0 || >=23.5.0 for development
- **Rust**: >= 1.88
- Node.js on PATH within the development range above: the overlap of `engines.node` in `package.json` and in each direct devDependency in `package-lock.json` (Doctor checks it against those files)
- Rust toolchain (`cargo --version`; run `rustup update stable` on Rust edition errors) and a C toolchain (Xcode Command Line Tools on macOS, `build-essential` on Linux, MSVC on Windows)

- `nasm`: the AVIF encoder (rav1e, `asm` feature) assembles with nasm on x86_64 hosts. On macOS arm64 the build succeeds without it.
- `exiftool` (optional): only used for one cross-check in `security-defaults`; when missing that check prints SKIP.
- `timeout` is **not** required. Stock macOS has none; the CLI script falls back to `perl` (always present on macOS).

**Set up a run** (from the repository root):

```bash
cd "$(git rev-parse --show-toplevel)"
npm ci --ignore-scripts          # first time only
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
mkdir -p "$VERIFY_DIR"
```

**Build**: `node .cursor/skills/verify-lazy-image/scripts/verify-native-build.mjs` runs `npm run build` and checks the result (see [native-build.md](./features/native-build.md)). Do not delete `index.js` / `index.d.ts`; they are tracked files.

## Doctor

Read-only checks before a run:

```bash
node scripts/check-dev-instructions.cjs --node-version
node -e "const { ImageEngine } = require('./index'); console.log('ImageEngine:', typeof ImageEngine)"

ls test/fixtures/test_100KB_1057x1057.jpg test/fixtures/test_100KB_1188x1188.png test/fixtures/test_3.2MB_5000x5000.jpg test/fixtures/test_with_exif.jpg

cli() { node bin/lazy-image.js "$@"; }

cli 2>&1 | head -2; cli >/dev/null 2>&1; echo "cli-exit=$?"
```

Expected:

- `dev-node: OK <installed version> is in <range> (<sources>)` and a zero exit status
- `ImageEngine: function` (if this fails, build first)
- all four fixture paths listed, no `No such file`
- CLI line 1: `Expected the compile command and exactly one input path.`
- CLI line 2: `Usage: lazy-image compile <input> --out-dir <new-directory> --policy <policy.json>`
- `cli-exit=2`

## Drive

Run each feature script from the repository root with `VERIFY_DIR` exported:

```bash
S=.cursor/skills/verify-lazy-image/scripts
node $S/verify-native-build.mjs; echo "exit=$?"
node $S/verify-basic-ops.mjs;    echo "exit=$?"
node $S/verify-formats.mjs;      echo "exit=$?"
bash $S/verify-cli.sh;           echo "exit=$?"
node $S/verify-security.mjs;     echo "exit=$?"
node $S/verify-limits.mjs;       echo "exit=$?"
node $S/verify-responsive.mjs;   echo "exit=$?"
node $S/verify-inspection.mjs;   echo "exit=$?"
```

To keep evidence, tee each run: `node $S/verify-formats.mjs | tee "$VERIFY_DIR/evidence/format-conversion.txt"`.

**Selectors used**

- API: `ImageEngine.from()`, `ImageEngine.fromPathAsync()`, `compileImage()`, `inspect()`, `inspectFile()`, `supportedInputFormats()`, `supportedOutputFormats()`
- Pipeline: `.resize()`, `.crop()`, `.rotate()`, `.flipH()`, `.flipV()`, `.grayscale()`, `.keepMetadata()`, `.sanitize()`, `.limits()`
- Output: `.toBuffer()`, `.toBufferWithMetrics()`, `.toFile()`, `.toFilesResponsive()`, `.toPlaceholder()`, `.encode()`
- CLI: `compile <input> --out-dir <new-dir> --policy <policy.json>`

**Errors**

Thrown errors carry `err.errorCode` (stable code), `err.code` (e.g. `LAZY_IMAGE_RESOURCE_LIMIT`) and a message prefixed with `[Exxx]`. Use `getErrorCategory(err)` and compare with `ErrorCategory.UserError` (0), `.CodecError` (1), `.ResourceLimit` (2), `.InternalBug` (3). Codes seen by these scripts:

| Code | Category | Cause |
|---|---|---|
| E101 | ResourceLimit | `inspectFile()` of a missing or unreadable file (`ImageEngine.fromPath()` / `fromPathAsync()` of a missing file give E100 UserError instead) |
| E111 | CodecError | `inspect()` / `inspectFile()` of a recognized but unsupported format (AVIF, GIF) |
| E123 | ResourceLimit | firewall rejection (pixel/byte limit, ICC under `strict`) |
| E131 | CodecError | undecodable bytes (`inspect()` of non-image data; `ImageEngine` decode of truncated data); AVIF input decoded through `ImageEngine` (e.g. `fromPathAsync(avif).toBuffer()`) |
| E200 | UserError | crop out of bounds |
| E202 | UserError | rotation angle other than 0, ±90, ±180, ±270 (e.g. 45 or 360) |
| E301 | ResourceLimit | compile commit failed (output directory already exists) |
| E400 | UserError | invalid argument (quality 0/101, empty widths, loosening public-upload) |

## Evidence

- Script output (PASS/FAIL/SKIP lines and `SUMMARY:`) and exit code for each feature
- `$VERIFY_DIR/evidence/native-build.log` — full build log
- `$VERIFY_DIR/outputs/<feature>/` — images, manifests, CLI stdout/stderr files

Report each feature as PASS (all checks pass), FAIL (any FAIL line, with its detail line) or SKIP, quoting the lines. Never report a check as passing that the script did not print as PASS.

## Cleanup

```bash
rm -rf "$VERIFY_DIR/outputs"   # keep $VERIFY_DIR/evidence
```

Builds leave `lazy-image.<platform>.node(.json)` and `target/` in the workspace (gitignored). No processes stay running.

## Helpers

- `scripts/lib/harness.mjs` — loads the addon from the repo root (`createRequire`), `check()` / `skip()` / `expectErrorCode(fn, code, category)` (the only exported error assertion; it requires both) / `summary()`, and `outputDir()` under `$VERIFY_DIR`.
- `scripts/lib/image-probe.mjs` — dependency-free byte probes used to check results independently of lazy-image: PNG decoder (including palette output), pixel comparison, JPEG EXIF/GPS/ICC parsing, ICC-test-input builder, ISOBMFF brand reader.
- `scripts/verify-*.mjs`, `scripts/verify-cli.sh` — one script per feature.

## Feature map

See [features/README.md](./features/README.md):

- [Native build](./features/native-build.md)
- [Basic operations](./features/basic-operations.md)
- [Format conversion](./features/format-conversion.md)
- [CLI compilation](./features/cli-compile.md)
- [Security defaults](./features/security-defaults.md)
- [Resource limits](./features/resource-limits.md)
- [Responsive images](./features/responsive-images.md)
- [Inspection API](./features/inspection.md)

## Common issues

- **Build or load fails with the macOS 27.0 SDK**: the symptom depends on which linker is active (check `xcode-select -p`, `xcrun --show-sdk-path`, `ld -v`). Observed on macOS 27 arm64 with Command Line Tools 27.0 and Xcode 26.5 installed:
  - Xcode 26.x selected (`ld-1267`) while `xcrun --show-sdk-path` resolves to the CLT 27.0 SDK: the build fails first in `tikv-jemalloc-sys` (`configure: error: C compiler cannot create executables`, `exit status: 77`); its `config.log` shows `ld: tapi error: malformed file … MacOSX27.0.sdk/usr/lib/libSystem.B.tbd … unknown architecture`.
  - CLT 27 alone (`DEVELOPER_DIR=/Library/Developer/CommandLineTools`, `ld-27037.1`): the native build succeeds and the binary check passes, but loading the addon fails with `dlopen … mis-aligned LINKEDIT string pool`.
  - Both: keep Xcode 26 selected, unset `DEVELOPER_DIR`, `export SDKROOT=/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX26.5.sdk`, then clean and rerun as in the next item.

  - Clean build: run `cargo clean` from the repository root, then rerun the native build script. The clean build is required: without it Cargo reuses the artifacts linked under the other toolchain and `build-load` / `build-decode` still FAIL with the LINKEDIT error.

- **`Native binding metadata/version mismatch`**: the `.node` file does not match its `.node.json` or `package.json` version; rebuild this revision.

- **ABI errors after switching Node versions**: rebuild.

- **Missing fixtures**: the fixtures are tracked in git under `test/fixtures/`; restore them with `git checkout -- test/fixtures`.
- **`VERIFY_DIR is not set`**: export it before running any script.
