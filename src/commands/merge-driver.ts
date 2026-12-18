import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { renderText, sortDiagnostics } from '../core/diagnostics.ts';
import { mergeCase, type MergeConflict } from '../diff/merge.ts';
import { EXIT_FAILED, EXIT_OK, emitJson, fail, formatValue } from './shared.ts';

function renderConflicts(conflicts: readonly MergeConflict[]): string {
  return conflicts
    .map((conflict) => {
      const where = [
        conflict.caseId === undefined ? undefined : `case ${conflict.caseId}`,
        conflict.path || undefined,
        conflict.field === undefined ? undefined : `field ${conflict.field}`,
      ]
        .filter((part): part is string => part !== undefined)
        .join(' ');
      return `conflict ${where}: base=${formatValue(conflict.base)} ours=${formatValue(conflict.ours)} theirs=${formatValue(conflict.theirs)}`;
    })
    .join('\n');
}

export function runMergeDriver(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string' },
    },
  });

  if (positionals.length !== 3) {
    fail('merge-driver requires exactly three file arguments: <base> <ours> <theirs>');
  }
  const [basePath, oursPath, theirsPath] = positionals as [string, string, string];
  const baseSource = readFileSync(basePath, 'utf8');
  const oursSource = readFileSync(oursPath, 'utf8');
  const theirsSource = readFileSync(theirsPath, 'utf8');

  const result = mergeCase(baseSource, oursSource, theirsSource, oursPath);
  const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  if (errors.length > 0) {
    process.stderr.write(`${renderText(sortDiagnostics(errors))}\n`);
    return EXIT_FAILED;
  }

  writeFileSync(oursPath, result.text, 'utf8');

  if (result.conflicts.length > 0) {
    if (values.format === 'json') {
      emitJson({ ok: false, conflicts: result.conflicts });
    } else {
      process.stderr.write(`${renderConflicts(result.conflicts)}\n`);
    }
    return EXIT_FAILED;
  }

  if (values.format === 'json') emitJson({ ok: true, conflicts: [] });
  return EXIT_OK;
}
