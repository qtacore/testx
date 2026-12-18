import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { loadRepo } from '../repo/repo.ts';
import { readCaseFiles } from '../repo/load.ts';
import { Code, type Diagnostic } from './diagnostics.ts';
import { validateCases } from './validate.ts';

const TESTDATA = fileURLToPath(new URL('../testdata/', import.meta.url));

function fixture(name: string): string {
  return readFileSync(join(TESTDATA, name), 'utf8');
}

/** Copy named fixtures from src/testdata into a temporary workspace. */
function createWorkspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'testx-validate-'));
  for (const [rel, fixtureName] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, fixture(fixtureName), 'utf8');
  }
  return dir;
}

/** Copy named fixtures from src/testdata into a temporary workspace and load it. */
function loadWorkspace(files: Record<string, string>): ReturnType<typeof readCaseFiles> {
  return readCaseFiles(loadRepo(createWorkspace(files)));
}

/** Copy named fixtures from src/testdata into a temporary workspace and validate it. */
function validate(files: Record<string, string>): Diagnostic[] {
  return validateCases(loadWorkspace(files)).diagnostics;
}

function codesOf(diagnostics: readonly Diagnostic[]): string[] {
  return [...new Set(diagnostics.map((d) => d.code))].sort();
}

describe('schema validation', () => {
  it('valid case produces no diagnostics', () => {
    assert.deepEqual(validate({ 'cases/a.testx.yaml': 'valid.yaml' }), []);
  });

  it('missing required field -> TX101', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'missing-title.yaml' });
    const hit = diagnostics.find((d) => d.code === Code.SchemaRequired);
    assert.ok(hit);
    assert.equal(hit.path, '/title');
    assert.ok((hit.line ?? 0) > 0);
  });

  it('undefined field -> TX102', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'unknown-field.yaml' });
    const hit = diagnostics.find((d) => d.code === Code.SchemaUnknownField);
    assert.ok(hit);
    assert.equal(hit.path, '/unknownField');
  });

  it('type mismatch -> TX103', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'type-mismatch.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.SchemaType));
  });

  it('enum violation -> TX104', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'enum-violation.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.SchemaEnum));
  });

  it('schema version mismatch -> TX105', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'schema-version-mismatch.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.SchemaConst));
  });

  it('id format mismatch -> TX106', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'invalid-id.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.SchemaPattern));
  });

  it('meta key name is invalid -> TX108', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'invalid-meta-key.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.SchemaPropertyName));
  });

  it('empty steps array -> TX107', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'empty-steps.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.SchemaConstraint));
  });
});

describe('semantic validation', () => {
  it('step id is rejected as an undefined field -> TX102', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'step-with-id.yaml' });
    const hit = diagnostics.find((d) => d.code === Code.SchemaUnknownField);
    assert.ok(hit);
    assert.equal(hit.path, '/steps/0/id');
  });

  it('duplicate id across files -> TX202 (reported for both)', () => {
    const diagnostics = validate({
      'cases/a.testx.yaml': 'valid.yaml',
      'cases/b.testx.yaml': 'valid.yaml',
    });
    const hits = diagnostics.filter((d) => d.code === Code.DuplicateCaseId);
    assert.equal(hits.length, 2);
  });

  it('no assertions -> TX203 warning', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'no-assertions.yaml' });
    const hit = diagnostics.find((d) => d.code === Code.NoExpectation);
    assert.ok(hit);
    assert.equal(hit.severity, 'warning');
  });

  it('leading or trailing whitespace -> TX204 warning', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'whitespace-title.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.SurroundingWhitespace));
  });

  it('placeholder content left -> TX206 warning', () => {
    const diagnostics = validate({ 'cases/a.testx.yaml': 'placeholder-action.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.PlaceholderLeft));
  });

  it('file name violates convention -> TX205 warning', () => {
    const diagnostics = validate({ 'cases/Login_Success.testx.yaml': 'valid.yaml' });
    assert.ok(codesOf(diagnostics).includes(Code.FileNameConvention));
  });
});

describe('directory metadata validation', () => {
  it('accepts a valid directory .testx.yaml alongside cases', () => {
    const workspace = loadWorkspace({
      'cases/.testx.yaml': 'dir-valid.yaml',
      'cases/a.testx.yaml': 'valid.yaml',
    });
    assert.equal(workspace.cases.length, 1);
    assert.deepEqual(validateCases(workspace).diagnostics, []);
  });

  it('directory .testx.yaml is not treated as a case file', () => {
    const workspace = loadWorkspace({ 'cases/.testx.yaml': 'dir-valid.yaml' });
    assert.equal(workspace.cases.length, 0);
    assert.deepEqual(validateCases(workspace).diagnostics, []);
  });

  it('undefined field in directory metadata -> TX011', () => {
    const diagnostics = validate({ 'cases/.testx.yaml': 'dir-unknown-field.yaml' });
    const hit = diagnostics.find((d) => d.code === Code.DirMetaInvalid);
    assert.ok(hit);
    assert.equal(hit.path, '/owner');
  });

  it('directory metadata without schema -> TX011', () => {
    const diagnostics = validate({ 'cases/.testx.yaml': 'dir-missing-schema.yaml' });
    const hit = diagnostics.find((d) => d.code === Code.DirMetaInvalid && d.path === '/schema');
    assert.ok(hit);
  });

  it('rejects the deprecated config schema in .testx.yaml -> TX011', () => {
    const diagnostics = validate({ 'cases/.testx.yaml': 'dir-config-schema.yaml' });
    const hit = diagnostics.find((d) => d.code === Code.DirMetaInvalid && d.path === '/schema');
    assert.ok(hit);
  });

  it('root .testx.yaml is metadata and is not treated as a case file', () => {
    const workspace = loadWorkspace({ '.testx.yaml': 'config-requirement.yaml' });
    assert.equal(workspace.cases.length, 0);
    assert.deepEqual(validateCases(workspace).diagnostics, []);
  });

  it('uses the outermost .testx.yaml directory as the repository root', () => {
    const dir = createWorkspace({
      '.testx.yaml': 'dir-valid.yaml',
      'cases/.testx.yaml': 'config-requirement.yaml',
      'cases/a.testx.yaml': 'valid.yaml',
    });
    const repo = loadRepo(join(dir, 'cases'));
    assert.equal(repo.root, dir);
    assert.equal(repo.caseFiles.length, 1);
    assert.equal(repo.dirMetaFiles.length, 2);
  });
});

