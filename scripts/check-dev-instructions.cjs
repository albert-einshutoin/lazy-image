#!/usr/bin/env node
'use strict';

// Fails when development instructions state a toolchain version in any form
// other than the one fixed notation for that tool. Free-text version parsing
// is not attempted: the only accepted way to write a version is a whole line
// equal to the notation built from the sources below. Node built-ins only; no
// npm ci and no native build are needed.
//
// Sources:
//   package.json        engines.node (published floor), devDependencies names
//   package-lock.json   installed version and engines.node of each direct
//                       devDependency
//   Cargo.toml          [package] rust-version
//
// Fixed notation, one per tool. Each is a whole Markdown list line; the
// values come from the sources, so the expected line is printed on failure:
//   Node.js   - **Node.js**: {engines.node} for the published package (Node.js {floor}+); {development range} for development
//             The development range is the overlap of package.json engines.node
//             and each direct devDependency's engines.node in package-lock.json.
//             It holds both `**Node.js**: >= 22` and `Node.js 22+`, which
//             test/integration/package-metadata.test.js requires in docs.
//   Rust      - **Rust**: >= {rust-version}        (also covers rustc, rustup, cargo)
//   devDependency (e.g. @napi-rs/cli, sharp, typescript)
//             - **{name}**: {version in package-lock.json}
//   npm, npx  none: no source pins an npm version, so docs state none.
//
// Rule. In AGENTS.md, CONTRIBUTING.md, docs/TROUBLESHOOTING.md and the
// verify-lazy-image skill docs, a line that names a covered tool fails unless
// it equals one fixed notation, when it holds version text itself or when
// another line of its block holds version text. Version text is any digit
// (any script) or a standalone wildcard (`*`, `x`, `X`, `＊`), also when it is
// emphasized (`**x**`); the marks of a `*...*` pair are not wildcards. A block is a run
// of consecutive non-blank physical lines; Markdown structure (`>`, list
// markers, HTML, indentation, code fences) is not interpreted, so no marker
// can split a tool name from a version on the next line. Fixed lines are left
// out on both sides. An ordered-list marker (`1.`) is version text like any
// other digit: `22. is the floor` on the line after a tool name reads the
// same. A tool is named by its words (Node.js also by `node`, `engines.node`,
// `package.json` and a `v` directly followed by a digit, as in `v22.`), and
// underscore emphasis (`__Node.js__`) is unwrapped before the words are
// matched.
//
// Exit codes: 0 pass, 1 a doc line breaks the rule (file:line and the expected
// notation are printed), 2 a source or argument cannot be read.
//
// Usage:
//   node scripts/check-dev-instructions.cjs [--root <dir>]
//   node scripts/check-dev-instructions.cjs --node-version   (Doctor check)

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const SOURCES = Object.freeze({
  packageJson: 'package.json',
  packageLock: 'package-lock.json',
  cargoToml: 'Cargo.toml',
});

// Files and directories that hold hand-written development instructions.
const DOC_TARGETS = Object.freeze([
  'AGENTS.md',
  'CONTRIBUTING.md',
  'docs/TROUBLESHOOTING.md',
  '.cursor/skills/verify-lazy-image',
]);

class SourceError extends Error {}

// ---------------------------------------------------------------------------
// Versions and ranges. A version is [major, minor, patch]. A range is a sorted
// list of disjoint intervals { lo, loInc, hi, hiInc } with hi === null for
// "no upper bound". Prerelease tags are not supported and fail parsing.

const VERSION_RE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/;

function parsePartial(text) {
  const match = VERSION_RE.exec(text);
  if (!match) return null;
  const parts = match.slice(1).filter((part) => part !== undefined).map(Number);
  return parts;
}

function full(parts) {
  return [parts[0], parts[1] ?? 0, parts[2] ?? 0];
}

