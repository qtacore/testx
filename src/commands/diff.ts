import { parseArgs } from 'node:util';
import { diffRepos, type RepoDiff } from '../diff/diff.ts';
import { loadCaseVersionsAtRev, loadDirMetaVersionsAtRev, parseRange, resolveRange } from '../repo/git.ts';
import { findRoot } from '../repo/repo.ts';
import { EXIT_OK, emitJson, fail, formatValue, resolveRootOption } from './shared.ts';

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
  for (const meta of diff.dirMetas) {
    if (meta.kind === 'added') {
      process.stdout.write(`directory metadata added ${meta.file}\n`);
    } else if (meta.kind === 'removed') {
      process.stdout.write(`directory metadata removed ${meta.file}\n`);
    } else if (meta.kind === 'formatOnly') {
      process.stdout.write(`directory metadata format-only ${meta.file}\n`);
    } else {
      process.stdout.write(`directory metadata modified ${meta.file}\n`);
      for (const field of meta.fields) {
        process.stdout.write(`  ${field.field}: ${formatValue(field.from)} -> ${formatValue(field.to)}\n`);
      }
    }
  }

  if (
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.modified.length === 0 &&
    diff.formatOnly.length === 0 &&
    diff.dirMetas.length === 0
  ) {
    process.stdout.write('✔ No semantic changes\n');
  }
}

export function runDiff(argv: string[]): number {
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
  const baseDirMetas = loadDirMetaVersionsAtRev(root, range.base);
  const headDirMetas = loadDirMetaVersionsAtRev(root, range.head);
  const diff = diffRepos(base, head, baseDirMetas, headDirMetas);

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
      dirMetas: diff.dirMetas,
    });
    return EXIT_OK;
  }

  printDiffText(spec, diff);
  return EXIT_OK;
}
