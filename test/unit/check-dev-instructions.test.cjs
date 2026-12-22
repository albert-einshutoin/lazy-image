'use strict';

// Regression fixtures for scripts/check-dev-instructions.cjs. A toolchain
// version may appear in the checked docs only as its whole fixed line; every
// other version text on a line naming a covered tool, or on another line of
// the same block of non-blank lines, is a finding. Past
// mistakes are doc lines copied verbatim from the commit named next to them
// and are checked against the toolchain sources as they were at that commit.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  blocks,
  buildFacts,
  checkText,
  loadFacts,
  formatRange,
  notations,
  parseRange,
  parseRustVersion,
  satisfies,
} = require('../../scripts/check-dev-instructions.cjs');

let failures = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`not ok - ${name}\n${error.message}`);
  }
}

// package.json engines/devDependencies, package-lock.json direct devDependency
// entries and Cargo.toml rust-version, copied from the named commits.
function sourcesAt({ ssim }) {
  return buildFacts({
    packageJson: {
      engines: { node: '>= 22' },
      devDependencies: { '@napi-rs/cli': '3.11.1', '@types/node': '^25.9.3', sharp: '^0.35.5', 'ssim.js': ssim.spec, typescript: '^5.6.3' },
    },
    lockPackages: {
      'node_modules/@napi-rs/cli': { version: '3.11.1', engines: { node: '^20.17.0 || ^22.13.0 || >= 23.5.0' } },
      'node_modules/@types/node': { version: '25.9.3' },
      'node_modules/sharp': { version: '0.35.5', engines: { node: '>=20.9.0' } },
      'node_modules/ssim.js': ssim.lock,
      'node_modules/typescript': { version: '5.9.3', engines: { node: '>=14.17' } },
    },
    rustVersion: '1.88',
  });
}

// 2e9ed775 (#942 before e4b422dd): ssim.js 3.5.0 declares no engines.
const AT_942 = sourcesAt({ ssim: { spec: '^3.5.0', lock: { version: '3.5.0' } } });
// 3a6f55a5 (#943 first commit), bddfae84 (#943 merged, before #944) and
// 96051418 (main before this check): ssim.js 5.0.1 declares >=22.14.
const AT_943 = sourcesAt({ ssim: { spec: '^5.0.1', lock: { version: '5.0.1', engines: { node: '>=22.14' } } } });

function toolsFor(text, facts) {
  return checkText(text, facts).map((finding) => finding.tool);
}

// Fixed lines for the AT_943 fixture sources. The CLI tests below run on a
// copy of the live repository and derive their lines from its sources.
const NODE_LINE = '- **Node.js**: >= 22 for the published package (Node.js 22+); ^22.14.0 || >=23.5.0 for development';
const RUST_LINE = '- **Rust**: >= 1.88';

test('one fixed notation per tool, built from the sources', () => {
  const lines = Object.fromEntries(notations(AT_943).map((tool) => [tool.name, tool.lines]));
  assert.deepEqual(lines['Node.js'], [NODE_LINE]);
  assert.deepEqual(lines.Rust, [RUST_LINE]);
  assert.deepEqual(lines.npm, []);
  assert.deepEqual(lines['@napi-rs/cli'], ['- **@napi-rs/cli**: 3.11.1']);
  assert.deepEqual(lines['ssim.js'], ['- **ssim.js**: 5.0.1']);
  assert.deepEqual(notations(AT_942).find((tool) => tool.name === 'Node.js').lines,
    ['- **Node.js**: >= 22 for the published package (Node.js 22+); ^22.13.0 || >=23.5.0 for development']);
});

