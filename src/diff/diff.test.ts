import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseProfile } from '../core/profile.ts';
import {
  diffCaseVersions,
  diffDirMetas,
  diffDirMetaVersions,
  diffRepos,
  hasSemanticChanges,
  type CaseVersion,
  type DirMetaVersion,
} from './diff.ts';

const ID = '550e8400-e29b-41d4-a716-446655440000';

function version(file: string, source: string): CaseVersion {
  const parsed = parseProfile(source, file);
  assert.ok(parsed.doc, `fixture should parse: ${source}`);
  return { file, source, data: parsed.data as Record<string, unknown> };
}

function mapOf(...versions: CaseVersion[]): Map<string, CaseVersion> {
  const map = new Map<string, CaseVersion>();
  for (const item of versions) {
    const id = item.data['id'];
    map.set(typeof id === 'string' ? id : `file:${item.file}`, item);
  }
  return map;
}

function dirMeta(file: string, source: string): DirMetaVersion {
  const parsed = parseProfile(source, file);
  assert.ok(parsed.doc, `fixture should parse: ${source}`);
  const dir = file === '.testx.yaml' ? '' : file.slice(0, -'/.testx.yaml'.length);
  return { file, dir, source, data: parsed.data as Record<string, unknown> };
}

function dirMetaMap(...versions: DirMetaVersion[]): Map<string, DirMetaVersion> {
  const map = new Map<string, DirMetaVersion>();
  for (const item of versions) map.set(item.file, item);
  return map;
}

function caseSource(
  options: {
    id?: string;
    title?: string;
    tags?: string[];
    steps?: Record<string, unknown>[];
    extra?: string;
  } = {},
): string {
  const lines = ['schema: testx/case@1', `id: ${options.id ?? ID}`, `title: ${options.title ?? 'Login'}`];
  if (options.tags !== undefined) {
    lines.push('tags:');
    for (const tag of options.tags) lines.push(`  - ${tag}`);
  }
  lines.push('steps:');
  for (const step of options.steps ?? [{ action: 'Open', expect: 'Show' }]) {
    lines.push(`  - action: ${String(step['action'])}`);
    if (step['expect'] !== undefined) lines.push(`    expect: ${String(step['expect'])}`);
    if (step['note'] !== undefined) lines.push(`    note: ${String(step['note'])}`);
  }
  if (options.extra !== undefined) lines.push(options.extra);
  return `${lines.join('\n')}\n`;
}

