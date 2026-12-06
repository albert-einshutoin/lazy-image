# lazy-image verification commands

Use the existing package scripts and GitHub workflows; do not duplicate their implementations.

| Purpose | Canonical command or workflow |
|---|---|
| Native build | `npm run build` |
| Complete local tests | `npm test` |
| Existing benchmark and claim checks | `npm run test:bench` |
| Bounded same-host A/B timing diagnostic (#913) | `npm run test:bench:paired -- --base <isolated-checkout> --candidate <isolated-checkout> --output <new-directory>`; manual `.github/workflows/benchmark-regression.yml`, `matched_diagnostic: true` |
| Compiler/quality release evidence | `npm run test:bench:release` |
| PR impact plan and execution | `npm run ci:plan-tests`, `npm run ci:run-tests` |
| Complete hosted validation | `.github/workflows/CI.yml`, `full_validation: true` on manual runs |
| Scheduled benchmark evidence and artifact retention | `.github/workflows/benchmark-regression.yml` |
| Security | `.github/workflows/security.yml` |
| Release candidate native smoke | `.github/workflows/CI.yml` (tag or manual dry run): `stage-release-artifacts.cjs` checks six binary artifacts and packs tarballs, then `registry-native-smoke.cjs` verifies all six platforms on Node 22/24 before publish |
| Published npm native smoke | Manually run `.github/workflows/registry-native-smoke.yml` with the exact published `version`; `node scripts/registry-native-smoke.cjs` requires `SMOKE_VERSION`, `SMOKE_EXPECTED_PLATFORM`, and optional `SMOKE_REPORT_PATH` |

Review changes and run targeted checks before complete validation. Release evidence must retain failed/unmet outcomes, source/license hashes, and exact measurement scope. Expected hostile-input rejection is separate from valid-input acceptance. Unknown or unsafe impact analysis requires full validation; scheduled/main/release validation must not be reduced to a PR subset.

## Development loop

These rules apply to every agent working in this repository.

### Roles

- **Writer**: makes the change.
- **Verifier**: must be a different agent from the writer. Runs the repo's verification skill the way a user would against the current head and reports `PASS`, `PASS+NOTES`, or `FAIL`. Never changes code.
- **Skeptic**: only for high-blast-radius changes such as security, authentication, or image decoding. Reports only real bugs or regressions.

The verification skill is `.cursor/skills/verify-lazy-image/SKILL.md` plus `.cursor/skills/verify-lazy-image/features/` (added by PR #932). Read it as a file; do not call it by skill name.

### Briefing an agent

Write every brief in English with five points:

1. **goal**
2. **done means**: a condition that yields pass or fail.
3. **show me**: the evidence wanted.
4. **known**: links and what was already tried.
5. **constraints**

Do not list skill names or step-by-step procedures. If the cause is unknown, say "investigate without changing code". For bugs, say "reproduce first, then fix, then verify"; if it cannot be reproduced, do not fix it.

### Pull requests

- Title: `type(scope): subject`.
- Body: at most 40 lines, with the sections Why / What changed / Scope / Impact / Verification.
- Verification records the commands run with their results, the verifier's verdict, and the head SHA it applies to.

### Merge conditions

All of these must hold:

1. The verifier gave `PASS` on the current head. Green CI alone is not enough.
2. All CI checks are green.
3. No review findings are unresolved.
4. The change is not a breaking change, a major dependency update, release work, or a security-configuration change (including audit exceptions).
5. After any rebase or added commit, `git patch-id` confirms the diff is the same one that was verified.
6. After merging, read back `state=merged` and `base=main`.

If all hold: squash merge pinned to the verified head SHA, with the owner's explicit approval for each merge. If any is missing: keep the PR draft, report what is missing, and ask the owner. Never auto-merge because time has passed.
