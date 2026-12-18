/**
 * JSON Schema loading and compilation.
 *
 * The schema file is the single source of truth: validation, the future
 * testxify renderer, and agent-facing documentation are all derived from
 * it, avoiding three separate copies.
 */

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';

export const CASE_SCHEMA_VERSION = 'testx/case@1';
export const DIR_SCHEMA_VERSION = 'testx/dir@1';

const SCHEMA_FILES: Record<string, string> = {
  case: 'case@1.schema.json',
  dir: 'dir@1.schema.json',
};

export type SchemaName = keyof typeof SCHEMA_FILES;

function schemaUrl(name: string): URL {
  return new URL(`../../schema/${SCHEMA_FILES[name]}`, import.meta.url);
}

const cache = new Map<string, Record<string, unknown>>();

export function loadSchema(name: SchemaName): Record<string, unknown> {
  const cached = cache.get(name);
  if (cached) return cached;
  const parsed = JSON.parse(readFileSync(schemaUrl(name), 'utf8')) as Record<string, unknown>;
  cache.set(name, parsed);
  return parsed;
}

const validators = new Map<string, ValidateFunction>();

export function compileValidator(schema: Record<string, unknown>): ValidateFunction {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  return ajv.compile(schema);
}

export function getValidator(name: SchemaName): ValidateFunction {
  const cached = validators.get(name);
  if (cached) return cached;
  const compiled = compileValidator(loadSchema(name));
  validators.set(name, compiled);
  return compiled;
}

export interface SchemaViolation {
  /** JSON Pointer to the offending value */
  path: string;
  /** Location pointer: unknown fields point at the key itself, missing fields at the parent node */
  locatePath: string;
  keyword: string;
  message: string;
  hint?: string;
  params: Record<string, unknown>;
}

function joinPointer(base: string, segment: string): string {
  return `${base}/${segment.replace(/~/g, '~0').replace(/\//g, '~1')}`;
}

/** Translate ajv error objects into stable diagnostic descriptions */
export function toViolations(errors: readonly ErrorObject[] | null | undefined): SchemaViolation[] {
  if (!errors) return [];

  return errors.map((err) => {
    const base = err.instancePath;
    const params = (err.params ?? {}) as Record<string, unknown>;

    switch (err.keyword) {
      case 'required': {
        const missing = String(params['missingProperty'] ?? '');
        return {
          path: joinPointer(base, missing),
          locatePath: base,
          keyword: err.keyword,
          message: `Missing required field \`${missing}\``,
          hint: `Add \`${missing}\` at ${base === '' ? 'the top level' : base}`,
          params,
        };
      }
      case 'additionalProperties': {
        const extra = String(params['additionalProperty'] ?? '');
        return {
          path: joinPointer(base, extra),
          locatePath: joinPointer(base, extra),
          keyword: err.keyword,
          message: `Undefined field \`${extra}\``,
          hint: 'TestX case@1 does not recognize this field; put organization extensions under meta.<namespace>',
          params,
        };
      }
      case 'propertyNames': {
        const bad = String(params['propertyName'] ?? '');
        return {
          path: joinPointer(base, bad),
          locatePath: joinPointer(base, bad),
          keyword: err.keyword,
          message: `Invalid meta key name \`${bad}\``,
          hint: 'meta keys are namespaces: lowercase letters, digits, and hyphens only, starting with a letter',
          params,
        };
      }
      case 'type':
        return {
          path: base,
          locatePath: base,
          keyword: err.keyword,
          message: `Type mismatch: expected ${String(params['type'])}, got ${describeType(err.data)}`,
          hint: 'Watch YAML implicit types: e.g. 1.10 is parsed as the number 1.1; quote values that must stay strings',
          params,
        };
      case 'enum':
        return {
          path: base,
          locatePath: base,
          keyword: err.keyword,
          message: `Value not in allowed set: ${JSON.stringify(params['allowedValues'])}`,
          params,
        };
      case 'const':
        return {
          path: base,
          locatePath: base,
          keyword: err.keyword,
          message: `Value must be ${JSON.stringify(params['allowedValue'])}`,
          params,
        };
      case 'pattern':
        return {
          path: base,
          locatePath: base,
          keyword: err.keyword,
          message: `Format mismatch: must match ${String(params['pattern'])}`,
          params,
        };
      case 'minItems':
      case 'maxItems':
      case 'minLength':
      case 'maxLength':
      case 'uniqueItems':
        return {
          path: base,
          locatePath: base,
          keyword: err.keyword,
          message: `Constraint not satisfied (${err.keyword}): ${err.message ?? ''}`.trim(),
          params,
        };
      default:
        return {
          path: base,
          locatePath: base,
          keyword: err.keyword,
          message: `Schema validation failed (${err.keyword}): ${err.message ?? ''}`.trim(),
          params,
        };
    }
  });
}

function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