const PAST_MISTAKES = [
  // (1) #942: verifier FAIL at 2e9ed775, fixed in e4b422dd.
  ['#942 CONTRIBUTING.md:25 @ 2e9ed775', AT_942, '- **Development builds**: ^22.13.0 || >=23.5.0 for `@napi-rs/cli` 3.9.0', ['@napi-rs/cli']],
  ['#942 CONTRIBUTING.md:273 @ 2e9ed775', AT_942, '- **開発用build**: `@napi-rs/cli` 3.9.0には ^22.13.0 || >=23.5.0 が必要', ['@napi-rs/cli']],
  // (2) #944: pre-fix skill text at bddfae84.
  ['#944 SKILL.md:16 @ bddfae84', AT_943, '- Node.js 22.14+ on PATH (dev dependencies `@napi-rs/cli` 3.11.1 and `ssim.js` 5 need it)', ['Node.js', '@napi-rs/cli', 'ssim.js']],
  ['#944 SKILL.md:38 @ bddfae84', AT_943, 'node --version                                                  # v22.14 or newer', ['Node.js']],
  ['#944 SKILL.md:46 @ bddfae84 (Doctor)', AT_943, '- `v22.` or higher', ['Node.js']],
  ['#944 features/README.md:10 @ bddfae84', AT_943, '- Node.js 22.14+; fixtures present in `test/fixtures/`', ['Node.js']],
  // (3) #943: the development range left at ^22.13.0 after ssim.js 5 (3a6f55a5).
  ['#943 CONTRIBUTING.md:25 @ 3a6f55a5', AT_943, '- **Development builds**: ^22.13.0 || >=23.5.0 for `@napi-rs/cli` 3.11.1', ['@napi-rs/cli']],
  ['#943 CONTRIBUTING.md:273 @ 3a6f55a5', AT_943, '- **開発用build**: `@napi-rs/cli` 3.11.1には ^22.13.0 || >=23.5.0 が必要', ['@napi-rs/cli']],
  // (4) docs/TROUBLESHOOTING.md:44 at 96051418.
  ['TROUBLESHOOTING.md:44 @ 96051418', AT_943, '- **Native build fails**: Ensure Node.js 22+, Rust 1.70+, and (for mozjpeg SIMD) nasm. For libavif, cmake is required.', ['Node.js', 'Rust']],
  // Lines the free-text parser of earlier rounds accepted although they were
  // true; under the fixed notation they fail too.
  ['#942 fix e4b422dd', AT_942, '- **Development builds**: ^22.13.0 || >=23.5.0 for `@napi-rs/cli` 3.11.1', ['@napi-rs/cli']],
  ['published floor, free form', AT_943, '- Published package requires **Node.js**: >= 22', ['Node.js']],
  ['Rust floor, free form', AT_943, '- Rust toolchain (`cargo --version`; Cargo.toml declares 1.88+)', ['Rust']],
];

for (const [where, facts, line, tools] of PAST_MISTAKES) {
  test(`flags ${where}`, () => {
    assert.deepEqual(toolsFor(line, facts), tools);
  });
}

const ACCEPTED = [
  ['Node.js fixed line', NODE_LINE],
  ['Rust fixed line', RUST_LINE],
  ['devDependency fixed line', '- **@napi-rs/cli**: 3.11.1'],
  ['a tool named without version text', 'Put Node.js on PATH and run `npm ci`, then `cargo test`.'],
  ['version text naming no tool', 'Quality must be >= 50 and widths 1-100.'],
  ['a .node file name is not Node.js', 'Check that `lazy-image.darwin-arm64.node` is about 12 MiB.'],
  ['emphasis is not a wildcard', 'Install **Node.js** and *Rust* first.'],
  ['an underscore inside a word keeps node_modules apart', 'Delete node_modules/.cache when it exceeds 2 GiB.'],
  ['spelled-out numbers are not checked', 'Node.js twenty-two'],
  ['a tool line next to fixed lines only', `${NODE_LINE}\n${RUST_LINE}\n- Put Node.js on PATH and Rust via rustup.`],
  ['a blank line between a tool and version text', 'Run `npm ci` first.\n\nQuality is 80 by default.'],
  ['single-asterisk emphasis on Japanese text', 'Node.js は *必須* です。'],
  ['single-asterisk emphasis touching Japanese prose', 'Node.jsは*必須*です。'],
  ['single-asterisk emphasis on brackets, quotes and code', 'Node.js: *「必須」* and *"required"* and *`npm ci`*'],
  ['strong emphasis inside single-asterisk emphasis', 'Node.js は *必ず **先に** 入れる* こと。'],
  ['a scoped package that is not a devDependency', 'Install @other/node 20.'],
  ['a longer hyphenated name', 'Use node-gyp 10 and cargo-audit 0.21.'],
];

for (const [where, line] of ACCEPTED) {
  test(`accepts ${where}`, () => {
    assert.deepEqual(checkText(line, AT_943), []);
  });
}

