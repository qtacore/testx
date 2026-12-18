/**
 * Validation: profile -> schema -> semantics -> repository level.
 *
 * Each layer is responsible for exactly one class of issue and error codes
 * do not overlap, so agents can decide from the code whether to add a
 * field, fix a type, or change the structure.
 */

import { readFileSync } from 'node:fs';
import type { ValidateFunction } from 'ajv';
import { Code, type Diagnostic } from './diagnostics.ts';
import { keyRangeAt, rangeAt } from './locate.ts';
import { escapePointer, parseProfile, type ProfileParse } from './profile.ts';
import { META_FILE, META_NAMESPACE_PATTERN, relativePosix, type Repo } from './repo.ts';
import { compileValidator, getValidator, toViolations, type SchemaViolation } from './schema.ts';

export interface CaseRecord {
  /** POSIX path relative to the repository root */
  file: string;
  absPath: string;
  source: string;
  parse: ProfileParse;
}

export interface MetaScope {
  /** Directory relative to the repository root ('' for the root); declarations apply to this directory and below */
  dir: string;
  /** Compiled validators keyed by declared meta namespace */
  namespaces: ReadonlyMap<string, ValidateFunction>;
}

export interface LoadedCases {
  cases: CaseRecord[];
  diagnostics: Diagnostic[];
  metaScopes: MetaScope[];
}

export function readCaseFiles(repo: Repo): LoadedCases {
  const cases: CaseRecord[] = [];
  const diagnostics: Diagnostic[] = [...repo.diagnostics];

  for (const absPath of repo.caseFiles) {
    const file = relativePosix(repo.root, absPath);
    let source: string;
    try {
      source = readFileSync(absPath, 'utf8');
    } catch (err) {
      diagnostics.push({
        code: Code.ReadFailed,
        severity: 'error',
        message: `Failed to read file: ${(err as Error).message}`,
        file,
      });
      continue;
    }
    const parse = parseProfile(source, file);
    cases.push({ file, absPath, source, parse });
  }

  const metaScopes = readMetaFiles(repo, diagnostics);

  return { cases, diagnostics, metaScopes };
}

function directoryOf(file: string): string {
  const slash = file.lastIndexOf('/');
  return slash === -1 ? '' : file.slice(0, slash);
}

function readMetaFiles(repo: Repo, out: Diagnostic[]): MetaScope[] {
  const scopes: MetaScope[] = [];

  for (const absPath of repo.dirMetaFiles) {
    const file = relativePosix(repo.root, absPath);
    let source: string;
    try {
      source = readFileSync(absPath, 'utf8');
    } catch (err) {
      out.push({
        code: Code.ReadFailed,
        severity: 'error',
        message: `Failed to read metadata file: ${(err as Error).message}`,
        file,
      });
      continue;
    }
    const parse = parseProfile(source, file);
    out.push(...parse.diagnostics);
    if (!parse.doc) continue;
    out.push(...dirMetaSchemaDiagnostics(file, parse));

    const namespaces = new Map<string, ValidateFunction>();
    if (isRecord(parse.data)) {
      const meta = parse.data['meta'];
      if (isRecord(meta)) {
        for (const [namespace, definition] of Object.entries(meta)) {
          if (!META_NAMESPACE_PATTERN.test(namespace)) continue;
          if (!isRecord(definition)) continue;

          const schema = definition['schema'];
          if (!isRecord(schema)) continue;

          try {
            namespaces.set(namespace, compileValidator(schema));
          } catch (err) {
            out.push({
              code: Code.DirMetaInvalid,
              severity: 'error',
              message: `Invalid JSON Schema for meta namespace \`${namespace}\`: ${err instanceof Error ? err.message : String(err)}`,
              file,
              path: `/meta/${escapePointer(namespace)}/schema`,
            });
          }
        }
      }
    }

    scopes.push({ dir: directoryOf(file), namespaces });
  }

  return scopes;
}

function dirMetaHint(violation: SchemaViolation): string | undefined {
  switch (violation.keyword) {
    case 'additionalProperties':
      return `Remove the unsupported field from ${META_FILE}`;
    case 'propertyNames':
      return 'Use lowercase letters, digits, and hyphens, starting with a letter';
    case 'required':
      return violation.path === '/schema'
        ? `Add \`schema: testx/dir@1\` at the top level of ${META_FILE}`
        : violation.hint;
    case 'const':
      return `Set \`schema\` to testx/dir@1 in ${META_FILE}`;
    default:
      return violation.hint;
  }
}

