'use strict';

// Tests for scripts/check-dev-instructions.cjs. In the checked docs, a line that
// begins with `- **{tool}**:` must equal the fixed line built from the sources;
// every other line is ignored.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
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
// bddfae84 (#943 merged): ssim.js 5.0.1 declares >=22.14.
const AT_943 = sourcesAt({ ssim: { spec: '^5.0.1', lock: { version: '5.0.1', engines: { node: '>=22.14' } } } });

function toolsFor(text, facts) {
  return checkText(text, facts).map((finding) => finding.tool);
}

// Fixed lines for the AT_943 fixture sources. The CLI tests below run on a
// copy of the live repository and derive their lines from its sources.
const NODE_LINE = '- **Node.js**: >= 22 for the published package (Node.js 22+); ^22.14.0 || >=23.5.0 for development';
const RUST_LINE = '- **Rust**: >= 1.88';

const STALE_NODE_LINE = '- **Node.js**: >= 22 for the published package (Node.js 22+); ^22.13.0 || >=23.5.0 for development';

test('one fixed line per tool, built from the sources', () => {
  assert.deepEqual(Object.fromEntries(notations(AT_943).map((tool) => [tool.name, tool.line])), {
    'Node.js': NODE_LINE,
    Rust: RUST_LINE,
    npm: null,
    npx: null,
    '@napi-rs/cli': '- **@napi-rs/cli**: 3.11.1',
    '@types/node': '- **@types/node**: 25.9.3',
    sharp: '- **sharp**: 0.35.5',
    'ssim.js': '- **ssim.js**: 5.0.1',
    typescript: '- **typescript**: 5.9.3',
  });
  assert.equal(notations(AT_942).find((tool) => tool.name === 'Node.js').line, STALE_NODE_LINE);
});

for (const { name, line } of notations(AT_943).filter((tool) => tool.line !== null)) {
  test(`accepts the fixed line of ${name}`, () => {
    assert.deepEqual(checkText(line, AT_943), []);
  });
}

const ACCEPTED = [
  ['all fixed lines with CRLF line ends', `${NODE_LINE}\r\n${RUST_LINE}\r\n`],
  // The documented limit: a stale version in any other shape is not detected.
  ['a stale version in prose', 'Building needs Node.js 18 or newer and Rust 1.70+.'],
  ['a stale version in a list item without the label', '- Node.js 18+ on PATH'],
  ['a stale version in a table row', '| **Rust** | 1.70 |'],
  ['a stale version in a code block', '```bash\nnode --version  # v18 or newer\n```'],
  ['a stale version under another list marker', '* **Rust**: >= 1.70'],
  ['a stale version after a label that is not a covered tool', '- **Native build fails**: Ensure Node.js 22+, Rust 1.70+'],
  ['a label that only starts with a tool name', '- **Rust toolchain**: 1.70'],
  ['npm in prose', '- npm is included with Node.js'],
];

for (const [where, text] of ACCEPTED) {
  test(`accepts ${where}`, () => {
    assert.deepEqual(checkText(text, AT_943), []);
  });
}

const REJECTED = [
  // The development range left behind when ssim.js 5 raised it (#943).
  ['a stale Node.js development range', STALE_NODE_LINE, 'Node.js'],
  ['a stale Node.js published floor', NODE_LINE.replace('>= 22', '>= 20'), 'Node.js'],
  ['a stale Rust version', '- **Rust**: >= 1.70', 'Rust'],
  ['a stale @napi-rs/cli version', '- **@napi-rs/cli**: 3.9.0', '@napi-rs/cli'],
  ['a stale @types/node version', '- **@types/node**: 22.0.0', '@types/node'],
  ['a stale sharp version', '- **sharp**: 0.34.0', 'sharp'],
  ['a stale ssim.js version', '- **ssim.js**: 3.5.0', 'ssim.js'],
  ['a stale typescript version', '- **typescript**: 5.6.3', 'typescript'],
  ['an npm version', '- **npm**: 10', 'npm'],
  ['an npm line without a version', '- **npm**: included with Node.js', 'npm'],
  ['an npx version', '- **npx**: 10', 'npx'],
  ['text after the fixed line', `${RUST_LINE} or newer`, 'Rust'],
  ['a trailing space', `${RUST_LINE} `, 'Rust'],
  ['text after the fixed Node.js line', `${NODE_LINE} (recommended)`, 'Node.js'],
  ['a fixed-shape line without a value', '- **Rust**:', 'Rust'],
  ['a stale version in another letter case', '- **RUST**: >= 1.70', 'Rust'],
  ['the current version under a label in another letter case', '- **rust**: >= 1.88', 'Rust'],
  ['an indented stale version', '  - **Rust**: >= 1.70', 'Rust'],
  ['an indented copy of the fixed line', `\t${RUST_LINE}`, 'Rust'],
];