describe('semantic case diff', () => {
  it('reports no changes for identical cases', () => {
    const source = caseSource();
    const base = version('cases/a.testx.yaml', source);
    const head = version('cases/a.testx.yaml', source);
    const diff = diffCaseVersions(base, head);
    assert.equal(hasSemanticChanges(diff), false);
    assert.deepEqual(diff.fields, []);
    assert.deepEqual(diff.tags, { added: [], removed: [] });
    assert.deepEqual(diff.steps, []);
  });

  it('reports top-level field changes', () => {
    const base = version('cases/a.testx.yaml', caseSource({ title: 'Old title' }));
    const head = version('cases/a.testx.yaml', caseSource({ title: 'New title' }));
    const diff = diffCaseVersions(base, head);
    assert.equal(hasSemanticChanges(diff), true);
    assert.deepEqual(diff.fields, [{ field: 'title', from: 'Old title', to: 'New title' }]);
  });

  it('reports tag additions and removals as sets', () => {
    const base = version('cases/a.testx.yaml', caseSource({ tags: ['auth', 'smoke'] }));
    const head = version('cases/a.testx.yaml', caseSource({ tags: ['auth', 'api'] }));
    const diff = diffCaseVersions(base, head);
    assert.deepEqual(diff.tags, { added: ['api'], removed: ['smoke'] });
    assert.equal(
      diff.fields.some((field) => field.field === 'tags'),
      false,
    );
  });

  it('ignores tag order and treats it as format-only', () => {
    const baseSource = caseSource({ tags: ['auth', 'smoke'] });
    const headSource = caseSource({ tags: ['smoke', 'auth'] });
    const diff = diffCaseVersions(version('cases/a.testx.yaml', baseSource), version('cases/a.testx.yaml', headSource));
    assert.equal(hasSemanticChanges(diff), false);
    assert.deepEqual(diff.tags, { added: [], removed: [] });

    const repoDiff = diffRepos(
      mapOf(version('cases/a.testx.yaml', baseSource)),
      mapOf(version('cases/a.testx.yaml', headSource)),
    );
    assert.deepEqual(repoDiff.modified, []);
    assert.deepEqual(repoDiff.formatOnly, [{ id: ID, file: 'cases/a.testx.yaml' }]);
  });

  it('reports modified, added, and removed steps', () => {
    const base = version(
      'cases/a.testx.yaml',
      caseSource({
        steps: [
          { action: 'Open', expect: 'Show' },
          { action: 'Submit', expect: 'Saved' },
        ],
      }),
    );
    const head = version(
      'cases/a.testx.yaml',
      caseSource({
        steps: [
          { action: 'Open', expect: 'Show form' },
          { action: 'Submit', expect: 'Saved' },
          { action: 'Close', expect: 'Closed' },
        ],
      }),
    );
    const diff = diffCaseVersions(base, head);
    assert.equal(diff.steps.length, 2);
    assert.deepEqual(diff.steps[0], {
      op: 'modified',
      index: 0,
      from: { action: 'Open', expect: 'Show' },
      to: { action: 'Open', expect: 'Show form' },
      fields: [{ field: 'expect', from: 'Show', to: 'Show form' }],
    });
    assert.deepEqual(diff.steps[1], {
      op: 'added',
      index: 2,
      step: { action: 'Close', expect: 'Closed' },
    });

    const reversed = diffCaseVersions(head, base);
    assert.ok(reversed.steps.some((step) => step.op === 'removed' && step.index === 2));
  });

  it('reports reordered steps', () => {
    const first = { action: 'Open', expect: 'Show' };
    const second = { action: 'Submit', expect: 'Saved' };
    const base = version('cases/a.testx.yaml', caseSource({ steps: [first, second] }));
    const head = version('cases/a.testx.yaml', caseSource({ steps: [second, first] }));
    const diff = diffCaseVersions(base, head);
    assert.ok(diff.steps.some((step) => step.op === 'reordered'));
  });

  it('reports step field changes separately from other step fields', () => {
    const base = version('cases/a.testx.yaml', caseSource({ steps: [{ action: 'Open', expect: 'Show', note: 'n1' }] }));
    const head = version(
      'cases/a.testx.yaml',
      caseSource({ steps: [{ action: 'Open', expect: 'Show form', note: 'n2' }] }),
    );
    const diff = diffCaseVersions(base, head);
    const step = diff.steps[0];
    assert.ok(step !== undefined && step.op === 'modified');
    assert.deepEqual(step.fields, [
      { field: 'expect', from: 'Show', to: 'Show form' },
      { field: 'note', from: 'n1', to: 'n2' },
    ]);
  });
});

describe('repository diff', () => {
  it('classifies added, removed, modified, moved, and format-only cases', () => {
    const keptBase = version('cases/keep.testx.yaml', caseSource({ id: ID, title: 'Keep' }));
    const keptHead = version('cases/keep.testx.yaml', caseSource({ id: ID, title: 'Keep updated' }));
    const removed = version(
      'cases/removed.testx.yaml',
      caseSource({ id: '550e8400-e29b-41d4-a716-446655440001', title: 'Removed' }),
    );
    const added = version(
      'cases/added.testx.yaml',
      caseSource({ id: '550e8400-e29b-41d4-a716-446655440002', title: 'Added' }),
    );
    const movedBase = version(
      'cases/old/moved.testx.yaml',
      caseSource({ id: '550e8400-e29b-41d4-a716-446655440003', title: 'Moved' }),
    );
    const movedHead = version(
      'cases/new/moved.testx.yaml',
      caseSource({ id: '550e8400-e29b-41d4-a716-446655440003', title: 'Moved' }),
    );
    const formatBase = version(
      'cases/format.testx.yaml',
      caseSource({ id: '550e8400-e29b-41d4-a716-446655440004', tags: ['a', 'b'] }),
    );
    const formatHeadSource = caseSource({ id: '550e8400-e29b-41d4-a716-446655440004', tags: ['b', 'a'] });
    const formatHead = version('cases/format.testx.yaml', formatHeadSource);

    const diff = diffRepos(
      mapOf(keptBase, removed, movedBase, formatBase),
      mapOf(keptHead, added, movedHead, formatHead),
    );

    assert.deepEqual(diff.added, [{ id: '550e8400-e29b-41d4-a716-446655440002', file: 'cases/added.testx.yaml' }]);
    assert.deepEqual(diff.removed, [{ id: '550e8400-e29b-41d4-a716-446655440001', file: 'cases/removed.testx.yaml' }]);
    assert.equal(diff.modified.length, 2);
    const kept = diff.modified.find((item) => item.file === 'cases/keep.testx.yaml');
    assert.ok(kept);
    assert.deepEqual(kept.fields, [{ field: 'title', from: 'Keep', to: 'Keep updated' }]);
    const moved = diff.modified.find((item) => item.file === 'cases/new/moved.testx.yaml');
    assert.ok(moved);
    assert.equal(moved.fromFile, 'cases/old/moved.testx.yaml');
    assert.deepEqual(moved.fields, []);
    assert.deepEqual(diff.formatOnly, [
      { id: '550e8400-e29b-41d4-a716-446655440004', file: 'cases/format.testx.yaml' },
    ]);
  });

  it('produces no entries for unchanged repositories', () => {
    const item = version('cases/a.testx.yaml', caseSource());
    const diff = diffRepos(mapOf(item), mapOf(item));
    assert.deepEqual(diff, { added: [], removed: [], modified: [], formatOnly: [], dirMetas: [] });
  });
});

