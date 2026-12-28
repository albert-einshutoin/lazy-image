---
name: verify-lazy-image
description: Verify lazy-image's native build, Node.js API, CLI, security defaults, and resource limits by exercising real image operations through the public interface. Use when validating lazy-image changes or investigating behavior.
---

# Verify lazy-image

This skill builds the native addon and drives the public Node.js API and CLI against real fixtures. Each feature has one script under `scripts/` that prints PASS/FAIL/SKIP per check. The product is the source of truth: when a script and lazy-image disagree, investigate, and fix the script if the product behavior is intended.

## Launch

lazy-image is a library; there is no service to keep running.

**Prerequisites**

- Node.js `^22.14.0 || >=23.5.0` on PATH (`package.json` requires `>= 22`, `@napi-rs/cli` 3.12.0 declares `^20.17.0 || ^22.13.0 || >= 23.5.0`, and `ssim.js` 5 declares `>=22.14`)
- Rust toolchain (`cargo --version`; Cargo.toml declares 1.88+, run `rustup update stable` on edition2024 errors) and a C toolchain (Xcode Command Line Tools on macOS, `build-essential` on Linux, MSVC on Windows)
- `nasm`: libaom uses NASM for x86_64 assembly. On macOS arm64 the build succeeds without it.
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
node --version                                                  # ^22.14.0 || >=23.5.0
node -e "const { ImageEngine } = require('./index'); console.log('ImageEngine:', typeof ImageEngine)"
ls test/fixtures/test_100KB_1057x1057.jpg test/fixtures/test_100KB_1188x1188.png test/fixtures/test_3.2MB_5000x5000.jpg test/fixtures/test_with_exif.jpg
node bin/lazy-image.js 2>&1 | head -2; node bin/lazy-image.js >/dev/null 2>&1; echo "cli-exit=$?"
```

Expected:

- `v22.14.0` or higher in `v22.x`, or `v23.5.0` or higher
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

- API: `ImageEngine.from()`, `ImageEngine.fromPathAsync()`, `planImage()`, `compileImage()`, `inspect()`, `inspectFile()`, `inspectFileAsync()`, `supportedInputFormats()`, `supportedOutputFormats()`
- Pipeline: `.resize()`, `.crop()`, `.rotate()`, `.flipH()`, `.flipV()`, `.grayscale()`, `.keepMetadata()`, `.sanitize()`, `.limits()`
- Output: `.toBuffer()`, `.toBufferWithMetrics()`, `.toFile()`, `.toFilesResponsive()`, `.toPlaceholder()`, `.encode()`
- CLI: `compile <input> --out-dir <new-dir> --policy <policy.json>`, `plan <input> --policy <policy.json>`

**Errors**

Thrown errors carry `err.errorCode` (stable code), `err.code` (e.g. `LAZY_IMAGE_RESOURCE_LIMIT`) and a message prefixed with `[Exxx]`. Use `getErrorCategory(err)` and compare with `ErrorCategory.UserError` (0), `.CodecError` (1), `.ResourceLimit` (2), `.InternalBug` (3). Codes seen by these scripts:

| Code | Category | Cause |
|---|---|---|
| E101 | ResourceLimit | `inspectFile()` / `inspectFileAsync()` of a missing or unreadable file, or `planImage()` / `compileImage()` preflight when `os.tmpdir()` is missing or unwritable (`ImageEngine.fromPath()` / `fromPathAsync()` of a missing file give E100 UserError instead) |
| E111 | CodecError | `inspect()` / `inspectFile()` / `inspectFileAsync()` of a recognized but unsupported format (AVIF, GIF) |
| E123 | ResourceLimit | firewall rejection (pixel/byte limit, ICC under `strict`) |
| E131 | CodecError | undecodable bytes (`inspect()` of non-image data; `ImageEngine` decode of truncated data); AVIF input decoded through `ImageEngine` (e.g. `fromPathAsync(avif).toBuffer()`) |
| E200 | UserError | crop out of bounds |
| E202 | UserError | rotation angle other than 0, ±90, ±180, ±270 (e.g. 45 or 360) |
| E300 | CodecError | `compileImage()` strict byte budget not met within `minQuality..maxQuality` |
| E301 | ResourceLimit | compile commit failed (output directory already exists) |
| E400 | UserError | invalid argument (quality 0/101, empty widths, `outputDir` passed to `planImage()`, blank path passed to `inspectFile()` / `inspectFileAsync()`, loosening public-upload) |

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

- **Build or load fails on macOS 27 toolchains**: the symptom and fix depend on which linker is active (check `xcode-select -p`, `xcrun --show-sdk-path`, `ld -v`):
  - Xcode 27.x (`ld-27200`) or Command Line Tools 27 (`ld-27037.1`): with `Cargo.toml`'s `[profile.release] strip = true`, `npm run build` exits 0 and the binary check passes (`3 pass, 2 fail`), but `build-load` and `build-decode` fail with `dlopen … mis-aligned LINKEDIT string pool` (`LC_SYMTAB.stroff` is left 4-byte aligned instead of 8-byte aligned). Export `CARGO_PROFILE_RELEASE_STRIP=false` and rerun `verify-native-build.mjs` (no Xcode 26.x or 26.x SDK is needed; the unstripped `.node` binary is ≈ 11.1 MiB on macOS arm64).
  - Xcode 26.x selected (`ld-1267`) while `xcrun --show-sdk-path` resolves to the CLT 27.0 SDK: the build fails first in `tikv-jemalloc-sys` (`configure: error: C compiler cannot create executables`, `exit status: 77`); its `config.log` shows `ld: tapi error: malformed file … MacOSX27.0.sdk/usr/lib/libSystem.B.tbd … unknown architecture`. Keep Xcode 26.x selected, unset `DEVELOPER_DIR`, `export SDKROOT=/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX26.5.sdk`, run `cargo clean` from the repository root (required whenever switching toolchains or SDKs so Cargo does not reuse C artifacts from the other toolchain), then rerun `verify-native-build.mjs`.
- **`Native binding metadata/version mismatch`**: the `.node` file does not match its `.node.json` or `package.json` version; rebuild this revision.
- **ABI errors after switching Node versions**: rebuild.
- **Missing fixtures**: the fixtures are tracked in git under `test/fixtures/`; restore them with `git checkout -- test/fixtures`.
- **`VERIFY_DIR is not set`**: export it before running any script.