describe('meta namespace validation', () => {
  it('accepts a declared namespace whose value matches its schema', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-requirement.yaml',
      'cases/a.testx.yaml': 'meta-valid.yaml',
    });
    assert.deepEqual(diagnostics, []);
  });

  it('undeclared meta namespace -> TX301', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-requirement.yaml',
      'cases/a.testx.yaml': 'meta-undeclared.yaml',
    });
    const hit = diagnostics.find((d) => d.code === Code.UndeclaredMetaNamespace);
    assert.ok(hit);
    assert.equal(hit.path, '/meta/jira');
    assert.match(hit.hint ?? '', /\.testx\.yaml/);
  });

  it('meta value violating the namespace schema -> TX302', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-requirement.yaml',
      'cases/a.testx.yaml': 'meta-invalid-value.yaml',
    });
    const hit = diagnostics.find((d) => d.code === Code.MetaValueInvalid);
    assert.ok(hit);
    assert.equal(hit.path, '/meta/requirement');
    assert.ok((hit.line ?? 0) > 0);
  });

  it('nested meta value violations point to the offending field', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-jira.yaml',
      'cases/a.testx.yaml': 'meta-nested-invalid.yaml',
    });
    const hit = diagnostics.find((d) => d.code === Code.MetaValueInvalid);
    assert.ok(hit);
    assert.equal(hit.path, '/meta/jira/extra');
  });

  it('root meta declarations apply to nested cases', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-requirement.yaml',
      'cases/auth/a.testx.yaml': 'meta-valid.yaml',
    });
    assert.deepEqual(diagnostics, []);
  });

  it('child .testx.yaml declarations apply to its subtree only', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-requirement.yaml',
      'cases/auth/.testx.yaml': 'config-jira.yaml',
      'cases/auth/a.testx.yaml': 'meta-nested-invalid.yaml',
      'cases/other/b.testx.yaml': 'meta-undeclared.yaml',
    });
    const invalid = diagnostics.find((d) => d.code === Code.MetaValueInvalid);
    assert.ok(invalid);
    assert.equal(invalid.path, '/meta/jira/extra');
    const undeclared = diagnostics.find((d) => d.code === Code.UndeclaredMetaNamespace);
    assert.ok(undeclared);
    assert.equal(undeclared.file, 'cases/other/b.testx.yaml');
    assert.equal(undeclared.path, '/meta/jira');
  });

  it('child .testx.yaml overrides ancestor meta namespace schemas', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-requirement-loose.yaml',
      'cases/auth/.testx.yaml': 'config-requirement-alpha.yaml',
      'cases/auth/a.testx.yaml': 'meta-valid.yaml',
      'cases/b.testx.yaml': 'meta-valid.yaml',
    });
    const hit = diagnostics.find((d) => d.code === Code.MetaValueInvalid);
    assert.ok(hit);
    assert.equal(hit.file, 'cases/auth/a.testx.yaml');
    assert.equal(hit.path, '/meta/requirement');
  });

  it('meta namespace definition without schema -> TX011', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-missing-schema.yaml',
      'cases/a.testx.yaml': 'valid.yaml',
    });
    const hit = diagnostics.find((d) => d.code === Code.DirMetaInvalid && d.path === '/meta/requirement/schema');
    assert.ok(hit);
  });

  it('invalid inline JSON Schema in .testx.yaml -> TX011', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-invalid-schema.yaml',
      'cases/a.testx.yaml': 'valid.yaml',
    });
    const hit = diagnostics.find((d) => d.code === Code.DirMetaInvalid && d.path === '/meta/requirement/schema');
    assert.ok(hit);
  });

  it('invalid meta namespace name in .testx.yaml -> TX011', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-invalid-namespace.yaml',
      'cases/a.testx.yaml': 'valid.yaml',
    });
    const hit = diagnostics.find((d) => d.code === Code.DirMetaInvalid && d.path === '/meta/Bad_Key');
    assert.ok(hit);
  });

  it('.testx.yaml without schema version -> TX011', () => {
    const diagnostics = validate({
      '.testx.yaml': 'config-missing-version.yaml',
      'cases/a.testx.yaml': 'valid.yaml',
    });
    const hit = diagnostics.find((d) => d.code === Code.DirMetaInvalid && d.path === '/schema');
    assert.ok(hit);
  });
});