function dirMetaSchemaDiagnostics(file: string, parse: ProfileParse): Diagnostic[] {
  const validate = getValidator('dir');
  if (validate(parse.data)) return [];

  return toViolations(validate.errors).map((violation) => {
    const useKey = violation.keyword === 'additionalProperties' || violation.keyword === 'propertyNames';
    const pos = position(parse, violation.locatePath, useKey);
    return {
      code: Code.DirMetaInvalid,
      severity: 'error',
      message: violation.message,
      file,
      path: violation.path,
      line: pos.line,
      col: pos.col,
      hint: dirMetaHint(violation),
    };
  });
}

const PLACEHOLDER = /\b(?:TODO|TBD|FIXME|XXX)\b/;

const FILE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.testx\.yaml$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function position(parse: ProfileParse, pointer: string, useKey = false): { line?: number; col?: number } {
  const doc = parse.doc;
  if (!doc) return {};
  const range = useKey ? keyRangeAt(doc, pointer) : rangeAt(doc, pointer);
  if (!range) return {};
  const pos = parse.lineCounter.linePos(range[0]);
  return { line: pos.line, col: pos.col };
}

function schemaDiagnostics(record: CaseRecord): Diagnostic[] {
  const { parse, file } = record;
  if (!parse.doc) return [];

  const validate = getValidator('case');
  if (validate(parse.data)) return [];

  const violations = toViolations(validate.errors);
  const diagnostics: Diagnostic[] = violations.map((v) => {
    const useKey = v.keyword === 'additionalProperties' || v.keyword === 'propertyNames';
    const pos = position(parse, v.locatePath, useKey);
    const code = schemaCodeFor(v.keyword);
    return {
      code,
      severity: 'error',
      message: v.message,
      file,
      path: v.path,
      line: pos.line,
      col: pos.col,
      hint: v.hint,
    };
  });

  return diagnostics;
}

function schemaCodeFor(keyword: string): string {
  switch (keyword) {
    case 'required':
      return Code.SchemaRequired;
    case 'additionalProperties':
      return Code.SchemaUnknownField;
    case 'propertyNames':
      return Code.SchemaPropertyName;
    case 'type':
      return Code.SchemaType;
    case 'enum':
      return Code.SchemaEnum;
    case 'const':
      return Code.SchemaConst;
    case 'pattern':
      return Code.SchemaPattern;
    case 'minItems':
    case 'maxItems':
    case 'minLength':
    case 'maxLength':
    case 'uniqueItems':
      return Code.SchemaConstraint;
    default:
      return Code.SchemaOther;
  }
}

function semanticDiagnostics(record: CaseRecord): Diagnostic[] {
  const { parse, file } = record;
  const doc = parse.doc;
  const data = parse.data;
  if (!doc || !isRecord(data)) return [];

  const diagnostics: Diagnostic[] = [];
  const steps = data['steps'];

  if (Array.isArray(steps)) {
    let withExpect = 0;

    steps.forEach((step, index) => {
      if (!isRecord(step)) return;

      if (typeof step['expect'] === 'string' && step['expect'].trim() !== '') withExpect += 1;

      checkText(parse, file, `/steps/${index}/action`, step['action'], diagnostics);
      checkText(parse, file, `/steps/${index}/expect`, step['expect'], diagnostics);
    });

    if (steps.length > 0 && withExpect === 0) {
      const pos = position(parse, '/steps');
      diagnostics.push({
        code: Code.NoExpectation,
        severity: 'warning',
        message: 'Case has no assertions (no step defines expect)',
        file,
        path: '/steps',
        line: pos.line,
        col: pos.col,
        hint: 'Add expect to at least one step, otherwise the case cannot be judged pass or fail',
      });
    }
  }

  checkText(parse, file, '/title', data['title'], diagnostics);

  const preconditions = data['preconditions'];
  if (Array.isArray(preconditions)) {
    preconditions.forEach((item, index) => {
      checkText(parse, file, `/preconditions/${index}`, item, diagnostics);
    });
  }

  const tags = data['tags'];
  if (Array.isArray(tags)) {
    tags.forEach((item, index) => {
      checkText(parse, file, `/tags/${index}`, item, diagnostics);
    });
  }

  return diagnostics;
}

function checkText(parse: ProfileParse, file: string, pointer: string, value: unknown, out: Diagnostic[]): void {
  if (typeof value !== 'string' || value === '') return;

  if (value !== value.trim()) {
    const pos = position(parse, pointer);
    out.push({
      code: Code.SurroundingWhitespace,
      severity: 'warning',
      message: 'Field has leading or trailing whitespace',
      file,
      path: pointer,
      line: pos.line,
      col: pos.col,
      hint: 'Leading/trailing whitespace creates noisy diffs; remove it',
    });
  }

  if (PLACEHOLDER.test(value)) {
    const pos = position(parse, pointer);
    out.push({
      code: Code.PlaceholderLeft,
      severity: 'warning',
      message: `Placeholder content left: ${value.trim().slice(0, 40)}`,
      file,
      path: pointer,
      line: pos.line,
      col: pos.col,
      hint: 'Fill in the placeholder before review',
    });
  }
}