for (const [where, text, tool] of REJECTED) {
  test(`flags ${where}`, () => {
    assert.deepEqual(toolsFor(text, AT_943), [tool]);
  });
}

test('findings carry line, tool, found text and the expected line', () => {
  assert.deepEqual(checkText(`intro\r\n${NODE_LINE}\r\n  - **Rust**: >= 1.70\r\n\r\n- **npm**: 10\r\n`, AT_943), [
    { line: 3, tool: 'Rust', found: '  - **Rust**: >= 1.70', expected: RUST_LINE },
    { line: 5, tool: 'npm', found: '- **npm**: 10', expected: null },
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

const SKILL = '.cursor/skills/verify-lazy-image/SKILL.md';
const DOCS = ['AGENTS.md', 'CONTRIBUTING.md', 'docs/TROUBLESHOOTING.md', SKILL];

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
  const live = Object.fromEntries(notations(loadFacts(root)).map((tool) => [tool.name, tool.line]));
  // Runs the CLI with text appended to one doc of the copy, then restores it.
  const cliWith = (file, text) => {
    const target = path.join(root, file);
    const original = fs.readFileSync(target, 'utf8');
    const kept = original.replace(/\n?$/, '\n');
    try {
      fs.writeFileSync(target, `${kept}${text}\n`);
      return { ...cli(root), line: kept.split('\n').length };
    } finally {
      fs.writeFileSync(target, original);
    }
  };
  try {
    test('CLI exits 0 on an unmodified copy of the repository', () => {
      const run = cli(root);
      assert.equal(run.status, 0, run.stdout + run.stderr);
    });
    for (const file of DOCS) {
      test(`CLI reports a stale fixed-shape line in ${file}`, () => {
        const run = cliWith(file, '- **Rust**: >= 1.70');
        assert.equal(run.status, 1, run.stdout + run.stderr);
        assert.ok(run.stderr.includes(`${file}:${run.line}: [fixed-line-mismatch] Rust: the whole line must be "${live.Rust}"; found "- **Rust**: >= 1.70"`), run.stderr);
      });
    }
    test('CLI reports an npm line without an expected line', () => {
      const run = cliWith('CONTRIBUTING.md', '- **npm**: 10');
      assert.equal(run.status, 1, run.stdout + run.stderr);
      assert.ok(run.stderr.includes('npm: no "- **npm**:" line is accepted (no source pins npm); found "- **npm**: 10"'), run.stderr);
    });
    test('CLI accepts the fixed lines built from the copied sources', () => {
      const run = cliWith(SKILL, Object.values(live).filter((line) => line !== null).join('\n'));
      assert.equal(run.status, 0, run.stdout + run.stderr);
    });
    test('CLI accepts a stale version in prose, the documented limit', () => {
      const run = cliWith('CONTRIBUTING.md', 'Building needs Node.js 18 and Rust 1.70.');
      assert.equal(run.status, 0, run.stdout + run.stderr);
    });
    for (const name of ['setup.md', 'setup.MD', 'setup.Markdown']) {
      test(`CLI checks a skill file named ${name}`, () => {
        const relative = `.cursor/skills/verify-lazy-image/features/${name}`;
        const target = path.join(root, relative);
        try {
          fs.writeFileSync(target, '- **Rust**: >= 1.70\n');
          const run = cli(root);
          assert.equal(run.status, 1, run.stdout + run.stderr);
          assert.ok(run.stderr.includes(`${relative}:1: [fixed-line-mismatch] Rust`), run.stderr);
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
