const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = path.resolve(__dirname, '..');
const requiredPackFiles = [
  'bin/lazy-image.js',
  'CHANGELOG.md',
  'LICENSE',
  'README.ja.md',
  'README.md',
  'index.d.ts',
  'index.js',
  'package.json',
  'streaming/pipeline.js',
];

function readPackedFiles(directory) {
  const npmExecPath = process.env.npm_execpath;
  const command = npmExecPath
    ? process.execPath
    : process.platform === 'win32'
      ? 'npm.cmd'
      : 'npm';
  const args = npmExecPath
    ? [npmExecPath, 'pack', '--ignore-scripts', '--json', '--pack-destination', directory]
    : ['pack', '--ignore-scripts', '--json', '--pack-destination', directory];
  const stdout = execFileSync(command, args, {
    cwd: root,
    encoding: 'utf8',
  });
  const [summary] = JSON.parse(stdout);
  execFileSync('tar', ['-xzf', path.join(directory, summary.filename), '-C', directory]);
  const fixtureDirectory = path.join(directory, 'package', 'test', 'type-safety');
  fs.mkdirSync(fixtureDirectory, { recursive: true });
  const fixture = path.join(fixtureDirectory, 'typescript-typecheck.test.ts');
  fs.copyFileSync(path.join(root, 'test/type-safety/typescript-typecheck.test.ts'), fixture);
  const config = path.join(directory, 'tsconfig.json');
  fs.writeFileSync(config, JSON.stringify({
    extends: path.join(root, 'tsconfig.json'),
    compilerOptions: { typeRoots: [path.join(root, 'node_modules/@types')] },
    include: [fixture],
  }));
  const tsPackage = require.resolve('typescript/package.json');
  const tsc = path.resolve(path.dirname(tsPackage), require(tsPackage).bin.tsc);
  execFileSync(process.execPath, [tsc, '--project', config], { stdio: 'inherit' });
  return new Set(summary.files.map((entry) => entry.path));
}

function collectRelativeMarkdownLinks(filePath) {
  const markdown = fs.readFileSync(filePath, 'utf8');
  const matches = markdown.matchAll(/\]\((\.\/[^)#?]+)(?:#[^)]+)?\)/g);
  return [...matches].map((match) => match[1].replace(/^\.\//, ''));
}

function ensurePackedFile(packedFiles, relPath, context) {
  if (!packedFiles.has(relPath)) {
    throw new Error(`${context}: missing "${relPath}" from npm package`);
  }
}

function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lazy-image-pack-'));
  let packedFiles;
  try {
    packedFiles = readPackedFiles(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }

  for (const relPath of requiredPackFiles) {
    ensurePackedFile(packedFiles, relPath, 'required file');
  }

  // Paths intentionally excluded from the npm package to reduce size (#495).
  // These links point to the GitHub repo and still work for users browsing there.
  const excludedPrefixes = ['docs/', 'spec/', 'CONTRIBUTING', 'FUZZING', 'SECURITY'];

  for (const readmeName of ['README.md', 'README.ja.md']) {
    const readmePath = path.join(root, readmeName);
    for (const relPath of collectRelativeMarkdownLinks(readmePath)) {
      if (relPath.endsWith('/')) {
        continue;
      }
      if (excludedPrefixes.some((prefix) => relPath.startsWith(prefix))) {
        continue;
      }
      ensurePackedFile(packedFiles, relPath, `${readmeName} link target`);
    }
  }

  console.log(`Pack contract verified: ${packedFiles.size} files included in npm tarball.`);
}

main();
