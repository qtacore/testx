import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { startTestxifyServer } from '../testxify/server.ts';
import { checkRepoIndex, indexStats, writeRepoIndex } from '../testxify/index.ts';
import { installHook, uninstallHook } from '../testxify/hook.ts';
import { findRoot } from '../repo/repo.ts';
import { EXIT_FAILED, EXIT_OK, emitJson, fail } from './shared.ts';

const USAGE = `testxify - read-only TestX visualization and semantic diff review

Usage:
  testx testxify [path] [--host=<host>] [--port=<port>]
  testx testxify serve [path] [--host=<host>] [--port=<port>] [--format=json]
  testx testxify index [path] [--check] [--root=<dir>] [--format=json]
  testx testxify hook install [path] [--root=<dir>] [--format=json]
  testx testxify hook uninstall [path] [--root=<dir>] [--format=json]

Options:
  --host=<host>  Host to bind (default: 127.0.0.1)
  --port=<port>  Port to listen on (default: 4173; 0 picks a free port)
  --root=<dir>   Start directory instead of a positional path
  --check        For 'index': report whether .testx/index.json is up to date, exits 1 when stale
  --format=json  Emit JSON output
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

function runIndex(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      check: { type: 'boolean' },
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });

  if (positionals.length > 1) fail('testxify index accepts at most one directory path');
  const startDir = resolveDirectoryOption(positionals[0] ?? values.root);
  const root = findRoot(startDir);
  const asJson = values.format === 'json';

  if (values.check) {
    const result = checkRepoIndex(root);
    const ok = result.status === 'current';
    if (asJson) {
      emitJson({ ok, root, path: result.path, status: result.status });
    } else if (ok) {
      process.stdout.write(`✔ ${result.path} is up to date\n`);
    } else {
      const reason = result.status === 'missing' ? 'missing' : 'out of date';
      process.stderr.write(`✖ ${result.path} is ${reason}; run: testx testxify index\n`);
    }
    return ok ? EXIT_OK : EXIT_FAILED;
  }

  const result = writeRepoIndex(root);
  const stats = indexStats(result.index);
  if (asJson) {
    emitJson({ ok: true, root, path: result.path, changed: result.changed, ...stats });
  } else {
    const verb = result.changed ? 'Wrote' : 'Unchanged';
    process.stdout.write(`${verb} ${result.path} (${stats.directories} directories, ${stats.cases} cases)\n`);
  }
  return EXIT_OK;
}

function git(args: string[], cwd: string): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || 'git command failed').trim();
    fail(`not a git repository: ${cwd} (${detail})`);
  }
  return result.stdout.trim();
}

function isInside(baseDir: string, target: string): boolean {
  const rel = relative(baseDir, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Directory git actually loads hooks from. `core.hooksPath` may redirect it
 * (globally or per repository); installing into a shared directory outside the
 * repository would affect unrelated repositories, so that is refused.
 */
function gitHooksDir(cwd: string): string {
  const top = git(['rev-parse', '--show-toplevel'], cwd);
  const gitDir = git(['rev-parse', '--absolute-git-dir'], cwd);
  const hooks = resolve(cwd, git(['rev-parse', '--git-path', 'hooks'], cwd));
  if (!isInside(top, hooks) && !isInside(gitDir, hooks)) {
    fail(
      `core.hooksPath points outside this repository: ${hooks}\n` +
        'Refusing to install a hook that other repositories would also run. ' +
        'Set a repository-local hooks path first, for example: git config core.hooksPath .githooks',
    );
  }
  return hooks;
}

const HOOK_MESSAGES = {
  created: 'Installed testxify index hook:',
  appended: 'Appended testxify index hook:',
  updated: 'Updated testxify index hook:',
  unchanged: 'testxify index hook already installed:',
  removed: 'Removed testxify index hook:',
  cleaned: 'Removed testxify index hook block:',
  missing: 'testxify index hook is not installed:',
} as const;

function runHook(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });

  const action = positionals[0];
  if (action !== 'install' && action !== 'uninstall') {
    fail("testxify hook expects 'install' or 'uninstall'");
  }
  if (positionals.length > 2) fail('testxify hook accepts at most one directory path');

  const dir = resolveDirectoryOption(positionals[1] ?? values.root);
  const hooksDir = gitHooksDir(dir);
  const asJson = values.format === 'json';

  const result = action === 'install' ? installHook(hooksDir) : uninstallHook(hooksDir);
  if (asJson) {
    emitJson({
      ok: true,
      action: result.action,
      path: result.path,
      insertedBeforeExec: result.insertedBeforeExec,
    });
  } else {
    const note = result.insertedBeforeExec ? ' (inserted before the existing exec line)' : '';
    process.stdout.write(`${HOOK_MESSAGES[result.action]} ${result.path}${note}\n`);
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
  if (first === 'hook') return runHook(argv.slice(1));
  if (first === 'serve') return runServe(argv.slice(1));
  return runServe(argv);
}
