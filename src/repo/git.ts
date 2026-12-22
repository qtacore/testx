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
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseProfile } from '../core/profile.ts';
import type { CaseVersion, DirMetaVersion } from '../diff/diff.ts';

export const INDEX_REV = 'INDEX';
export const WORKTREE_REV = 'WORKTREE';
export const REVIEW_SNAPSHOT_PREFIX = 'snap-v1-';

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

function runGitBuffer(cwd: string, args: readonly string[]): Buffer {
  const result = spawnSync('git', [...args], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  const status = result.status ?? 1;
  if (status !== 0) {
    const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString('utf8') : String(result.stderr ?? '');
    throw new Error((stderr || `git ${args.join(' ')} failed`).trim());
  }
  return Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout ?? '');
}

function isReviewContentPath(path: string): boolean {
  return path.endsWith('.testx.yaml');
}

function reviewContentPathsForRevision(cwd: string, rev: string, prefix: string): string[] {
  let output: string;
  if (rev === INDEX_REV) {
    output = runGit(cwd, ['ls-files', '-z', '--cached', '--full-name']).stdout;
  } else if (rev === WORKTREE_REV) {
    output = runGit(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--full-name']).stdout;
  } else {
    output = runGit(cwd, ['ls-tree', '-r', '--name-only', '-z', '--full-name', rev]).stdout;
  }
  const paths = [...new Set(output.split('\0').filter((path) => path.length > 0))].filter(
    (path) => (prefix === '' || path.startsWith(prefix)) && isReviewContentPath(path),
  );
  if (rev !== WORKTREE_REV) return paths;
  return paths.filter((path) => {
    try {
      return statSync(join(cwd, path.slice(prefix.length))).isFile();
    } catch {
      return false;
    }
  });
}

function reviewContentAtRev(cwd: string, rev: string, prefix: string, fullPath: string): Buffer {
  if (rev === WORKTREE_REV) return readFileSync(join(cwd, fullPath.slice(prefix.length)));
  if (rev === INDEX_REV) return runGitBuffer(cwd, ['show', `:${fullPath}`]);
  return runGitBuffer(cwd, ['show', `${rev}:${fullPath}`]);
}

function readReviewContentFilesAtRev(cwd: string, rev: string): Map<string, Buffer> {
  const prefix = repoPrefix(cwd);
  const files = new Map<string, Buffer>();
  for (const fullPath of reviewContentPathsForRevision(cwd, rev, prefix)) {
    const relativePath = fullPath.slice(prefix.length);
    files.set(relativePath, reviewContentAtRev(cwd, rev, prefix, fullPath));
  }
  return files;
}

function isDirMetaPath(path: string): boolean {
  return path === '.testx.yaml' || path.endsWith('/.testx.yaml');
}

/** Load and parse all `.testx.yaml` directory metadata files at the given revision (or INDEX / WORKTREE). */
export function loadDirMetaVersionsAtRev(cwd: string, rev: string): Map<string, DirMetaVersion> {
  const versions = new Map<string, DirMetaVersion>();
  for (const [file, content] of readReviewContentFilesAtRev(cwd, rev)) {
    if (!isDirMetaPath(file)) continue;
    const source = content.toString('utf8');
    const parsed = parseProfile(source, file);
    if (!parsed.doc) {
      const details = parsed.diagnostics.map((diagnostic) => diagnostic.message).join('; ');
      throw new Error(`failed to parse ${file} at ${rev}: ${details}`);
    }
    if (!isRecord(parsed.data)) {
      throw new Error(`directory metadata ${file} at ${rev} is not a mapping`);
    }
    const slash = file.lastIndexOf('/');
    const dir = slash === -1 ? '' : file.slice(0, slash);
    versions.set(file, { file, dir, source, data: parsed.data });
  }
  return versions;
}

export interface ReviewContentSnapshot {
  /** Content-addressed snapshot id (`snap-v1-<sha256>`) */
  snapshot: string;
  /** Raw review content files (all `*.testx.yaml`, including `.testx.yaml` metadata) keyed by cwd-relative path */
  files: Map<string, Buffer>;
}

function compareBuffers(a: Buffer, b: Buffer): number {
  return Buffer.compare(a, b);
}

/**
 * Read every review-related file (case files and `.testx.yaml` metadata) at a
 * revision and hash their raw bytes into a content-addressed snapshot id.
 * Files are sorted by path and length-prefixed so path or content boundaries
 * can never be confused.
 */
export function readReviewContentAtRev(cwd: string, rev: string): ReviewContentSnapshot {
  const files = readReviewContentFilesAtRev(cwd, rev);
  const entries = [...files.entries()].sort((a, b) =>
    compareBuffers(Buffer.from(a[0], 'utf8'), Buffer.from(b[0], 'utf8')),
  );
  const hash = createHash('sha256');
  hash.update('testx/case-snapshot@1\0');
  for (const [path, content] of entries) {
    const pathBytes = Buffer.from(path, 'utf8');
    hash.update(`${pathBytes.length}:`);
    hash.update(pathBytes);
    hash.update(`${content.length}:`);
    hash.update(content);
  }
  return { snapshot: `${REVIEW_SNAPSHOT_PREFIX}${hash.digest('hex')}`, files };
}

/** Compute the content-addressed snapshot id of all review content at a revision */
export function snapshotIdAtRev(cwd: string, rev: string): string {
  return readReviewContentAtRev(cwd, rev).snapshot;
}
