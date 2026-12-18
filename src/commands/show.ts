import { parseArgs } from 'node:util';
import { readCaseFiles } from '../repo/load.ts';
import { loadRepo } from '../repo/repo.ts';
import { EXIT_FAILED, EXIT_OK, emitJson, fail, resolveRootOption } from './shared.ts';

export function runShow(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      brief: { type: 'boolean', default: false },
      format: { type: 'string' },
      root: { type: 'string' },
    },
  });

  const id = positionals[0];
  if (id === undefined) fail('show requires a case id, e.g. `testx show 550e8400-e29b-41d4-a716-446655440000`');

  const repo = loadRepo(resolveRootOption(values.root));
  const loaded = readCaseFiles(repo);
  const matches = loaded.cases.filter((record) => {
    const data = record.parse.data;
    return typeof data === 'object' && data !== null && (data as Record<string, unknown>)['id'] === id;
  });

  if (matches.length === 0) {
    process.stderr.write(`testx: case not found: ${id}\n`);
    return EXIT_FAILED;
  }
  if (matches.length > 1) {
    process.stderr.write(`testx: case id ${id} is duplicated in: ${matches.map((m) => m.file).join(', ')}\n`);
    return EXIT_FAILED;
  }

  const record = matches[0]!;
  const data = record.parse.data as Record<string, unknown>;

  if (values.format === 'json') {
    emitJson({ id, file: record.file, case: data });
    return EXIT_OK;
  }

  if (values.brief === true) {
    const tags = Array.isArray(data['tags']) ? (data['tags'] as unknown[]).join(',') : '';
    const priority = typeof data['priority'] === 'string' ? data['priority'] : '-';
    process.stdout.write(
      `${id}  ${priority}  ${record.file}  ${String(data['title'] ?? '')}${tags ? `  [${tags}]` : ''}\n`,
    );
    return EXIT_OK;
  }

  process.stdout.write(record.source.endsWith('\n') ? record.source : `${record.source}\n`);
  return EXIT_OK;
}