function cmp(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function bump(parts) {
  // Upper bound of an x-range: `22` -> 23.0.0, `22.14` -> 22.15.0.
  if (parts.length === 1) return [parts[0] + 1, 0, 0];
  return [parts[0], parts[1] + 1, 0];
}

const ALL = Object.freeze([{ lo: [0, 0, 0], loInc: true, hi: null, hiInc: false }]);

function comparatorInterval(op, versionText, rangeText) {
  const parts = parsePartial(versionText);
  if (!parts) throw new SourceError(`unsupported version "${versionText}" in range "${rangeText}"`);
  const v = full(parts);
  const partial = parts.length < 3;
  switch (op) {
    case '^':
      if (v[0] === 0) throw new SourceError(`unsupported caret range on 0.x in "${rangeText}"`);
      return { lo: v, loInc: true, hi: [v[0] + 1, 0, 0], hiInc: false };
    case '~':
      return { lo: v, loInc: true, hi: parts.length === 1 ? [v[0] + 1, 0, 0] : [v[0], v[1] + 1, 0], hiInc: false };
    case '>=':
      return { lo: v, loInc: true, hi: null, hiInc: false };
    case '>':
      if (partial) return { lo: bump(parts), loInc: true, hi: null, hiInc: false };
      return { lo: v, loInc: false, hi: null, hiInc: false };
    case '<':
      return { lo: [0, 0, 0], loInc: true, hi: v, hiInc: false };
    case '<=':
      if (partial) return { lo: [0, 0, 0], loInc: true, hi: bump(parts), hiInc: false };
      return { lo: [0, 0, 0], loInc: true, hi: v, hiInc: true };
    case '=':
    case '':
      if (partial) return { lo: v, loInc: true, hi: bump(parts), hiInc: false };
      return { lo: v, loInc: true, hi: v, hiInc: true };
    default:
      throw new SourceError(`unsupported operator "${op}" in "${rangeText}"`);
  }
}

function intersectInterval(a, b) {
  let lo = a.lo;
  let loInc = a.loInc;
  const loCmp = cmp(b.lo, a.lo);
  if (loCmp > 0 || (loCmp === 0 && !b.loInc)) {
    lo = b.lo;
    loInc = b.loInc;
  }
  let hi = a.hi;
  let hiInc = a.hiInc;
  if (a.hi === null || (b.hi !== null && (cmp(b.hi, a.hi) < 0 || (cmp(b.hi, a.hi) === 0 && !b.hiInc)))) {
    hi = b.hi;
    hiInc = b.hiInc;
  }
  if (hi !== null) {
    const c = cmp(lo, hi);
    if (c > 0 || (c === 0 && !(loInc && hiInc))) return null;
  }
  return { lo, loInc, hi, hiInc };
}

function normalize(intervals) {
  const sorted = intervals
    .filter(Boolean)
    .slice()
    .sort((a, b) => cmp(a.lo, b.lo) || (a.loInc === b.loInc ? 0 : a.loInc ? -1 : 1));
  const merged = [];
  for (const next of sorted) {
    const last = merged[merged.length - 1];
    if (last && (last.hi === null || cmp(next.lo, last.hi) < 0 || (cmp(next.lo, last.hi) === 0 && (last.hiInc || next.loInc)))) {
      if (last.hi !== null && (next.hi === null || cmp(next.hi, last.hi) > 0 || (cmp(next.hi, last.hi) === 0 && next.hiInc))) {
        merged[merged.length - 1] = { ...last, hi: next.hi, hiInc: next.hiInc };
      }
      continue;
    }
    merged.push(next);
  }
  return merged;
}

function intersect(a, b) {
  return normalize(a.flatMap((x) => b.map((y) => intersectInterval(x, y))));
}

const COMPARATOR_RE = /^(\^|~|>=|<=|>|<|=)?\s*(v?\d+(?:\.\d+){0,2})$/;

function parseRange(text) {
  const sets = text.split('||').map((set) => set.trim());
  if (sets.some((set) => set === '')) throw new SourceError(`empty comparator set in range "${text}"`);
  return normalize(sets.flatMap((set) => {
    // Join an operator to its version so `>= 22` is one comparator.
    const tokens = set.replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/);
    let result = ALL;
    for (const token of tokens) {
      const match = COMPARATOR_RE.exec(token);
      if (!match) throw new SourceError(`unsupported comparator "${token}" in range "${text}"`);
      result = intersect(result, [comparatorInterval(match[1] ?? '', match[2], text)]);
    }
    return result;
  }));
}

function satisfies(range, versionText) {
  const parts = parsePartial(versionText.trim());
  if (!parts || parts.length !== 3) throw new SourceError(`not a full version: "${versionText}"`);
  return range.some((i) => intersectInterval(i, { lo: parts, loInc: true, hi: parts, hiInc: true }) !== null);
}

function formatVersion(v) {
  return v.join('.');
}

