/**
 * Repository index for testxify.
 *
 * The index is a lightweight, tree-shaped listing of directories and case
 * files. Case contents stay untouched: the browser fetches and parses them
 * on demand. An optional `.testx/index.json` cache can be written with
 * `testx testxify index` and is used automatically when present.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseProfile } from '../core/profile.ts';
import { findRoot, loadRepo, relativePosix } from '../repo/repo.ts';

export const INDEX_SCHEMA = 'testx/index@1';
export const INDEX_DIR = '.testx';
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
  generatedAt: string;
  /** Repository directory name, used when the root has no title */
  rootName: string;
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

export function indexFilePath(root: string): string {
  return join(root, INDEX_DIR, INDEX_FILENAME);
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
    generatedAt: new Date().toISOString(),
    rootName: basename(repo.root) || resolve(repo.root),
    dirs: sortedDirs,
  };
}

function isCachedIndex(value: unknown): value is RepoIndex {
  if (!isRecord(value)) return false;
  if (value['schema'] !== INDEX_SCHEMA) return false;
  if (typeof value['generatedAt'] !== 'string' || typeof value['rootName'] !== 'string') return false;
  const dirs = value['dirs'];
  if (!isRecord(dirs)) return false;

  for (const [path, entry] of Object.entries(dirs)) {
    if (!isRecord(entry)) return false;
    if (entry['path'] !== path) return false;
    if (entry['title'] !== undefined && typeof entry['title'] !== 'string') return false;
    if (entry['description'] !== undefined && typeof entry['description'] !== 'string') return false;
    if (!Array.isArray(entry['cases']) || !entry['cases'].every((item) => typeof item === 'string')) return false;
    if (!Array.isArray(entry['dirs']) || !entry['dirs'].every((item) => typeof item === 'string')) return false;
  }
  return true;
}

/** Build a fresh index from the repository containing startDir. */
export function buildRepoIndex(startDir: string): LoadedRepoIndex {
  const root = findRoot(resolve(startDir));
  return { root, index: buildIndexFromRepo(root) };
}

/** Read the cached index from `<root>/.testx/index.json`, if present and valid. */
export function readCachedIndex(root: string): RepoIndex | undefined {
  const file = indexFilePath(root);
  if (!existsSync(file)) return undefined;

  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isCachedIndex(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Use `<root>/.testx/index.json` when available, otherwise scan the given root directory. */
export function loadRepoIndexAt(root: string): LoadedRepoIndex {
  const normalizedRoot = resolve(root);
  const cached = readCachedIndex(normalizedRoot);
  if (cached !== undefined) return { root: normalizedRoot, index: cached };
  return { root: normalizedRoot, index: buildIndexFromRepo(normalizedRoot) };
}

/** Use `<root>/.testx/index.json` when available, otherwise scan the repository. */
export function loadRepoIndex(startDir: string): LoadedRepoIndex {
  return loadRepoIndexAt(findRoot(resolve(startDir)));
}

/** Build a fresh index and write it to `<root>/.testx/index.json`. */
export function writeRepoIndex(startDir: string): LoadedRepoIndex {
  const root = findRoot(resolve(startDir));
  const index = buildIndexFromRepo(root);
  const file = indexFilePath(root);
  mkdirSync(join(root, INDEX_DIR), { recursive: true });
  writeFileSync(file, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  return { root, index };
}

/** Counts used by the CLI summary output. */
export function indexStats(index: RepoIndex): { directories: number; cases: number } {
  const directories = Object.keys(index.dirs).length;
  let cases = 0;
  for (const dir of Object.values(index.dirs)) cases += dir.cases.length;
  return { directories, cases };
}
