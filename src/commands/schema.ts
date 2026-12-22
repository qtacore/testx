import { parseArgs } from 'node:util';
import { loadSchema, SCHEMA_NAMES, type SchemaName } from '../core/schema.ts';
import { EXIT_OK, emitJson, fail } from './shared.ts';

export function runSchema(argv: string[]): number {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  const name = positionals[0] ?? 'case';
  if (!(SCHEMA_NAMES as readonly string[]).includes(name)) {
    fail(`unknown schema: ${name} (supported: ${SCHEMA_NAMES.join(', ')})`);
  }
  emitJson(loadSchema(name as SchemaName));
  return EXIT_OK;
}
