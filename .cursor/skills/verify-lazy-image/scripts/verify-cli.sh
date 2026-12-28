#!/usr/bin/env bash
# CLI compile: exit codes, stdout/stderr contract, and files on disk.
# Run from the repository root with VERIFY_DIR exported:
#   bash .cursor/skills/verify-lazy-image/scripts/verify-cli.sh
# Works on stock macOS: GNU `timeout` is used when present, otherwise perl's
# alarm(). A timed-out command exits nonzero and therefore counts as FAIL.
set -u
: "${VERIFY_DIR:?VERIFY_DIR is not set; export it before running (see SKILL.md)}"

CLI_TIMEOUT_SECS=60
INPUT=test/fixtures/test_100KB_1057x1057.jpg
WORK="$VERIFY_DIR/outputs/cli-compile"
rm -rf "$WORK" && mkdir -p "$WORK"
pass=0; fail=0; skipped=0

run_bounded() { # run_bounded <secs> <cmd...>
  local secs="$1"; shift
  if command -v timeout >/dev/null 2>&1; then
    timeout "$secs" "$@"
  else
    perl -e 'alarm shift @ARGV; exec @ARGV or die "exec failed: $!\n"' "$secs" "$@"
  fi
}

# run_cli <name>: run the CLI with the remaining args; sets CODE, OUT, ERR files.
run_cli() {
  local name="$1"; shift
  OUT="$WORK/$name.stdout"; ERR="$WORK/$name.stderr"
  run_bounded "$CLI_TIMEOUT_SECS" node bin/lazy-image.js "$@" >"$OUT" 2>"$ERR"
  CODE=$?
}

# result <name> <failure-reason-or-empty>
result() {
  if [ -z "$2" ]; then
    pass=$((pass + 1)); echo "PASS: $1"
  else
    fail=$((fail + 1)); echo "FAIL: $1"; echo "  $2"
  fi
}

# json_check <file> <js-boolean-expression over m>: exit 0 when true.
json_check() {
  node -e 'const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit(eval(process.argv[2]) ? 0 : 1)' "$1" "$2"
}

# 1. Successful compile
echo '{"widths":[320,640],"formats":["webp"]}' >"$WORK/policy.json"
run_cli success compile "$INPUT" --out-dir "$WORK/out" --policy "$WORK/policy.json"
why=""
if [ "$CODE" -ne 0 ]; then why="exit $CODE: $(head -c 300 "$ERR")"
elif [ -s "$ERR" ]; then why="stderr not empty: $(head -c 300 "$ERR")"
elif ! json_check "$OUT" 'm.schemaVersion === 1 && m.artifacts.map(a => a.path).join() === "image-320.webp,image-640.webp"'; then why="stdout is not the expected manifest"
elif [ ! -f "$WORK/out/image-320.webp" ] || [ ! -f "$WORK/out/image-640.webp" ] || [ ! -f "$WORK/out/manifest.json" ]; then why="artifact or manifest.json missing in out dir"
elif ! cmp -s <(node -e 'process.stdout.write(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1]))))' "$OUT") \
              <(node -e 'process.stdout.write(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1]))))' "$WORK/out/manifest.json"); then why="stdout manifest differs from manifest.json"
fi
result "compile succeeds: exit 0, empty stderr, stdout manifest == manifest.json, 2 artifacts on disk" "$why"

# 2. Plan previews normalized widths, omittedWidths and matching cacheKey without writing an out dir
echo '{"widths":[320,640,2000],"formats":["webp"]}' >"$WORK/policy-plan.json"
run_cli plan-ok plan "$INPUT" --policy "$WORK/policy-plan.json"
why=""
if [ "$CODE" -ne 0 ]; then why="exit $CODE: $(head -c 300 "$ERR")"
elif [ -s "$ERR" ]; then why="stderr not empty: $(head -c 300 "$ERR")"
elif ! json_check "$OUT" 'm.schemaVersion === 1 && m.policy.widths.join() === "320,640" && m.omittedWidths.join() === "2000"'; then why="stdout is not the expected plan"
elif ! node -e '
  const fs = require("node:fs");
  const plan = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const manifest = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const hex64 = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
  process.exit(hex64(plan.cacheKey) && plan.cacheKey === manifest.cacheKey ? 0 : 1);
' "$OUT" "$WORK/out/manifest.json"; then why="plan/manifest cacheKey missing, not 64-char hex, or mismatched"
fi
result "plan succeeds: exit 0, empty stderr, omittedWidths [2000], 64-hex cacheKey == compile manifest" "$why"

