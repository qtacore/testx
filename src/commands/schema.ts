import { parseArgs } from 'node:util';
import { loadSchema } from '../core/schema.ts';
import { EXIT_OK, emitJson, fail } from './shared.ts';

export function runSchema(argv: string[]): number {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  const name = positionals[0] ?? 'case';
  if (name !== 'case' && name !== 'dir') {
    fail(`unknown schema: ${name} (supported: case, dir)`);
  }
  emitJson(loadSchema(name));
  return EXIT_OK;
}
