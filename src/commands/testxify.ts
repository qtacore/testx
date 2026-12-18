import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { indexFilePath, indexStats, writeRepoIndex } from '../testxify/index.ts';
import { startTestxifyServer } from '../testxify/server.ts';
import { findRoot, relativePosix } from '../repo/repo.ts';
import { EXIT_OK, emitJson, fail } from './shared.ts';

const USAGE = `testxify - read-only TestX visualization and semantic diff review

Usage:
  testx testxify [path] [--host=<host>] [--port=<port>]
  testx testxify serve [path] [--host=<host>] [--port=<port>] [--format=json]
  testx testxify index [path] [--format=json]

Options:
  --host=<host>  Host to bind (default: 127.0.0.1)
  --port=<port>  Port to listen on (default: 4173; 0 picks a free port)
  --root=<dir>   Start directory instead of a positional path
  --format=json  Emit JSON startup/index summary
`;

function resolveDirectoryOption(value: string | undefined): string {
  const dir = resolve(value ?? process.cwd());
  let stat;
  try {
    stat = statSync(dir);
  } catch {
    fail(`path does not exist: ${dir}`);
  }
  if (!stat.isDirectory()) fail(`not a directory: ${dir}`);
  return dir;
}

function parsePort(value: string | undefined): number {
  if (value === undefined) return 4173;
  if (!/^\d+$/.test(value)) fail(`invalid port: ${value} (expected 0-65535)`);
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`invalid port: ${value} (expected 0-65535)`);
  return port;
}

async function runServe(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      host: { type: 'string' },
      port: { type: 'string' },
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });

  if (positionals.length > 1) fail('testxify serve accepts at most one directory path');
  const startDir = resolveDirectoryOption(positionals[0] ?? values.root);
  const root = findRoot(startDir);
  const host = values.host ?? '127.0.0.1';
  if (host.trim() === '') fail('--host must not be empty');
  const port = parsePort(values.port);

  const running = await startTestxifyServer({ root, host, port });

  if (values.format === 'json') {
    emitJson({
      ok: true,
      mode: 'read-only',
      root: running.root,
      host: running.host,
      port: running.port,
      url: running.url,
    });
  } else {
    process.stdout.write(`testxify serving ${running.root} at ${running.url}\n`);
    process.stdout.write('Read-only mode. Press Ctrl+C to stop.\n');
  }

  const shutdown = (): void => {
    void running
      .close()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return EXIT_OK;
}

async function runIndex(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });

  if (positionals.length > 1) fail('testxify index accepts at most one directory path');
  const startDir = resolveDirectoryOption(positionals[0] ?? values.root);
  const loaded = writeRepoIndex(startDir);
  const stats = indexStats(loaded.index);
  const relFile = relativePosix(loaded.root, indexFilePath(loaded.root));

  if (values.format === 'json') {
    emitJson({
      ok: true,
      root: loaded.root,
      file: relFile,
      directories: stats.directories,
      cases: stats.cases,
    });
  } else {
    process.stdout.write(`indexed ${stats.directories} directories, ${stats.cases} cases -> ${relFile}\n`);
  }
  return EXIT_OK;
}

export async function runTestxify(argv: string[]): Promise<number> {
  const first = argv[0];
  if (first === '-h' || first === '--help' || first === 'help') {
    process.stdout.write(USAGE);
    return EXIT_OK;
  }
  if (first === 'index') return runIndex(argv.slice(1));
  if (first === 'serve') return runServe(argv.slice(1));
  return runServe(argv);
}
