#!/usr/bin/env node
'use strict';

// Fails when the verification skill docs state an API contract fact that the
// code disagrees with. Every fact is read from the code at run time, so the
// docs cannot drift from it silently. No native build is needed.
//
// Usage: node scripts/verify-skill-contract.cjs [--docs <dir>]

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DOCS_DIR = '.cursor/skills/verify-lazy-image';

const SOURCES = Object.freeze({
  errorCodes: 'src/error.rs',
  types: 'index.d.ts',
  validation: 'src/engine/validation.rs',
  responsiveApi: 'lib/helpers.js',
  responsiveCompile: 'lib/artifact-policy.js',
});

// Operation words in docs mapped to the word that names that operation's
// dedicated ErrorCode variants in src/error.rs.
const OPERATIONS = Object.freeze([
  { pattern: /\bcrop/i, variantWord: 'Crop', label: 'crop' },
  { pattern: /\brotat/i, variantWord: 'Rotation', label: 'rotate' },
  { pattern: /\bresiz/i, variantWord: 'Resize', label: 'resize' },
]);

const CATEGORY_WORDS = Object.freeze({
  'user error': 'UserError',
  'codec error': 'CodecError',
  'resource limit': 'ResourceLimit',
  'internal bug': 'InternalBug',
});

function parseFailure(source, what) {
  return new Error(
    `verify-skill-contract: could not read ${what} from ${source}. ` +
      'The parser in scripts/verify-skill-contract.cjs must be updated to follow the code.',
  );
}

function readSource(root, relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
}

function blockAfter(text, startPattern) {
  const start = text.search(startPattern);
  if (start < 0) return null;
  let open = text.indexOf('{', start);
  const paren = text.indexOf('(', start);
  if (paren >= 0 && paren < open) {
    // Skip a parameter list so `(options = {})` is not taken as the body.
    let parenDepth = 0;
    let i = paren;
    for (; i < text.length; i += 1) {
      if (text[i] === '(') parenDepth += 1;
      if (text[i] === ')') parenDepth -= 1;
      if (parenDepth === 0) break;
    }
    open = text.indexOf('{', i);
  }
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') depth -= 1;
    if (depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

function loadErrorCodes(root) {
  const text = readSource(root, SOURCES.errorCodes);
  const enumBody = blockAfter(text, /pub enum ErrorCode\b/);
  if (!enumBody) throw parseFailure(SOURCES.errorCodes, 'enum ErrorCode');
  const codes = new Map();
  for (const [, name, num] of enumBody.matchAll(/^\s*(\w+)\s*=\s*(\d+),/gm)) {
    codes.set(`E${num.padStart(3, '0')}`, { name, category: null });
  }
  const byName = new Map([...codes].map(([code, entry]) => [entry.name, code]));
  for (const [, name, category] of text.matchAll(/ErrorCode::(\w+)\s*=>\s*ErrorCategory::(\w+)/g)) {
    if (byName.has(name)) codes.get(byName.get(name)).category = category;
  }
  if (codes.size === 0 || [...codes.values()].some((entry) => !entry.category)) {
    throw parseFailure(SOURCES.errorCodes, 'ErrorCode variants and ErrorCode::category()');
  }
  return codes;
}

function loadInterfaceFields(text, name) {
  const body = blockAfter(text, new RegExp(`export interface ${name}\\b`));
  if (!body) throw parseFailure(SOURCES.types, `interface ${name}`);
  const fields = new Map();
  let pendingDoc = '';
  for (const line of body.split('\n')) {
    const field = line.match(/^\s*(?:readonly\s+)?(\w+)(\?)?:/);
    if (field) {
      const defaultMatch = pendingDoc.match(/default:\s*(true|false)/);
      fields.set(field[1], { optional: field[2] === '?', default: defaultMatch ? defaultMatch[1] : null });
      pendingDoc = '';
    } else if (/^\s*(\/\*\*|\*)/.test(line)) {
      pendingDoc += line;
    }
  }
  if (fields.size === 0) throw parseFailure(SOURCES.types, `fields of interface ${name}`);
  return fields;
}

function loadCategoryValues(text) {
  const body = blockAfter(text, /export declare const enum ErrorCategory\b/);
  if (!body) throw parseFailure(SOURCES.types, 'enum ErrorCategory');
  return new Map([...body.matchAll(/(\w+)\s*=\s*(\d+)/g)].map(([, name, value]) => [name, Number(value)]));
}

function loadQualityRange(root) {
  const text = readSource(root, SOURCES.validation);
  const match = text.match(/"quality",[\s\S]{0,80}?"must be (\d+)-(\d+)"/);
  if (!match) throw parseFailure(SOURCES.validation, 'the quality range ("must be N-M")');
  return { min: Number(match[1]), max: Number(match[2]) };
}

function sortDirections(body, source) {
  const directions = new Set();
  for (const [, comparator] of body.matchAll(/\.sort\(([^)]*\)[^)]*)\)/g)) {
    const compact = comparator.replace(/\s+/g, '');
    const args = compact.match(/^\((\w+),(\w+)\)=>(\w+)-(\w+)$/);
    if (!args) throw parseFailure(source, `the width sort comparator "${comparator}"`);
    directions.add(args[3] === args[1] ? 'ascending' : 'descending');
  }
  return directions;
}

