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

    const config = run(dir, ['schema', 'config']);
    assert.equal(config.status, 2);
    assert.match(config.stderr, /unknown schema/);
  });

  it('unknown command exits 2', () => {
    const dir = workspace({});
    const result = run(dir, ['nope']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unknown command/);
  });
});
