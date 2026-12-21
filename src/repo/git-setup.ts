/**
 * Git repository setup helpers shared by commands that read repository paths
 * or local Git configuration (`testx init`, `testx testxify hook`).
 */

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

export interface GitCommandResult {
  status: number;
  stdout: string;
  stderr: string;
  error?: Error;
}

export function runGitCommand(cwd: string, args: readonly string[]): GitCommandResult {
  const result = spawnSync('git', [...args], { cwd, encoding: 'utf8' });
  const status = result.status ?? 1;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (result.error) return { status, stdout, stderr, error: result.error };
  return { status, stdout, stderr };
}

/** Top-level directory of the Git repository containing cwd, or undefined outside a repository. */
export function findGitTopLevel(cwd: string): string | undefined {
  const result = runGitCommand(cwd, ['rev-parse', '--show-toplevel']);
  if (result.status !== 0) return undefined;
  const top = result.stdout.trim();
  return top === '' ? undefined : resolve(top);
}

function gitOrNotRepo(cwd: string, args: readonly string[]): string {
  const result = runGitCommand(cwd, args);
  if (result.error !== undefined || result.status !== 0) {
    const detail = (result.stderr || result.stdout || result.error?.message || 'git command failed').trim();
    throw new Error(`not a git repository: ${cwd} (${detail})`);
  }
  return result.stdout.trim();
}

function isInside(baseDir: string, target: string): boolean {
  const rel = relative(baseDir, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Resolve symlinks for an existing path or for its nearest existing ancestor. */
function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    if (parent === path) return path;
    return join(canonicalPath(parent), basename(path));
  }
}

/**
 * Directory Git actually loads hooks from. `core.hooksPath` may redirect it
 * (globally or per repository); installing into a shared directory outside the
 * repository would affect unrelated repositories, so that is refused.
 */
export function resolveGitHooksDir(cwd: string): string {
  const top = canonicalPath(gitOrNotRepo(cwd, ['rev-parse', '--show-toplevel']));
  const gitDir = canonicalPath(gitOrNotRepo(cwd, ['rev-parse', '--absolute-git-dir']));
  const hooks = canonicalPath(resolve(cwd, gitOrNotRepo(cwd, ['rev-parse', '--git-path', 'hooks'])));
  if (!isInside(top, hooks) && !isInside(gitDir, hooks)) {
    throw new Error(
      `core.hooksPath points outside this repository: ${hooks}\n` +
        'Refusing to install a hook that other repositories would also run. ' +
        'Set a repository-local hooks path first, for example: git config core.hooksPath .githooks',
    );
  }
  return hooks;
}

/** Effective Git config value (`--get`), or undefined when unset. */
export function readGitConfig(cwd: string, key: string): string | undefined {
  const result = runGitCommand(cwd, ['config', '--get', key]);
  if (result.status !== 0) return undefined;
  const value = result.stdout.trim();
  return value === '' ? undefined : value;
}

/** Set a repository-local Git config value (`--local`). */
export function writeGitConfigLocal(cwd: string, key: string, value: string): void {
  const result = runGitCommand(cwd, ['config', '--local', key, value]);
  if (result.error !== undefined || result.status !== 0) {
    const detail = (result.stderr || result.stdout || result.error?.message || 'git command failed').trim();
    throw new Error(`git config ${key} failed: ${detail}`);
  }
}
