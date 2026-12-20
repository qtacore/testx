/**
 * Git adapter for semantic diff.
 *
 * Reads case files from two revisions using Git plumbing commands and
 * produces parsed CaseVersion maps for the pure diff engine. All Git access
 * is isolated here so diff/merge core logic stays independent of Git.
 *
 * Besides commit-ish revisions, two reserved pseudo revisions are supported:
 * `INDEX` reads the staging area (the Git index) and `WORKTREE` reads case
 * files from the working tree (tracked and untracked non-ignored files).
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseProfile } from '../core/profile.ts';
import type { CaseVersion } from '../diff/diff.ts';

export const INDEX_REV = 'INDEX';
export const WORKTREE_REV = 'WORKTREE';

export interface DiffRange {
  base: string;
  head: string;
}

/** True for the reserved pseudo revisions that read the index or working tree */
export function isSpecialRevision(rev: string): boolean {
  return rev === INDEX_REV || rev === WORKTREE_REV;
}

interface GitOutput {
  status: number;
  stdout: string;
  stderr: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function runGit(cwd: string, args: readonly string[]): GitOutput {
  const result = spawnSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  const status = result.status ?? 1;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (status !== 0) {
    const message = (stderr || stdout || `git ${args.join(' ')} failed`).trim();
    throw new Error(message);
  }
  return { status, stdout, stderr };
}

/** Parse `<base>..<head>` or `<base>...<head>`; returns undefined for invalid syntax */
export function parseRange(spec: string): DiffRange | undefined {
  const triple = spec.indexOf('...');
  if (triple !== -1) {
    const base = spec.slice(0, triple).trim();
    const head = spec.slice(triple + 3).trim();
    return base !== '' && head !== '' ? { base, head } : undefined;
  }

  const double = spec.indexOf('..');
  if (double === -1) return undefined;
  const base = spec.slice(0, double).trim();
  const head = spec.slice(double + 2).trim();
  return base !== '' && head !== '' ? { base, head } : undefined;
}

/** Resolve a range; for `...`, base becomes the merge-base commit */
export function resolveRange(cwd: string, spec: string): DiffRange {
  const range = parseRange(spec);
  if (range === undefined) throw new Error(`invalid revision range: ${spec} (expected <base>..<head>)`);
  if (spec.includes('...')) {
    if (isSpecialRevision(range.base) || isSpecialRevision(range.head)) {
      throw new Error(
        `merge-base range does not support ${INDEX_REV} or ${WORKTREE_REV}: ${spec} (use <base>..<head> instead)`,
      );
    }
    const base = runGit(cwd, ['merge-base', range.base, range.head]).stdout.trim();
    return { base, head: range.head };
  }
  return range;
}

function repoPrefix(cwd: string): string {
  return runGit(cwd, ['rev-parse', '--show-prefix']).stdout.replace(/\r?\n$/, '');
}

function isCasePath(path: string): boolean {
  if (!path.endsWith('.testx.yaml')) return false;
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base !== '.testx.yaml';
}

function casePathsFromList(output: string, prefix: string): string[] {
  return [...new Set(output.split('\0').filter((path) => path.length > 0))]
    .filter((path) => prefix === '' || path.startsWith(prefix))
    .map((path) => path.slice(prefix.length))
    .filter(isCasePath)
    .sort();
}

function caseFilesAtRev(cwd: string, rev: string, prefix: string): string[] {
  const output = runGit(cwd, ['ls-tree', '-r', '--name-only', '-z', '--full-name', rev]).stdout;
  return casePathsFromList(output, prefix);
}

function caseFilesInIndex(cwd: string, prefix: string): string[] {
  const output = runGit(cwd, ['ls-files', '-z', '--cached', '--full-name']).stdout;
  return casePathsFromList(output, prefix);
}

function caseFilesInWorktree(cwd: string, prefix: string): string[] {
  const output = runGit(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--full-name']).stdout;
  return casePathsFromList(output, prefix).filter((file) => {
    try {
      return statSync(join(cwd, file)).isFile();
    } catch {
      return false;
    }
  });
}

function caseSourceAtRev(cwd: string, rev: string, prefix: string, file: string): string {
  if (rev === WORKTREE_REV) return readFileSync(join(cwd, file), 'utf8');
  if (rev === INDEX_REV) return runGit(cwd, ['show', `:${prefix}${file}`]).stdout;
  return runGit(cwd, ['show', `${rev}:${prefix}${file}`]).stdout;
}

function caseFilesForRevision(cwd: string, rev: string, prefix: string): string[] {
  if (rev === INDEX_REV) return caseFilesInIndex(cwd, prefix);
  if (rev === WORKTREE_REV) return caseFilesInWorktree(cwd, prefix);
  return caseFilesAtRev(cwd, rev, prefix);
}

/** Load and parse all case files at the given revision (or INDEX / WORKTREE) */
export function loadCaseVersionsAtRev(cwd: string, rev: string): Map<string, CaseVersion> {
  const prefix = repoPrefix(cwd);
  const versions = new Map<string, CaseVersion>();

  for (const file of caseFilesForRevision(cwd, rev, prefix)) {
    const source = caseSourceAtRev(cwd, rev, prefix, file);
    const parsed = parseProfile(source, file);
    if (!parsed.doc) {
      const details = parsed.diagnostics.map((diagnostic) => diagnostic.message).join('; ');
      throw new Error(`failed to parse ${file} at ${rev}: ${details}`);
    }
    if (!isRecord(parsed.data)) {
      throw new Error(`case file ${file} at ${rev} is not a mapping`);
    }

    const data = parsed.data;
    const id = typeof data['id'] === 'string' ? data['id'] : undefined;
    const key = id === undefined ? `file:${file}` : `id:${id}`;
    if (versions.has(key)) {
      throw new Error(`duplicate case id ${id ?? '(missing)'} at ${rev}`);
    }
    versions.set(key, { file, source, data });
  }

  return versions;
}
