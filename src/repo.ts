/**
 * Repository discovery and case / metadata file enumeration.
 *
 * TestX itself is decentralized: there is no server-side manifest. Every
 * `.testx.yaml` file is directory metadata (validated against
 * `schema/dir@1.schema.json`) and marks its directory as a case directory.
 * The outermost `.testx.yaml` found by searching upward determines the
 * repository root; if none is found, the starting directory is used.
 *
 * Case files are `*.testx.yaml` files whose base name is not exactly
 * `.testx.yaml`.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { Code, type Diagnostic } from './diagnostics.ts';

export const META_FILE = '.testx.yaml';
export const CASE_SUFFIX = '.testx.yaml';
export const META_NAMESPACE_PATTERN = /^[a-z][a-z0-9-]*$/;

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.testx', '.next']);

export interface Repo {
  root: string;
  /** Absolute paths of case files, sorted */
  caseFiles: string[];
  /** Absolute paths of .testx.yaml metadata files, sorted */
  dirMetaFiles: string[];
  diagnostics: Diagnostic[];
}

/** Search upward for the outermost .testx.yaml; return startDir if not found */
export function findRoot(startDir: string): string {
  let dir = resolve(startDir);
  let found: string | undefined;
  for (;;) {
    if (existsSync(join(dir, META_FILE))) found = dir;
    const parent = dirname(dir);
    if (parent === dir) return found ?? resolve(startDir);
    dir = parent;
  }
}

export function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}

export function relativePosix(root: string, target: string): string {
  return toPosix(relative(root, target));
}

function walk(dir: string, cases: string[], metaFiles: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      walk(full, cases, metaFiles);
    } else if (entry.isFile()) {
      if (entry.name === META_FILE) metaFiles.push(full);
      else if (entry.name.endsWith(CASE_SUFFIX)) cases.push(full);
    }
  }
}

/**
 * Discover the repository and enumerate case and metadata files.
 * @param startDir Starting directory (usually cwd)
 * @param targets Explicit files or directories; when empty, scan the whole repository
 */
export function loadRepo(startDir: string, targets: readonly string[] = []): Repo {
  const root = findRoot(startDir);
  const diagnostics: Diagnostic[] = [];
  const files: string[] = [];
  const metaFiles: string[] = [];

  if (targets.length > 0) {
    walk(root, [], metaFiles);
    for (const target of targets) {
      const abs = resolve(startDir, target);
      if (!existsSync(abs)) {
        diagnostics.push({
          code: Code.ReadFailed,
          severity: 'error',
          message: `Path does not exist: ${target}`,
          file: toPosix(target),
        });
        continue;
      }
      if (statSync(abs).isDirectory()) walk(abs, files, metaFiles);
      else if (basename(abs) === META_FILE) metaFiles.push(abs);
      else files.push(abs);
    }
  } else {
    walk(root, files, metaFiles);
  }

  const uniqueCases = [...new Set(files)].sort();
  const dirMetaFiles = [...new Set(metaFiles)].sort();
  return { root, caseFiles: uniqueCases, dirMetaFiles, diagnostics };
}
