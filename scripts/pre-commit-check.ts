#!/usr/bin/env node
/**
 * Pre-commit check for changed files.
 *
 * - Formats changed Markdown / TypeScript / YAML files with Prettier
 *   (case files stay authoritative through the project's canonical `testx fmt`).
 *   Root and per-directory `.testx.yaml` config/metadata files are plain YAML
 *   and are formatted by Prettier.
 * - Lints changed TypeScript files with ESLint and applies safe fixes.
 * - Runs unit tests related to changed `src/` files; falls back to the full
 *   suite when a changed source file has no dedicated test file.
 *
 * With `--staged`, only staged files are checked (used by the git hook).
 * Without it, staged files are checked when present; otherwise working-tree
 * changes (including untracked files) are checked.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import * as prettier from 'prettier';
import { renderText } from '../src/core/diagnostics.ts';
import { formatSource } from '../src/core/format.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const STYLE_FILE = /\.(md|ts|yaml|yml)$/;
const META_FILE_NAME = '.testx.yaml';

function isCaseFile(rel: string): boolean {
  return rel.endsWith('.testx.yaml') && basename(rel) !== META_FILE_NAME;
}

interface ChangeSet {
  mode: 'staged' | 'worktree';
  files: string[];
}

function dedupe(items: readonly string[]): string[] {
  return [...new Set(items)];
}

function isFile(rel: string): boolean {
  return existsSync(join(ROOT, rel));
}

function runGit(args: readonly string[]): string[] {
  const result = spawnSync('git', [...args], { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || 'git command failed').trim();
    throw new Error(`git ${args.join(' ')} failed: ${message}`);
  }
  return result.stdout.split('\0').filter((item) => item.length > 0);
}

function collectChanges(stagedOnly: boolean): ChangeSet {
  const staged = runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']);
  if (stagedOnly || staged.length > 0) {
    return { mode: 'staged', files: dedupe(staged).filter(isFile).sort() };
  }

  const tracked = runGit(['diff', '--name-only', '--diff-filter=ACMR', '-z']);
  const untracked = runGit(['ls-files', '--others', '--exclude-standard', '-z']);
  return {
    mode: 'worktree',
    files: dedupe([...tracked, ...untracked])
      .filter(isFile)
      .sort(),
  };
}

async function formatWithPrettier(files: readonly string[]): Promise<{ changed: string[]; ok: boolean }> {
  const changed: string[] = [];
  const ignorePath = join(ROOT, '.prettierignore');

  for (const rel of files) {
    const abs = join(ROOT, rel);
    const info = await prettier.getFileInfo(abs, { ignorePath });
    if (info.ignored) continue;

    try {
      const source = readFileSync(abs, 'utf8');
      const config = (await prettier.resolveConfig(abs)) ?? {};
      const formatted = await prettier.format(source, { ...config, filepath: abs });
      if (formatted !== source) {
        writeFileSync(abs, formatted, 'utf8');
        changed.push(rel);
      }
    } catch (err) {
      console.error(`prettier: failed to format ${rel}: ${err instanceof Error ? err.message : String(err)}`);
      return { changed, ok: false };
    }
  }

  return { changed, ok: true };
}

function formatCases(files: readonly string[]): { changed: string[]; ok: boolean } {
  const changed: string[] = [];

  for (const rel of files) {
    const abs = join(ROOT, rel);
    const source = readFileSync(abs, 'utf8');
    const result = formatSource(source, rel);
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    if (errors.length > 0) {
      console.error(renderText(errors));
      return { changed, ok: false };
    }
    if (result.changed) {
      writeFileSync(abs, result.text, 'utf8');
      changed.push(rel);
    }
  }

  return { changed, ok: true };
}

async function lintFiles(files: readonly string[]): Promise<{ ok: boolean; fixed: string[] }> {
  if (files.length === 0) return { ok: true, fixed: [] };

  const eslint = new ESLint({ cwd: ROOT, fix: true });
  const results = await eslint.lintFiles(files);
  const fixed = results
    .filter((result) => typeof result.output === 'string')
    .map((result) => result.filePath.slice(ROOT.length).split('\\').join('/'));

  await ESLint.outputFixes(results);

  const formatter = await eslint.loadFormatter('stylish');
  const output = await formatter.format(results);
  if (output.trim() !== '') console.log(output);

  const errors = results.reduce((sum, result) => sum + result.errorCount, 0);
  return { ok: errors === 0, fixed };
}

function collectAffectedTests(tsFiles: readonly string[]): { tests: string[]; fullSuite: boolean } {
  const tests = new Set<string>();
  let fullSuite = false;

  for (const rel of tsFiles) {
    if (!rel.startsWith('src/')) continue;

    if (rel.endsWith('.test.ts')) {
      if (isFile(rel)) tests.add(rel);
      continue;
    }

    const candidate = rel.replace(/\.ts$/, '.test.ts');
    if (isFile(candidate)) tests.add(candidate);
    else fullSuite = true;
  }

  return { tests: [...tests], fullSuite };
}

function buildWebUi(): boolean {
  const result = spawnSync('pnpm', ['build:web'], { cwd: ROOT, stdio: 'inherit' });
  return result.status === 0;
}

function runTests(tsFiles: readonly string[]): boolean {
  const { tests, fullSuite } = collectAffectedTests(tsFiles);
  if (tests.length === 0 && !fullSuite) {
    console.log('No related unit tests to run.');
    return true;
  }

  if (!buildWebUi()) return false;

  if (fullSuite) {
    console.log('Changed source file has no dedicated test; running the full unit test suite.');
    const result = spawnSync(process.execPath, ['--test', 'src/**/*.test.ts'], { cwd: ROOT, stdio: 'inherit' });
    return result.status === 0;
  }

  console.log(`Running affected unit tests: ${tests.join(', ')}`);
  const result = spawnSync(process.execPath, ['--test', ...tests], { cwd: ROOT, stdio: 'inherit' });
  return result.status === 0;
}