function formatRange(range) {
  if (range.length === 0) return '<empty>';
  return range.map((i) => {
    const lo = `${i.loInc ? '>=' : '>'}${formatVersion(i.lo)}`;
    if (i.hi === null) return lo;
    if (i.loInc && !i.hiInc && i.lo[0] > 0 && cmp(i.hi, [i.lo[0] + 1, 0, 0]) === 0) return `^${formatVersion(i.lo)}`;
    return `${lo} ${i.hiInc ? '<=' : '<'}${formatVersion(i.hi)}`;
  }).join(' || ');
}

// ---------------------------------------------------------------------------
// Facts from the sources.

function readJson(root, relative) {
  const file = path.join(root, relative);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new SourceError(`could not read ${relative}: ${error.message}`);
  }
}

// TOML tokens, matched at one position. Only the structure is read (where each
// key, string, array and comment starts and ends), so text inside a string or
// comment cannot pass for a key. Escapes in strings are not decoded.
const TOML_BLANK_RE = /(?:[ \t\r\n]|#[^\n]*)*/y;
const TOML_LINE_END_RE = /[ \t]*(?:#[^\n]*)?(?:\r?\n|$)/y;
const TOML_KEY_RE = /[ \t]*(?:([A-Za-z0-9_-]+)|"((?:[^"\\\n]|\\.)*)"|'([^'\n]*)')[ \t]*/y;
const TOML_STRING_RE = /"""(?:\r?\n)?((?:[^\\]|\\[\s\S])*?"{0,2})"""(?!")|'{3}(?:\r?\n)?([\s\S]*?'{0,2})'{3}(?!')|"(?!"")((?:[^"\\\n]|\\.)*)"|'(?!'')([^'\n]*)'/y;
const TOML_BARE_RE = /[^\s"'#,[\]{}=]+(?: [^\s"'#,[\]{}=]+)?/y;

// Yields each statement as { path: [table and key names], string: raw string
// value or null }. Anything it cannot delimit is a source error.
function tomlStatements(text) {
  let at = 0;
  const fail = () => {
    throw new SourceError(`could not parse ${SOURCES.cargoToml} at line ${text.slice(0, at).split('\n').length}`);
  };
  const take = (re) => {
    re.lastIndex = at;
    const match = re.exec(text);
    if (match) at = re.lastIndex;
    return match;
  };
  const eat = (literal) => {
    if (!text.startsWith(literal, at)) return false;
    at += literal.length;
    return true;
  };
  const keyPath = () => {
    const names = [];
    do {
      const key = take(TOML_KEY_RE) ?? fail();
      names.push(key[1] ?? key[2] ?? key[3]);
    } while (eat('.'));
    return names;
  };
  const value = () => {
    const string = take(TOML_STRING_RE);
    if (string) return string.slice(1).find((part) => part !== undefined);
    const inline = eat('{');
    if (!inline && !eat('[')) {
      if (!take(TOML_BARE_RE)) fail();
      return null;
    }
    const close = inline ? '}' : ']';
    take(TOML_BLANK_RE);
    while (!eat(close)) {
      if (inline) {
        keyPath();
        if (!eat('=')) fail();
        take(TOML_BLANK_RE);
      }
      value();
      take(TOML_BLANK_RE);
      if (!eat(',') && !text.startsWith(close, at)) fail();
      take(TOML_BLANK_RE);
    }
    return null;
  };

  const statements = [];
  let table = [];
  for (take(TOML_BLANK_RE); at < text.length; take(TOML_BLANK_RE)) {
    if (eat('[')) {
      const close = eat('[') ? ']]' : ']';
      table = keyPath();
      if (!eat(close)) fail();
    } else {
      const key = keyPath();
      if (!eat('=')) fail();
      take(/[ \t]*/y);
      statements.push({ path: [...table, ...key], string: value() });
    }
    if (!take(TOML_LINE_END_RE)) fail();
  }
  return statements;
}

function parseRustVersion(text) {
  const found = tomlStatements(text).filter(({ path: [table, key] }) => table === 'package' && key === 'rust-version');
  if (found.length !== 1 || found[0].path.length !== 2 || found[0].string === null) {
    throw new SourceError(`${SOURCES.cargoToml} must state [package] rust-version once, as a string`);
  }
  return found[0].string;
}

function readRustVersion(root) {
  return parseRustVersion(fs.readFileSync(path.join(root, SOURCES.cargoToml), 'utf8'));
}

// Builds the facts from raw source contents, so tests can pin historical
// sources without a checkout.
function buildFacts({ packageJson, lockPackages, rustVersion }) {
  const publishedText = packageJson.engines?.node;
  if (typeof publishedText !== 'string') throw new SourceError(`${SOURCES.packageJson} has no engines.node`);
  const devDependencies = Object.keys(packageJson.devDependencies ?? {}).sort();
  let devRange = parseRange(publishedText);
  const devSources = [`${SOURCES.packageJson} engines.node "${publishedText}"`];
  const packages = new Map();
  for (const name of devDependencies) {
    const locked = lockPackages[`node_modules/${name}`];
    if (!locked || typeof locked.version !== 'string') {
      throw new SourceError(`${SOURCES.packageLock} has no installed entry for devDependency ${name}`);
    }
    const enginesText = locked.engines?.node ?? null;
    packages.set(name, { version: locked.version, enginesText, engines: enginesText ? parseRange(enginesText) : null });
    if (enginesText) {
      devRange = intersect(devRange, parseRange(enginesText));
      devSources.push(`${name}@${locked.version} engines.node "${enginesText}"`);
    }
  }
  if (devRange.length === 0) throw new SourceError(`development Node range is empty: ${devSources.join(', ')}`);
  if (!parsePartial(rustVersion)) throw new SourceError(`unsupported rust-version "${rustVersion}"`);
  return {
    published: { text: publishedText, range: parseRange(publishedText) },
    dev: { text: formatRange(devRange), range: devRange, sources: devSources },
    rust: { text: `>=${rustVersion}`, range: parseRange(`>=${rustVersion}`), version: rustVersion },
    packages,
  };
}

function loadFacts(root = ROOT) {
  const packageJson = readJson(root, SOURCES.packageJson);
  const lock = readJson(root, SOURCES.packageLock);
  if (!lock.packages || typeof lock.packages !== 'object') {
    throw new SourceError(`${SOURCES.packageLock} has no "packages" map (lockfileVersion 2+ required)`);
  }
  return buildFacts({ packageJson, lockPackages: lock.packages, rustVersion: readRustVersion(root) });
}

// ---------------------------------------------------------------------------
// Fixed notation.

// `>= 22` -> `22`, `>=22.14.0` -> `22.14`. Only a plain floor has a `+` form.
function floorText(range, text) {
  const [only] = range;
  if (range.length !== 1 || !only.loInc || only.hi !== null) {
    throw new SourceError(`${SOURCES.packageJson} engines.node "${text}" is not a plain floor`);
  }
  const parts = only.lo.slice();
  while (parts.length > 1 && parts[parts.length - 1] === 0) parts.pop();
  return parts.join('.');
}

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

// A tool word must not be part of a longer name: `.node` file names,
// `node_modules`, `foo-node`, `node-gyp` and `@types/node` (a devDependency of
// its own) do not name Node.js. Only Latin letters, digits and identifier marks
// continue a name: Japanese prose touches tool names without a space
// (`Rustは`, `にはNode.js`), and a version joined on after the name
// (`Rust1.70`, `Rust-1.70`, `node-v20`) still names the tool. A slash separates
// names and path parts (`Python/Rust`, `./package.json`); it continues a name
// only after an npm scope.
const BEFORE = '(?<![\\p{Script=Latin}\\p{N}_.@-])(?<!@[a-z0-9._~-]+/)';
const AFTER = '(?!\\p{Script=Latin}|[_-](?!v?\\p{Nd}))';

function wordRe(alternatives) {
  return new RegExp(`${BEFORE}(?:${alternatives.join('|')})${AFTER}`, 'iu');
}

function notations(facts) {
  const published = facts.published;
  const tools = [
    {
      name: 'Node.js',
      // `v22.14` is how `node --version` prints a version, so it names Node.js.
      words: new RegExp(`${wordRe(['node\\.js', 'nodejs', 'node', 'engines\\.node', 'package\\.json']).source}|${BEFORE}v\\p{Nd}`, 'iu'),
      lines: [`- **Node.js**: ${published.text} for the published package (Node.js ${floorText(published.range, published.text)}+); ${facts.dev.text} for development`],
    },
    {
      name: 'Rust',
      words: wordRe(['rust', 'rustc', 'rustup', 'cargo', 'cargo\\.toml', 'rust-version', 'rust-toolchain']),
      lines: [`- **Rust**: >= ${facts.rust.version}`],
    },
    {
      name: 'npm',
      words: wordRe(['npm', 'npx']),
      lines: [],
    },
  ];
  for (const [name, pkg] of [...facts.packages].sort(([a], [b]) => a.localeCompare(b))) {
    tools.push({
      name,
      words: new RegExp(`${BEFORE}${escapeRe(name)}${AFTER}`, 'iu'),
      lines: [`- **${name}**: ${pkg.version}`],
    });
  }
  return tools;
}

// ---------------------------------------------------------------------------
// Check.

// Version text: a digit, or a wildcard that is not part of a word. `*` is also
// the emphasis mark, so asterisks around `x` or `＊` do not hide them, while a
// `*` counts only outside an emphasis pair (see markLiteralAsterisks), alone or
// as a run that touches no text.
const VERSION_TEXT_RE = new RegExp([
  '\\p{Nd}',
  '(?<![\\p{Script=Latin}\\p{N}_])[xX](?![\\p{Script=Latin}\\p{N}_])',
  '(?<![\\p{Script=Latin}\\p{N}_＊])＊(?![\\p{Script=Latin}\\p{N}_＊])',
  '(?<![\\p{Script=Latin}\\p{N}_*＊])\\*(?![\\p{Script=Latin}\\p{N}_*＊])',
  '(?<!\\S)\\*+(?!\\S)',
].join('|'), 'u');

// One `*...*` pair on a line, or a code span (matched first, kept as it is).
// The marks must touch text on the inside: a letter, digit, bracket, quote or
// code span. Next to punctuation they must also have a space, punctuation or
// the line edge outside, as in CommonMark. So `*`, (*), "*" and `は*、` stay
// literal wildcards even when a line has two of them.
// `は*で、npmは*です` is one emphasis pair to Markdown, which shows no asterisk, so
// it counts as emphasis here too.
const CODE_SPAN = '(?<!`)(?<ticks>`+)(?!`).*?(?<!`)\\k<ticks>(?!`)';
const EMPHASIS_ASTERISK_RE = new RegExp(
  `${CODE_SPAN}|`
  + '(?<![*\\\\])\\*(?:(?=[\\p{L}\\p{N}])|(?<=(?:^|[\\s\\p{P}\\p{S}])\\*)(?=[\\p{Ps}\\p{Pi}`])|(?<=(?:^|[\\s\\p{Ps}\\p{Pi}])\\*)(?=["\']))'
  + '(?<inner>(?:`[^`]*`|[^*`]|(?<!\\*)\\*{2,}(?!\\*))+?)'
  + '(?:(?<=[\\p{L}\\p{N}])\\*|(?<=[\\p{Pe}\\p{Pf}`.!?。！？])\\*(?=$|[\\s\\p{P}\\p{S}])|(?<=["\'])\\*(?=$|[\\s\\p{Pe}\\p{Pf}.,。、]))(?!\\*)',
  'gu',
);

// Drops the marks of emphasis pairs and keeps `\*`, an asterisk by escape, as a
// wildcard of its own.
function markLiteralAsterisks(text) {
  return text
    .replace(EMPHASIS_ASTERISK_RE, (match, ...rest) => {
      const { inner } = rest[rest.length - 1];
      return inner === undefined ? match : ` ${inner} `;
    })
    .replace(/\\\*/g, ' ＊');
}

// `__Node.js__` and `_Rust_` are Markdown emphasis; the delimiters would
// otherwise read as identifier characters and hide the tool name. Underscores
// inside a word (`node_modules`) are kept.
const EMPHASIS_UNDERSCORE_RE = /(?<![\p{Script=Latin}\p{N}])_+|_+(?![\p{Script=Latin}\p{N}])/gu;

function unwrapUnderscores(text) {
  return text.replace(EMPHASIS_UNDERSCORE_RE, ' ');
}

// Blocks are runs of consecutive non-blank physical lines. Markdown structure
// (`>`, list markers, HTML, indentation, fences) is not interpreted, so no
// marker can split a tool name from a version on the next line.
function blocks(text) {
  const result = [];
  let open = null;
  text.replace(/\r\n/g, '\n').split('\n').forEach((raw, index) => {
    if (raw.trim() === '') {
      open = null;
      return;
    }
    if (!open) {
      open = [];
      result.push(open);
    }
    open.push({ line: index + 1, text: raw });
  });
  return result;
}

function checkText(text, facts, tools = notations(facts)) {
  const fixed = new Set(tools.flatMap((tool) => tool.lines));
  const findings = [];
  for (const block of blocks(text)) {
    // A fixed line is the accepted notation; it neither fails nor supplies
    // version text to the lines around it.
    const lines = block.filter((entry) => !fixed.has(entry.text)).map((entry) => {
      const plain = unwrapUnderscores(entry.text);
      return { ...entry, plain, version: VERSION_TEXT_RE.test(markLiteralAsterisks(plain)) };
    });
    for (const entry of lines) {
      const elsewhere = entry.version ? null : lines.find((other) => other.version);
      if (!entry.version && !elsewhere) continue;
      for (const tool of tools) {
        if (!tool.words.test(entry.plain)) continue;
        findings.push({
          line: entry.line,
          tool: tool.name,
          found: entry.text.trim(),
          ...(elsewhere ? { versionLine: elsewhere.line, versionText: elsewhere.text.trim() } : {}),
          expected: tool.lines.length > 0 ? tool.lines.join(' | ') : null,
        });
      }
    }
  }
  return findings;
}

function listDocs(root) {
  return DOC_TARGETS.flatMap((target) => {
    const full = path.join(root, target);
    if (!fs.existsSync(full)) throw new SourceError(`instruction target not found: ${target}`);
    return fs.statSync(full).isDirectory() ? listMarkdown(full) : [full];
  });
}

// Markdown file extensions, in any letter case.
const MARKDOWN_FILE_RE = /\.(?:md|markdown|mdown|mkdn?|mdx)$/i;

function listMarkdown(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listMarkdown(full);
    return MARKDOWN_FILE_RE.test(entry.name) ? [full] : [];
  }).sort();
}

function checkRoot(root, facts = loadFacts(root)) {
  const tools = notations(facts);
  const files = listDocs(root);
  const findings = files.flatMap((file) => {
    const relative = path.relative(root, file).split(path.sep).join('/');
    return checkText(fs.readFileSync(file, 'utf8'), facts, tools).map((finding) => ({ file: relative, ...finding }));
  });
  return { files, findings };
}

function formatFinding(f) {
  const want = f.expected === null
    ? `state no ${f.tool} version (no source pins one)`
    : `write the version only as the whole line "${f.expected}"`;
  const clip = (text) => (text.length > 160 ? `${text.slice(0, 157)}...` : text);
  const split = f.versionLine === undefined ? '' : ` with version text on line ${f.versionLine} of the same block "${clip(f.versionText)}"`;
  return `${f.file}:${f.line}: [non-fixed-notation] ${f.tool}: ${want}; found "${clip(f.found)}"${split}`;
}

function parseArgs(argv) {
  const rootIndex = argv.indexOf('--root');
  if (rootIndex >= 0 && !argv[rootIndex + 1]) throw new SourceError('--root requires a directory');
  return {
    root: rootIndex >= 0 ? path.resolve(argv[rootIndex + 1]) : ROOT,
    nodeVersion: argv.includes('--node-version'),
  };
}

function main() {
  const { root, nodeVersion } = parseArgs(process.argv.slice(2));
  const facts = loadFacts(root);
  if (nodeVersion) {
    const ok = satisfies(facts.dev.range, process.version);
    const line = `dev-node: ${ok ? 'OK' : 'FAIL'} ${process.version} ${ok ? 'is in' : 'is not in'} ${facts.dev.text} (${facts.dev.sources.join(' ∩ ')})`;
    if (ok) console.log(line);
    else console.error(line);
    process.exitCode = ok ? 0 : 1;
    return;
  }
  const { files, findings } = checkRoot(root, facts);
  for (const f of findings) console.error(formatFinding(f));
  if (findings.length > 0) {
    console.error(`dev-instructions-sync: FAIL, ${findings.length} finding(s) in ${files.length} file(s)`);
    console.error('State a toolchain version only as its fixed notation line, or point to CONTRIBUTING.md instead.');
    process.exitCode = 1;
    return;
  }
  console.log(`dev-instructions-sync: PASS, ${files.length} file(s) use only the fixed notation`);
  for (const tool of notations(facts)) {
    if (tool.lines.length > 0 && ['Node.js', 'Rust'].includes(tool.name)) console.log(`  ${tool.lines[0]}`);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`dev-instructions-sync: ${error.message}`);
    process.exitCode = 2;
  }
}

module.exports = { blocks, buildFacts, checkRoot, checkText, loadFacts, notations, parseRange, parseRustVersion, formatRange, satisfies };
