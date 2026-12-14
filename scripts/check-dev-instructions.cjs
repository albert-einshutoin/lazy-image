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
// verify-lazy-image skill docs, a logical line that names a covered tool and
// holds version text fails unless the whole line equals one fixed notation.
// Version text is any digit (any script) or a standalone wildcard (`*`, `x`,
// `X`, `＊`). A logical line is one line inside a code fence; outside a fence
// it is a line plus the soft-wrapped lines that continue it, so a version on
// the next line of the same paragraph is still seen. A leading ordered-list
// marker (`1.`) is Markdown structure and is not version text. A tool is
// named by its words (Node.js also by `node`, `engines.node`, `package.json`
// and a `v` directly followed by a digit, as in `v22.`), and underscore
// emphasis (`__Node.js__`) is unwrapped before the words are matched.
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

function readRustVersion(root) {
  const text = fs.readFileSync(path.join(root, SOURCES.cargoToml), 'utf8').replace(/\r\n/g, '\n');
  const pkg = /^\[package\]\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text);
  const match = pkg && /^rust-version\s*=\s*"([^"]+)"\s*$/m.exec(pkg[1]);
  if (!match) throw new SourceError(`could not read [package] rust-version from ${SOURCES.cargoToml}`);
  return match[1];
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
// `node_modules`, `foo-node` and `@types/node` (a devDependency of its own)
// do not name Node.js. Only Latin letters, digits and identifier marks
// continue a name: Japanese prose touches tool names without a space
// (`Rustは`, `にはNode.js`), and a version glued on after the name
// (`Rust1.70`) still names the tool.
const BEFORE = '(?<![\\p{Script=Latin}\\p{N}_.@/-])';
const AFTER = '(?![\\p{Script=Latin}_-])';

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
// Logical lines.

const FENCE_RE = /^\s*(```|~~~)/;
const ORDERED_MARKER_RE = /^(\s*)\d+[.)](?=\s)/;
const VERSION_TEXT_RE = /\p{Nd}|(?<![\p{Script=Latin}\p{N}_*＊])[*xX＊](?![\p{Script=Latin}\p{N}_*＊])/u;

// Soft wraps follow the CommonMark rule for what may interrupt a paragraph,
// so a version moved to the next line (`Node.js` / `<22 is required`) stays
// on the tool's logical line. Anything not listed here continues the line.
const LIST_ITEM_RE = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;
const HTML_BLOCK_RE = new RegExp(
  '^<(?:(?:script|pre|style|textarea)(?:\\s|>|$)|!--|\\?|![A-Za-z]|!\\[CDATA\\[|/?(?:'
  + 'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|'
  + 'fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|'
  + 'menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul'
  + ')(?:\\s|/?>|$))',
  'i',
);
const TABLE_DELIMITER_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

function startsBlock(raw, open, next) {
  const body = raw.trimStart();
  const inList = LIST_ITEM_RE.test(open.first);
  // Outside a list, a line indented four or more spaces is lazy paragraph text.
  if (!inList && raw.length - body.length > 3) return false;
  if (/^#{1,6}(?:\s|$)/.test(body) || body.startsWith('>')) return true;
  if (/^([-*_])(?:\s*\1){2,}\s*$/.test(body)) return true;
  if (/^[-*+]\s+\S/.test(body)) return true;
  // Only `1.` interrupts a paragraph; inside a list any number is a sibling item.
  if (/^\d{1,9}[.)]\s+\S/.test(body) && (inList || /^1[.)]/.test(body))) return true;
  if (HTML_BLOCK_RE.test(body)) return true;
  // A table row starts a block only inside a table or above its delimiter row.
  return body.startsWith('|') && (open.first.trimStart().startsWith('|') || TABLE_DELIMITER_RE.test(next ?? ''));
}

function logicalLines(text) {
  const units = [];
  let fence = null;
  let open = null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  lines.forEach((raw, index) => {
    const line = index + 1;
    const fenceMatch = FENCE_RE.exec(raw);
    if (fence) {
      if (fenceMatch && fenceMatch[1] === fence) fence = null;
      else units.push({ line, text: raw });
      open = null;
      return;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      units.push({ line, text: raw });
      open = null;
      return;
    }
    if (raw.trim() === '') {
      open = null;
      return;
    }
    if (open && !startsBlock(raw, open, lines[index + 1])) {
      open.text += `\n${raw}`;
      return;
    }
    open = { line, text: raw, first: raw };
    units.push(open);
  });
  return units.map(({ line, text: unitText }) => ({ line, text: unitText }));
}

// ---------------------------------------------------------------------------
// Check.

// `__Node.js__` and `_Rust_` are Markdown emphasis; the delimiters would
// otherwise read as identifier characters and hide the tool name. Underscores
// inside a word (`node_modules`) are kept.
const EMPHASIS_UNDERSCORE_RE = /(?<![\p{Script=Latin}\p{N}])_+|_+(?![\p{Script=Latin}\p{N}])/gu;

function unwrapUnderscores(text) {
  return text.replace(EMPHASIS_UNDERSCORE_RE, ' ');
}

function checkText(text, facts, tools = notations(facts)) {
  const fixed = new Set(tools.flatMap((tool) => tool.lines));
  const findings = [];
  for (const unit of logicalLines(text)) {
    if (fixed.has(unit.text)) continue;
    const parts = unit.text.replace(ORDERED_MARKER_RE, '$1').split('\n').map(unwrapUnderscores);
    if (!VERSION_TEXT_RE.test(parts.join('\n'))) continue;
    for (const tool of tools) {
      const offset = parts.findIndex((part) => tool.words.test(part));
      if (offset < 0) continue;
      findings.push({
        line: unit.line + offset,
        tool: tool.name,
        found: unit.text.split('\n').map((part) => part.trim()).join(' '),
        expected: tool.lines.length > 0 ? tool.lines.join(' | ') : null,
      });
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

function listMarkdown(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listMarkdown(full);
    return entry.name.endsWith('.md') ? [full] : [];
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
  const found = f.found.length > 160 ? `${f.found.slice(0, 157)}...` : f.found;
  return `${f.file}:${f.line}: [non-fixed-notation] ${f.tool}: ${want}; found "${found}"`;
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

module.exports = { buildFacts, checkRoot, checkText, loadFacts, logicalLines, notations, parseRange, formatRange, satisfies };