const REJECTED = [
  ['text after the fixed line', `${RUST_LINE} or newer`, ['Rust']],
  ['fixed line with another indentation', `  ${RUST_LINE}`, ['Rust']],
  ['fixed line written for older sources', '- **Node.js**: >= 22 for the published package (Node.js 22+); ^22.13.0 || >=23.5.0 for development', ['Node.js']],
  ['devDependency at another version', '- **@napi-rs/cli**: 3.10.0', ['@napi-rs/cli']],
  ['npm has no fixed notation', 'Use npm 10 or newer.', ['npm']],
  ['soft-wrapped continuation', 'Building needs Node.js\nversion 22 or newer.', ['Node.js']],
  ['soft wrap starting with an upper bound', 'Node.js\n<22 is required for development.', ['Node.js']],
  ['soft wrap starting with an inline tag', 'Rust\n<code>1.70</code> or newer', ['Rust']],
  ['soft wrap starting with a number other than 1.', 'Node.js\n22. is the floor', ['Node.js']],
  // A marker cannot be told apart from a version that starts a line.
  ['an ordered list item naming a tool', '2. Install Node.js', ['Node.js']],
  ['soft wrap starting with a pipe and no table', 'Node.js\n| 22 or newer', ['Node.js']],
  ['indented soft wrap', 'Node.js\n    - 22', ['Node.js']],
  ['a version in a code fence', '```sh\nnode --version  # v22.14 or newer\n```', ['Node.js']],
  ['package.json engines in prose', '`engines.node` in package.json is >= 22', ['Node.js']],
  ['standalone x', 'Node.js x', ['Node.js']],
  ['fullwidth wildcard', 'Node.js ＊', ['Node.js']],
  ['fullwidth digits', 'Node.js ２２', ['Node.js']],
  ['two tools on one line', 'Node.js 22 and Rust 1.88', ['Node.js', 'Rust']],
  ['underscore emphasis around the tool name', '__Node.js__ `>= 22`', ['Node.js']],
  ['single underscore emphasis', '_Rust_ 1.88', ['Rust']],
  ['Japanese particle after the tool name', 'Rustは1.70以上が必要です。', ['Rust']],
  ['Japanese particle before the tool name', '開発にはNode.js 20が必要。', ['Node.js']],
  ['underscore emphasis touching Japanese', '__Node.js__は22以上', ['Node.js']],
  ['version glued to the tool name', 'Rust1.70', ['Rust']],
  ['devDependency inside Japanese prose', '開発にはsharpの0.34が必要', ['sharp']],
  ['blockquote soft wrap after Node.js', '> Node.js\n> 20 or newer is required for development.', ['Node.js']],
  ['blockquote soft wrap after Rust', '> Building requires Rust\n> 1.70 or newer.', ['Rust']],
  ['nested list item below the tool', '- Node.js\n  - 20 or newer', ['Node.js']],
  ['nested list item naming the tool', '- Requirements (2026)\n  - Rust toolchain', ['Rust']],
  ['HTML block below the tool', 'Rust\n<div>1.70 or newer</div>', ['Rust']],
  ['HTML block naming the tool', '<details><summary>Node.js</summary>\n<p>20 or newer</p>\n</details>', ['Node.js']],
  ['heading above the version', '## Node.js\n22 or newer', ['Node.js']],
  ['a step comment above a command in a code fence', '```bash\n# 2. Install dependencies\nnpm install\n```', ['npm']],
  ['a table row next to a row with digits', '| Node.js | required |\n| Rust | 1.70 |', ['Node.js', 'Rust']],
  ['a relative path to a named file', 'The published runtime minimum in ./package.json is >= 18.', ['Node.js']],
  ['a nested path to a named file', 'See wasm/Cargo.toml: 1.70', ['Rust']],
  ['a slash between two names', 'Install Python/Rust 1.70+ before building.', ['Rust']],
  ['slashes between covered tools', 'Node.js/Rust/npm 10', ['Node.js', 'Rust', 'npm']],
  ['a version joined to the name by a hyphen', 'Install Rust-1.70 before building.', ['Rust']],
  ['a release archive name', 'Download node-v20.11.0-darwin-arm64.tar.gz.', ['Node.js']],
  ['strong emphasis on x', 'Node.js **x** is required for development.', ['Node.js']],
  ['emphasis on x', 'Node.js *x* is required.', ['Node.js']],
  ['strong emphasis on a fullwidth wildcard', 'Node.js **＊** is required.', ['Node.js']],
  ['strong emphasis on an escaped wildcard', 'Node.js **\\*** is required.', ['Node.js']],
  ['strong emphasis on a wildcard in code', 'Node.js **`*`** is required.', ['Node.js']],
  ['a run of asterisks touching no text', 'Node.js ***** is required.', ['Node.js']],
  // Two literal wildcards on one line are not one emphasis span.
  ['two wildcards in code', 'Node.js `*` or `*`', ['Node.js']],
  ['two wildcards in brackets', 'Node.js (*) or (*)', ['Node.js']],
  ['two wildcards in quotes', 'Node.js "*" or "*"', ['Node.js']],
  ['two wildcards before punctuation', 'Node.jsは*、npmは*。', ['Node.js', 'npm']],
  ['two wildcards after spaces', 'Node.js *, npm *', ['Node.js', 'npm']],
  ['a wildcard next to emphasis', 'Node.js は *必須* で * を許容', ['Node.js']],
  ['a fixed line does not hide a split below it', `${RUST_LINE}\nNode.js\n20 or newer`, ['Node.js']],
];

