# CLI compilation

`lazy-image compile <input> --out-dir <new-directory> --policy <policy.json>` (`bin/lazy-image.js`) compiles one image into responsive artifacts under the public-upload policy and publishes them atomically into a directory that must not exist yet; `lazy-image plan <input> --policy <policy.json>` previews the normalized artifact plan (`policy.widths`, `omittedWidths`, `artifacts`, `cacheKey`) without encoding or creating an output directory. On success each prints only JSON on stdout (`--help` prints the two-line `Usage:` on stdout and exits 0). Exit codes: `0` success, `1` planning or compilation failure (`[E…]` code, optional `Reason:` line for `E400` planning errors, and `Hint:` on stderr), `2` usage error, unreadable policy file or invalid policy JSON. For invalid JSON, stderr line 1 is `Policy JSON is invalid: <parser message>` and line 2 is the `Usage:` line; the script checks both.

## Sub-features

- `cli-success` — exit 0, empty stderr, stdout manifest equals `manifest.json`, artifacts on disk
- `cli-plan-preview` — `plan` exits 0, empty stderr, reports `omittedWidths` for requests wider than the source, and emits a 64-character hex `cacheKey` equal to `compile`'s `cacheKey`
- `cli-placeholder` — `placeholder: true` writes `placeholder.webp` and lists it in the manifest
- `cli-plan-failure` — `widths: []` exits 1 with `[E400]`, empty stdout, no output directory
- `cli-existing-dir` — an existing `--out-dir` exits 1 with `[E301]` and is left untouched
- `cli-usage` — missing arguments, missing `--policy`, invalid JSON, or `plan --out-dir` exit 2 and print the diagnostic followed by `Usage:` on stderr

## User entry points

- `node bin/lazy-image.js compile ...` / `node bin/lazy-image.js plan ...` (the `lazy-image` bin when installed)
- Policy fields: `preset` (optional, only `"publicUpload"`), `widths`, `formats`, `budgets` (`{ width, format, maxBytes, minQuality?, maxQuality? }`), `placeholder`

## Verification procedure

From the repository root, with `VERIFY_DIR` exported:

```bash
bash .cursor/skills/verify-lazy-image/scripts/verify-cli.sh; echo "exit=$?"
```

Each CLI run is bounded to 60 s by `timeout` when installed and by `perl -e 'alarm …'` otherwise (stock macOS has no GNU `timeout`). A run that times out exits nonzero and is reported as FAIL. Stdout/stderr of every run are kept in `$VERIFY_DIR/outputs/cli-compile/*.stdout|*.stderr`. Expected output (exit 0):

```
PASS: compile succeeds: exit 0, empty stderr, stdout manifest == manifest.json, 2 artifacts on disk
PASS: plan succeeds: exit 0, empty stderr, omittedWidths [2000], 64-hex cacheKey == compile manifest
PASS: placeholder:true writes placeholder.webp and reports it in the manifest
PASS: widths [] fails: exit 1, [E400] on stderr, empty stdout, no out dir
PASS: existing out dir is refused: exit 1, [E301], directory left empty
PASS: no arguments: exit 2, message on line 1, Usage on line 2
PASS: missing --policy: exit 2 with Usage line, no out dir
PASS: invalid policy JSON: exit 2, empty stdout, 'Policy JSON is invalid' then Usage on stderr, no out dir
PASS: plan --out-dir is refused: exit 2, 'plan does not accept --out-dir.' then Usage on stderr, no out dir
SUMMARY: 9 pass, 0 fail, 0 skip
```

## Gotchas

- With no arguments the first stderr line is `Expected the compile command and exactly one input path.`; `Usage:` starts on line 2 (`lazy-image compile ...`) and continues on line 3 (`lazy-image plan ...`).
- `plan` rejects `--out-dir` with exit 2 (`plan does not accept --out-dir.`). For `compile`, `--out-dir` must not exist; reusing a directory is an `E301` commit failure (exit 1), not a usage error.
- Artifact files are named `image-<width>.<ext>`, where `<ext>` is the format except that `jpeg` becomes `jpg` (`image-320.jpg`). The placeholder is always `placeholder.webp`.
- `placeholder` defaults to `true`: a policy without it still writes `placeholder.webp` and adds a `placeholder` entry to the manifest. The placeholder is not counted in `artifacts`. Set `placeholder: false` to skip it.
- Parse stdout as JSON; do not grep it. Diagnostics never go to stdout.
- A missing or unreadable policy file also exits 2: stderr is `Could not read policy file: <error>` then the `Usage:` line. The script does not check this case.
- Any other `preset` value, or an unknown policy key, is a planning failure: exit 1 with `[E400]` on stderr, not a usage error.