# 3. Placeholder
echo '{"widths":[320],"placeholder":true}' >"$WORK/policy-ph.json"
run_cli placeholder compile "$INPUT" --out-dir "$WORK/out-ph" --policy "$WORK/policy-ph.json"
why=""
if [ "$CODE" -ne 0 ]; then why="exit $CODE: $(head -c 300 "$ERR")"
elif ! json_check "$OUT" 'm.placeholder && m.placeholder.path === "placeholder.webp" && m.placeholder.dataUrl.startsWith("data:image/webp;base64,")'; then why="manifest has no webp placeholder"
elif [ ! -f "$WORK/out-ph/placeholder.webp" ]; then why="placeholder.webp missing"
fi
result "placeholder:true writes placeholder.webp and reports it in the manifest" "$why"

# 3. Planning failure (empty widths) publishes nothing
echo '{"widths":[]}' >"$WORK/policy-empty.json"
run_cli empty compile "$INPUT" --out-dir "$WORK/out-empty" --policy "$WORK/policy-empty.json"
why=""
if [ "$CODE" -ne 1 ]; then why="expected exit 1, got $CODE"
elif ! grep -q '\[E400\]' "$ERR"; then why="stderr lacks [E400]: $(head -c 300 "$ERR")"
elif [ -s "$OUT" ]; then why="stdout not empty"
elif [ -e "$WORK/out-empty" ]; then why="out dir was created"
fi
result "widths [] fails: exit 1, [E400] on stderr, empty stdout, no out dir" "$why"

# 4. Existing output directory is refused
mkdir -p "$WORK/out-exists"
run_cli exists compile "$INPUT" --out-dir "$WORK/out-exists" --policy "$WORK/policy.json"
why=""
if [ "$CODE" -ne 1 ]; then why="expected exit 1, got $CODE"
elif ! grep -q '\[E301\]' "$ERR"; then why="stderr lacks [E301]: $(head -c 300 "$ERR")"
elif [ -n "$(ls -A "$WORK/out-exists")" ]; then why="existing directory was written to"
fi
result "existing out dir is refused: exit 1, [E301], directory left empty" "$why"

# 5. Usage errors exit 2 and print the Usage line
run_cli noargs
why=""
if [ "$CODE" -ne 2 ]; then why="expected exit 2, got $CODE"
elif [ "$(sed -n 1p "$ERR")" != "Expected the compile command and exactly one input path." ]; then why="line 1: $(sed -n 1p "$ERR")"
elif ! sed -n 2p "$ERR" | grep -q '^Usage: lazy-image compile'; then why="line 2 is not the Usage line"
fi
result "no arguments: exit 2, message on line 1, Usage on line 2" "$why"

run_cli nopolicy compile "$INPUT" --out-dir "$WORK/out-np"
why=""
if [ "$CODE" -ne 2 ]; then why="expected exit 2, got $CODE"
elif ! grep -q '^Usage: lazy-image compile' "$ERR"; then why="no Usage line on stderr"
elif [ -e "$WORK/out-np" ]; then why="out dir was created"
fi
result "missing --policy: exit 2 with Usage line, no out dir" "$why"

printf '{not json' >"$WORK/policy-bad.json"
run_cli badjson compile "$INPUT" --out-dir "$WORK/out-bad" --policy "$WORK/policy-bad.json"
why=""
if [ "$CODE" -ne 2 ]; then why="expected exit 2, got $CODE"
elif [ -s "$OUT" ]; then why="stdout not empty"
elif ! sed -n 1p "$ERR" | grep -q '^Policy JSON is invalid: '; then why="stderr line 1 is not 'Policy JSON is invalid: ...'"
elif ! sed -n 2p "$ERR" | grep -q '^Usage: lazy-image compile'; then why="stderr line 2 is not the Usage line"
elif [ -e "$WORK/out-bad" ]; then why="out dir was created"
fi
result "invalid policy JSON: exit 2, empty stdout, 'Policy JSON is invalid' then Usage on stderr, no out dir" "$why"

run_cli plan-outdir plan "$INPUT" --policy "$WORK/policy.json" --out-dir "$WORK/out-plan"
why=""
if [ "$CODE" -ne 2 ]; then why="expected exit 2, got $CODE"
elif [ -s "$OUT" ]; then why="stdout not empty"
elif [ "$(sed -n 1p "$ERR")" != "plan does not accept --out-dir." ]; then why="line 1: $(sed -n 1p "$ERR")"
elif ! sed -n 2p "$ERR" | grep -q '^Usage: lazy-image compile'; then why="line 2 is not the Usage line"
elif [ -e "$WORK/out-plan" ]; then why="out dir was created"
fi
result "plan --out-dir is refused: exit 2, 'plan does not accept --out-dir.' then Usage on stderr, no out dir" "$why"

echo "SUMMARY: $pass pass, $fail fail, $skipped skip"
[ "$fail" -eq 0 ]
