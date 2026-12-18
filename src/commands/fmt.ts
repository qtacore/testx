import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Code, renderText, sortDiagnostics, type Diagnostic } from '../core/diagnostics.ts';
import { formatSource } from '../core/format.ts';
import { readCaseFiles } from '../repo/load.ts';
import { loadRepo } from '../repo/repo.ts';
import { EXIT_FAILED, EXIT_OK, emitJson, resolveRootOption } from './shared.ts';

export function runFmt(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      check: { type: 'boolean', default: false },
      format: { type: 'string' },
      root: { type: 'string' },
    },
  });

  const check = values.check === true;
  const asJson = values.format === 'json';
  const repo = loadRepo(resolveRootOption(values.root), positionals);
  const loaded = readCaseFiles(repo);

  const diagnostics: Diagnostic[] = [...loaded.diagnostics];
  const changed: string[] = [];

  for (const record of loaded.cases) {
    const result = formatSource(record.source, record.file);
    diagnostics.push(...result.diagnostics);
    if (result.diagnostics.some((d) => d.severity === 'error')) continue;
    if (!result.changed) continue;

    changed.push(record.file);
    if (check) {
      diagnostics.push({
        code: Code.FormatNotCanonical,
        severity: 'error',
        message: 'File is not canonically formatted',
        file: record.file,
        hint: 'Run `testx fmt` to format it before committing',
      });
    } else {
      writeFileSync(record.absPath, result.text, 'utf8');
    }
  }

  if (asJson) {
    emitJson({
      ok: !diagnostics.some((d) => d.severity === 'error'),
      check,
      changed,
      diagnostics: sortDiagnostics(diagnostics),
    });
  } else {
    for (const file of changed) {
      process.stdout.write(`${check ? 'needs formatting' : 'formatted'} ${file}\n`);
    }
    if (diagnostics.length > 0) process.stdout.write(`${renderText(sortDiagnostics(diagnostics))}\n`);
    if (!check && changed.length === 0 && diagnostics.length === 0) {
      process.stdout.write('✔ Nothing to format\n');
    }
  }

  return diagnostics.some((d) => d.severity === 'error') ? EXIT_FAILED : EXIT_OK;
}