for (const [where, text, tools] of REJECTED) {
  test(`flags ${where}`, () => {
    assert.deepEqual(toolsFor(text, AT_943), tools);
  });
}

test('findings carry line, tool, found text and the expected notation', () => {
  const [node, npm] = checkText('intro\n\nNode.js 22.x\n\nnpm 10\n', AT_943);
  assert.deepEqual(node, { line: 3, tool: 'Node.js', found: 'Node.js 22.x', expected: NODE_LINE });
  assert.deepEqual(npm, { line: 5, tool: 'npm', found: 'npm 10', expected: null });
});

test('a finding points at the physical line naming the tool in a soft wrap', () => {
  const findings = checkText('Node.js ＞＝22\nRust 1.87+\n', AT_943);
  assert.deepEqual(findings.map((finding) => [finding.line, finding.tool]), [[1, 'Node.js'], [2, 'Rust']]);
});

test('a split finding names the line holding the version text', () => {
  assert.deepEqual(checkText('> Building requires Rust\n> 1.70 or newer.\n', AT_943), [{
    line: 1, tool: 'Rust', found: '> Building requires Rust', versionLine: 2, versionText: '> 1.70 or newer.', expected: RUST_LINE,
  }]);
});

test('blocks are runs of non-blank lines whatever their markers', () => {
  assert.deepEqual(blocks('a\n> b\n- c\n```\n<div>\n\n  \ne\n').map((block) => block.map((entry) => entry.line)), [
    [1, 2, 3, 4, 5], [8],
  ]);
});

test('development range is the intersection of the engines sources', () => {
  assert.equal(AT_942.dev.text, '^22.13.0 || >=23.5.0');
  assert.equal(AT_943.dev.text, '^22.14.0 || >=23.5.0');
});

test('Doctor range algebra follows npm partial bounds', () => {
  assert.equal(formatRange(parseRange('<=22')), '>=0.0.0 <23.0.0');
  assert.ok(satisfies(AT_943.dev.range, 'v22.14.0'));
  assert.ok(!satisfies(AT_943.dev.range, 'v22.13.9'));
  assert.ok(!satisfies(AT_943.dev.range, 'v23.4.0'));
  assert.ok(satisfies(AT_943.dev.range, 'v24.22.1'));
  assert.throws(() => parseRange('>=22.0.0-beta'), /unsupported comparator/);
});

