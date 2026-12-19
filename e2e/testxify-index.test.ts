import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

/** Isolate the temporary repositories from the developer's global git configuration. */
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };

const ROOT_META = `schema: testx/dir@1
title: E2E index repository
`;

function caseFile(id: string, title: string): string {
  return `schema: testx/case@1
id: ${id}
title: ${title}
status: active
steps:
  - action: Open /login
    expect: Show login form
`;
}

function write(dir: string, rel: string, content: string): void {
  const target = join(dir, rel);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(cwd: string, args: string[], env: NodeJS.ProcessEnv = GIT_ENV): CliResult {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout ?? '';
}

describe('testxify index and hook e2e', () => {
  const dirs: string[] = [];

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  function tempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  function workspace(): string {
    const dir = tempDir('testx-index-e2e-');
    write(dir, '.testx.yaml', ROOT_META);
    write(dir, 'cases/login.testx.yaml', caseFile('991ed8ae-07fd-47f7-aaa0-5159454bae0b', 'Login succeeds'));
    return dir;
  }

  it('writes a deterministic index and detects staleness', () => {
    const dir = workspace();

    const first = runCli(dir, ['testxify', 'index', '--format=json']);
    assert.equal(first.status, 0, first.stderr);
    const summary = JSON.parse(first.stdout) as { ok: boolean; path: string; changed: boolean; cases: number };
    assert.equal(summary.ok, true);
    assert.equal(summary.changed, true);
    assert.equal(summary.cases, 1);
    assert.equal(summary.path, join(realpathSync(dir), '.testx', 'index.json'));

    const text = readFileSync(summary.path, 'utf8');
    assert.match(text, /"schema": "testx\/index@1"/);
    assert.ok(!text.includes('generatedAt'));
    assert.ok(!text.includes('rootName'));

    const second = runCli(dir, ['testxify', 'index', '--format=json']);
    assert.equal(second.status, 0, second.stderr);
    assert.equal((JSON.parse(second.stdout) as { changed: boolean }).changed, false);
    assert.equal(readFileSync(summary.path, 'utf8'), text);

    assert.equal(runCli(dir, ['testxify', 'index', '--check']).status, 0);

    write(dir, 'cases/logout.testx.yaml', caseFile('991ed8ae-07fd-47f7-aaa0-5159454bae0c', 'Logout clears session'));
    const stale = runCli(dir, ['testxify', 'index', '--check']);
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /out of date/);

    assert.equal(runCli(dir, ['testxify', 'index']).status, 0);
    assert.equal(runCli(dir, ['testxify', 'index', '--check']).status, 0);
  });

  it('installs a pre-commit hook that regenerates and stages the index', () => {
    const dir = workspace();
    git(dir, ['init', '-q']);
    git(dir, ['add', '-A']);

    const installed = runCli(dir, ['testxify', 'hook', 'install', '--format=json']);
    assert.equal(installed.status, 0, installed.stderr);
    const hookPath = join(dir, '.git', 'hooks', 'pre-commit');
    assert.equal((JSON.parse(installed.stdout) as { action: string }).action, 'created');
    assert.ok(existsSync(hookPath));

    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'testx'), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`, 'utf8');
    chmodSync(join(bin, 'testx'), 0o755);

    write(dir, 'cases/logout.testx.yaml', caseFile('991ed8ae-07fd-47f7-aaa0-5159454bae0c', 'Logout clears session'));
    git(dir, ['add', 'cases/logout.testx.yaml']);

    const hook = spawnSync('sh', [hookPath], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...GIT_ENV, PATH: `${bin}:${process.env.PATH ?? ''}` },
    });
    assert.equal(hook.status, 0, hook.stderr || hook.stdout);

    const index = JSON.parse(readFileSync(join(dir, '.testx', 'index.json'), 'utf8')) as {
      dirs: Record<string, { cases: string[] }>;
    };
    assert.deepEqual(index.dirs['cases']!.cases, ['cases/login.testx.yaml', 'cases/logout.testx.yaml']);

    const staged = git(dir, ['diff', '--cached', '--name-only']);
    assert.match(staged, /\.testx\/index\.json/);

    const removed = runCli(dir, ['testxify', 'hook', 'uninstall', '--format=json']);
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal((JSON.parse(removed.stdout) as { action: string }).action, 'removed');
    assert.ok(!existsSync(hookPath));
  });

  it('runs before an existing exec line and resolves the CLI from git config', () => {
    const dir = workspace();
    git(dir, ['init', '-q']);

    const hooksDir = join(dir, '.git', 'hooks');
    mkdirSync(hooksDir, { recursive: true });
    const hookPath = join(hooksDir, 'pre-commit');
    writeFileSync(hookPath, `#!/usr/bin/env sh\necho "existing hook ran"\nexec true\n`, 'utf8');
    chmodSync(hookPath, 0o755);

    git(dir, ['config', 'testx.cli', `"${process.execPath}" "${CLI}"`]);
    git(dir, ['add', '-A']);

    const installed = runCli(dir, ['testxify', 'hook', 'install', '--format=json']);
    assert.equal(installed.status, 0, installed.stderr);
    const payload = JSON.parse(installed.stdout) as { action: string; insertedBeforeExec: boolean };
    assert.equal(payload.action, 'appended');
    assert.equal(payload.insertedBeforeExec, true);

    write(dir, 'cases/logout.testx.yaml', caseFile('991ed8ae-07fd-47f7-aaa0-5159454bae0c', 'Logout clears session'));
    git(dir, ['add', 'cases/logout.testx.yaml']);

    const hook = spawnSync('sh', [hookPath], { cwd: dir, encoding: 'utf8', env: GIT_ENV });
    assert.equal(hook.status, 0, hook.stderr || hook.stdout);
    assert.match(hook.stdout, /existing hook ran/);

    const index = JSON.parse(readFileSync(join(dir, '.testx', 'index.json'), 'utf8')) as {
      dirs: Record<string, { cases: string[] }>;
    };
    assert.deepEqual(index.dirs['cases']!.cases, ['cases/login.testx.yaml', 'cases/logout.testx.yaml']);
    assert.match(git(dir, ['diff', '--cached', '--name-only']), /\.testx\/index\.json/);
  });

  it('refuses to install into a hooks path shared with other repositories', () => {
    const dir = workspace();
    git(dir, ['init', '-q']);

    const shared = tempDir('testx-shared-hooks-');
    const configFile = join(shared, 'gitconfig');
    writeFileSync(configFile, `[core]\n\thooksPath = ${join(shared, 'hooks')}\n`, 'utf8');

    const result = runCli(dir, ['testxify', 'hook', 'install'], { ...GIT_ENV, GIT_CONFIG_GLOBAL: configFile });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /outside this repository/);
    assert.ok(!existsSync(join(shared, 'hooks', 'pre-commit')));
  });
});
