import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

interface Run {
  status: number;
  stdout: string;
  stderr: string;
}

function run(cwd: string, args: string[]): Run {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function workspace(dirs: string[], files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'testx-e2e-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('testx CLI e2e', () => {
  const dirs: string[] = [];

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('prints help and version and loads bundled schemas from the built CLI', () => {
    const dir = workspace(dirs);

    const version = run(dir, ['--version']);
    assert.equal(version.status, 0);
    assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);

    const help = run(dir, ['--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /testx init/);
    assert.match(help.stdout, /testx validate/);
    assert.match(help.stdout, /testx diff/);
    assert.match(help.stdout, /testx merge-driver/);

    const schema = run(dir, ['schema', 'dir']);
    assert.equal(schema.status, 0);
    const payload = JSON.parse(schema.stdout) as { $id: string; required: string[] };
    assert.match(payload.$id, /dir@1/);
    assert.deepEqual(payload.required, ['schema']);
  });

  it('creates, validates, shows, and format-checks a case in a fresh repository', () => {
    const dir = workspace(dirs, {
      '.testx.yaml': `schema: testx/dir@1
title: E2E repository
`,
    });

    const created = run(dir, ['new', 'case', '--title=Checkout with saved card', '--tag=checkout', '--priority=P1']);
    assert.equal(created.status, 0, created.stderr);
    const [id, file] = created.stdout.trim().split(/\s+/) as [string, string];
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(file, 'cases/checkout-with-saved-card.testx.yaml');
    assert.ok(existsSync(join(dir, file)));

    const content = readFileSync(join(dir, file), 'utf8');
    assert.match(content, new RegExp(`id: ${id}`));

    const fmtCheck = run(dir, ['fmt', '--check']);
    assert.equal(fmtCheck.status, 0, `${fmtCheck.stdout}\n${fmtCheck.stderr}`);

    const validated = run(dir, ['validate', '--format=json']);
    assert.equal(validated.status, 0, validated.stderr);
    const validation = JSON.parse(validated.stdout) as {
      ok: boolean;
      errors: number;
      warnings: number;
      files: number;
    };
    assert.equal(validation.ok, true);
    assert.equal(validation.errors, 0);
    assert.equal(validation.files, 1);
    assert.ok(validation.warnings > 0);

    const shown = run(dir, ['show', id, '--format=json']);
    assert.equal(shown.status, 0, shown.stderr);
    const payload = JSON.parse(shown.stdout) as {
      id: string;
      file: string;
      case: { title: string; priority: string; tags: string[] };
    };
    assert.equal(payload.id, id);
    assert.equal(payload.file, file);
    assert.equal(payload.case.title, 'Checkout with saved card');
    assert.equal(payload.case.priority, 'P1');
    assert.deepEqual(payload.case.tags, ['checkout']);
  });

  it('initializes a fresh Git repository and then creates a valid case', () => {
    const dir = workspace(dirs);
    const init = spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    const hooks = spawnSync('git', ['config', '--local', 'core.hooksPath', '.git/hooks'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(hooks.status, 0, hooks.stderr);

    const initialized = run(dir, ['init', '--title=E2E repository', '--format=json']);
    assert.equal(initialized.status, 0, initialized.stderr);
    const payload = JSON.parse(initialized.stdout) as {
      ok: boolean;
      config: { action: string };
      git: { skipped: boolean; attributes: string; mergeDriver: string; hook: string };
      index: { changed: boolean };
    };
    assert.equal(payload.ok, true);
    assert.equal(payload.config.action, 'created');
    assert.equal(payload.git.skipped, false);
    assert.equal(payload.git.attributes, 'created');
    assert.equal(payload.git.mergeDriver, 'updated');
    assert.equal(payload.git.hook, 'created');
    assert.equal(payload.index.changed, true);
    assert.ok(existsSync(join(dir, '.testx', 'index.json')));
    assert.ok(existsSync(join(dir, '.git', 'hooks', 'pre-commit')));
    assert.match(readFileSync(join(dir, '.testx.yaml'), 'utf8'), /title: E2E repository/);

    const created = run(dir, ['new', 'case', '--title=Smoke case']);
    assert.equal(created.status, 0, created.stderr);
    const validated = run(dir, ['validate']);
    assert.equal(validated.status, 0, `${validated.stdout}\n${validated.stderr}`);
  });
});
