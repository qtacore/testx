import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Code } from './diagnostics.ts';
import { formatSource } from './format.ts';
import { parseProfile } from './profile.ts';

const FILE = 'cases/a.testx.yaml';
const CASE_ID = '550e8400-e29b-41d4-a716-446655440000';

describe('canonical formatting', () => {
  it('fixes field order to the canonical order', () => {
    const source = `steps:
  - action: Open
    expect: Show
title: Login
id: ${CASE_ID}
schema: testx/case@1
`;
    const result = formatSource(source, FILE);
    assert.deepEqual(result.diagnostics, []);
    const keys = result.text
      .split('\n')
      .filter((line) => /^[a-z]+:/.test(line))
      .map((line) => line.split(':')[0]);
    assert.deepEqual(keys, ['schema', 'id', 'title', 'steps']);
  });

  it('fixes field order inside steps', () => {
    const source = `schema: testx/case@1
id: ${CASE_ID}
title: Login
steps:
  - expect: Show
    action: Open
`;
    const result = formatSource(source, FILE);
    const stepBlock = result.text.slice(result.text.indexOf('steps:'));
    assert.ok(stepBlock.indexOf('action:') < stepBlock.indexOf('expect:'));
  });

  it('sorts tags lexicographically', () => {
    const source = `schema: testx/case@1
id: ${CASE_ID}
title: Login
tags: [zeta, alpha, mid]
steps:
  - action: Open
    expect: Show
`;
    const result = formatSource(source, FILE);
    const tags = (parseProfile(result.text, FILE).data as { tags: string[] }).tags;
    assert.deepEqual(tags, ['alpha', 'mid', 'zeta']);
  });

  it('normalizes flow style to block style', () => {
    const source = `schema: testx/case@1
id: ${CASE_ID}
title: Login
tags: [auth]
steps: [{ action: Open, expect: Show }]
`;
    const result = formatSource(source, FILE);
    assert.ok(!result.text.includes('['));
    assert.ok(result.text.includes('  - action: Open'));
  });

  it('preserves comments', () => {
    const source = `# top note
schema: testx/case@1
id: ${CASE_ID}
title: Login # trailing note
steps:
  - action: Open
    expect: Show
`;
    const result = formatSource(source, FILE);
    assert.ok(result.text.includes('# top note'));
    assert.ok(result.text.includes('# trailing note'));
  });

  it('is idempotent: formatting twice yields the same output', () => {
    const source = `title: Login
schema: testx/case@1
id: ${CASE_ID}
tags: [b, a]
steps:
  - expect: Show
    action: Open
`;
    const once = formatSource(source, FILE);
    const twice = formatSource(once.text, FILE);
    assert.equal(twice.text, once.text);
    assert.equal(twice.changed, false);
  });

  it('does not change data semantics', () => {
    const source = `schema: testx/case@1
id: ${CASE_ID}
title: Login
tags: [smoke, auth]
meta:
  requirement: PROJ-1
steps:
  - action: Open
    expect: Show
`;
    const before = parseProfile(source, FILE).data as Record<string, unknown>;
    const result = formatSource(source, FILE);
    const after = parseProfile(result.text, FILE).data as Record<string, unknown>;
    assert.deepEqual(
      { ...after, tags: [...(after['tags'] as string[])].sort() },
      {
        ...before,
        tags: [...(before['tags'] as string[])].sort(),
      },
    );
  });

  it('ensures the file ends with a single newline', () => {
    const source = `schema: testx/case@1\nid: ${CASE_ID}\ntitle: Login\nsteps:\n  - action: Open\n    expect: Show`;
    const result = formatSource(source, FILE);
    assert.ok(result.text.endsWith('\n'));
    assert.ok(!result.text.endsWith('\n\n'));
  });

  it('leaves content unchanged on profile violations', () => {
    const source = 'base: &b\n  x: 1\nuse: *b\n';
    const result = formatSource(source, FILE);
    assert.equal(result.text, source);
    assert.equal(result.changed, false);
    assert.ok(result.diagnostics.some((d) => d.code === Code.AnchorOrAlias));
  });
});
