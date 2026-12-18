import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stringify } from 'yaml';
import { formatSource } from '../core/format.ts';
import { parseProfile } from '../core/profile.ts';
import { mergeCase, type MergeConflict } from './merge.ts';

const FILE = 'cases/a.testx.yaml';
const ID = '550e8400-e29b-41d4-a716-446655440000';

interface Step {
  action: string;
  expect?: string;
  note?: string;
}

interface CaseInput {
  title?: string;
  owner?: string;
  tags?: string[];
  steps?: Step[];
}

function source(input: CaseInput = {}): string {
  const data: Record<string, unknown> = {
    schema: 'testx/case@1',
    id: ID,
    title: input.title ?? 'Login',
  };
  if (input.owner !== undefined) data['owner'] = input.owner;
  if (input.tags !== undefined) data['tags'] = input.tags;
  data['steps'] = input.steps ?? [{ action: 'Open', expect: 'Show' }];

  const raw = stringify(data, { indent: 2, lineWidth: 0, blockQuote: true });
  const formatted = formatSource(raw, FILE);
  assert.deepEqual(formatted.diagnostics, []);
  return formatted.text;
}

function dataOf(text: string): Record<string, unknown> {
  const parsed = parseProfile(text, FILE);
  assert.ok(parsed.doc, `merged text should parse:\n${text}`);
  return parsed.data as Record<string, unknown>;
}

function assertCanonical(text: string): void {
  const formatted = formatSource(text, FILE);
  assert.deepEqual(formatted.diagnostics, []);
  assert.equal(formatted.changed, false, `merged output should be canonical:\n${text}`);
}

function conflictWhere(conflicts: readonly MergeConflict[]): string[] {
  return conflicts.map((conflict) =>
    [conflict.caseId, conflict.path, conflict.stepIndex, conflict.field]
      .map((value) => (value === undefined ? '-' : String(value)))
      .join(' '),
  );
}

