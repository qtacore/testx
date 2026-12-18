import { parseArgs } from 'node:util';
import { countBySeverity } from '../core/diagnostics.ts';
import { validateCases } from '../core/validate.ts';
import { readCaseFiles } from '../repo/load.ts';
import { loadRepo } from '../repo/repo.ts';
import { EXIT_FAILED, EXIT_OK, emitDiagnostics, resolveRootOption } from './shared.ts';

export function runValidate(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string' },
      root: { type: 'string' },
    },
  });

  const asJson = values.format === 'json';
  const repo = loadRepo(resolveRootOption(values.root), positionals);
  const result = validateCases(readCaseFiles(repo));

  emitDiagnostics(result.diagnostics, asJson, {
    root: repo.root,
    files: result.cases.length,
  });

  return countBySeverity(result.diagnostics).errors > 0 ? EXIT_FAILED : EXIT_OK;
}
