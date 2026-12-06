# CLI compilation

Command-line artifact generation with the `lazy-image compile` command. Users provide a policy JSON file and get a manifest-driven responsive image set with verified outputs.

## Sub-features

- `cli-compile` generates artifacts from input + policy
- `cli-manifest` produces valid `manifest.json` on stdout
- `cli-artifacts` creates all declared widths and formats
- `cli-errors` reports usage, policy, and operation failures correctly
- `cli-exit-codes` uses 0 (success), 1 (operation failure), 2 (usage/policy error)
- `cli-atomic` does not publish partial output on failure

## User entry points

- Run `npx @alberteinshutoin/lazy-image compile <input> --out-dir <new-dir> --policy <policy.json>`
- Or: `node bin/lazy-image.js compile <input> --out-dir <new-dir> --policy <policy.json>`
- Policy JSON structure: `{ "widths": [320, 640], "formats": ["webp"], "placeholder": true }`

## Verification procedure

**Preconditions:**

- Native addon built and loaded
- Fixture available: `test/fixtures/test_100KB_1057x1057.jpg`
- Temp directory: `$VERIFY_DIR/`

**Verify successful compilation:**

```bash
# File: verify-cli.sh
set -e

export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
REPO_ROOT=$(git rev-parse --show-toplevel)
mkdir -p "$VERIFY_DIR"
cd "$VERIFY_DIR"

# Create policy file
cat > policy.json << 'EOF'
{
  "widths": [320, 640],
  "formats": ["webp"],
  "placeholder": false
}
EOF

# Run CLI
INPUT="$REPO_ROOT/test/fixtures/test_100KB_1057x1057.jpg"
OUTPUT_DIR="$VERIFY_DIR/cli-output"

timeout 60s node "$REPO_ROOT/bin/lazy-image.js" compile "$INPUT" \
  --out-dir "$OUTPUT_DIR" \
  --policy policy.json > stdout.txt 2> stderr.txt

EXIT_CODE=$?
echo "Exit code: $EXIT_CODE"

# Verify exit code
test $EXIT_CODE -eq 0 || { echo "FAIL: Expected exit 0"; exit 1; }

# Verify stderr is empty (diagnostics should be silent on success)
test ! -s stderr.txt || { echo "FAIL: stderr should be empty on success"; exit 1; }

# Verify stdout contains valid JSON manifest
jq -e '.artifacts | length == 2' stdout.txt > /dev/null || { echo "FAIL: Expected 2 artifacts in manifest"; exit 1; }

# Verify manifest.json written to output dir
test -f "$OUTPUT_DIR/manifest.json" || { echo "FAIL: manifest.json not found"; exit 1; }

# Verify artifacts exist
jq -r '.artifacts[].path' stdout.txt | while read -r artifact; do
  test -f "$OUTPUT_DIR/$artifact" || { echo "FAIL: Artifact $artifact not found"; exit 1; }
done

echo "PASS: CLI compilation succeeded"
```

**Verify invalid policy rejection:**

```bash
# Invalid policy: empty widths array
cat > invalid-policy.json << 'EOF'
{
  "widths": [],
  "formats": ["webp"],
  "placeholder": false
}
EOF

# Temporarily disable set -e to capture exit code
set +e
timeout 30s node "$REPO_ROOT/bin/lazy-image.js" compile "$INPUT" \
  --out-dir "$VERIFY_DIR/invalid-output" \
  --policy invalid-policy.json > invalid-stdout.txt 2> invalid-stderr.txt
INVALID_EXIT=$?
set -e

# Should exit with code 1 (operation failure)
test $INVALID_EXIT -eq 1 || { echo "FAIL: Expected exit 1 for invalid policy, got $INVALID_EXIT"; exit 1; }

# Stdout should be empty
test ! -s invalid-stdout.txt || { echo "FAIL: stdout should be empty on error"; exit 1; }

# Stderr should contain error
grep -q "E400" invalid-stderr.txt || { echo "FAIL: Expected E400 error code"; exit 1; }

# Output directory should not exist (atomic failure)
test ! -d "$VERIFY_DIR/invalid-output" || { echo "FAIL: Output dir should not exist on failure"; exit 1; }

echo "PASS: Invalid policy rejected"
```

**Verify usage error:**

```bash
# Missing required --policy argument
# Temporarily disable set -e to capture exit code
set +e
timeout 10s node "$REPO_ROOT/bin/lazy-image.js" compile "$INPUT" \
  --out-dir "$VERIFY_DIR/usage-output" > usage-stdout.txt 2> usage-stderr.txt
USAGE_EXIT=$?
set -e

# Should exit with code 2 (usage error)
test $USAGE_EXIT -eq 2 || { echo "FAIL: Expected exit 2 for usage error, got $USAGE_EXIT"; exit 1; }

# Stderr should contain usage message
grep -q "Usage:" usage-stderr.txt || { echo "FAIL: Expected usage message"; exit 1; }

echo "PASS: Usage error reported correctly"
```

**Verify placeholder generation:**

```bash
# Policy with placeholder: true
cat > placeholder-policy.json << 'EOF'
{
  "widths": [320],
  "formats": ["webp"],
  "placeholder": true
}
EOF

timeout 60s node "$REPO_ROOT/bin/lazy-image.js" compile "$INPUT" \
  --out-dir "$VERIFY_DIR/placeholder-output" \
  --policy placeholder-policy.json > placeholder-stdout.txt 2> placeholder-stderr.txt

test $? -eq 0 || { echo "FAIL: Placeholder compilation failed"; exit 1; }

# Manifest should include placeholder
jq -e '.placeholder' placeholder-stdout.txt > /dev/null || { echo "FAIL: Placeholder missing in manifest"; exit 1; }

echo "PASS: Placeholder generation"
```

**Run verification:**

```bash
export VERIFY_DIR="${VERIFY_DIR:-/tmp/lazy-image-verify-$(date +%s)}"
bash "$VERIFY_DIR/scripts/verify-cli.sh" > "$VERIFY_DIR/evidence/cli-compile.txt" 2>&1
echo "Exit code: $?"
```

Expected output:
```
Exit code: 0
PASS: CLI compilation succeeded
PASS: Invalid policy rejected
PASS: Usage error reported correctly
PASS: Placeholder generation
Exit code: 0
```

**Proof:**

Evidence file contains all PASS lines, exit code 0, and verification that:
- Success outputs only JSON manifest on stdout
- Errors output diagnostics on stderr with correct exit codes
- Output directories are created only on success (atomic)
- Generated artifacts match manifest declarations

## Gotchas

- **Exit code distinction:** Exit 0 = success, exit 1 = operation/policy error (E400, E415), exit 2 = usage error (missing args, invalid JSON syntax). Don't confuse them.
- **Atomic output:** Failed compilations never publish the output directory. The directory is either fully populated or does not exist. Partial directories are never left behind.
- **Stdout vs stderr:** Success writes ONLY the manifest JSON to stdout. All diagnostics (even success messages) go to stderr. This lets users pipe stdout directly to `jq` or other tools.
- **Policy validation:** The CLI validates policy JSON syntax before loading the native module. Invalid JSON fails with exit 2, invalid policy structure fails with exit 1.
- **New directory requirement:** The `--out-dir` must not already exist. Existing directories are rejected to prevent accidental overwrites.
- **Quality budgets:** Policies can include `budgets` for quality caps. Verify that capped quality appears in the manifest's `quality` field.