describe('directory metadata diff', () => {
  const baseSource = 'schema: testx/dir@1\ntitle: Auth\ndescription: Auth cases\n';
  const modifiedSource = 'schema: testx/dir@1\ntitle: Auth updated\ndescription: Auth cases\n';

  it('reports field changes for directory metadata', () => {
    const base = dirMeta('cases/auth/.testx.yaml', baseSource);
    const head = dirMeta('cases/auth/.testx.yaml', modifiedSource);
    assert.deepEqual(diffDirMetaVersions(base, head), [{ field: 'title', from: 'Auth', to: 'Auth updated' }]);
  });

  it('detects added, removed, modified, and format-only directory metadata', () => {
    const base = dirMetaMap(
      dirMeta('cases/auth/.testx.yaml', baseSource),
      dirMeta('cases/old/.testx.yaml', 'schema: testx/dir@1\ntitle: Old\n'),
      dirMeta('cases/format/.testx.yaml', 'schema: testx/dir@1\ntitle: Format\n'),
      dirMeta('cases/same/.testx.yaml', 'schema: testx/dir@1\ntitle: Same\n'),
    );
    const head = dirMetaMap(
      dirMeta('cases/auth/.testx.yaml', modifiedSource),
      dirMeta('cases/new/.testx.yaml', 'schema: testx/dir@1\ntitle: New\n'),
      dirMeta('cases/format/.testx.yaml', 'schema: "testx/dir@1"\ntitle: Format\n'),
      dirMeta('cases/same/.testx.yaml', 'schema: testx/dir@1\ntitle: Same\n'),
    );

    const diff = diffDirMetas(base, head);
    assert.deepEqual(diff, [
      {
        dir: 'cases/auth',
        file: 'cases/auth/.testx.yaml',
        kind: 'modified',
        fields: [{ field: 'title', from: 'Auth', to: 'Auth updated' }],
      },
      { dir: 'cases/format', file: 'cases/format/.testx.yaml', kind: 'formatOnly', fields: [] },
      { dir: 'cases/new', file: 'cases/new/.testx.yaml', kind: 'added', fields: [] },
      { dir: 'cases/old', file: 'cases/old/.testx.yaml', kind: 'removed', fields: [] },
    ]);
  });

  it('materializes directory metadata changes through diffRepos', () => {
    const dirMetas = diffDirMetas(
      dirMetaMap(dirMeta('.testx.yaml', baseSource)),
      dirMetaMap(dirMeta('.testx.yaml', modifiedSource)),
    );
    const diff = diffRepos(
      new Map(),
      new Map(),
      dirMetaMap(dirMeta('.testx.yaml', baseSource)),
      dirMetaMap(dirMeta('.testx.yaml', modifiedSource)),
    );
    assert.deepEqual(diff.dirMetas, dirMetas);
    assert.deepEqual(diff.dirMetas, [
      {
        dir: '',
        file: '.testx.yaml',
        kind: 'modified',
        fields: [{ field: 'title', from: 'Auth', to: 'Auth updated' }],
      },
    ]);
  });
});
