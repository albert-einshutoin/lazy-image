# lazy-image verification feature map

Each feature file maps a user-facing capability to one script in `../scripts/` and lists the exact PASS/FAIL/SKIP lines that script prints when lazy-image behaves as documented. The product is the source of truth: if a script disagrees with the product, fix the script and this map, not the product.

## Baseline preconditions

- Working directory: repository root (`cd "$(git rev-parse --show-toplevel)"`)
- `VERIFY_DIR` exported (see SKILL.md "Launch")
- Native addon built (`native-build.md` runs the build itself)
- Node.js in the development range (SKILL.md Prerequisites); fixtures present in `test/fixtures/`

## Running

| Feature | Command (from repo root) |
|---|---|
| [Native build](./native-build.md) | `node .cursor/skills/verify-lazy-image/scripts/verify-native-build.mjs` |
| [Basic operations](./basic-operations.md) | `node .cursor/skills/verify-lazy-image/scripts/verify-basic-ops.mjs` |
| [Format conversion](./format-conversion.md) | `node .cursor/skills/verify-lazy-image/scripts/verify-formats.mjs` |
| [CLI compilation](./cli-compile.md) | `bash .cursor/skills/verify-lazy-image/scripts/verify-cli.sh` |
| [Security defaults](./security-defaults.md) | `node .cursor/skills/verify-lazy-image/scripts/verify-security.mjs` |
| [Resource limits](./resource-limits.md) | `node .cursor/skills/verify-lazy-image/scripts/verify-limits.mjs` |
| [Responsive images](./responsive-images.md) | `node .cursor/skills/verify-lazy-image/scripts/verify-responsive.mjs` |
| [Inspection API](./inspection.md) | `node .cursor/skills/verify-lazy-image/scripts/verify-inspection.mjs` |

Every script prints one `PASS:`, `FAIL:` or `SKIP:` line per check (sometimes followed by an indented detail line) and ends with `SUMMARY: N pass, N fail, N skip`. Exit code is 0 when nothing failed and 1 otherwise. SKIP is only used when an optional external tool is missing; it never stands in for a failed assertion.

## Proof standards

- A check prints PASS only after asserting the property in its name. Geometry is checked pixel by pixel on lossless PNG output; formats are checked from file headers; metadata is checked by parsing the output bytes.
- Every API error path asserts both `err.errorCode` and `getErrorCategory(err)`, not just that something threw: the only exported error assertion is `expectErrorCode(fn, code, category)` in `scripts/lib/harness.mjs`, which requires both. To re-check, `grep -rnE "'E[0-9]{3}'" --include='*.mjs' scripts | grep -vE "expectErrorCode\(.*'E[0-9]{3}', '(UserError|CodecError|ResourceLimit|InternalBug)'"` must print nothing. CLI error paths assert the exit code and the `[Exxx]` code or message on stderr (the CLI exposes no category).
- Policy checks assert the observable effect (bytes, error code), not just exit 0.
- Outputs go to `$VERIFY_DIR/outputs/<feature>/`, which each run empties first, so reusing `VERIFY_DIR` cannot let a file check pass on an earlier run's output. Fixtures are never modified.

## Feature entry contract

Each feature file has: H1 title, one behavior paragraph, sub-features, user entry points, verification procedure (command and expected output), gotchas.

## Not covered

- Performance benchmarks (`npm run test:bench`), fuzzing, multi-platform builds (CI), memory stress tests, Rust unit tests (`cargo test`).
- Linux binary-name resolution in the native build check.

## Maintenance

When lazy-image behavior changes, update the script check and the expected lines in the feature file together, rerun the script, and paste its real output.
