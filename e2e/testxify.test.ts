import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const CASE_ID = '991ed8ae-07fd-47f7-aaa0-5159454bae0b';

const ROOT_META = `schema: testx/dir@1
title: E2E testxify repository
`;

const CASE = `schema: testx/case@1
id: ${CASE_ID}
title: Login succeeds
status: active
priority: P1
tags:
  - auth
steps:
  - action: Open /login
    expect: Show login form
`;

function write(dir: string, rel: string, content: string): void {
  const target = join(dir, rel);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

function run(cwd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function startServer(cwd: string, args: string[]): Promise<{ url: string; stop: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`testxify serve did not start in time\n${stderr}`));
    }, 10_000);

    const stop = (): Promise<void> =>
      new Promise((resolveStop) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolveStop();
          return;
        }
        const exitTimer = setTimeout(() => {
          child.kill('SIGKILL');
        }, 5000);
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
        reject(new Error(`testxify serve exited early (${code})\n${stderr}`));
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

describe('testxify CLI e2e', () => {
  const dirs: string[] = [];

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  function workspace(): string {
    const dir = mkdtempSync(join(tmpdir(), 'testx-testxify-e2e-'));
    dirs.push(dir);
    write(dir, '.testx.yaml', ROOT_META);
    write(dir, 'cases/login.testx.yaml', CASE);
    return dir;
  }

  it('builds the index cache with testxify index', () => {
    const dir = workspace();
    const result = run(dir, ['testxify', 'index', '--format=json']);
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      file: string;
      directories: number;
      cases: number;
    };
    assert.equal(payload.ok, true);
    assert.equal(payload.file, '.testx/index.json');
    assert.equal(payload.directories, 2);
    assert.equal(payload.cases, 1);

    const cached = JSON.parse(readFileSync(join(dir, payload.file), 'utf8')) as { schema: string };
    assert.equal(cached.schema, 'testx/index@1');
  });

  it('serves the UI, index, and raw case files from the built CLI', async () => {
    const dir = workspace();
    const server = await startServer(dir, ['testxify', 'serve', '--host=127.0.0.1', '--port=0']);
    try {
      const page = await fetch(server.url);
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.match(html, /testxify/);

      const scriptPath = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)][0]?.[1];
      assert.ok(scriptPath, 'index.html should reference a built script');
      const app = await fetch(new URL(scriptPath, server.url));
      assert.equal(app.status, 200);
      assert.match(await app.text(), /\/api\/index/);

      const index = (await (await fetch(`${server.url}api/index`)).json()) as {
        dirs: Record<string, { title?: string; cases: string[] }>;
      };
      assert.equal(index.dirs['']!.title, 'E2E testxify repository');
      assert.deepEqual(index.dirs['cases']!.cases, ['cases/login.testx.yaml']);

      const raw = await fetch(`${server.url}api/file?path=${encodeURIComponent('cases/login.testx.yaml')}`);
      assert.equal(raw.status, 200);
      assert.match(await raw.text(), /title: Login succeeds/);
    } finally {
      await server.stop();
    }
  });
});
