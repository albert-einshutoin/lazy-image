# Native build

`npm run build` (`scripts/build-native.cjs`) compiles the Rust crate in release mode and writes the platform addon `lazy-image.<platform>.node` plus `lazy-image.<platform>.node.json` (package version and sha256) at the repository root. `lib/native-loader.js` refuses to load a binary whose `.node.json` version or sha256 does not match. `index.js` and `index.d.ts` are tracked files; the build applies postbuild fixups to them but must leave them byte-identical to git.

On native npm builds, `scripts/aom-encoder.cmake` limits libaom to the 8-bit encoder features used here. The build caches Cargo artifacts under `target/native-<preset hash>` (or the configured `CARGO_TARGET_DIR` with the same suffix). Explicit CMake toolchains and cross builds keep their own configuration. Plain Cargo builds use the dependency defaults.

## Sub-features

- `build-exit` — `npm run build` exits 0
- `build-loader-unchanged` — tracked `index.js` / `index.d.ts` are non-empty and have no staged or unstaged changes vs `HEAD`
- `build-binary` — the `.node` file is a native library (Mach-O / ELF / PE) and `.node.json` matches it
- `build-load` — the addon loads, exposes the public API and `version()` equals `package.json`
- `build-decode` — the loaded addon decodes the PNG fixture and re-encodes it to PNG with every RGB pixel equal to an independent decode

## User entry points

- `npm run build`
- `require('./index')` from the repository root

## Verification procedure

From the repository root, with `VERIFY_DIR` exported (see SKILL.md):

```bash
node .cursor/skills/verify-lazy-image/scripts/verify-native-build.mjs; echo "exit=$?"
```

The script runs the build itself (bounded to 30 minutes), writes the log to `$VERIFY_DIR/evidence/native-build.log`, and then checks the artifacts. Expected output (exit 0):

```
PASS: npm run build exits 0
PASS: tracked index.js and index.d.ts are non-empty and unchanged vs HEAD (staged or not)
PASS: platform .node binary is a native library and its .json sha256/version match
PASS: addon loads and exposes the public API
PASS: addon decodes and re-encodes real pixels (PNG fixture round-trip is pixel-equal)
  1188x1188, every RGB pixel equal
SUMMARY: 5 pass, 0 fail, 0 skip
```

If the build fails, every later check prints `FAIL ... build did not succeed`; read the log.

## Gotchas

- **Never delete `index.js` / `index.d.ts`.** They are tracked loader files, not build outputs. Any difference from `HEAD` (`git status --porcelain`, so staged-only edits count) is a FAIL.
- **Sizes vary by platform and toolchain.** Observed on macOS arm64: `index.js` ≈ 1.8 KB, `index.d.ts` ≈ 32 KB, `lazy-image.darwin-arm64.node` ≈ 9.4 MiB (≈ 11.1 MiB when built with `CARGO_PROFILE_RELEASE_STRIP=false`). Do not treat these as pass/fail thresholds; the script prints the actual `.node` size.
- **macOS 27 toolchains.** The symptom and fix depend on the active linker (see SKILL.md "Common issues"). Under Xcode 27.x (`ld-27200`) or CLT 27 (`ld-27037.1`), `npm run build` exits 0 with `[profile.release] strip = true`, but `build-load` and `build-decode` FAIL with `dlopen … mis-aligned LINKEDIT string pool` (`LC_SYMTAB.stroff` is left 4-byte aligned); fix by exporting `CARGO_PROFILE_RELEASE_STRIP=false` and rerunning (no Xcode 26.x or 26.x SDK is needed). Under Xcode 26.x (`ld-1267`) with the CLT 27.0 SDK, the build fails in `tikv-jemalloc-sys` (`configure: error: C compiler cannot create executables`, `exit status: 77`; `ld: tapi error: malformed file … libSystem.B.tbd` in `config.log`); keep Xcode 26.x selected, unset `DEVELOPER_DIR`, `export SDKROOT=/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX26.5.sdk`, run `cargo clean` (required whenever switching toolchains or SDKs), and rerun. The script passes the environment through unchanged.
- **Linux binary names** (`linux-<arch>-gnu|musl`) are not resolved by the binary check; on Linux that check FAILs with a message to inspect `lazy-image.linux-*.node` manually.
- An incremental rebuild can finish in seconds; a clean build takes minutes (about 1m20s on an M-series Mac).