// Cargo.toml text -> the rust-version Cargo reads, or null when the check must
// stop with a source error instead of guessing.
const CARGO_TOML = [
  ['a plain value', '[package]\nname = "a"\nrust-version = "1.89"\n', '1.89'],
  ['a trailing comment', '[package]\nrust-version = "1.89" # MSRV\n', '1.89'],
  ['CRLF line ends', '[package]\r\nrust-version = "1.89"\r\n', '1.89'],
  ['a comment after the header', '[package] # main\nrust-version = "1.89"\n', '1.89'],
  ['spaces inside the header', '[ package ]\nrust-version="1.89"', '1.89'],
  ['a literal string and a quoted key', "[package]\n'rust-version' = '1.89'\n", '1.89'],
  ['a dotted key at the root', 'package.rust-version = "1.89"\n', '1.89'],
  ['an old value inside a multi-line basic string', '[package]\ndescription = """\nrust-version = "1.88"\n"""\nrust-version = "1.89"\n', '1.89'],
  ['an old value inside a multi-line literal string', "[package]\ndescription = '''\nrust-version = \"1.88\"\n'''\nrust-version = \"1.89\"\n", '1.89'],
  ['a table header inside a multi-line string', '[package]\ndescription = """\n[lib]\n"""\nrust-version = "1.89"\n', '1.89'],
  ['a [package] header inside a multi-line string', '[lib]\ndoc = """\n[package]\nrust-version = "1.88"\n"""\n[package]\nrust-version = "1.89"\n', '1.89'],
  ['an escaped quote before the end of a string', '[package]\ndescription = "a \\" # b"\nrust-version = "1.89"\n', '1.89'],
  ['a multi-line string ending in a quote', '[package]\ndescription = """say "hi""""\nrust-version = "1.89"\n', '1.89'],
  ['arrays with comments, brackets and line starts like headers', '[package]\ninclude = [\n  "a]", # ]\n  "[b]",\n]\nrust-version = "1.89"\n', '1.89'],
  ['a commented-out old value', '[package]\n# rust-version = "1.88"\nrust-version = "1.89"\n', '1.89'],
  ['the same key in another table', '[package.metadata.x]\nrust-version = "1.88"\n[[bin]]\nrust-version = "1.87"\n[package]\nrust-version = "1.89"\n', '1.89'],
  ['no rust-version', '[package]\nname = "a"\n', null],
  ['only a commented-out value', '[package]\n# rust-version = "1.88"\n', null],
  ['a value inherited from the workspace', '[package]\nrust-version.workspace = true\n', null],
  ['a value that is not a string', '[package]\nrust-version = 1.89\n', null],
  ['a duplicate key', '[package]\nrust-version = "1.88"\nrust-version = "1.89"\n', null],
  ['an unterminated string', '[package]\nrust-version = "1.89"\ndescription = """\n', null],
  ['text after the value', '[package]\nrust-version = "1.89" "1.88"\n', null],
];

for (const [where, text, expected] of CARGO_TOML) {
  test(`rust-version from Cargo.toml with ${where}: ${expected ?? 'source error'}`, () => {
    if (expected === null) assert.throws(() => parseRustVersion(text), /Cargo\.toml/);
    else assert.equal(parseRustVersion(text), expected);
  });
}

