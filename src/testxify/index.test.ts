import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  INDEX_DIR,
  INDEX_FILENAME,
  INDEX_SCHEMA,
  buildRepoIndex,
  buildRepoIndexAt,
  checkRepoIndex,
  indexStats,
  writeRepoIndex,
  type RepoIndex,
} from './index.ts';

function workspace(dirs: string[], files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'testx-index-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

const ROOT_META = `schema: testx/dir@1
title: Root project
description: All tests
`;
const AUTH_META = `schema: testx/dir@1
title: Authentication
description: Login cases
`;
const CASE = `schema: testx/case@1
id: 991ed8ae-07fd-47f7-aaa0-5159454bae0b
title: Login succeeds
steps:
  - action: Open /login
    expect: Show form
`;

describe('testxify repository index', () => {
  const dirs: string[] = [];

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('builds a directory tree with metadata and case files', () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'auth/.testx.yaml': AUTH_META,
      'auth/login.testx.yaml': CASE,
      'payments/refund.testx.yaml': CASE.replace(
        '991ed8ae-07fd-47f7-aaa0-5159454bae0b',
        '991ed8ae-07fd-47f7-aaa0-5159454bae0c',
      ),
      'payments/nested/deep.testx.yaml': CASE.replace(
        '991ed8ae-07fd-47f7-aaa0-5159454bae0b',
        '991ed8ae-07fd-47f7-aaa0-5159454bae0d',
      ),
    });

    const { root, index } = buildRepoIndex(dir);
    assert.equal(root, dir);
    assert.equal(index.schema, INDEX_SCHEMA);
    assert.equal(index.rootName, dir.split('/').pop());
    assert.equal(index.dirs['']!.title, 'Root project');
    assert.equal(index.dirs['']!.description, 'All tests');
    assert.deepEqual(index.dirs['']!.dirs, ['auth', 'payments']);
    assert.deepEqual(index.dirs['']!.cases, []);

    assert.equal(index.dirs['auth']!.title, 'Authentication');
    assert.equal(index.dirs['auth']!.description, 'Login cases');
    assert.deepEqual(index.dirs['auth']!.cases, ['auth/login.testx.yaml']);

    assert.equal(index.dirs['payments']!.title, undefined);
    assert.deepEqual(index.dirs['payments']!.cases, ['payments/refund.testx.yaml']);
    assert.deepEqual(index.dirs['payments']!.dirs, ['payments/nested']);
    assert.deepEqual(index.dirs['payments/nested']!.cases, ['payments/nested/deep.testx.yaml']);
    assert.deepEqual(indexStats(index), { directories: 4, cases: 3 });
  });

  it('skips scratch directories such as tmp when scanning', () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'cases/a.testx.yaml': CASE,
      'tmp/scratch/b.testx.yaml': CASE.replace(
        '991ed8ae-07fd-47f7-aaa0-5159454bae0b',
        '991ed8ae-07fd-47f7-aaa0-5159454bae0e',
      ),
      'tmp/nested/.testx.yaml': ROOT_META,
    });

    const { index } = buildRepoIndex(dir);
    assert.deepEqual(index.dirs['']!.dirs, ['cases']);
    assert.equal(index.dirs['tmp'], undefined);
    assert.deepEqual(indexStats(index), { directories: 2, cases: 1 });
  });

  it('builds an index for an explicit repository root', () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'cases/a.testx.yaml': CASE,
    });

    const { root, index } = buildRepoIndexAt(dir);
    assert.equal(root, dir);
    assert.equal(index.schema, INDEX_SCHEMA);
    assert.deepEqual(index.dirs['cases']!.cases, ['cases/a.testx.yaml']);
  });

  it('writes a deterministic index file and detects staleness', () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'auth/.testx.yaml': AUTH_META,
      'auth/login.testx.yaml': CASE,
    });

    const first = writeRepoIndex(dir);
    assert.equal(first.path, join(dir, INDEX_DIR, INDEX_FILENAME));
    assert.equal(first.changed, true);

    const text = readFileSync(first.path, 'utf8');
    assert.ok(!text.includes('generatedAt'), 'the written index must not carry a timestamp');
    assert.ok(!text.includes('rootName'), 'the written index must not depend on the checkout directory name');
    const parsed = JSON.parse(text) as RepoIndex;
    assert.equal(parsed.schema, INDEX_SCHEMA);
    assert.equal(parsed.dirs['']!.title, 'Root project');
    assert.deepEqual(parsed.dirs['']!.dirs, ['auth']);
    assert.deepEqual(parsed.dirs['auth']!.cases, ['auth/login.testx.yaml']);

    const second = writeRepoIndex(dir);
    assert.equal(second.changed, false);
    assert.equal(readFileSync(first.path, 'utf8'), text);
    assert.deepEqual(checkRepoIndex(dir), { path: first.path, status: 'current' });

    writeFileSync(
      join(dir, 'auth/logout.testx.yaml'),
      CASE.replace('991ed8ae-07fd-47f7-aaa0-5159454bae0b', '991ed8ae-07fd-47f7-aaa0-5159454bae0e'),
      'utf8',
    );
    assert.equal(checkRepoIndex(dir).status, 'stale');

    const third = writeRepoIndex(dir);
    assert.equal(third.changed, true);
    assert.deepEqual(checkRepoIndex(dir), { path: first.path, status: 'current' });
  });

  it('reports a missing index file', () => {
    const dir = workspace(dirs, { '.testx.yaml': ROOT_META });
    assert.equal(checkRepoIndex(dir).status, 'missing');
  });
});
