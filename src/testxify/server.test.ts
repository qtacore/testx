import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { startTestxifyServer, type TestxifyServer } from './server.ts';

function workspace(dirs: string[], files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'testx-testxify-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function git(cwd: string, args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed:\n${result.stderr}`);
}

function initGitRepo(dir: string): void {
  git(dir, ['init', '-q']);
  git(dir, ['branch', '-M', 'main']);
  git(dir, ['config', 'user.name', 'TestX']);
  git(dir, ['config', 'user.email', 'testx@example.com']);
}

function commitAll(dir: string, message: string): void {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', message]);
}

async function withServer(root: string, run: (server: TestxifyServer) => Promise<void>): Promise<void> {
  const server = await startTestxifyServer({ root, host: '127.0.0.1', port: 0 });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

const ROOT_META = `schema: testx/dir@1
title: TestX Demo
description: Demo cases
`;
const AUTH_META = `schema: testx/dir@1
title: Authentication
`;

function caseYaml(id: string, title: string, extra = ''): string {
  return `schema: testx/case@1
id: ${id}
title: ${title}
${extra}steps:
  - action: Open /login
    expect: Show login form
`;
}

const ID_KEEP = '991ed8ae-07fd-47f7-aaa0-5159454bae0b';
const ID_REMOVE = '991ed8ae-07fd-47f7-aaa0-5159454bae0c';
const ID_FORMAT = '991ed8ae-07fd-47f7-aaa0-5159454bae0d';
const ID_CHANGE = '991ed8ae-07fd-47f7-aaa0-5159454bae0e';
const ID_ADD = '991ed8ae-07fd-47f7-aaa0-5159454bae0f';

describe('testxify server', () => {
  const dirs: string[] = [];

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('serves the Vite-built UI assets with the bundled YAML parser', async () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'auth/.testx.yaml': AUTH_META,
      'auth/login.testx.yaml': caseYaml(ID_KEEP, 'Login succeeds'),
    });

    await withServer(dir, async (server) => {
      const page = await fetch(server.url);
      assert.equal(page.status, 200);
      assert.match(page.headers.get('content-type') ?? '', /text\/html/);
      const html = await page.text();
      assert.match(html, /testxify/);

      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]!);
      const scriptPath = assets.find((asset) => asset.endsWith('.js'));
      const stylePath = assets.find((asset) => asset.endsWith('.css'));
      assert.ok(scriptPath, 'index.html should reference a built script');
      assert.ok(stylePath, 'index.html should reference a built stylesheet');

      const app = await fetch(new URL(scriptPath, server.url));
      assert.equal(app.status, 200);
      assert.match(app.headers.get('content-type') ?? '', /text\/javascript/);
      const appSource = await app.text();
      assert.match(appSource, /\/api\/index/);
      assert.match(appSource, /YAMLParseError/);

      const css = await fetch(new URL(stylePath, server.url));
      assert.equal(css.status, 200);
      assert.match(css.headers.get('content-type') ?? '', /text\/css/);
      assert.match(await css.text(), /--accent/);

      const assetTraversal = await fetch(`${server.url}assets/..%2f..%2fpackage.json`);
      assert.notEqual(assetTraversal.status, 200);

      const missingAsset = await fetch(`${server.url}assets/missing.js`);
      assert.equal(missingAsset.status, 404);
    });
  });

  it('serves the repository index, raw testx files, and rejects unsafe paths', async () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'auth/.testx.yaml': AUTH_META,
      'auth/login.testx.yaml': caseYaml(ID_KEEP, 'Login succeeds'),
    });

    await withServer(dir, async (server) => {
      const indexRes = await fetch(`${server.url}api/index`);
      assert.equal(indexRes.status, 200);
      const index = (await indexRes.json()) as {
        schema: string;
        dirs: Record<string, { title?: string; cases: string[]; dirs: string[] }>;
      };
      assert.equal(index.schema, 'testx/index@1');
      assert.equal(index.dirs['']!.title, 'TestX Demo');
      assert.equal(index.dirs['auth']!.title, 'Authentication');
      assert.deepEqual(index.dirs['auth']!.cases, ['auth/login.testx.yaml']);

      const fileRes = await fetch(`${server.url}api/file?path=${encodeURIComponent('auth/login.testx.yaml')}`);
      assert.equal(fileRes.status, 200);
      assert.match(fileRes.headers.get('content-type') ?? '', /text\/plain/);
      assert.match(await fileRes.text(), /title: Login succeeds/);

      const missing = await fetch(`${server.url}api/file?path=${encodeURIComponent('auth/missing.testx.yaml')}`);
      assert.equal(missing.status, 404);

      const escaped = await fetch(`${server.url}api/file?path=${encodeURIComponent('../outside.testx.yaml')}`);
      assert.equal(escaped.status, 403);

      const wrongExtension = await fetch(`${server.url}api/file?path=${encodeURIComponent('package.json')}`);
      assert.equal(wrongExtension.status, 400);

      const missingPath = await fetch(`${server.url}api/file`);
      assert.equal(missingPath.status, 400);

      const post = await fetch(`${server.url}api/index`, { method: 'POST' });
      assert.equal(post.status, 405);

      const unknown = await fetch(`${server.url}api/nope`);
      assert.equal(unknown.status, 404);
    });
  });

  it('computes semantic diff reviews for coverage, field, step, and format-only changes', async () => {
    const baseCase = `schema: testx/case@1
id: ${ID_CHANGE}
title: Checkout
priority: P2
tags:
  - old
steps:
  - action: Open checkout
    expect: Shows form
  - action: Submit
    expect: Done
`;
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'cases/keep.testx.yaml': caseYaml(ID_KEEP, 'Keep'),
      'cases/remove.testx.yaml': caseYaml(ID_REMOVE, 'Remove me'),
      'cases/format.testx.yaml': `schema: testx/case@1
id: ${ID_FORMAT}
title: Format me
steps:
  - action: Open /home
    expect: Shows home
`,
      'cases/change.testx.yaml': baseCase,
    });
    initGitRepo(dir);
    commitAll(dir, 'base');

    writeFileSync(join(dir, 'cases/added.testx.yaml'), caseYaml(ID_ADD, 'Added case'), 'utf8');
    rmSync(join(dir, 'cases/remove.testx.yaml'));
    writeFileSync(
      join(dir, 'cases/format.testx.yaml'),
      `title: Format me
schema: testx/case@1
id: ${ID_FORMAT}
steps:
  - action: Open /home
    expect: Shows home
`,
      'utf8',
    );
    writeFileSync(
      join(dir, 'cases/change.testx.yaml'),
      `schema: testx/case@1
id: ${ID_CHANGE}
title: Checkout updated
priority: P1
tags:
  - new
steps:
  - action: Open checkout page
    expect: Shows form
  - action: Submit
    expect: Done
    note: Extra detail
  - action: Confirm
    expect: Saved
`,
      'utf8',
    );
    commitAll(dir, 'head');

    await withServer(dir, async (server) => {
      const res = await fetch(`${server.url}api/diff?range=${encodeURIComponent('HEAD~1..HEAD')}`);
      assert.equal(res.status, 200);
      const diff = (await res.json()) as {
        ok: boolean;
        summary: { added: number; removed: number; modified: number; formatOnly: number };
        added: { id?: string; file: string; data?: Record<string, unknown> }[];
        removed: { id?: string; file: string; data?: Record<string, unknown> }[];
        modified: {
          id?: string;
          file: string;
          base?: Record<string, unknown>;
          head?: Record<string, unknown>;
          fields: { field: string; from?: unknown; to?: unknown }[];
          tags: { added: string[]; removed: string[] };
          steps: { op: string; index?: number; field?: string }[];
        }[];
        formatOnly: { id?: string; file: string; data?: Record<string, unknown> }[];
      };

      assert.equal(diff.ok, true);
      assert.deepEqual(diff.summary, { added: 1, removed: 1, modified: 1, formatOnly: 1 });
      assert.deepEqual(diff.added, [{ id: ID_ADD, file: 'cases/added.testx.yaml', data: diff.added[0]!.data }]);
      assert.deepEqual(diff.removed, [{ id: ID_REMOVE, file: 'cases/remove.testx.yaml', data: diff.removed[0]!.data }]);
      assert.deepEqual(diff.formatOnly, [
        { id: ID_FORMAT, file: 'cases/format.testx.yaml', data: diff.formatOnly[0]!.data },
      ]);
      assert.equal(diff.added[0]!.data?.['title'], 'Added case');
      assert.equal(diff.removed[0]!.data?.['title'], 'Remove me');
      assert.equal(diff.formatOnly[0]!.data?.['title'], 'Format me');

      const change = diff.modified[0]!;
      assert.equal(change.id, ID_CHANGE);
      assert.equal(change.base?.['title'], 'Checkout');
      assert.equal(change.base?.['priority'], 'P2');
      assert.equal(change.head?.['title'], 'Checkout updated');
      assert.equal(change.head?.['priority'], 'P1');
      assert.equal((change.head?.['steps'] as unknown[] | undefined)?.length, 3);
      assert.ok(change.fields.some((field) => field.field === 'title' && field.to === 'Checkout updated'));
      assert.deepEqual(change.tags, { added: ['new'], removed: ['old'] });
      assert.ok(change.steps.some((step) => step.op === 'modified' && step.index === 0));
      assert.ok(change.steps.some((step) => step.op === 'added' && step.index === 2));

      const badRange = await fetch(`${server.url}api/diff?range=${encodeURIComponent('nope')}`);
      assert.equal(badRange.status, 400);
      const badRangeBody = (await badRange.json()) as { ok: boolean; error: string };
      assert.equal(badRangeBody.ok, false);
      assert.match(badRangeBody.error, /invalid revision range/);

      const missingRange = await fetch(`${server.url}api/diff`);
      assert.equal(missingRange.status, 400);

      const badRevision = await fetch(`${server.url}api/diff?range=${encodeURIComponent('missing-ref..HEAD')}`);
      assert.equal(badRevision.status, 400);
      const badRevisionBody = (await badRevision.json()) as { ok: boolean; error: string };
      assert.equal(badRevisionBody.ok, false);
      assert.ok(badRevisionBody.error.length > 0);
    });
  });

  it('computes semantic diffs against the index and working tree', async () => {
    const dir = workspace(dirs, {
      'cases/staged.testx.yaml': caseYaml(ID_CHANGE, 'Staged base'),
      'cases/worktree.testx.yaml': caseYaml(ID_KEEP, 'Worktree base'),
    });
    initGitRepo(dir);
    commitAll(dir, 'base');

    writeFileSync(join(dir, 'cases/staged.testx.yaml'), caseYaml(ID_CHANGE, 'Staged edit'), 'utf8');
    git(dir, ['add', 'cases/staged.testx.yaml']);
    writeFileSync(join(dir, 'cases/worktree.testx.yaml'), caseYaml(ID_KEEP, 'Worktree edit'), 'utf8');
    writeFileSync(join(dir, 'cases/untracked.testx.yaml'), caseYaml(ID_ADD, 'Untracked'), 'utf8');

    interface Payload {
      ok: boolean;
      base: string;
      head: string;
      summary: { added: number; removed: number; modified: number; formatOnly: number };
      added: { id?: string; file: string; data?: Record<string, unknown> }[];
      removed: { id?: string; file: string; data?: Record<string, unknown> }[];
      modified: {
        id?: string;
        file: string;
        base?: Record<string, unknown>;
        head?: Record<string, unknown>;
      }[];
      formatOnly: { id?: string; file: string }[];
    }

    await withServer(dir, async (server) => {
      const stagedRes = await fetch(`${server.url}api/diff?range=${encodeURIComponent('HEAD..INDEX')}`);
      assert.equal(stagedRes.status, 200);
      const staged = (await stagedRes.json()) as Payload;
      assert.equal(staged.ok, true);
      assert.equal(staged.base, 'HEAD');
      assert.equal(staged.head, 'INDEX');
      assert.deepEqual(staged.summary, { added: 0, removed: 0, modified: 1, formatOnly: 0 });
      assert.equal(staged.modified[0]?.file, 'cases/staged.testx.yaml');
      assert.equal(staged.modified[0]?.base?.['title'], 'Staged base');
      assert.equal(staged.modified[0]?.head?.['title'], 'Staged edit');

      const worktreeRes = await fetch(`${server.url}api/diff?range=${encodeURIComponent('HEAD..WORKTREE')}`);
      assert.equal(worktreeRes.status, 200);
      const worktree = (await worktreeRes.json()) as Payload;
      assert.equal(worktree.base, 'HEAD');
      assert.equal(worktree.head, 'WORKTREE');
      assert.deepEqual(worktree.summary, { added: 1, removed: 0, modified: 2, formatOnly: 0 });
      assert.equal(worktree.added[0]?.file, 'cases/untracked.testx.yaml');
      assert.equal(worktree.added[0]?.data?.['title'], 'Untracked');

      const unstagedRes = await fetch(`${server.url}api/diff?range=${encodeURIComponent('INDEX..WORKTREE')}`);
      assert.equal(unstagedRes.status, 200);
      const unstaged = (await unstagedRes.json()) as Payload;
      assert.equal(unstaged.base, 'INDEX');
      assert.equal(unstaged.head, 'WORKTREE');
      assert.deepEqual(unstaged.summary, { added: 1, removed: 0, modified: 1, formatOnly: 0 });
      assert.equal(unstaged.modified[0]?.file, 'cases/worktree.testx.yaml');
      assert.equal(unstaged.modified[0]?.base?.['title'], 'Worktree base');
      assert.equal(unstaged.modified[0]?.head?.['title'], 'Worktree edit');

      const mergeBase = await fetch(`${server.url}api/diff?range=${encodeURIComponent('HEAD...WORKTREE')}`);
      assert.equal(mergeBase.status, 400);
      const mergeBaseBody = (await mergeBase.json()) as { ok: boolean; error: string };
      assert.equal(mergeBaseBody.ok, false);
      assert.match(mergeBaseBody.error, /merge-base range does not support/);
    });
  });

  it('reports directory metadata changes in the diff API across index and working tree', async () => {
    const authBase = 'schema: testx/dir@1\ntitle: Auth\ndescription: Auth cases\n';
    const authStaged = 'schema: testx/dir@1\ntitle: Auth staged\ndescription: Auth cases\n';
    const authWorktree = 'schema: testx/dir@1\ntitle: Auth worktree\ndescription: Auth cases\n';
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'cases/auth/.testx.yaml': authBase,
      'cases/auth/login.testx.yaml': caseYaml(ID_KEEP, 'Login'),
    });
    initGitRepo(dir);
    commitAll(dir, 'base');

    writeFileSync(join(dir, 'cases/auth/.testx.yaml'), authStaged, 'utf8');
    git(dir, ['add', 'cases/auth/.testx.yaml']);
    writeFileSync(join(dir, 'cases/auth/.testx.yaml'), authWorktree, 'utf8');
    mkdirSync(join(dir, 'cases/new'), { recursive: true });
    writeFileSync(join(dir, 'cases/new/.testx.yaml'), 'schema: testx/dir@1\ntitle: New\n', 'utf8');

    interface DirMetaPayload {
      ok: boolean;
      dirMetas: {
        dir: string;
        file: string;
        kind: string;
        fields: { field: string; from?: unknown; to?: unknown }[];
        base?: Record<string, unknown>;
        head?: Record<string, unknown>;
        data?: Record<string, unknown>;
      }[];
    }

    await withServer(dir, async (server) => {
      const stagedRes = await fetch(`${server.url}api/diff?range=${encodeURIComponent('HEAD..INDEX')}`);
      assert.equal(stagedRes.status, 200);
      const staged = (await stagedRes.json()) as DirMetaPayload;
      assert.equal(staged.dirMetas.length, 1);
      assert.equal(staged.dirMetas[0]!.dir, 'cases/auth');
      assert.equal(staged.dirMetas[0]!.file, 'cases/auth/.testx.yaml');
      assert.equal(staged.dirMetas[0]!.kind, 'modified');
      assert.deepEqual(staged.dirMetas[0]!.fields, [{ field: 'title', from: 'Auth', to: 'Auth staged' }]);
      assert.equal(staged.dirMetas[0]!.base?.['title'], 'Auth');
      assert.equal(staged.dirMetas[0]!.head?.['title'], 'Auth staged');

      const worktreeRes = await fetch(`${server.url}api/diff?range=${encodeURIComponent('HEAD..WORKTREE')}`);
      assert.equal(worktreeRes.status, 200);
      const worktree = (await worktreeRes.json()) as DirMetaPayload;
      assert.equal(worktree.dirMetas[0]!.head?.['title'], 'Auth worktree');
      assert.equal(worktree.dirMetas[0]!.base?.['title'], 'Auth');
      const added = worktree.dirMetas.find((meta) => meta.dir === 'cases/new');
      assert.ok(added);
      assert.equal(added.kind, 'added');
      assert.equal(added.data?.['title'], 'New');
    });
  });

  it('keeps review writes disabled by default and enables protected review routes with --review', async () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'cases/login.testx.yaml': caseYaml(ID_KEEP, 'Login succeeds'),
    });
    initGitRepo(dir);
    commitAll(dir, 'base');
    writeFileSync(join(dir, 'cases/login.testx.yaml'), caseYaml(ID_KEEP, 'Login succeeds updated'), 'utf8');
    const range = 'HEAD..WORKTREE';

    await withServer(dir, async (server) => {
      const state = (await (
        await fetch(`${server.url}api/review/state?range=${encodeURIComponent(range)}`)
      ).json()) as {
        ok: boolean;
        enabled: boolean;
        drafts: unknown[];
        rounds: unknown[];
      };
      assert.equal(state.ok, true);
      assert.equal(state.enabled, false);
      assert.deepEqual(state.drafts, []);

      const denied = await fetch(`${server.url}api/review/drafts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ range, anchor: { kind: 'round', file: '' }, body: 'nope' }),
      });
      assert.equal(denied.status, 405);
    });

    await assert.rejects(startTestxifyServer({ root: dir, host: '0.0.0.0', port: 0, review: true }), /loopback host/);

    const reviewServer = await startTestxifyServer({ root: dir, host: '127.0.0.1', port: 0, review: true });
    try {
      const diffRes = await fetch(`${reviewServer.url}api/diff?range=${encodeURIComponent(range)}`);
      assert.equal(diffRes.status, 200);
      const diff = (await diffRes.json()) as {
        ok: boolean;
        rangeKey: string;
        baseSnapshot: string;
        headSnapshot: string;
        baseRevision: string;
        headRevision: string;
      };
      assert.equal(diff.ok, true);
      assert.match(diff.rangeKey, /^snap-v1-[0-9a-f]{64}\.\.snap-v1-[0-9a-f]{64}$/);
      assert.equal(diff.rangeKey, `${diff.baseSnapshot}..${diff.headSnapshot}`);
      assert.equal(diff.headRevision, 'worktree');
      const rangeKey = diff.rangeKey;

      const state = (await (
        await fetch(
          `${reviewServer.url}api/review/state?range=${encodeURIComponent(range)}&rangeKey=${encodeURIComponent(rangeKey)}`,
        )
      ).json()) as { ok: boolean; enabled: boolean; token: string; drafts: unknown[]; rangeKey: string };
      assert.equal(state.enabled, true);
      assert.equal(state.rangeKey, rangeKey);
      assert.equal(typeof state.token, 'string');
      assert.ok(state.token.length > 10);

      const payload = {
        range,
        rangeKey,
        anchor: {
          kind: 'field',
          file: 'cases/login.testx.yaml',
          caseId: ID_KEEP,
          field: 'title',
          side: 'head',
          quote: 'Login succeeds updated',
        },
        body: 'Please keep the original title.',
      };
      const noToken = await fetch(`${reviewServer.url}api/review/drafts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(noToken.status, 403);

      const crossOrigin = await fetch(`${reviewServer.url}api/review/drafts`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-testx-review-token': state.token,
          origin: 'http://evil.example',
        },
        body: JSON.stringify(payload),
      });
      assert.equal(crossOrigin.status, 403);

      const createdRes = await fetch(`${reviewServer.url}api/review/drafts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
        body: JSON.stringify(payload),
      });
      assert.equal(createdRes.status, 200);
      const created = (await createdRes.json()) as { ok: boolean; draft: { id: string; rangeKey: string } };
      assert.equal(created.ok, true);
      assert.equal(created.draft.rangeKey, rangeKey);

      const withDraft = (await (
        await fetch(
          `${reviewServer.url}api/review/state?range=${encodeURIComponent(range)}&rangeKey=${encodeURIComponent(rangeKey)}`,
        )
      ).json()) as { drafts: { id: string }[]; rounds: unknown[]; historyRounds: unknown[] };
      assert.equal(withDraft.drafts.length, 1);
      assert.equal(withDraft.rounds.length, 0);
      assert.deepEqual(withDraft.historyRounds, []);

      const submittedRes = await fetch(`${reviewServer.url}api/review/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
        body: JSON.stringify({ range, rangeKey, summary: 'Round summary' }),
      });
      assert.equal(submittedRes.status, 200);
      const submitted = (await submittedRes.json()) as {
        ok: boolean;
        round: {
          id: string;
          status: string;
          rangeKey: string;
          comments: { id: string; status: string; anchorStatus: string }[];
        };
      };
      assert.equal(submitted.ok, true);
      assert.equal(submitted.round.status, 'submitted');
      assert.equal(submitted.round.rangeKey, rangeKey);
      assert.equal(submitted.round.comments[0]!.anchorStatus, 'valid');
      const commentId = submitted.round.comments[0]!.id;

      const resolvedRes = await fetch(`${reviewServer.url}api/review/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
        body: JSON.stringify({ commentId, action: 'resolve' }),
      });
      assert.equal(resolvedRes.status, 200);
      const resolved = (await resolvedRes.json()) as {
        ok: boolean;
        round: { status: string };
        comment: { status: string };
      };
      assert.equal(resolved.comment.status, 'resolved');
      assert.equal(resolved.round.status, 'closed');

      const unknown = await fetch(`${reviewServer.url}api/review/nope`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
        body: '{}',
      });
      assert.equal(unknown.status, 404);

      const missingDraft = await fetch(`${reviewServer.url}api/review/drafts/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
        body: JSON.stringify({ id: 'd-missing' }),
      });
      assert.equal(missingDraft.status, 404);
      assert.equal(((await missingDraft.json()) as { code: string }).code, 'TX404');

      const storeDir = join(dir, '.git', 'testx', 'reviews');
      mkdirSync(storeDir, { recursive: true });
      const lockPath = join(storeDir, 'lock');
      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf8');
      try {
        const busy = await fetch(`${reviewServer.url}api/review/drafts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
          body: JSON.stringify(payload),
        });
        assert.equal(busy.status, 409);
        assert.equal(((await busy.json()) as { code: string }).code, 'TX406');
      } finally {
        rmSync(lockPath, { force: true });
      }

      const status = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
      assert.equal(status.status, 0);
      const statusLines = status.stdout
        .trim()
        .split('\n')
        .filter((line) => line !== '');
      assert.ok(statusLines.every((line) => line.endsWith('cases/login.testx.yaml')));
      assert.ok(!status.stdout.includes('reviews'));
    } finally {
      await reviewServer.close();
    }
  });
});
