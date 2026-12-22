import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
const CASE_ID = '550e8400-e29b-41d4-a716-446655440000';

const VALID = `schema: testx/case@1
id: ${CASE_ID}
title: Login succeeds
steps:
  - action: Open /login
    expect: Show login form
`;

interface Run {
  status: number;
  stdout: string;
  stderr: string;
}

function run(cwd: string, args: string[]): Run {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'testx-cli-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function git(cwd: string, args: string[]): Run {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function initGitRepo(dir: string): void {
  const init = git(dir, ['init', '-q', '-b', 'main']);
  assert.equal(init.status, 0, init.stderr);
  // Keep the fixture isolated from a global core.hooksPath.
  const hooks = git(dir, ['config', '--local', 'core.hooksPath', '.git/hooks']);
  assert.equal(hooks.status, 0, hooks.stderr);
}

describe('testx CLI', () => {
  it('validate exits 0 when case files are valid', () => {
    const dir = workspace({ 'cases/a.testx.yaml': VALID });
    const result = run(dir, ['validate']);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /All checks passed/);
  });

  it('validate exits 1 on failure and JSON output contains stable error codes', () => {
    const dir = workspace({
      'cases/a.testx.yaml': VALID.replace('title: Login succeeds\n', ''),
    });
    const result = run(dir, ['validate', '--format=json']);
    assert.equal(result.status, 1);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      errors: number;
      diagnostics: { code: string; path?: string }[];
    };
    assert.equal(payload.ok, false);
    assert.ok(payload.errors > 0);
    assert.ok(payload.diagnostics.some((d) => d.code === 'TX101' && d.path === '/title'));
  });

  it('fmt --check exits 1 for unformatted files and 0 after fmt', () => {
    const dir = workspace({
      'cases/a.testx.yaml': `title: Login succeeds
schema: testx/case@1
id: ${CASE_ID}
steps:
  - action: Open /login
    expect: Show login form
`,
    });

    const before = run(dir, ['fmt', '--check']);
    assert.equal(before.status, 1);
    assert.match(before.stdout, /needs formatting/);

    const applied = run(dir, ['fmt']);
    assert.equal(applied.status, 0);

    const after = run(dir, ['fmt', '--check']);
    assert.equal(after.status, 0);
  });

  it('new case creates a skeleton that passes validation (with placeholder warnings only)', () => {
    const dir = workspace({});
    const created = run(dir, ['new', 'case', '--title=Reset password', '--tag=auth', '--priority=P1']);
    assert.equal(created.status, 0);

    const [id, file] = created.stdout.trim().split(/\s+/) as [string, string];
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(file, 'cases/reset-password.testx.yaml');
    assert.ok(existsSync(join(dir, file)));

    const content = readFileSync(join(dir, file), 'utf8');
    assert.match(content, /schema: testx\/case@1/);
    assert.match(content, /status: draft/);
    assert.match(content, new RegExp(`id: ${id}`));
    assert.doesNotMatch(content, /\n\s+- id:/);

    const validated = run(dir, ['validate', '--format=json']);
    assert.equal(validated.status, 0);
    const payload = JSON.parse(validated.stdout) as { ok: boolean; warnings: number };
    assert.equal(payload.ok, true);
    assert.ok(payload.warnings > 0);
  });

  it('show prints a case by id and --brief prints a single line', () => {
    const dir = workspace({ 'cases/a.testx.yaml': VALID });
    const brief = run(dir, ['show', CASE_ID, '--brief']);
    assert.equal(brief.status, 0);
    assert.equal(brief.stdout.trim().split('\n').length, 1);
    assert.match(brief.stdout, new RegExp(CASE_ID));

    const json = run(dir, ['show', CASE_ID, '--format=json']);
    const payload = JSON.parse(json.stdout) as { id: string; file: string; case: { title: string } };
    assert.equal(payload.id, CASE_ID);
    assert.equal(payload.file, 'cases/a.testx.yaml');
    assert.equal(payload.case.title, 'Login succeeds');
  });

  it('show exits 1 when the id cannot be found', () => {
    const dir = workspace({ 'cases/a.testx.yaml': VALID });
    const result = run(dir, ['show', '00000000-0000-4000-8000-000000000000']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /case not found/);
  });

  it('new case rejects a non-UUID --id', () => {
    const dir = workspace({});
    const result = run(dir, ['new', 'case', '--title=Login', '--id=TX-7f3k2a']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--id is invalid/);
  });

  it('schema prints the JSON Schema', () => {
    const dir = workspace({});
    const result = run(dir, ['schema', 'case']);
    assert.equal(result.status, 0);
    const payload = JSON.parse(result.stdout) as { $id: string; required: string[] };
    assert.match(payload.$id, /case@1/);
    assert.deepEqual(payload.required, ['schema', 'id', 'title', 'steps']);

    const dirSchema = run(dir, ['schema', 'dir']);
    assert.equal(dirSchema.status, 0);
    const dirPayload = JSON.parse(dirSchema.stdout) as { $id: string; required: string[] };
    assert.match(dirPayload.$id, /dir@1/);
    assert.deepEqual(dirPayload.required, ['schema']);

    const roundSchema = run(dir, ['schema', 'review-round']);
    assert.equal(roundSchema.status, 0);
    const roundPayload = JSON.parse(roundSchema.stdout) as { $id: string; properties: Record<string, unknown> };
    assert.match(roundPayload.$id, /review-round@1/);
    assert.ok('comments' in roundPayload.properties);

    const storeSchema = run(dir, ['schema', 'review-store']);
    assert.equal(storeSchema.status, 0);
    assert.match((JSON.parse(storeSchema.stdout) as { $id: string }).$id, /review-store@1/);

    const rangeSchema = run(dir, ['schema', 'review-range']);
    assert.equal(rangeSchema.status, 0);
    assert.match((JSON.parse(rangeSchema.stdout) as { $id: string }).$id, /review-range@1/);

    const changeSchema = run(dir, ['schema', 'review-change']);
    assert.equal(changeSchema.status, 0);
    assert.match((JSON.parse(changeSchema.stdout) as { $id: string }).$id, /review-change@1/);

    const feedbackSchema = run(dir, ['schema', 'review-feedback']);
    assert.equal(feedbackSchema.status, 0);
    assert.match((JSON.parse(feedbackSchema.stdout) as { $id: string }).$id, /review-feedback@1/);

    const config = run(dir, ['schema', 'config']);
    assert.equal(config.status, 2);
    assert.match(config.stderr, /unknown schema/);
  });

  it('init creates a minimal config and index outside Git and stays idempotent', () => {
    const dir = workspace({});
    const result = run(dir, ['init', '--title=Demo cases', '--format=json']);
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      config: { action: string };
      git: { skipped: boolean; reason: string; attributes: string; mergeDriver: string; hook: string };
      index: { path: string; changed: boolean };
      warnings: string[];
    };
    assert.equal(payload.ok, true);
    assert.equal(payload.config.action, 'created');
    assert.equal(payload.git.skipped, true);
    assert.equal(payload.git.reason, 'not a git repository');
    assert.equal(payload.git.attributes, 'skipped');
    assert.equal(payload.git.mergeDriver, 'skipped');
    assert.equal(payload.git.hook, 'skipped');
    assert.equal(payload.index.changed, true);
    assert.ok(Array.isArray(payload.warnings));
    assert.equal(readFileSync(join(dir, '.testx.yaml'), 'utf8'), 'schema: testx/dir@1\ntitle: Demo cases\n');
    assert.match(readFileSync(join(dir, '.testx', 'index.json'), 'utf8'), /"schema": "testx\/index@1"/);
    assert.equal(existsSync(join(dir, '.gitattributes')), false);

    const again = run(dir, ['init', '--format=json']);
    assert.equal(again.status, 0, again.stderr);
    const againPayload = JSON.parse(again.stdout) as {
      config: { action: string };
      index: { changed: boolean };
    };
    assert.equal(againPayload.config.action, 'unchanged');
    assert.equal(againPayload.index.changed, false);
    assert.equal(readFileSync(join(dir, '.testx.yaml'), 'utf8'), 'schema: testx/dir@1\ntitle: Demo cases\n');
  });

  it('init configures .gitattributes, the merge driver, and the index hook in a Git repository', () => {
    const dir = workspace({ '.gitattributes': '*.md text\n' });
    initGitRepo(dir);

    const result = run(dir, ['init', '--format=json']);
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout) as {
      config: { action: string };
      git: {
        skipped: boolean;
        attributes: string;
        mergeDriver: string;
        hook: string;
        insertedBeforeExec: boolean;
      };
      index: { changed: boolean };
    };
    assert.equal(payload.config.action, 'created');
    assert.equal(payload.git.skipped, false);
    assert.equal(payload.git.attributes, 'updated');
    assert.equal(payload.git.mergeDriver, 'updated');
    assert.equal(payload.git.hook, 'created');
    assert.equal(payload.git.insertedBeforeExec, false);
    assert.equal(payload.index.changed, true);

    const attributes = readFileSync(join(dir, '.gitattributes'), 'utf8');
    assert.ok(attributes.startsWith('*.md text\n'));
    assert.match(attributes, /^\*\.testx\.yaml merge=testx$/m);
    assert.match(attributes, /^\.testx\.yaml -merge$/m);
    assert.equal(git(dir, ['config', '--local', '--get', 'merge.testx.name']).stdout.trim(), 'TestX field-level merge');
    assert.equal(
      git(dir, ['config', '--local', '--get', 'merge.testx.driver']).stdout.trim(),
      'testx merge-driver %O %A %B',
    );
    const hook = readFileSync(join(dir, '.git', 'hooks', 'pre-commit'), 'utf8');
    assert.ok(hook.includes('# >>> testxify index >>>'));

    const again = run(dir, ['init', '--format=json']);
    assert.equal(again.status, 0, again.stderr);
    const againPayload = JSON.parse(again.stdout) as {
      config: { action: string };
      git: { attributes: string; mergeDriver: string; hook: string };
      index: { changed: boolean };
    };
    assert.equal(againPayload.config.action, 'unchanged');
    assert.equal(againPayload.git.attributes, 'unchanged');
    assert.equal(againPayload.git.mergeDriver, 'unchanged');
    assert.equal(againPayload.git.hook, 'unchanged');
    assert.equal(againPayload.index.changed, false);
  });

  it('init appends to an existing hook, supports --no-hooks, and resolves the driver from testx.cli', () => {
    const dir = workspace({});
    initGitRepo(dir);
    const hookPath = join(dir, '.git', 'hooks', 'pre-commit');
    const existing = '#!/usr/bin/env sh\necho existing\n';
    writeFileSync(hookPath, existing, 'utf8');

    const noHooks = run(dir, ['init', '--no-hooks', '--format=json']);
    assert.equal(noHooks.status, 0, noHooks.stderr);
    const noHooksPayload = JSON.parse(noHooks.stdout) as {
      git: { hook: string; attributes: string; mergeDriver: string };
    };
    assert.equal(noHooksPayload.git.hook, 'skipped');
    assert.equal(noHooksPayload.git.attributes, 'created');
    assert.equal(noHooksPayload.git.mergeDriver, 'updated');
    assert.equal(readFileSync(hookPath, 'utf8'), existing);

    const configured = git(dir, ['config', '--local', 'testx.cli', 'node src/cli.ts']);
    assert.equal(configured.status, 0, configured.stderr);
    const appended = run(dir, ['init', '--format=json']);
    assert.equal(appended.status, 0, appended.stderr);
    const appendedPayload = JSON.parse(appended.stdout) as { git: { hook: string; mergeDriver: string } };
    assert.equal(appendedPayload.git.hook, 'appended');
    assert.equal(appendedPayload.git.mergeDriver, 'updated');
    assert.equal(
      git(dir, ['config', '--local', '--get', 'merge.testx.driver']).stdout.trim(),
      'node src/cli.ts merge-driver %O %A %B',
    );
    const mergedHook = readFileSync(hookPath, 'utf8');
    assert.ok(mergedHook.startsWith(existing));
    assert.ok(mergedHook.includes('# >>> testxify index >>>'));
  });

  it('init --no-git skips Git files and configuration even inside a repository', () => {
    const dir = workspace({});
    initGitRepo(dir);
    const result = run(dir, ['init', '--no-git', '--format=json']);
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout) as {
      git: { skipped: boolean; reason: string; attributes: string; mergeDriver: string; hook: string };
    };
    assert.equal(payload.git.skipped, true);
    assert.equal(payload.git.reason, '--no-git');
    assert.equal(payload.git.attributes, 'skipped');
    assert.equal(payload.git.mergeDriver, 'skipped');
    assert.equal(payload.git.hook, 'skipped');
    assert.equal(existsSync(join(dir, '.gitattributes')), false);
    assert.notEqual(git(dir, ['config', '--local', '--get', 'merge.testx.driver']).status, 0);
    assert.equal(existsSync(join(dir, '.git', 'hooks', 'pre-commit')), false);
    assert.ok(existsSync(join(dir, '.testx', 'index.json')));
  });

  it('init refuses a directory inside an existing TestX repository', () => {
    const dir = workspace({ '.testx.yaml': 'schema: testx/dir@1\n', 'nested/.keep': '' });
    const result = run(join(dir, 'nested'), ['init']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /already inside a TestX repository/);
    assert.equal(existsSync(join(dir, 'nested', '.testx.yaml')), false);
  });

  it('init refuses a shared hooks path before writing files and suggests --no-hooks', () => {
    const dir = workspace({});
    initGitRepo(dir);
    const shared = join(dir, '..', 'external-hooks');
    const configured = git(dir, ['config', '--local', 'core.hooksPath', shared]);
    assert.equal(configured.status, 0, configured.stderr);

    const result = run(dir, ['init']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /core\.hooksPath points outside this repository/);
    assert.match(result.stderr, /--no-hooks/);
    assert.equal(existsSync(join(dir, '.testx.yaml')), false);
    assert.equal(existsSync(join(dir, '.testx')), false);
    assert.equal(existsSync(join(dir, '.gitattributes')), false);
  });

  it('review show exits 1 with TX403 for an unknown round id', () => {
    const dir = workspace({ '.testx.yaml': 'schema: testx/dir@1\n' });
    initGitRepo(dir);
    const result = run(dir, ['review', 'show', 'r-missing', '--format=json']);
    assert.equal(result.status, 1);
    const payload = JSON.parse(result.stdout) as { ok: boolean; code: string };
    assert.equal(payload.ok, false);
    assert.equal(payload.code, 'TX403');
  });

  it('unknown command exits 2', () => {
    const dir = workspace({});
    const result = run(dir, ['nope']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unknown command/);
  });
});