function loadResponsiveOrders(root) {
  const api = readSource(root, SOURCES.responsiveApi);
  const compile = readSource(root, SOURCES.responsiveCompile);
  const apiBody = blockAfter(api, /function normalizeResponsiveOptions\(/);
  const compileBody = blockAfter(compile, /function normalizeWidths\(/);
  if (!apiBody) throw parseFailure(SOURCES.responsiveApi, 'normalizeResponsiveOptions()');
  if (!compileBody) throw parseFailure(SOURCES.responsiveCompile, 'normalizeWidths()');
  return new Set([
    ...sortDirections(apiBody, SOURCES.responsiveApi),
    ...sortDirections(compileBody, SOURCES.responsiveCompile),
  ]);
}

function loadFacts(root = ROOT) {
  const types = readSource(root, SOURCES.types);
  return {
    errorCodes: loadErrorCodes(root),
    categoryValues: loadCategoryValues(types),
    keepMetadataOptions: loadInterfaceFields(types, 'KeepMetadataOptions'),
    encodeResult: loadInterfaceFields(types, 'EncodeResult'),
    qualityRange: loadQualityRange(root),
    responsiveOrders: loadResponsiveOrders(root),
  };
}

function describeCodes(codes, facts) {
  return codes.map((code) => `${code} (${facts.errorCodes.get(code).name})`).join(', ');
}

function codesForOperation(facts, variantWord) {
  return [...facts.errorCodes].filter(([, entry]) => entry.name.includes(variantWord)).map(([code]) => code);
}

function checkUnknownCodes(line, facts) {
  const known = [...facts.errorCodes.keys()].join(', ');
  // "`E123`, not E413" warns against a wrong code; the negated code is not a claim.
  const negated = new Set([...line.matchAll(/\bnot\s+[`[]?(E\d{3})\b/g)].map((m) => m[1]));
  return [...new Set(line.match(/\bE\d{3}\b/g) || [])]
    .filter((code) => !facts.errorCodes.has(code) && !negated.has(code))
    .map((code) => ({
      rule: 'unknown-error-code',
      message: `${code} is not an ErrorCode. Source of truth: ${SOURCES.errorCodes} (enum ErrorCode): ${known}.`,
    }));
}

function checkCategories(line, facts) {
  const findings = [];
  const categoryNames = Object.keys(Object.fromEntries(facts.categoryValues)).join('|');
  const wordForms = Object.keys(CATEGORY_WORDS).join('|');
  const adjacent = new RegExp(`\\b(E\\d{3})[\`\\]]?\\s*\\(?(${categoryNames}|${wordForms})\\b`, 'gi');
  for (const [, code, rawCategory] of line.matchAll(adjacent)) {
    const entry = facts.errorCodes.get(code);
    if (!entry) continue;
    const claimed = CATEGORY_WORDS[rawCategory.toLowerCase()] || rawCategory;
    if (claimed !== entry.category) {
      findings.push({
        rule: 'error-category',
        message: `${code} is stated as ${claimed}, but its category is ${entry.category}. Source of truth: ${SOURCES.errorCodes} (ErrorCode::category()).`,
      });
    }
  }
  const numeric = new RegExp(`\\b(${categoryNames})\\s*\\((\\d)\\)`, 'g');
  for (const [, name, value] of line.matchAll(numeric)) {
    if (facts.categoryValues.get(name) !== Number(value)) {
      findings.push({
        rule: 'error-category',
        message: `${name} is stated as ${value}, but ErrorCategory.${name} = ${facts.categoryValues.get(name)}. Source of truth: ${SOURCES.types} (enum ErrorCategory).`,
      });
    }
  }
  return findings;
}

function checkOperationCodes(line, facts) {
  const codes = [...new Set(line.match(/\bE\d{3}\b/g) || [])].filter((code) => facts.errorCodes.has(code));
  const operations = OPERATIONS.filter((op) => op.pattern.test(line));
  if (codes.length === 0 || operations.length === 0) return [];
  const allowed = new Set(operations.flatMap((op) => codesForOperation(facts, op.variantWord)));
  const isOperationOrArgumentCode = (code) => /^E[24]\d\d$/.test(code);
  return codes
    .filter((code) => isOperationOrArgumentCode(code) && !allowed.has(code))
    .filter((code) => /^E2\d\d$/.test(code) || facts.errorCodes.get(code).name === 'InvalidArgument')
    .map((code) => {
      const expected = operations
        .map((op) => `${op.label}: ${describeCodes(codesForOperation(facts, op.variantWord), facts)}`)
        .join('; ');
      return {
        rule: 'operation-error-code',
        message: `${code} is cited for ${operations.map((op) => op.label).join('/')}, which has dedicated codes (${expected}). Source of truth: ${SOURCES.errorCodes} (enum ErrorCode).`,
      };
    });
}

function checkQualityRange(line, facts) {
  if (/maxQuality|minQuality|budget|placeholder/i.test(line)) return [];
  const claim = line.match(/\bquality\b[^.]*?\b(?:must be|range|accepts?|between|valid)\b[^.\d]*?(\d+)\s*(?:-|–|to|and)\s*(\d+)/i);
  if (!claim) return [];
  const { min, max } = facts.qualityRange;
  if (Number(claim[1]) === min && Number(claim[2]) === max) return [];
  return [{
    rule: 'quality-range',
    message: `quality range is stated as ${claim[1]}-${claim[2]}, but encode quality must be ${min}-${max}. Source of truth: ${SOURCES.validation} (quality "must be ${min}-${max}").`,
  }];
}

function objectKeys(literal) {
  return [...literal.matchAll(/(?:^|[{,])\s*(\w+)\s*:/g)].map(([, key]) => key);
}

function checkKeepMetadata(line, facts) {
  if (!/keepMetadata/.test(line)) return [];
  const options = facts.keepMetadataOptions;
  const valid = [...options.keys()].join(', ');
  const literals = [
    ...[...line.matchAll(/keepMetadata\(\s*(\{[^}]*\})/g)].map((m) => m[1]),
    ...[...line.matchAll(/`(\{[^}`]*\})`/g)].map((m) => m[1]),
  ];
  const findings = [...new Set(literals.flatMap(objectKeys))]
    .filter((key) => !options.has(key))
    .map((key) => ({
      rule: 'keep-metadata-option',
      message: `keepMetadata option "${key}" does not exist (valid: ${valid}). Source of truth: ${SOURCES.types} (interface KeepMetadataOptions).`,
    }));
  for (const [, key, value] of line.matchAll(/`(\w+)`\s+(?:option\s+)?defaults?\s+(?:to\s+)?`?(true|false)`?/g)) {
    const field = options.get(key);
    if (field && field.default && field.default !== value) {
      findings.push({
        rule: 'keep-metadata-default',
        message: `keepMetadata option "${key}" is stated to default to ${value}, but it defaults to ${field.default}. Source of truth: ${SOURCES.types} (interface KeepMetadataOptions).`,
      });
    }
  }
  return findings;
}

function checkEncodeResult(line, facts) {
  const match = line.match(/\bencode\([^)]*\)`?\s+(?:returns|resolves(?:\s+to)?)\s+`?\{([^}]*)\}/);
  if (!match) return [];
  const fields = facts.encodeResult;
  const shape = [...fields].map(([name, field]) => `${name}${field.optional ? '?' : ''}`).join(', ');
  const findings = [];
  for (const raw of match[1].split(',').map((part) => part.trim()).filter(Boolean)) {
    const name = raw.replace(/\?$/, '').replace(/:.*/, '').trim();
    const field = fields.get(name);
    const statedOptional = raw.includes('?');
    if (!field || field.optional !== statedOptional) {
      findings.push({
        rule: 'encode-result-shape',
        message: `encode() result field "${raw}" does not match { ${shape} }. Source of truth: ${SOURCES.types} (interface EncodeResult).`,
      });
    }
  }
  return findings;
}

function checkResponsiveOrder(line, facts) {
  if (!/srcset|responsive|\bwidths?\b/i.test(line)) return [];
  return [...new Set((line.match(/\b(ascending|descending)\b/gi) || []).map((word) => word.toLowerCase()))]
    .filter((direction) => !facts.responsiveOrders.has(direction))
    .map((direction) => ({
      rule: 'responsive-order',
      message: `widths are stated to be sorted ${direction}, but no responsive path sorts that way (toFilesResponsive keeps input order; compile sorts ${[...facts.responsiveOrders].join('/') || 'nothing'}). Source of truth: ${SOURCES.responsiveApi} (normalizeResponsiveOptions) and ${SOURCES.responsiveCompile} (normalizeWidths).`,
    }));
}

const LINE_CHECKS = Object.freeze([
  checkUnknownCodes,
  checkCategories,
  checkOperationCodes,
  checkQualityRange,
  checkKeepMetadata,
  checkEncodeResult,
  checkResponsiveOrder,
]);

function checkMarkdown(text, facts) {
  return text.replace(/\r\n/g, '\n').split('\n').flatMap((line, index) =>
    LINE_CHECKS.flatMap((check) => check(line, facts)).map((finding) => ({ line: index + 1, ...finding })),
  );
}

function listMarkdown(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listMarkdown(full);
    return entry.name.endsWith('.md') ? [full] : [];
  }).sort();
}

function checkDocsDir(docsDir, facts) {
  return listMarkdown(docsDir).flatMap((file) =>
    checkMarkdown(fs.readFileSync(file, 'utf8'), facts).map((finding) => ({
      file: path.relative(docsDir, file),
      ...finding,
    })),
  );
}

function parseArgs(argv) {
  const docsIndex = argv.indexOf('--docs');
  if (docsIndex >= 0 && !argv[docsIndex + 1]) throw new Error('--docs requires a directory');
  return { docsDir: path.resolve(ROOT, docsIndex >= 0 ? argv[docsIndex + 1] : DEFAULT_DOCS_DIR) };
}

function main() {
  const { docsDir } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(docsDir)) throw new Error(`docs directory not found: ${docsDir}`);
  const files = listMarkdown(docsDir);
  const findings = checkDocsDir(docsDir, loadFacts());
  for (const f of findings) console.error(`${f.file}:${f.line}: [${f.rule}] ${f.message}`);
  if (findings.length > 0) {
    console.error(`verify-skill-contract: FAIL, ${findings.length} finding(s) in ${files.length} file(s) under ${docsDir}`);
    console.error('Fix the doc to match the named source of truth. If the code is wrong, fix the code in a separate change.');
    process.exitCode = 1;
    return;
  }
  console.log(`verify-skill-contract: PASS, ${files.length} file(s) under ${docsDir} match the code`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

module.exports = { checkMarkdown, loadFacts };
