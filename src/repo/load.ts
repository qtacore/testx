/**
 * Loads repository case and metadata files into validation records.
 *
 * Reading files and building meta scopes lives in the repo layer; the actual
 * validation rules live in core/validate.ts.
 */

import { readFileSync } from 'node:fs';
import type { ValidateFunction } from 'ajv';
import { META_NAMESPACE_PATTERN } from '../core/constants.ts';
import { Code, type Diagnostic } from '../core/diagnostics.ts';
import { escapePointer, parseProfile } from '../core/profile.ts';
import { compileValidator } from '../core/schema.ts';
import {
  validateCases,
  validateDirMeta,
  type CaseRecord,
  type LoadedCases,
  type MetaScope,
  type ValidationResult,
} from '../core/validate.ts';
import { relativePosix, type Repo } from './repo.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
    out.push(...validateDirMeta(file, parse));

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

export function validateRepo(repo: Repo): ValidationResult {
  return validateCases(readCaseFiles(repo));
}
