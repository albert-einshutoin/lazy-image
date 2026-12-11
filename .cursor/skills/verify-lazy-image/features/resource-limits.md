# Resource limits

The image firewall rejects inputs that exceed `maxPixels`, `maxBytes` or `timeoutMs`. A rejection is `E123` with category `ResourceLimit` (2). Built-in policies set defaults: `strict` and `public-upload` 40M pixels / 32 MB / 5 s, `lenient` 75M / 48 MB / 30 s. `public-upload` limits can only be tightened.

## Sub-features

- `limit-reject` — `limits({ maxPixels: 10_000_000 })` rejects a 25M-pixel input with `E123`
- `limit-allow` — inputs under the limit, or a raised limit (30M), succeed
- `limit-public-upload` — the 40M ceiling allows 25M pixels, tightening to 10M rejects with `E123`, raising fails with `E400`

## User entry points

- `.limits({ maxPixels?, maxBytes?, timeoutMs? })`
- `.sanitize({ policy })`
- `getErrorCategory(err)`, `err.errorCode`

## Verification procedure

From the repository root, with `VERIFY_DIR` exported:

```bash
node .cursor/skills/verify-lazy-image/scripts/verify-limits.mjs; echo "exit=$?"
```

The large input is `test/fixtures/test_3.2MB_5000x5000.jpg` (25,000,000 pixels). Expected output (exit 0):

```
PASS: maxPixels 10M rejects a 25M-pixel image with E123 (ResourceLimit)
PASS: maxPixels 10M allows a 1.1M-pixel image
PASS: maxPixels 30M allows the 25M-pixel image
PASS: public-upload (40M ceiling) allows the 25M-pixel image
PASS: public-upload tightened to 10M rejects the 25M-pixel image with E123
PASS: public-upload cannot be raised above its ceiling (E400, UserError)
SUMMARY: 6 pass, 0 fail, 0 skip
```

## Gotchas

- The limit error code is `E123`, not E413. `err.code` is `LAZY_IMAGE_RESOURCE_LIMIT`.
- `ErrorCategory` keys are non-enumerable, so `JSON.stringify(ErrorCategory)` prints `{}`. Compare with `ErrorCategory.ResourceLimit` or the number 2.
- Limits set with `.limits()` are checked when the pipeline runs (`toBuffer`/`toFile`), not when `.limits()` is called. Invalid values are the exception: a negative value (`E400 Invalid value for maxPixels: -1`) and invalid `public-upload` overrides throw synchronously from `.limits()`.
- `.sanitize({ policy })` is different: it checks the policy's byte and pixel limits (and, under `strict`, embedded ICC) against the input immediately and throws `E123` synchronously. For example, an 8000x8000 PNG under `strict` throws from `.sanitize()` itself.
- `inspectFile()` on a missing path also reports category ResourceLimit (`E101`); that is an I/O error, not a firewall rejection.
