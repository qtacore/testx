import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  INDEX_SCHEMA,
  buildRepoIndex,
  indexFilePath,
  indexStats,
  loadRepoIndex,
  readCachedIndex,
  writeRepoIndex,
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
    assert.ok(!Number.isNaN(Date.parse(index.generatedAt)));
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

  it('writes and reads the optional .testx/index.json cache', () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'cases/a.testx.yaml': CASE,
    });

    const written = writeRepoIndex(dir);
    const cacheFile = indexFilePath(dir);
    const onDisk = JSON.parse(readFileSync(cacheFile, 'utf8')) as { schema: string; dirs: Record<string, unknown> };
    assert.equal(onDisk.schema, INDEX_SCHEMA);
    assert.deepEqual(onDisk.dirs, written.index.dirs);
    assert.deepEqual(readCachedIndex(dir), written.index);
    assert.deepEqual(loadRepoIndex(dir).index, written.index);
  });

  it('ignores an invalid cache and falls back to scanning the repository', () => {
    const dir = workspace(dirs, {
      '.testx.yaml': ROOT_META,
      'cases/a.testx.yaml': CASE,
      '.testx/index.json': '{not json',
    });

    assert.equal(readCachedIndex(dir), undefined);
    const loaded = loadRepoIndex(dir);
    assert.equal(loaded.index.schema, INDEX_SCHEMA);
    assert.deepEqual(loaded.index.dirs['cases']!.cases, ['cases/a.testx.yaml']);

    writeFileSync(join(dir, '.testx', 'index.json'), JSON.stringify({ schema: 'wrong' }), 'utf8');
    assert.equal(readCachedIndex(dir), undefined);
    assert.deepEqual(loadRepoIndex(dir).index.dirs['cases']!.cases, ['cases/a.testx.yaml']);
  });
});