function stageFiles(files: readonly string[]): boolean {
  const unique = dedupe(files);
  if (unique.length === 0) return true;
  const result = spawnSync('git', ['add', '--', ...unique], { cwd: ROOT, stdio: 'inherit' });
  return result.status === 0;
}

async function main(): Promise<number> {
  const stagedOnly = process.argv.slice(2).includes('--staged');
  const changes = collectChanges(stagedOnly);
  if (changes.files.length === 0) {
    console.log('pre-commit-check: no changed files.');
    return 0;
  }

  const caseFiles = changes.files.filter(isCaseFile);
  const styleFiles = changes.files.filter((file) => STYLE_FILE.test(file) && !isCaseFile(file));
  const tsFiles = changes.files.filter((file) => file.endsWith('.ts'));

  const prettierResult = await formatWithPrettier(styleFiles);
  if (!prettierResult.ok) return 1;

  const caseResult = formatCases(caseFiles);
  if (!caseResult.ok) return 1;

  const lintResult = await lintFiles(tsFiles);

  const formatted = [...prettierResult.changed, ...caseResult.changed];
  if (formatted.length > 0) console.log(`Formatted: ${formatted.join(', ')}`);

  if (changes.mode === 'staged') {
    if (!stageFiles([...formatted, ...lintResult.fixed])) {
      console.error('pre-commit-check: failed to stage formatted files');
      return 1;
    }
  }

  if (!lintResult.ok) {
    console.error('pre-commit-check: lint failed');
    return 1;
  }

  if (!runTests(tsFiles)) {
    console.error('pre-commit-check: unit tests failed');
    return 1;
  }

  console.log('pre-commit-check: all checks passed');
  return 0;
}

try {
  process.exitCode = await main();
} catch (err) {
  console.error(`pre-commit-check: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
