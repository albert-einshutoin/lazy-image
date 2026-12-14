# lazy-image verification commands

Use the existing package scripts and GitHub workflows; do not duplicate their implementations.

| Purpose | Canonical command or workflow |
|---|---|
| Native build | `npm run build` |
| Complete local tests | `npm test` |
| Existing benchmark and claim checks | `npm run test:bench` |
| Bounded same-host A/B timing diagnostic | `npm run test:bench:paired -- --base <isolated-checkout> --candidate <isolated-checkout> --output <new-directory>`; manual `.github/workflows/benchmark-regression.yml`, `matched_diagnostic: true` |
| Compiler/quality release evidence | `npm run test:bench:release` |
| PR impact plan and execution | `npm run ci:plan-tests`, `npm run ci:run-tests` |
| Complete hosted validation | `.github/workflows/CI.yml`, `full_validation: true` on manual runs |
| Scheduled benchmark evidence and artifact retention | `.github/workflows/benchmark-regression.yml` |
| Security | `.github/workflows/security.yml` |
| Release candidate native smoke | `.github/workflows/CI.yml` (tag or manual dry run): `stage-release-artifacts.cjs` checks six binary artifacts and packs tarballs, then `registry-native-smoke.cjs` verifies all six platforms on both CI Node versions before publish |
| Published npm native smoke | Manually run `.github/workflows/registry-native-smoke.yml` with the exact published `version`; `node scripts/registry-native-smoke.cjs` requires `SMOKE_VERSION`, `SMOKE_EXPECTED_PLATFORM`, and optional `SMOKE_REPORT_PATH` |

Review changes and run targeted checks before complete validation. Release evidence must retain failed/unmet outcomes, source/license hashes, and exact measurement scope. Expected hostile-input rejection is separate from valid-input acceptance. Unknown or unsafe impact analysis requires full validation; scheduled/main/release validation must not be reduced to a PR subset.

## Development loop

These rules apply to every agent working in this repository.

### Roles

- **Writer**: makes the change.
- **Verifier**: must be a different agent from the writer. Runs the repo's verification skill the way a user would against the current head and reports `PASS`, `PASS+NOTES`, or `FAIL`. Never changes code.
- **Skeptic**: only for high-blast-radius changes such as security, authentication, or image decoding. Reports only real bugs or regressions. A finding counts only if re-running a command reproduces the failure. Keep rejected findings with the reason. "No findings" is a valid result.

The verification skill is `.cursor/skills/verify-lazy-image/SKILL.md` plus `.cursor/skills/verify-lazy-image/features/` (added by PR #932). Read it as a file; do not call it by skill name.

### Rules and what enforces them

| Rule | Enforced by |
|---|---|
| In `.cursor/skills/verify-lazy-image/` docs, line by line: every `E###` code exists in `src/error.rs` (a code right after "not" is exempt); a category next to a code matches its `ErrorCategory`; on a line mentioning crop/rotate/resize, a known `E2xx` code must be one whose `ErrorCode` name contains that operation (`Crop`/`Rotation`/`Resize`) and `E400` (`InvalidArgument`) is flagged, while other codes (e.g. `E1xx`, `E3xx`, `E9xx`) are not checked for operation fit; `encode()` result shapes match `EncodeResult` (required fields present); `keepMetadata` option names and stated defaults match `KeepMetadataOptions`. Quality ranges, sort order, other wording, runtime behaviour and omissions are not checked | `check:skill-contract` package script; CI.yml job `verify-skill-contract` |

| Rule | Enforced by |
|---|---|
| In `AGENTS.md`, `CONTRIBUTING.md`, `docs/TROUBLESHOOTING.md` and `.cursor/skills/verify-lazy-image/` docs, a toolchain version is written only as its whole fixed line, with values from `package.json`, `package-lock.json` and `Cargo.toml`: `- **Node.js**: {engines.node} for the published package (Node.js {floor}+); {development range} for development` (the development range is the overlap of `engines.node` in `package.json` and in each direct devDependency in `package-lock.json`), `- **Rust**: >= {rust-version}`, and `- **{devDependency}**: {locked version}`. No source pins npm, so no npm version is written. Any other line that names Node.js, `package.json`, `engines.node`, Rust, cargo, rustup, npm, npx or a devDependency and holds a digit or a standalone wildcard fails with file:line and the expected line. Such a name also fails when a digit or a standalone wildcard is on another line of the same block of consecutive non-blank lines, whatever Markdown markers start those lines; fixed lines are left out on both sides. Spelled-out numbers are not checked | `scripts/check-dev-instructions.cjs`; CI.yml job `dev-instructions-sync` |

### pstack

pstack (Lauren Tan, MIT) is used from the copy kept with the dev-loop rules outside this repo. Agents read its files directly, even when they cannot call its skills by name. The main ones:

- `skills/poteto-mode/SKILL.md` and `skills/poteto-mode/playbooks/` (feature, bug-fix, investigation, shipping, babysit)
- `skills/poteto-mode/worker.md` for writing PRs
- `skills/create-verification-skill/` and `skills/maintain-verification-skill/`
- `skills/interrogate/` for the skeptic

Where these rules and pstack differ, these rules win: stop at draft, never auto-merge because time has passed, and ask a human about merge condition 4.

### Briefing an agent

Write every brief in English with five points:

1. **goal**
2. **done means**: a condition that yields pass or fail.
3. **show me**: the evidence wanted.
4. **known**: symptoms, repro, logs, links, and what was tried. Do not include a cause hypothesis at first; it narrows the search.
5. **constraints**

Do not list skill names or steps; name them only to override a default or to fix the shape of the evidence. If the cause is unknown, say "investigate without changing code". For bugs, say "reproduce first, then fix, then verify"; if it cannot be reproduced, do not fix it.

### Pull requests

- Title: `type(scope): subject`.
- Body: at most 40 lines, with the sections Why / What changed / Scope / Tradeoffs / Blast Radius / Verification, in that order.
- Verification records the commands run with their results, the verifier's verdict, and the head SHA it applies to. Do not paste long logs into the body; put them in a file or comment and link it.

### Retry limits

- After `FAIL`, the writer fixes and the verifier re-checks the new head.
- Block only on problems a run can show. Do not block on problems already present on the base.
- Rerun a flaky check once, on a fresh build.
- If a fix based on the same premise fails the same gate twice, write the premise down and re-check it.
- If main forces a third rebase, stop and report.
- Even when stopped, never loosen a gate.

### Merge conditions

All of these must hold:

1. The verifier gave `PASS` or `PASS+NOTES` on the current head; keep the NOTES in the PR. Green CI alone is not enough.
2. All CI checks are green.
3. No review findings are unresolved.
4. The change is not a breaking change, a major dependency update, release work, or a security-configuration change (including audit exceptions).
5. Right before merging, bring in main; if it affects the PR, rebase and wait for CI. After any rebase or added commit, confirm with `git patch-id` that the diff is the same one that was verified.
6. After merging, read back `state=merged` and `base=main`.

If all hold: squash merge pinned to the verified head SHA, with the owner's explicit approval for each merge. If any is missing: keep the PR draft, report what is missing, and ask the owner. Never auto-merge because time has passed.

For lazy-image, `.github/workflows/CI.yml` runs on non-draft PRs into main (since #935), so condition 2 is checked on the PR's own CI.yml run. On a draft PR every CI.yml job is skipped, so mark the PR ready for review before checking condition 2.
