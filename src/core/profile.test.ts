import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Code } from './diagnostics.ts';
import { parseProfile } from './profile.ts';

function codes(source: string): string[] {
  return parseProfile(source, 'case.testx.yaml').diagnostics.map((d) => d.code);
}

describe('TestX YAML Profile', () => {
  it('accepts a valid single-document mapping', () => {
    const parsed = parseProfile('schema: testx/case@1\nid: 550e8400-e29b-41d4-a716-446655440000\n', 'case.testx.yaml');
    assert.deepEqual(parsed.diagnostics, []);
    assert.ok(parsed.doc);
    assert.deepEqual(parsed.data, { schema: 'testx/case@1', id: '550e8400-e29b-41d4-a716-446655440000' });
  });

  it('rejects multiple documents', () => {
    assert.deepEqual(codes('a: 1\n---\nb: 2\n'), [Code.MultiDocument]);
  });

  it('rejects anchors and aliases', () => {
    const result = codes('base: &b\n  x: 1\nuse: *b\n');
    assert.ok(result.includes(Code.AnchorOrAlias));
  });

  it('rejects explicit tags', () => {
    const result = codes('a: !!str 1\n');
    assert.ok(result.includes(Code.ExplicitTag));
  });

  it('rejects duplicate keys', () => {
    assert.deepEqual(codes('a: 1\na: 2\n'), [Code.DuplicateKey]);
  });

  it('rejects tab indentation', () => {
    assert.deepEqual(codes('a:\n\t- 1\n'), [Code.YamlSyntax]);
  });

  it('rejects a sequence root node', () => {
    assert.deepEqual(codes('- 1\n- 2\n'), [Code.RootNotMapping]);
  });

  it('rejects an empty file', () => {
    assert.deepEqual(codes(''), [Code.EmptyFile]);
  });

  it('parses as YAML 1.2: no / on / yes stay strings', () => {
    const parsed = parseProfile('a: no\nb: on\nc: yes\n', 'case.testx.yaml');
    assert.deepEqual(parsed.data, { a: 'no', b: 'on', c: 'yes' });
  });

  it('diagnostics include line and column numbers', () => {
    const parsed = parseProfile('a: 1\nb: 2\nb: 3\n', 'case.testx.yaml');
    const diag = parsed.diagnostics[0];
    assert.ok(diag);
    assert.equal(diag.line, 3);
    assert.equal(diag.file, 'case.testx.yaml');
  });
});
