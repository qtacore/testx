import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { formatSource } from '../core/format.ts';
import { parseProfile } from '../core/profile.ts';
import { parseRange } from './git.ts';

const CLI = fileURLToPath(new URL('../cli.ts', import.meta.url));

const ID_A = '550e8400-e29b-41d4-a716-446655440000';
const ID_B = '550e8400-e29b-41d4-a716-446655440001';
const ID_R = '550e8400-e29b-41d4-a716-446655440002';
const ID_F = '550e8400-e29b-41d4-a716-446655440003';
const ID_M = '550e8400-e29b-41d4-a716-446655440004';

interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

function run(cwd: string, args: string[]): RunResult {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function git(cwd: string, args: string[]): RunResult {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed:\n${result.stderr}`);
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function write(dir: string, rel: string, content: string): void {
  const target = join(dir, rel);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'testx-git-'));
  git(dir, ['init', '-q']);
  git(dir, ['branch', '-M', 'main']);
  git(dir, ['config', 'user.name', 'TestX']);
  git(dir, ['config', 'user.email', 'testx@example.com']);
  return dir;
}

function commitAll(dir: string, message: string): void {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', message]);
}

function caseYaml(options: {
  id: string;
  title: string;
  tags?: string[];
  steps?: { action: string; expect: string }[];
}): string {
  const lines = ['schema: testx/case@1', `id: ${options.id}`, `title: ${options.title}`];
  if (options.tags !== undefined) {
    lines.push('tags:');
    for (const tag of options.tags) lines.push(`  - ${tag}`);
  }
  lines.push('steps:');
  for (const step of options.steps ?? [{ action: 'Open', expect: 'Show' }]) {
    lines.push(`  - action: ${step.action}`, `    expect: ${step.expect}`);
  }
  return `${lines.join('\n')}\n`;
}

function dataAt(dir: string, rel: string): Record<string, unknown> {
  const parsed = parseProfile(readFileSync(join(dir, rel), 'utf8'), rel);
  assert.ok(parsed.doc, `file should parse: ${rel}`);
  return parsed.data as Record<string, unknown>;
}

describe('git diff ranges', () => {
  it('parses base..head and base...head ranges', () => {
    assert.deepEqual(parseRange('base..head'), { base: 'base', head: 'head' });
    assert.deepEqual(parseRange('main...feature'), { base: 'main', head: 'feature' });
    assert.deepEqual(parseRange('HEAD..WORKTREE'), { base: 'HEAD', head: 'WORKTREE' });
    assert.deepEqual(parseRange('INDEX..WORKTREE'), { base: 'INDEX', head: 'WORKTREE' });
    assert.equal(parseRange('HEAD'), undefined);
    assert.equal(parseRange('..HEAD'), undefined);
    assert.equal(parseRange('HEAD..'), undefined);
  });
});

describe('testx diff CLI', () => {
  it('diffs two Git revisions and classifies semantic, moved, and format-only changes', () => {
    const dir = initRepo();
    write(
      dir,
      'cases/a.testx.yaml',
      caseYaml({
        id: ID_A,
        title: 'Login',
        tags: ['auth'],
        steps: [
          { action: 'Open', expect: 'Show' },
          { action: 'Submit', expect: 'Saved' },
        ],
      }),
    );
    write(dir, 'cases/removed.testx.yaml', caseYaml({ id: ID_R, title: 'Removed' }));
    write(dir, 'cases/format.testx.yaml', caseYaml({ id: ID_F, title: 'Format', tags: ['auth', 'smoke'] }));
    write(dir, 'cases/moved.testx.yaml', caseYaml({ id: ID_M, title: 'Moved' }));
    commitAll(dir, 'base');
    git(dir, ['tag', 'base']);

    write(
      dir,
      'cases/a.testx.yaml',
      caseYaml({
        id: ID_A,
        title: 'Login updated',
        tags: ['auth', 'smoke'],
        steps: [
          { action: 'Open', expect: 'Show form' },
          { action: 'Submit', expect: 'Saved' },
        ],
      }),
    );
    rmSync(join(dir, 'cases/removed.testx.yaml'));
    write(dir, 'cases/added.testx.yaml', caseYaml({ id: ID_B, title: 'Added' }));
    write(
      dir,
      'cases/format.testx.yaml',
      `title: Format
schema: testx/case@1
id: ${ID_F}
tags: [smoke, auth]
steps:
  - expect: Show
    action: Open
`,
    );
    rmSync(join(dir, 'cases/moved.testx.yaml'));
    write(dir, 'cases/nested/moved.testx.yaml', caseYaml({ id: ID_M, title: 'Moved' }));
    commitAll(dir, 'head');
    git(dir, ['tag', 'head']);

    const result = run(dir, ['diff', 'base..head', '--format=json']);
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      range: string;
      summary: { added: number; removed: number; modified: number; formatOnly: number };
      added: { id?: string; file: string }[];
      removed: { id?: string; file: string }[];
      modified: {
        id?: string;
        file: string;
        fromFile?: string;
        fields: { field: string; from?: unknown; to?: unknown }[];
        tags: { added: string[]; removed: string[] };
        steps: { op: string; index?: number; fields?: { field: string }[] }[];
      }[];
      formatOnly: { id?: string; file: string }[];
    };

    assert.equal(payload.ok, true);
    assert.equal(payload.range, 'base..head');
    assert.deepEqual(payload.summary, { added: 1, removed: 1, modified: 2, formatOnly: 1 });
    assert.deepEqual(payload.added, [{ id: ID_B, file: 'cases/added.testx.yaml' }]);
    assert.deepEqual(payload.removed, [{ id: ID_R, file: 'cases/removed.testx.yaml' }]);

    const changed = payload.modified.find((item) => item.file === 'cases/a.testx.yaml');
    assert.ok(changed);
    assert.equal(changed.id, ID_A);
    assert.deepEqual(changed.fields, [{ field: 'title', from: 'Login', to: 'Login updated' }]);
    assert.deepEqual(changed.tags, { added: ['smoke'], removed: [] });
    assert.ok(changed.steps.some((step) => step.op === 'modified' && step.fields?.[0]?.field === 'expect'));

    const moved = payload.modified.find((item) => item.file === 'cases/nested/moved.testx.yaml');
    assert.ok(moved);
    assert.equal(moved.fromFile, 'cases/moved.testx.yaml');
    assert.deepEqual(moved.fields, []);

    assert.deepEqual(payload.formatOnly, [{ id: ID_F, file: 'cases/format.testx.yaml' }]);

    const text = run(dir, ['diff', 'base..head']);
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /modified cases\/a\.testx\.yaml/);
    assert.match(text.stdout, /format-only cases\/format\.testx\.yaml/);
  });

  it('rejects malformed revision ranges with exit code 2', () => {
    const dir = initRepo();
    const result = run(dir, ['diff', 'HEAD']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /invalid revision range/);
  });

  it('compares the staging area and working tree with INDEX and WORKTREE', () => {
    const dir = initRepo();
    write(dir, 'cases/committed.testx.yaml', caseYaml({ id: ID_A, title: 'Committed' }));
    write(dir, 'cases/staged.testx.yaml', caseYaml({ id: ID_B, title: 'Staged base' }));
    write(dir, 'cases/unstaged.testx.yaml', caseYaml({ id: ID_R, title: 'Unstaged base' }));
    write(dir, 'cases/removed.testx.yaml', caseYaml({ id: ID_F, title: 'Removed' }));
    commitAll(dir, 'base');

    write(dir, 'cases/staged.testx.yaml', caseYaml({ id: ID_B, title: 'Staged edit' }));
    write(dir, 'cases/staged-added.testx.yaml', caseYaml({ id: ID_M, title: 'Staged added' }));
    git(dir, ['add', 'cases/staged.testx.yaml', 'cases/staged-added.testx.yaml']);
    write(dir, 'cases/staged.testx.yaml', caseYaml({ id: ID_B, title: 'Worktree edit' }));
    write(dir, 'cases/unstaged.testx.yaml', caseYaml({ id: ID_R, title: 'Unstaged edit' }));
    git(dir, ['rm', '-q', 'cases/removed.testx.yaml']);
    write(
      dir,
      'cases/untracked.testx.yaml',
      caseYaml({ id: '550e8400-e29b-41d4-a716-446655440005', title: 'Untracked' }),
    );
    write(dir, '.gitignore', 'ignored/\n');
    write(
      dir,
      'ignored/ignored.testx.yaml',
      caseYaml({ id: '550e8400-e29b-41d4-a716-446655440009', title: 'Ignored' }),
    );

    interface Payload {
      base: string;
      head: string;
      summary: { added: number; removed: number; modified: number; formatOnly: number };
      added: { file: string }[];
      removed: { file: string }[];
      modified: { file: string; fields: { field: string; from?: unknown; to?: unknown }[] }[];
      formatOnly: { file: string }[];
    }

    const stagedResult = run(dir, ['diff', 'HEAD..INDEX', '--format=json']);
    assert.equal(stagedResult.status, 0, stagedResult.stderr);
    const staged = JSON.parse(stagedResult.stdout) as Payload;
    assert.equal(staged.base, 'HEAD');
    assert.equal(staged.head, 'INDEX');
    assert.deepEqual(staged.summary, { added: 1, removed: 1, modified: 1, formatOnly: 0 });
    assert.deepEqual(
      staged.added.map((item) => item.file),
      ['cases/staged-added.testx.yaml'],
    );
    assert.deepEqual(
      staged.removed.map((item) => item.file),
      ['cases/removed.testx.yaml'],
    );
    assert.deepEqual(
      staged.modified.map((item) => item.file),
      ['cases/staged.testx.yaml'],
    );
    assert.deepEqual(staged.modified[0]?.fields, [{ field: 'title', from: 'Staged base', to: 'Staged edit' }]);

    const worktreeResult = run(dir, ['diff', 'HEAD..WORKTREE', '--format=json']);
    assert.equal(worktreeResult.status, 0, worktreeResult.stderr);
    const worktree = JSON.parse(worktreeResult.stdout) as Payload;
    assert.equal(worktree.base, 'HEAD');
    assert.equal(worktree.head, 'WORKTREE');
    assert.deepEqual(worktree.summary, { added: 2, removed: 1, modified: 2, formatOnly: 0 });
    assert.deepEqual(worktree.added.map((item) => item.file).sort(), [
      'cases/staged-added.testx.yaml',
      'cases/untracked.testx.yaml',
    ]);
    assert.deepEqual(
      worktree.removed.map((item) => item.file),
      ['cases/removed.testx.yaml'],
    );
    const stagedInWorktree = worktree.modified.find((item) => item.file === 'cases/staged.testx.yaml');
    assert.deepEqual(stagedInWorktree?.fields, [{ field: 'title', from: 'Staged base', to: 'Worktree edit' }]);
    const unstagedInWorktree = worktree.modified.find((item) => item.file === 'cases/unstaged.testx.yaml');
    assert.deepEqual(unstagedInWorktree?.fields, [{ field: 'title', from: 'Unstaged base', to: 'Unstaged edit' }]);

    const unstagedResult = run(dir, ['diff', 'INDEX..WORKTREE', '--format=json']);
    assert.equal(unstagedResult.status, 0, unstagedResult.stderr);
    const unstaged = JSON.parse(unstagedResult.stdout) as Payload;
    assert.equal(unstaged.base, 'INDEX');
    assert.equal(unstaged.head, 'WORKTREE');
    assert.deepEqual(unstaged.summary, { added: 1, removed: 0, modified: 2, formatOnly: 0 });
    assert.deepEqual(
      unstaged.added.map((item) => item.file),
      ['cases/untracked.testx.yaml'],
    );
    const stagedInUnstaged = unstaged.modified.find((item) => item.file === 'cases/staged.testx.yaml');
    assert.deepEqual(stagedInUnstaged?.fields, [{ field: 'title', from: 'Staged edit', to: 'Worktree edit' }]);
    const unstagedInUnstaged = unstaged.modified.find((item) => item.file === 'cases/unstaged.testx.yaml');
    assert.deepEqual(unstagedInUnstaged?.fields, [{ field: 'title', from: 'Unstaged base', to: 'Unstaged edit' }]);

    const subdirResult = run(join(dir, 'cases'), ['diff', 'HEAD..INDEX', '--format=json']);
    assert.equal(subdirResult.status, 0, subdirResult.stderr);
    const subdir = JSON.parse(subdirResult.stdout) as Payload;
    assert.deepEqual(
      subdir.added.map((item) => item.file),
      ['staged-added.testx.yaml'],
    );
    assert.deepEqual(
      subdir.removed.map((item) => item.file),
      ['removed.testx.yaml'],
    );
    assert.deepEqual(
      subdir.modified.map((item) => item.file),
      ['staged.testx.yaml'],
    );
  });

  it('includes directory metadata changes in text and JSON output', () => {
    const dir = initRepo();
    write(dir, '.testx.yaml', 'schema: testx/dir@1\ntitle: Root\n');
    write(dir, 'cases/auth/.testx.yaml', 'schema: testx/dir@1\ntitle: Auth\ndescription: Auth cases\n');
    write(dir, 'cases/removed/.testx.yaml', 'schema: testx/dir@1\ntitle: Removed\n');
    commitAll(dir, 'base');

    write(dir, 'cases/auth/.testx.yaml', 'schema: testx/dir@1\ntitle: Auth updated\ndescription: Auth cases\n');
    write(dir, 'cases/new/.testx.yaml', 'schema: testx/dir@1\ntitle: New\n');
    rmSync(join(dir, 'cases/removed/.testx.yaml'));
    commitAll(dir, 'directory metadata');

    const textResult = run(dir, ['diff', 'HEAD~1..HEAD']);
    assert.equal(textResult.status, 0, textResult.stderr);
    assert.match(textResult.stdout, /directory metadata modified cases\/auth\/\.testx\.yaml/);
    assert.match(textResult.stdout, /title: "Auth" -> "Auth updated"/);
    assert.match(textResult.stdout, /directory metadata added cases\/new\/\.testx\.yaml/);
    assert.match(textResult.stdout, /directory metadata removed cases\/removed\/\.testx\.yaml/);

    const jsonResult = run(dir, ['diff', 'HEAD~1..HEAD', '--format=json']);
    assert.equal(jsonResult.status, 0, jsonResult.stderr);
    const payload = JSON.parse(jsonResult.stdout) as {
      summary: { added: number; removed: number; modified: number; formatOnly: number };
      dirMetas: {
        dir: string;
        file: string;
        kind: string;
        fields: { field: string; from?: unknown; to?: unknown }[];
      }[];
    };
    assert.deepEqual(payload.summary, { added: 0, removed: 0, modified: 0, formatOnly: 0 });
    assert.deepEqual(
      payload.dirMetas.map((meta) => [meta.dir, meta.file, meta.kind]),
      [
        ['cases/auth', 'cases/auth/.testx.yaml', 'modified'],
        ['cases/new', 'cases/new/.testx.yaml', 'added'],
        ['cases/removed', 'cases/removed/.testx.yaml', 'removed'],
      ],
    );
    assert.deepEqual(payload.dirMetas[0]!.fields, [{ field: 'title', from: 'Auth', to: 'Auth updated' }]);

    write(dir, 'cases/worktree/.testx.yaml', 'schema: testx/dir@1\ntitle: Worktree\n');
    const worktreeResult = run(dir, ['diff', 'HEAD..WORKTREE', '--format=json']);
    assert.equal(worktreeResult.status, 0, worktreeResult.stderr);
    const worktree = JSON.parse(worktreeResult.stdout) as {
      dirMetas: { dir: string; file: string; kind: string }[];
    };
    assert.deepEqual(worktree.dirMetas, [
      { dir: 'cases/worktree', file: 'cases/worktree/.testx.yaml', kind: 'added', fields: [] },
    ]);
  });

  it('rejects merge-base ranges with INDEX or WORKTREE', () => {
    const dir = initRepo();
    write(dir, 'cases/a.testx.yaml', caseYaml({ id: ID_A, title: 'A' }));
    commitAll(dir, 'base');

    for (const spec of ['HEAD...INDEX', 'WORKTREE...HEAD']) {
      const result = run(dir, ['diff', spec]);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /merge-base range does not support/);
    }
  });
});

describe('testx merge-driver CLI', () => {
  it('merges cleanly and writes canonical merged output', () => {
    const dir = mkdtempSync(join(tmpdir(), 'testx-merge-cli-'));
    const base = caseYaml({ id: ID_A, title: 'Login', tags: ['auth'] });
    const ours = caseYaml({ id: ID_A, title: 'Login succeeds', tags: ['auth'] });
    const theirs = caseYaml({ id: ID_A, title: 'Login', tags: ['auth', 'smoke'] });
    write(dir, 'base.yaml', base);
    write(dir, 'ours.yaml', ours);
    write(dir, 'theirs.yaml', theirs);

    const result = run(dir, ['merge-driver', 'base.yaml', 'ours.yaml', 'theirs.yaml']);
    assert.equal(result.status, 0, result.stderr);
    const merged = readFileSync(join(dir, 'ours.yaml'), 'utf8');
    assert.equal(formatSource(merged, 'ours.yaml').changed, false);
    const data = dataAt(dir, 'ours.yaml');
    assert.equal(data['title'], 'Login succeeds');
    assert.deepEqual(data['tags'], ['auth', 'smoke']);
  });

  it('exits 1 and reports conflicts as JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'testx-merge-cli-'));
    write(dir, 'base.yaml', caseYaml({ id: ID_A, title: 'Login' }));
    write(dir, 'ours.yaml', caseYaml({ id: ID_A, title: 'Login succeeds' }));
    write(dir, 'theirs.yaml', caseYaml({ id: ID_A, title: 'Login fails' }));

    const result = run(dir, ['merge-driver', 'base.yaml', 'ours.yaml', 'theirs.yaml', '--format=json']);
    assert.equal(result.status, 1);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      conflicts: { caseId?: string; path: string; field?: string }[];
    };
    assert.equal(payload.ok, false);
    assert.equal(payload.conflicts.length, 1);
    assert.equal(payload.conflicts[0]?.caseId, ID_A);
    assert.equal(payload.conflicts[0]?.path, '/title');
    assert.equal(payload.conflicts[0]?.field, 'title');
  });
});

describe('git merge integration', () => {
  it('merges two branches editing different fields and tags cleanly through Git', () => {
    const dir = initRepo();
    write(dir, '.gitattributes', '*.testx.yaml merge=testx\n.testx.yaml -merge\n');
    write(
      dir,
      'cases/a.testx.yaml',
      caseYaml({
        id: ID_A,
        title: 'Login',
        tags: ['auth'],
        steps: [
          { action: 'Open', expect: 'Show' },
          { action: 'Submit', expect: 'Saved' },
        ],
      }),
    );
    commitAll(dir, 'base');
    git(dir, ['config', 'merge.testx.driver', `node "${CLI}" merge-driver %O %A %B`]);

    git(dir, ['checkout', '-q', '-b', 'ours']);
    write(
      dir,
      'cases/a.testx.yaml',
      caseYaml({
        id: ID_A,
        title: 'Login succeeds',
        tags: ['auth', 'smoke'],
        steps: [
          { action: 'Open', expect: 'Show' },
          { action: 'Submit', expect: 'Saved' },
        ],
      }),
    );
    commitAll(dir, 'ours');

    git(dir, ['checkout', '-q', 'main']);
    git(dir, ['checkout', '-q', '-b', 'theirs']);
    write(
      dir,
      'cases/a.testx.yaml',
      caseYaml({
        id: ID_A,
        title: 'Login',
        tags: ['auth'],
        steps: [
          { action: 'Open', expect: 'Show' },
          { action: 'Submit', expect: 'Saved successfully' },
        ],
      }),
    );
    commitAll(dir, 'theirs');

    git(dir, ['checkout', '-q', 'ours']);
    const merged = git(dir, ['merge', '--no-edit', 'theirs']);
    assert.equal(merged.status, 0);
    const data = dataAt(dir, 'cases/a.testx.yaml');
    assert.equal(data['title'], 'Login succeeds');
    assert.deepEqual(data['tags'], ['auth', 'smoke']);
    assert.deepEqual(data['steps'], [
      { action: 'Open', expect: 'Show' },
      { action: 'Submit', expect: 'Saved successfully' },
    ]);
  });

  it('marks the file conflicted when both branches edit the same field', () => {
    const dir = initRepo();
    write(dir, '.gitattributes', '*.testx.yaml merge=testx\n.testx.yaml -merge\n');
    write(dir, 'cases/a.testx.yaml', caseYaml({ id: ID_A, title: 'Login' }));
    commitAll(dir, 'base');
    git(dir, ['config', 'merge.testx.driver', `node "${CLI}" merge-driver %O %A %B`]);

    git(dir, ['checkout', '-q', '-b', 'ours']);
    write(dir, 'cases/a.testx.yaml', caseYaml({ id: ID_A, title: 'Login succeeds' }));
    commitAll(dir, 'ours');

    git(dir, ['checkout', '-q', 'main']);
    git(dir, ['checkout', '-q', '-b', 'theirs']);
    write(dir, 'cases/a.testx.yaml', caseYaml({ id: ID_A, title: 'Login fails' }));
    commitAll(dir, 'theirs');

    git(dir, ['checkout', '-q', 'ours']);
    const merge = spawnSync('git', ['merge', '--no-edit', 'theirs'], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(merge.status, 0);
    const conflicts = git(dir, ['diff', '--name-only', '--diff-filter=U']);
    assert.match(conflicts.stdout, /cases\/a\.testx\.yaml/);
  });
});
