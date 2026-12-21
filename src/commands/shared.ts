/**
 * Shared helpers for CLI commands.
 */

import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { countBySeverity, renderText, sortDiagnostics, type Diagnostic } from '../core/diagnostics.ts';

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;

export const YAML_STRINGIFY_OPTIONS = { indent: 2, lineWidth: 0, blockQuote: true } as const;

export function fail(message: string): never {
  process.stderr.write(`testx: ${message}\n`);
  process.exit(EXIT_USAGE);
}

export function resolveRootOption(value: string | undefined): string {
  return value === undefined ? process.cwd() : resolve(value);
}

/** Resolve an existing directory path option, failing with exit code 2 when invalid. */
export function resolveDirectoryOption(value: string | undefined): string {
  const dir = resolve(value ?? process.cwd());
  let stat;
  try {
    stat = statSync(dir);
  } catch {
    fail(`path does not exist: ${dir}`);
  }
  if (!stat.isDirectory()) fail(`not a directory: ${dir}`);
  return dir;
}

export function emitJson(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

export function emitDiagnostics(
  diagnostics: readonly Diagnostic[],
  asJson: boolean,
  extra: Record<string, unknown>,
): void {
  const sorted = sortDiagnostics(diagnostics);
  const { errors, warnings } = countBySeverity(sorted);

  if (asJson) {
    emitJson({ ok: errors === 0, errors, warnings, diagnostics: sorted, ...extra });
    return;
  }

  if (sorted.length > 0) process.stdout.write(`${renderText(sorted)}\n`);
  const tail =
    errors > 0
      ? `✖ ${errors} errors, ${warnings} warnings`
      : warnings > 0
        ? `⚠ ${warnings} warnings`
        : '✔ All checks passed';
  process.stdout.write(`${tail}\n`);
}

export function formatValue(value: unknown): string {
  return value === undefined ? '(absent)' : JSON.stringify(value);
}
