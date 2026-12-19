/**
 * Repository index for testxify.
 *
 * The index is a lightweight, tree-shaped listing of directories and case
 * files. Case contents stay untouched: the browser fetches and parses them
 * on demand.
 *
 * `testx testxify index` writes the portable form of this index to
 * `.testx/index.json` so that a static frontend (for example the CDN bundle
 * embedded in a repository's `index.html`) can list the cases without a
 * server. The written file is deterministic: its content depends only on the
 * repository state, never on the machine or the time of generation.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseProfile } from '../core/profile.ts';
import { findRoot, loadRepo, relativePosix } from '../repo/repo.ts';

export const INDEX_SCHEMA = 'testx/index@1';

/** Directory holding generated testx artifacts inside a repository */
export const INDEX_DIR = '.testx';
/** File name of the generated repository index */
export const INDEX_FILENAME = 'index.json';

export interface IndexedDirectory {
  /** POSIX path relative to the repository root; '' for the root */
  path: string;
  title?: string;
  description?: string;
  /** Case files directly inside this directory, POSIX paths relative to the repository root */
  cases: string[];
  /** Child directory paths directly inside this directory */
  dirs: string[];
}

export interface RepoIndex {
  schema: typeof INDEX_SCHEMA;
  /**
   * Repository directory name, used when the root has no title.
   * Only present in indexes built in-process; never written to `.testx/index.json`
   * because it depends on the local checkout directory name.
   */
  rootName?: string;
  /** Directory entries keyed by POSIX path relative to the repository root */
  dirs: Record<string, IndexedDirectory>;
}

export interface LoadedRepoIndex {
  root: string;
  index: RepoIndex;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function posixDirname(file: string): string {
  const slash = file.lastIndexOf('/');
  return slash === -1 ? '' : file.slice(0, slash);
}

function ensureDirectory(dirs: Record<string, IndexedDirectory>, path: string): IndexedDirectory {
  let entry = dirs[path];
  if (entry === undefined) {
    entry = { path, cases: [], dirs: [] };
    dirs[path] = entry;
  }
  return entry;
}

function ensureDirectoryPath(dirs: Record<string, IndexedDirectory>, path: string): IndexedDirectory {
  ensureDirectory(dirs, '');
  if (path === '') return dirs['']!;

  let current = '';
  for (const segment of path.split('/')) {
    const parent = current;
    current = current === '' ? segment : `${current}/${segment}`;
    ensureDirectory(dirs, current);
    const parentEntry = dirs[parent]!;
    if (!parentEntry.dirs.includes(current)) parentEntry.dirs.push(current);
  }
  return dirs[path]!;
}

function applyDirectoryMetadata(dirs: Record<string, IndexedDirectory>, file: string, source: string): void {
  const dirPath = posixDirname(file);
  const dir = ensureDirectoryPath(dirs, dirPath);
  const parsed = parseProfile(source, file);
  if (!isRecord(parsed.data)) return;

  const title = parsed.data['title'];
  if (typeof title === 'string') dir.title = title;
  const description = parsed.data['description'];
  if (typeof description === 'string') dir.description = description;
}

function buildIndexFromRepo(root: string): RepoIndex {
  const repo = loadRepo(root);
  const dirs: Record<string, IndexedDirectory> = {};
  ensureDirectory(dirs, '');

  for (const absPath of repo.dirMetaFiles) {
    const file = relativePosix(repo.root, absPath);
    try {
      applyDirectoryMetadata(dirs, file, readFileSync(absPath, 'utf8'));
    } catch {
      ensureDirectoryPath(dirs, posixDirname(file));
    }
  }

  for (const absPath of repo.caseFiles) {
    const file = relativePosix(repo.root, absPath);
    const dir = ensureDirectoryPath(dirs, posixDirname(file));
    dir.cases.push(file);
  }

  const sortedDirs: Record<string, IndexedDirectory> = {};
  for (const path of Object.keys(dirs).sort()) {
    const dir = dirs[path]!;
    dir.cases = [...new Set(dir.cases)].sort();
    dir.dirs = [...new Set(dir.dirs)].sort();
    sortedDirs[path] = dir;
  }

  return {
    schema: INDEX_SCHEMA,
    rootName: basename(repo.root) || resolve(repo.root),
    dirs: sortedDirs,
  };
}

/** Build a fresh index for the given repository root directory. */
export function buildRepoIndexAt(root: string): LoadedRepoIndex {
  return { root, index: buildIndexFromRepo(root) };
}

/** Build a fresh index from the repository containing startDir. */
export function buildRepoIndex(startDir: string): LoadedRepoIndex {
  return buildRepoIndexAt(findRoot(resolve(startDir)));
}

/** Counts used by the CLI summary output. */
export function indexStats(index: RepoIndex): { directories: number; cases: number } {
  const directories = Object.keys(index.dirs).length;
  let cases = 0;
  for (const dir of Object.values(index.dirs)) cases += dir.cases.length;
  return { directories, cases };
}

/** Absolute path of the generated index file for a repository root. */
export function indexFilePath(root: string): string {
  return join(root, INDEX_DIR, INDEX_FILENAME);
}

/**
 * Machine-independent form of an index: no local directory name, directories
 * sorted by path, and a fixed key order inside every directory entry.
 */
export function portableIndex(index: RepoIndex): RepoIndex {
  const dirs: Record<string, IndexedDirectory> = {};
  for (const path of Object.keys(index.dirs).sort()) {
    const dir = index.dirs[path]!;
    const entry: IndexedDirectory = {
      path: dir.path,
      ...(dir.title === undefined ? {} : { title: dir.title }),
      ...(dir.description === undefined ? {} : { description: dir.description }),
      cases: [...dir.cases],
      dirs: [...dir.dirs],
    };
    dirs[path] = entry;
  }
  return { schema: index.schema, dirs };
}

/** Deterministic file content for `.testx/index.json`. */
export function serializeIndex(index: RepoIndex): string {
  return `${JSON.stringify(portableIndex(index), null, 2)}\n`;
}

function readIndexFile(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export interface IndexWriteResult {
  path: string;
  index: RepoIndex;
  /** False when the file already had exactly this content */
  changed: boolean;
}

/** Write `.testx/index.json` for the given repository root. */
export function writeRepoIndex(root: string): IndexWriteResult {
  const { index } = buildRepoIndexAt(root);
  const path = indexFilePath(root);
  const text = serializeIndex(index);
  const changed = readIndexFile(path) !== text;
  if (changed) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, 'utf8');
  }
  return { path, index, changed };
}

export type IndexCheckStatus = 'missing' | 'stale' | 'current';

export interface IndexCheckResult {
  path: string;
  status: IndexCheckStatus;
}

/** Compare `.testx/index.json` with the current repository state without writing. */
export function checkRepoIndex(root: string): IndexCheckResult {
  const { index } = buildRepoIndexAt(root);
  const path = indexFilePath(root);
  const current = readIndexFile(path);
  if (current === null) return { path, status: 'missing' };
  return { path, status: current === serializeIndex(index) ? 'current' : 'stale' };
}