describe('three-way case merge', () => {
  it('merges edits to different top-level fields cleanly', () => {
    const base = source({ title: 'Login' });
    const ours = source({ title: 'Login succeeds' });
    const theirs = source({ title: 'Login', owner: 'eeelin' });

    const result = mergeCase(base, ours, theirs, FILE);
    assert.equal(result.clean, true);
    assert.deepEqual(result.conflicts, []);
    assert.deepEqual(result.diagnostics, []);
    assertCanonical(result.text);
    assert.equal(dataOf(result.text)['title'], 'Login succeeds');
    assert.equal(dataOf(result.text)['owner'], 'eeelin');
  });

  it('merges tags as a three-way set union', () => {
    const base = source({ tags: ['auth'] });
    const ours = source({ tags: ['auth', 'smoke'] });
    const theirs = source({ tags: ['auth', 'api'] });

    const merged = mergeCase(base, ours, theirs, FILE);
    assert.equal(merged.clean, true);
    assert.deepEqual(dataOf(merged.text)['tags'], ['api', 'auth', 'smoke']);

    const removal = mergeCase(base, ours, source({ tags: ['auth'] }), FILE);
    assert.equal(removal.clean, true);
    const removed = mergeCase(
      source({ tags: ['auth', 'smoke'] }),
      source({ tags: ['smoke'] }),
      source({ tags: ['auth', 'smoke'] }),
      FILE,
    );
    assert.equal(removed.clean, true);
    assert.deepEqual(dataOf(removed.text)['tags'], ['smoke']);
  });

  it('merges edits to different steps cleanly', () => {
    const base = source({
      steps: [
        { action: 'Open', expect: 'Show' },
        { action: 'Submit', expect: 'Saved' },
      ],
    });
    const ours = source({
      steps: [
        { action: 'Open login page', expect: 'Show' },
        { action: 'Submit', expect: 'Saved' },
      ],
    });
    const theirs = source({
      steps: [
        { action: 'Open', expect: 'Show' },
        { action: 'Submit', expect: 'Saved successfully' },
      ],
    });

    const result = mergeCase(base, ours, theirs, FILE);
    assert.equal(result.clean, true);
    assert.deepEqual(result.conflicts, []);
    assert.deepEqual(dataOf(result.text)['steps'], [
      { action: 'Open login page', expect: 'Show' },
      { action: 'Submit', expect: 'Saved successfully' },
    ]);
    assertCanonical(result.text);
  });

  it('merges edits to different fields of the same step cleanly', () => {
    const base = source({ steps: [{ action: 'Open', expect: 'Show', note: 'old' }] });
    const ours = source({ steps: [{ action: 'Open page', expect: 'Show', note: 'old' }] });
    const theirs = source({ steps: [{ action: 'Open', expect: 'Show form', note: 'old' }] });

    const result = mergeCase(base, ours, theirs, FILE);
    assert.equal(result.clean, true);
    assert.deepEqual(result.conflicts, []);
    assert.deepEqual(dataOf(result.text)['steps'], [{ action: 'Open page', expect: 'Show form', note: 'old' }]);
  });

  it('reports conflicting edits to the same field with case id, path, and field', () => {
    const base = source({ title: 'Login' });
    const ours = source({ title: 'Login succeeds' });
    const theirs = source({ title: 'Login fails' });

    const result = mergeCase(base, ours, theirs, FILE);
    assert.equal(result.clean, false);
    assert.equal(result.conflicts.length, 1);
    const conflict = result.conflicts[0]!;
    assert.equal(conflict.caseId, ID);
    assert.equal(conflict.path, '/title');
    assert.equal(conflict.field, 'title');
    assert.equal(conflict.base, 'Login');
    assert.equal(conflict.ours, 'Login succeeds');
    assert.equal(conflict.theirs, 'Login fails');
  });

  it('reports conflicting step field edits with step index and field', () => {
    const base = source({ steps: [{ action: 'Open', expect: 'Show' }] });
    const ours = source({ steps: [{ action: 'Open', expect: 'Show form' }] });
    const theirs = source({ steps: [{ action: 'Open', expect: 'Show page' }] });

    const result = mergeCase(base, ours, theirs, FILE);
    assert.equal(result.clean, false);
    assert.deepEqual(conflictWhere(result.conflicts), [`${ID} /steps/0/expect 0 expect`]);
  });

  it('reports conflicting insertions at the same step position', () => {
    const base = source({ steps: [{ action: 'Open', expect: 'Show' }] });
    const ours = source({
      steps: [
        { action: 'Open', expect: 'Show' },
        { action: 'Fill', expect: 'Filled' },
      ],
    });
    const theirs = source({
      steps: [
        { action: 'Open', expect: 'Show' },
        { action: 'Reset', expect: 'Reset done' },
      ],
    });

    const result = mergeCase(base, ours, theirs, FILE);
    assert.equal(result.clean, false);
    assert.deepEqual(conflictWhere(result.conflicts), [`${ID} /steps/1 1 -`]);
  });

  it('reports deletion versus modification of the same step', () => {
    const base = source({
      steps: [
        { action: 'Open', expect: 'Show' },
        { action: 'Submit', expect: 'Saved' },
      ],
    });
    const ours = source({ steps: [{ action: 'Open', expect: 'Show' }] });
    const theirs = source({
      steps: [
        { action: 'Open', expect: 'Show' },
        { action: 'Submit', expect: 'Saved successfully' },
      ],
    });

    const result = mergeCase(base, ours, theirs, FILE);
    assert.equal(result.clean, false);
    assert.deepEqual(conflictWhere(result.conflicts), [`${ID} /steps/1 1 -`]);
  });

  it('reports conflicting step reordering', () => {
    const first: Step = { action: 'Open', expect: 'Show' };
    const second: Step = { action: 'Submit', expect: 'Saved' };
    const third: Step = { action: 'Close', expect: 'Closed' };
    const base = source({ steps: [first, second, third] });
    const ours = source({ steps: [second, first, third] });
    const theirs = source({ steps: [first, third, second] });

    const result = mergeCase(base, ours, theirs, FILE);
    assert.equal(result.clean, false);
    assert.ok(result.conflicts.length > 0);
  });

  it('accepts one-sided step insertion and deletion without conflicts', () => {
    const base = source({ steps: [{ action: 'Open', expect: 'Show' }] });
    const inserted = source({
      steps: [
        { action: 'Open', expect: 'Show' },
        { action: 'Close', expect: 'Closed' },
      ],
    });
    const cleanInsert = mergeCase(base, inserted, base, FILE);
    assert.equal(cleanInsert.clean, true);
    assert.deepEqual(dataOf(cleanInsert.text)['steps'], [
      { action: 'Open', expect: 'Show' },
      { action: 'Close', expect: 'Closed' },
    ]);

    const cleanDelete = mergeCase(inserted, base, inserted, FILE);
    assert.equal(cleanDelete.clean, true);
    assert.deepEqual(dataOf(cleanDelete.text)['steps'], [{ action: 'Open', expect: 'Show' }]);
  });

  it('treats formatting-only differences as a clean merge', () => {
    const canonical = source({ tags: ['auth', 'smoke'] });
    const unformatted = `title: Login
schema: testx/case@1
id: ${ID}
tags: [smoke, auth]
steps:
  - expect: Show
    action: Open
`;

    const result = mergeCase(canonical, unformatted, canonical, FILE);
    assert.equal(result.clean, true);
    assert.deepEqual(result.conflicts, []);
    assertCanonical(result.text);
    assert.deepEqual(dataOf(result.text)['tags'], ['auth', 'smoke']);
  });
});