// Verifier mutations on #946 (rows 1-9 @ e0742f3, 10-14 @ 4f97f27, 15-25 @
// 6c9a1e1, 26-28 writer rows, 29-35 @ a70148c): each line is appended to one
// doc in a copy of the repository and the CLI exit code is compared (0 pass,
// 1 finding). Only rows 29 and ja-emphasis state no version, so only they pass.
const SKILL = '.cursor/skills/verify-lazy-image/SKILL.md';
const C = 'CONTRIBUTING.md';
const T = 'docs/TROUBLESHOOTING.md';
const VERIFIER_MUTATIONS = [
  [1, T, 'Rust 1.87+', 1],
  [2, C, '開発には `@napi-rs/cli` 3.10.0 が必要。', 1],
  [3, SKILL, 'Node.js `^22.13.0 || >=23.5.0`', 1],
  [4, C, 'Rust 1.88以上', 1],
  [5, SKILL, 'Node.js `>=22.14 <23 || >=23.5`', 1],
  [6, C, 'Development builds require Node.js >=22 (same floor as the published package).', 1],
  [7, SKILL, 'Node.js `^22.14.0 || >=23.5.0 || *`', 1],
  [8, T, 'Rust `>=1.88.0-rc.1`', 1],
  [9, SKILL, 'Node.js `^22.14.0` or `>=23.5.0`', 1],
  [10, C, 'このリポジトリで npm ci を実行するには Node.js `>=22` が必要（公開パッケージと同じ）。', 1],
  [11, SKILL, 'Node.js `^22.14.0` または `>=24`', 1],
  [12, SKILL, 'Node.js `^22.14.0 || >=23.5.0 !=24.0.0`', 1],
  [13, SKILL, 'Node.js `^22.14.0` もしくは `>=23.5.0`', 1],
  [14, C, '公開パッケージには Node.js `>=22` が必要。', 1],
  [15, C, 'Published package requires Node.js >=21', 1],
  [16, C, 'For npm ci: Published package requires Node.js >=22', 1],
  [17, C, 'Published package requires Node.js >=22 for npm ci', 1],
  [18, C, '1. **公開パッケージの要件:** __Node.js__ `>= 22`。', 1],
  [19, SKILL, 'Node.js `^22.14.0 || =>23.5.0`', 1],
  [20, SKILL, 'Node.js `^22.14.0 || >=23.5.0` && !=24.0.0', 1],
  [21, SKILL, 'Node.js ^22.14.0 || >=23.5.0 && *', 1],
  [22, SKILL, 'Node.js !=24.0.0', 1],
  [23, SKILL, 'Node.js ≤22.0.0', 1],
  [24, C, 'Published package requires Node.js `>=22*`', 1],
  [25, C, 'Published package requires Node.js `>=22` `>=0`', 1],
  [26, SKILL, 'Node.js ≥22.14', 1],
  [27, SKILL, 'Node.js 22.x', 1],
  [28, SKILL, 'Node.js >= 22 && < 24', 1],
  [29, SKILL, 'Put Node.js on PATH before running Doctor.', 0],
  [30, SKILL, 'Node.js `>=23.5.0 || >=22.14.0 <23.0.0`', 1],
  [31, SKILL, 'Node.js ＞＝22\nRust 1.87+', 1],
  [32, SKILL, 'Node.js *', 1],
  [33, SKILL, 'Node.js **^22.14.0 || >=23.5.0**', 1],
  [34, SKILL, 'Node.js ^22.14.0 || >=23.5.0 または 22', 1],
  [35, SKILL, 'Node.js ＞＝22\nRust 1.88.0-rc.1', 1],
  // Codex review on #946 @ 2f19a439: Japanese prose touching the tool name.
  ['codex-ja-1', C, 'Rustは1.70以上が必要です。', 1],
  ['codex-ja-2', C, '開発にはNode.js 20が必要。', 1],
  // Codex review on #946 @ 83ccaada: a soft wrap that starts with `<`.
  ['codex-wrap', C, 'Node.js\n<22 is required for development.', 1],
  // Codex review on #946 @ d4d7a44e: blockquote continuations.
  ['codex-quote-node', C, '> Node.js\n> 20 or newer is required for development.', 1],
  ['codex-quote-rust', C, '> Building requires Rust\n> 1.70 or newer.', 1],
  ['nested-list', SKILL, '- Node.js\n  - 20 or newer', 1],
  // Codex verification and review on #946 @ 8cdca7bf.
  ['path-manifest', C, 'The published runtime minimum in ./package.json is >= 18.', 1],
  ['slash-rust', C, 'Install Python/Rust 1.70+ before building.', 1],
  ['ja-emphasis', C, 'Node.js は *必須* です。', 0],
  ['codex-strong-x', C, 'Node.js **x** is required for development.', 1],
  ['html-block', T, '<details>\n<summary>Rust</summary>\n1.70 or newer\n</details>', 1],
];

function repoCopy() {
  const repo = path.resolve(__dirname, '../..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-instructions-'));
  for (const entry of ['package.json', 'package-lock.json', 'Cargo.toml', 'AGENTS.md', 'CONTRIBUTING.md', 'docs/TROUBLESHOOTING.md', '.cursor/skills/verify-lazy-image']) {
    fs.cpSync(path.join(repo, entry), path.join(dir, entry), { recursive: true });
  }
  return dir;
}

function cli(root) {
  const script = path.resolve(__dirname, '../../scripts/check-dev-instructions.cjs');
  return spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });
}

