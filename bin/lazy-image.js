#!/usr/bin/env node
'use strict';

const fsp = require('node:fs/promises');
const { parseArgs } = require('node:util');

const USAGE = 'Usage: lazy-image compile <input> --out-dir <new-directory> --policy <policy.json>\n'
  + '       lazy-image plan <input> --policy <policy.json>';

class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CliUsageError';
  }
}

function parseCliArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        'out-dir': { type: 'string', multiple: true },
        policy: { type: 'string', multiple: true },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new CliUsageError(error.message);
  }

  const { positionals, values } = parsed;
  const planOnly = positionals[0] === 'plan';
  if (positionals.length !== 2 || (!planOnly && positionals[0] !== 'compile') || positionals[1].length === 0) {
    throw new CliUsageError('Expected the compile command and exactly one input path.');
  }
  if (planOnly && values['out-dir']) throw new CliUsageError('plan does not accept --out-dir.');

  const readSingleOption = (name) => {
    const entries = values[name];
    if (!Array.isArray(entries) || entries.length !== 1 || entries[0].length === 0) {
      throw new CliUsageError(`${name} must be provided exactly once.`);
    }
    return entries[0];
  };

  return {
    inputPath: positionals[1],
    outputDir: planOnly ? undefined : readSingleOption('out-dir'),
    policyPath: readSingleOption('policy'),
  };
}

async function readPolicy(policyPath) {
  let source;
  try {
    source = await fsp.readFile(policyPath, 'utf8');
  } catch (error) {
    throw new CliUsageError(`Could not read policy file: ${error.message}`);
  }

  try {
    return JSON.parse(source);
  } catch (error) {
    throw new CliUsageError(`Policy JSON is invalid: ${error.message}`);
  }
}

function formatDiagnostic(error) {
  const errorCode = error && (error.errorCode || error.code);
  const prefix = errorCode ? `[${errorCode}] ` : '';
  const message = error && error.message ? error.message : String(error);
  const lines = [`${prefix}${message}`];
  if (error?.phase === 'planning' && error.cause?.errorCode === 'E400') {
    // Policy keys may contain control characters. Never echo arbitrary filesystem causes.
    lines.push(`Reason: ${JSON.stringify(error.cause.message.replace(/^\[E400\] /, ''))}`);
  }
  if (error && error.recoveryHint) lines.push(`Hint: ${error.recoveryHint}`);
  if (error?.cleanupError) lines.push('Cleanup failed. Check private temporary and staging directories.');
  if (error instanceof CliUsageError) lines.push(USAGE);
  return lines.join('\n');
}

async function main(argv = process.argv.slice(2)) {
  if (argv.length === 1 && argv[0] === '--help') {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  let cli;
  let policy;
  try {
    cli = parseCliArgs(argv);
    policy = await readPolicy(cli.policyPath);
  } catch (error) {
    process.stderr.write(`${formatDiagnostic(error)}\n`);
    return 2;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  try {
    // Load the native package only after CLI and policy syntax have passed.
    const { compileImage, planImage } = require('../index');
    const options = { inputPath: cli.inputPath, policy, signal: controller.signal };
    const result = cli.outputDir === undefined
      ? await planImage(options)
      : await compileImage({ ...options, outputDir: cli.outputDir });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${formatDiagnostic(error)}\n`);
    return 1;
  } finally {
    process.removeListener('SIGINT', abort);
    process.removeListener('SIGTERM', abort);
  }
}

if (require.main === module) {
  main().then(
    (exitCode) => { process.exitCode = exitCode; },
    (error) => {
      process.stderr.write(`${formatDiagnostic(error)}\n`);
      process.exitCode = 1;
    },
  );
}

module.exports = { formatDiagnostic, main, parseCliArgs, readPolicy };
