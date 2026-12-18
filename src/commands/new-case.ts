import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';
import { CASE_SUFFIX } from '../core/constants.ts';
import { formatSource } from '../core/format.ts';
import { generateId, isValidId, slugify } from '../core/ids.ts';
import { readCaseFiles } from '../repo/load.ts';
import { loadRepo, relativePosix, type Repo } from '../repo/repo.ts';
import { EXIT_OK, YAML_STRINGIFY_OPTIONS, fail, resolveRootOption } from './shared.ts';

export function runNew(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      title: { type: 'string' },
      dir: { type: 'string' },
      id: { type: 'string' },
      tag: { type: 'string', multiple: true },
      priority: { type: 'string' },
      owner: { type: 'string' },
      root: { type: 'string' },
    },
  });

  const kind = positionals[0];
  if (kind !== 'case') fail('only `testx new case` is supported');
  const title = values.title;
  if (title === undefined || title.trim() === '') fail('--title=<title> is required');

  const repo: Repo = loadRepo(resolveRootOption(values.root));
  const loaded = readCaseFiles(repo);
  const existingIds = new Set(
    loaded.cases
      .map((record) => (record.parse.data as Record<string, unknown> | undefined)?.['id'])
      .filter((id): id is string => typeof id === 'string'),
  );

  let id = values.id;
  if (id !== undefined) {
    if (!isValidId(id)) fail(`--id is invalid: ${id} (expected a UUID, e.g. 550e8400-e29b-41d4-a716-446655440000)`);
    if (existingIds.has(id)) fail(`case id ${id} already exists`);
  } else {
    do {
      id = generateId();
    } while (existingIds.has(id));
  }

  const dir = resolve(repo.root, values.dir ?? 'cases');
  const slug = slugify(title) || id.toLowerCase();
  const target = join(dir, `${slug}${CASE_SUFFIX}`);
  if (existsSync(target)) fail(`file already exists: ${relativePosix(repo.root, target)}`);

  const caseData: Record<string, unknown> = {
    schema: 'testx/case@1',
    id,
    title: title.trim(),
    status: 'draft',
  };
  if (values.priority !== undefined) caseData['priority'] = values.priority;
  if (values.owner !== undefined) caseData['owner'] = values.owner;
  if (values.tag !== undefined && values.tag.length > 0) caseData['tags'] = [...values.tag].sort();
  caseData['steps'] = [{ action: 'TODO', expect: 'TODO' }];

  mkdirSync(dirname(target), { recursive: true });
  const file = relativePosix(repo.root, target);
  const formatted = formatSource(stringify(caseData, YAML_STRINGIFY_OPTIONS), file);
  if (formatted.diagnostics.some((d) => d.severity === 'error')) {
    fail(`failed to generate skeleton: ${formatted.diagnostics[0]?.message ?? 'unknown error'}`);
  }
  writeFileSync(target, formatted.text, 'utf8');

  process.stdout.write(`${id}  ${file}\n`);
  return EXIT_OK;
}