{
  const root = repoCopy();
  // Expected lines come from the copied sources, so a synchronized toolchain
  // update (sources and docs moved together) keeps these tests passing.
  const liveTools = notations(loadFacts(root));
  const live = Object.fromEntries(liveTools.map((tool) => [tool.name, tool.lines[0]]));
  try {
    test('CLI exits 0 on an unmodified copy of the repository', () => {
      const run = cli(root);
      assert.equal(run.status, 0, run.stdout + run.stderr);
    });
    for (const [row, file, text, expected] of VERIFIER_MUTATIONS) {
      test(`verifier mutation ${row}: ${file} += ${JSON.stringify(text)} exits ${expected}`, () => {
        const target = path.join(root, file);
        const original = fs.readFileSync(target, 'utf8');
        const appended = original.replace(/\n?$/, '\n\n');
        const firstLine = appended.split('\n').length;
        try {
          fs.writeFileSync(target, `${appended}${text}\n`);
          const run = cli(root);
          assert.equal(run.status, expected, run.stdout + run.stderr);
          if (expected === 1) {
            // Every appended line that names a tool is reported with its own
            // file:line and the non-fixed-notation label.
            text.split('\n').forEach((line, offset) => {
              if (!liveTools.some((tool) => tool.words.test(line))) return;
              const at = `${file}:${firstLine + offset}: [non-fixed-notation] `;
              assert.ok(run.stderr.includes(at), `missing "${at}" in\n${run.stderr}`);
            });
          }
        } finally {
          fs.writeFileSync(target, original);
        }
      });
    }
    test('CLI prints the expected line for each finding', () => {
      const target = path.join(root, T);
      const original = fs.readFileSync(target, 'utf8');
      try {
        fs.writeFileSync(target, `${original.replace(/\n?$/, '\n\n')}Rust 1.87+\n\nnpm 10\n`);
        const run = cli(root);
        assert.equal(run.status, 1, run.stdout + run.stderr);
        assert.ok(run.stderr.includes(`[non-fixed-notation] Rust: write the version only as the whole line "${live.Rust}"; found "Rust 1.87+"`), run.stderr);
        assert.match(run.stderr, /\[non-fixed-notation\] npm: state no npm version \(no source pins one\); found "npm 10"/);
      } finally {
        fs.writeFileSync(target, original);
      }
    });
    test('CLI accepts the fixed lines built from the copied sources', () => {
      const target = path.join(root, SKILL);
      const original = fs.readFileSync(target, 'utf8');
      try {
        fs.writeFileSync(target, `${original.replace(/\n?$/, '\n\n')}${live['Node.js']}\n${live.Rust}\n`);
        const run = cli(root);
        assert.equal(run.status, 0, run.stdout + run.stderr);
      } finally {
        fs.writeFileSync(target, original);
      }
    });
    for (const name of ['setup.md', 'setup.MD', 'setup.Markdown']) {
      test(`CLI checks a skill file named ${name}`, () => {
        const relative = `.cursor/skills/verify-lazy-image/features/${name}`;
        const target = path.join(root, relative);
        try {
          fs.writeFileSync(target, 'Rust 1.70+\n');
          const run = cli(root);
          assert.equal(run.status, 1, run.stdout + run.stderr);
          assert.ok(run.stderr.includes(`${relative}:1: [non-fixed-notation] Rust`), run.stderr);
        } finally {
          fs.rmSync(target, { force: true });
        }
      });
    }
    test('CLI reads the rust-version Cargo reads', () => {
      const target = path.join(root, 'Cargo.toml');
      const original = fs.readFileSync(target, 'utf8');
      const current = loadFacts(root).rust.version;
      const line = `rust-version = "${current}"`;
      assert.equal(original.split(line).length, 2);
      try {
        fs.writeFileSync(target, original.replace(line, `${line} # MSRV`));
        const commented = cli(root);
        assert.equal(commented.status, 0, commented.stdout + commented.stderr);
        // The docs still state the old value, which now only a string holds.
        fs.writeFileSync(target, original.replace(line, `metadata.note = """\n${line}\n"""\nrust-version = "9.99"`));
        const raised = cli(root);
        assert.equal(raised.status, 1, raised.stdout + raised.stderr);
        assert.ok(raised.stderr.includes('"- **Rust**: >= 9.99"'), raised.stderr);
      } finally {
        fs.writeFileSync(target, original);
      }
    });
    test('CLI exits 2 when a source is missing', () => {
      fs.rmSync(path.join(root, 'Cargo.toml'));
      const run = cli(root);
      assert.equal(run.status, 2, run.stdout + run.stderr);
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.error(`${failures} test(s) failed`);
  process.exitCode = 1;
}