function metaValidatorFor(
  scopes: readonly MetaScope[],
  caseFile: string,
  namespace: string,
): ValidateFunction | undefined {
  let dir = directoryOf(caseFile);
  for (;;) {
    const scope = scopes.find((candidate) => candidate.dir === dir);
    const validate = scope?.namespaces.get(namespace);
    if (validate) return validate;
    if (dir === '') return undefined;
    dir = directoryOf(dir);
  }
}

function metaDiagnostics(record: CaseRecord, metaScopes: readonly MetaScope[]): Diagnostic[] {
  const { parse, file } = record;
  const doc = parse.doc;
  const data = parse.data;
  if (!doc || !isRecord(data)) return [];

  const meta = data['meta'];
  if (!isRecord(meta)) return [];

  const diagnostics: Diagnostic[] = [];

  for (const [namespace, value] of Object.entries(meta)) {
    if (!META_NAMESPACE_PATTERN.test(namespace)) continue;

    const base = `/meta/${escapePointer(namespace)}`;
    const validate = metaValidatorFor(metaScopes, file, namespace);

    if (!validate) {
      const pos = position(parse, base, true);
      diagnostics.push({
        code: Code.UndeclaredMetaNamespace,
        severity: 'error',
        message: `Meta namespace \`${namespace}\` is not declared in any ${META_FILE} applying to this case`,
        file,
        path: base,
        line: pos.line,
        col: pos.col,
        hint: `Declare \`${namespace}\` under \`meta\` in ${META_FILE} (this directory or an ancestor) with a JSON Schema`,
      });
      continue;
    }

    if (validate(value)) continue;

    for (const violation of toViolations(validate.errors)) {
      const useKey = violation.keyword === 'additionalProperties' || violation.keyword === 'propertyNames';
      const reportPath = `${base}${violation.path}`;
      const locatePath = `${base}${violation.locatePath}`;
      const pos = position(parse, locatePath, useKey);
      diagnostics.push({
        code: Code.MetaValueInvalid,
        severity: 'error',
        message: `Invalid value for meta.${namespace}: ${violation.message}`,
        file,
        path: reportPath,
        line: pos.line,
        col: pos.col,
        hint: violation.hint,
      });
    }
  }

  return diagnostics;
}

function fileNameDiagnostics(record: CaseRecord): Diagnostic[] {
  const base = record.file.split('/').pop() ?? record.file;
  if (FILE_NAME_PATTERN.test(base)) return [];
  return [
    {
      code: Code.FileNameConvention,
      severity: 'warning',
      message: `File name \`${base}\` does not follow the naming convention`,
      file: record.file,
      hint: 'Use lowercase English letters and hyphens, e.g. login-success.testx.yaml',
    },
  ];
}

function repoDiagnostics(cases: readonly CaseRecord[]): Diagnostic[] {
  const byId = new Map<string, CaseRecord[]>();

  for (const record of cases) {
    const data = record.parse.data;
    if (!isRecord(data)) continue;
    const id = data['id'];
    if (typeof id !== 'string') continue;
    const list = byId.get(id);
    if (list) list.push(record);
    else byId.set(id, [record]);
  }

  const diagnostics: Diagnostic[] = [];
  for (const [id, records] of byId) {
    if (records.length < 2) continue;
    for (const record of records) {
      const others = records.filter((r) => r !== record).map((r) => r.file);
      const pos = position(record.parse, '/id');
      diagnostics.push({
        code: Code.DuplicateCaseId,
        severity: 'error',
        message: `Case id \`${id}\` is duplicated in the repository; also found in: ${others.join(', ')}`,
        file: record.file,
        path: '/id',
        line: pos.line,
        col: pos.col,
        hint: 'id is an immutable identity; regenerate an id for one of them (testx new case --id)',
      });
    }
  }
  return diagnostics;
}

export interface ValidationResult {
  diagnostics: Diagnostic[];
  cases: CaseRecord[];
}

/** Validate a batch of loaded case files (including repository-level checks) */
export function validateCases(loaded: LoadedCases): ValidationResult {
  const diagnostics: Diagnostic[] = [...loaded.diagnostics];

  for (const record of loaded.cases) {
    diagnostics.push(...record.parse.diagnostics);
    if (!record.parse.doc) continue;
    diagnostics.push(...schemaDiagnostics(record));
    diagnostics.push(...semanticDiagnostics(record));
    diagnostics.push(...metaDiagnostics(record, loaded.metaScopes));
    diagnostics.push(...fileNameDiagnostics(record));
  }

  diagnostics.push(...repoDiagnostics(loaded.cases));

  return { diagnostics, cases: loaded.cases };
}

export function validateRepo(repo: Repo): ValidationResult {
  return validateCases(readCaseFiles(repo));
}
