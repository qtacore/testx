#!/usr/bin/env node
/**
 * testx CLI entry point.
 *
 * Conventions:
 * - Every command supports `--format=json` with a stable output structure for agents and scripts;
 * - Exit codes: 0 success; 1 validation failed or --check found differences; 2 usage or internal error.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';
import { Code, countBySeverity, renderText, sortDiagnostics, type Diagnostic } from './diagnostics.ts';
import { diffRepos, type RepoDiff } from './diff.ts';
import { formatSource } from './format.ts';
import { loadCaseVersionsAtRev, parseRange, resolveRange } from './git.ts';
import { generateId, isValidId, slugify } from './ids.ts';
import { mergeCase, type MergeConflict } from './merge.ts';
import { CASE_SUFFIX, findRoot, loadRepo, relativePosix, type Repo } from './repo.ts';
import { loadSchema } from './schema.ts';
import { readCaseFiles, validateCases } from './validate.ts';

const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;

const YAML_STRINGIFY_OPTIONS = { indent: 2, lineWidth: 0, blockQuote: true } as const;

const USAGE = `testx - AI-agent-friendly test-case-as-code tool

Usage:
  testx validate [path...] [--format=json] [--root=<dir>]
      Validate case files (profile / schema / semantics / repository)

  testx fmt [path...] [--check] [--root=<dir>]
      Format case files canonically; --check only reports without writing, exits 1 on differences

  testx show <case id> [--brief] [--format=json] [--root=<dir>]
      Show a case by id; --brief prints a one-line summary

  testx new case --title=<title> [--dir=<dir>] [--id=<uuid>]
                 [--tag=<tag>]... [--priority=P0..P3] [--owner=<owner>]
      Generate a case skeleton with a fresh UUID

  testx diff <base>..<head> [--format=json] [--root=<dir>]
      Show semantic diff between two Git revisions (case, field, step, tag, format-only changes)

  testx merge-driver <base> <ours> <theirs>
      Git merge driver entry point: three-way field-level merge; exits 1 on conflict

  testx schema [case|dir]
      Print the JSON Schema (default: case)

Common options:
  --root=<dir>   Repository root (defaults to searching upward for the outermost .testx.yaml)
  --format=json  Emit JSON
  -h, --help     Show help
  -v, --version  Show version
`;

function version(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function fail(message: string): never {
  process.stderr.write(`testx: ${message}\n`);
  process.exit(EXIT_USAGE);
}

function resolveRootOption(value: string | undefined): string {
  return value === undefined ? process.cwd() : resolve(value);
}

function emitJson(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function emitDiagnostics(diagnostics: readonly Diagnostic[], asJson: boolean, extra: Record<string, unknown>): void {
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

function runValidate(argv: string[]): number {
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

function runFmt(argv: string[]): number {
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

function runShow(argv: string[]): number {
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

function runNew(argv: string[]): number {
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

function formatValue(value: unknown): string {
  return value === undefined ? '(absent)' : JSON.stringify(value);
}

function printDiffText(spec: string, diff: RepoDiff): void {
  process.stdout.write(`diff ${spec}\n`);

  for (const item of diff.added) {
    process.stdout.write(`added ${item.file}${item.id === undefined ? '' : ` (${item.id})`}\n`);
  }
  for (const item of diff.removed) {
    process.stdout.write(`removed ${item.file}${item.id === undefined ? '' : ` (${item.id})`}\n`);
  }
  for (const change of diff.modified) {
    process.stdout.write(`modified ${change.file}${change.id === undefined ? '' : ` (${change.id})`}\n`);
    if (change.fromFile !== undefined) {
      process.stdout.write(`  moved from ${change.fromFile}\n`);
    }
    for (const field of change.fields) {
      process.stdout.write(`  ${field.field}: ${formatValue(field.from)} -> ${formatValue(field.to)}\n`);
    }
    if (change.tags.added.length > 0 || change.tags.removed.length > 0) {
      const parts = [...change.tags.added.map((tag) => `+${tag}`), ...change.tags.removed.map((tag) => `-${tag}`)];
      process.stdout.write(`  tags: ${parts.join(' ')}\n`);
    }
    for (const step of change.steps) {
      switch (step.op) {
        case 'added':
          process.stdout.write(`  step ${step.index}: added\n`);
          break;
        case 'removed':
          process.stdout.write(`  step ${step.index}: removed\n`);
          break;
        case 'modified':
          for (const field of step.fields) {
            process.stdout.write(
              `  step ${step.index} ${field.field || 'value'}: ${formatValue(field.from)} -> ${formatValue(field.to)}\n`,
            );
          }
          break;
        case 'reordered':
          process.stdout.write(`  step: reordered ${step.fromIndex} -> ${step.toIndex}\n`);
          break;
      }
    }
  }
  for (const item of diff.formatOnly) {
    process.stdout.write(`format-only ${item.file}${item.id === undefined ? '' : ` (${item.id})`}\n`);
  }

  if (
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.modified.length === 0 &&
    diff.formatOnly.length === 0
  ) {
    process.stdout.write('✔ No semantic changes\n');
  }
}

function runDiff(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string' },
      root: { type: 'string' },
    },
  });

  const spec = positionals[0];
  if (spec === undefined) fail('diff requires a revision range, e.g. `testx diff HEAD~1..HEAD`');
  if (positionals.length > 1) fail('diff accepts exactly one revision range');
  if (parseRange(spec) === undefined) fail(`invalid revision range: ${spec} (expected <base>..<head>)`);

  const root = findRoot(resolveRootOption(values.root));
  const range = resolveRange(root, spec);
  const base = loadCaseVersionsAtRev(root, range.base);
  const head = loadCaseVersionsAtRev(root, range.head);
  const diff = diffRepos(base, head);

  if (values.format === 'json') {
    emitJson({
      ok: true,
      range: spec,
      base: range.base,
      head: range.head,
      summary: {
        added: diff.added.length,
        removed: diff.removed.length,
        modified: diff.modified.length,
        formatOnly: diff.formatOnly.length,
      },
      added: diff.added,
      removed: diff.removed,
      modified: diff.modified,
      formatOnly: diff.formatOnly,
    });
    return EXIT_OK;
  }

  printDiffText(spec, diff);
  return EXIT_OK;
}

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

function runMergeDriver(argv: string[]): number {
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

function runSchema(argv: string[]): number {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  const name = positionals[0] ?? 'case';
  if (name !== 'case' && name !== 'dir') {
    fail(`unknown schema: ${name} (supported: case, dir)`);
  }
  emitJson(loadSchema(name));
  return EXIT_OK;
}

function main(): number {
  const argv = process.argv.slice(2);
  const command = argv[0];

  if (command === undefined || command === '-h' || command === '--help' || command === 'help') {
    process.stdout.write(USAGE);
    return command === undefined ? EXIT_USAGE : EXIT_OK;
  }
  if (command === '-v' || command === '--version' || command === 'version') {
    process.stdout.write(`${version()}\n`);
    return EXIT_OK;
  }

  const rest = argv.slice(1);
  switch (command) {
    case 'validate':
      return runValidate(rest);
    case 'fmt':
      return runFmt(rest);
    case 'show':
      return runShow(rest);
    case 'new':
      return runNew(rest);
    case 'diff':
      return runDiff(rest);
    case 'merge-driver':
      return runMergeDriver(rest);
    case 'schema':
      return runSchema(rest);
    default:
      fail(`unknown command: ${command} (run testx --help for usage)`);
  }
}

try {
  process.exitCode = main();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`testx: ${message}\n`);
  process.exitCode = EXIT_USAGE;
}
