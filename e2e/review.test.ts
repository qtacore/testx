import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const CASE_ID = '991ed8ae-07fd-47f7-aaa0-5159454bae0b';

const ROOT_META = `schema: testx/dir@1
title: E2E review repository
`;

function caseYaml(title: string): string {
  return `schema: testx/case@1
id: ${CASE_ID}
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

function runCli(cwd: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function startServer(cwd: string, args: string[]): Promise<{ url: string; stop: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`testxify review server did not start in time\n${stderr}`));
    }, 10_000);
    const stop = (): Promise<void> =>
      new Promise((resolveStop) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolveStop();
          return;
        }
        const exitTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
        child.once('exit', () => {
          clearTimeout(exitTimer);
          resolveStop();
        });
        child.kill('SIGTERM');
      });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('exit', (code) => {
      if (code !== null && code !== 0) {
        clearTimeout(timer);
        reject(new Error(`testxify review server exited early (${code})\n${stderr}`));
      }
    });
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      const match = stdout.match(/at (http:\/\/\S+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve({ url: match[1]!, stop });
    });
  });
}

describe('testx review CLI e2e', () => {
  const dirs: string[] = [];

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('completes a diff review round between the server API and testx review commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'testx-review-e2e-'));
    dirs.push(dir);
    write(dir, '.testx.yaml', ROOT_META);
    write(dir, 'cases/login.testx.yaml', caseYaml('Login succeeds'));
    const git = (args: string[]): void => {
      const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr || result.stdout);
    };
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.name', 'TestX']);
    git(['config', 'user.email', 'testx@example.com']);
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'base']);
    write(dir, 'cases/login.testx.yaml', caseYaml('Login succeeds with email'));

    const range = 'HEAD..WORKTREE';
    const server = await startServer(dir, ['testxify', '--host=127.0.0.1', '--port=0', '--review']);
    try {
      const diffRes = await fetch(`${server.url}api/diff?range=${encodeURIComponent(range)}`);
      assert.equal(diffRes.status, 200);
      const diff = (await diffRes.json()) as {
        ok: boolean;
        rangeKey: string;
        baseSnapshot: string;
        headSnapshot: string;
      };
      assert.equal(diff.ok, true);
      assert.match(diff.rangeKey, /^snap-v1-[0-9a-f]{64}\.\.snap-v1-[0-9a-f]{64}$/);
      assert.equal(diff.rangeKey, `${diff.baseSnapshot}..${diff.headSnapshot}`);
      const rangeKey = diff.rangeKey;

      const stateRes = await fetch(
        `${server.url}api/review/state?range=${encodeURIComponent(range)}&rangeKey=${encodeURIComponent(rangeKey)}`,
      );
      const state = (await stateRes.json()) as { enabled: boolean; token: string };
      assert.equal(state.enabled, true);

      const draftRes = await fetch(`${server.url}api/review/drafts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
        body: JSON.stringify({
          range,
          rangeKey,
          anchor: {
            kind: 'field',
            file: 'cases/login.testx.yaml',
            caseId: CASE_ID,
            field: 'title',
            side: 'head',
            quote: 'Login succeeds with email',
          },
          body: 'Keep the original title.',
          category: 'expectation',
        }),
      });
      const draftText = await draftRes.text();
      assert.equal(draftRes.status, 200, draftText);

      const submitRes = await fetch(`${server.url}api/review/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
        body: JSON.stringify({ range, rangeKey, summary: 'Review the title change.' }),
      });
      const submitText = await submitRes.text();
      assert.equal(submitRes.status, 200, submitText);
      const submitted = JSON.parse(submitText) as {
        round: { id: string; comments: { id: string }[] };
      };

      const next = runCli(dir, ['review', 'next', '--agent=ci-agent', '--format=json']);
      assert.equal(next.status, 0, next.stderr);
      const claimed = JSON.parse(next.stdout) as {
        ok: boolean;
        round: { id: string; status: string; claimed: { by: string }; comments: { id: string }[] } | null;
      };
      assert.equal(claimed.ok, true);
      assert.equal(claimed.round?.id, submitted.round.id);
      assert.equal(claimed.round?.status, 'claimed');
      assert.equal(claimed.round?.claimed.by, 'ci-agent');

      const secondNext = runCli(dir, ['review', 'next', '--format=json']);
      assert.equal(JSON.parse(secondNext.stdout).round, null);

      const list = runCli(dir, ['review', 'list', '--format=json']);
      assert.equal(list.status, 0, list.stderr);
      assert.equal((JSON.parse(list.stdout) as { rounds: unknown[] }).rounds.length, 1);

      const show = runCli(dir, ['review', 'show', submitted.round.id]);
      assert.equal(show.status, 0, show.stderr);
      assert.match(show.stdout, /review the title/i);

      const missingRound = runCli(dir, ['review', 'show', 'r-missing', '--format=json']);
      assert.equal(missingRound.status, 1);
      assert.equal((JSON.parse(missingRound.stdout) as { code: string }).code, 'TX403');

      const commentId = submitted.round.comments[0]!.id;
      const reply = runCli(dir, [
        'review',
        'reply',
        commentId,
        '--outcome=addressed',
        '--summary=Restored the original title.',
        '--file=cases/login.testx.yaml',
        `--case=${CASE_ID}`,
        '--agent=ci-agent',
        '--format=json',
      ]);
      assert.equal(reply.status, 0, reply.stderr);
      const replied = JSON.parse(reply.stdout) as {
        ok: boolean;
        round: { status: string };
        comment: { status: string; replies: { outcome: string }[] };
      };
      assert.equal(replied.comment.status, 'replied');
      assert.equal(replied.round.status, 'replied');
      assert.equal(replied.comment.replies[0]?.outcome, 'addressed');

      const cannotResolve = runCli(dir, ['review', 'resolve', commentId]);
      assert.equal(cannotResolve.status, 2);

      const confirmRes = await fetch(`${server.url}api/review/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-testx-review-token': state.token },
        body: JSON.stringify({ commentId, action: 'resolve' }),
      });
      const confirmText = await confirmRes.text();
      assert.equal(confirmRes.status, 200, confirmText);

      const finalState = (await (
        await fetch(
          `${server.url}api/review/state?range=${encodeURIComponent(range)}&rangeKey=${encodeURIComponent(rangeKey)}`,
        )
      ).json()) as {
        drafts: unknown[];
        rounds: { status: string; comments: { status: string; anchorStatus: string }[] }[];
      };
      assert.equal(finalState.drafts.length, 0);
      assert.equal(finalState.rounds[0]?.status, 'closed');
      assert.equal(finalState.rounds[0]?.comments[0]?.status, 'resolved');
      assert.equal(finalState.rounds[0]?.comments[0]?.anchorStatus, 'valid');

      const exported = runCli(dir, ['review', 'export', '--format=json']);
      assert.equal(exported.status, 0, exported.stderr);
      const exportPayload = JSON.parse(exported.stdout) as {
        ok: boolean;
        count: number;
        records: { schema: string; commentStatus: string; replies: unknown[] }[];
      };
      assert.equal(exportPayload.ok, true);
      assert.equal(exportPayload.count, 1);
      assert.equal(exportPayload.records[0]?.schema, 'testx/review-feedback@1');
      assert.equal(exportPayload.records[0]?.commentStatus, 'resolved');
      assert.equal(exportPayload.records[0]?.replies.length, 1);

      const outputPath = join(tmpdir(), `testx-review-feedback-${process.pid}.jsonl`);
      const exportedFile = runCli(dir, ['review', 'export', `--output=${outputPath}`]);
      assert.equal(exportedFile.status, 0, exportedFile.stderr);
      assert.match(exportedFile.stdout, /Wrote 1 feedback record/);
      rmSync(outputPath, { force: true });
      const jsonl = runCli(dir, ['review', 'export']);
      assert.match(jsonl.stdout, /"schema":"testx\/review-feedback@1"/);

      const status = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
      assert.equal(status.status, 0);
      const lines = status.stdout
        .trim()
        .split('\n')
        .filter((line) => line !== '');
      assert.ok(lines.every((line) => line.endsWith('cases/login.testx.yaml')));
      assert.ok(!status.stdout.includes('reviews'));
    } finally {
      await server.stop();
    }
  });
});
