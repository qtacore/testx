/**
 * Git pre-commit hook that keeps `.testx/index.json` in sync with the case
 * files staged in a commit.
 *
 * The hook is a marked block inside the repository's `pre-commit` hook, so it
 * can be installed next to an existing hook and removed again without touching
 * the rest of the file. A block placed after an `exec` line would never run, so
 * it is inserted before the first one.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const HOOK_NAME = 'pre-commit';
export const HOOK_BEGIN = '# >>> testxify index >>>';
export const HOOK_END = '# <<< testxify index <<<';

const SHEBANG = '#!/usr/bin/env sh';
const EXEC_LINE = /^[ \t]*exec[ \t]/m;

/**
 * Shell block written into the hook. It regenerates the index only when the
 * commit touches a case file or a `.testx.yaml` metadata file, then stages the
 * result. Staging failures are reported but do not block the commit, so a
 * repository that ignores `.testx/` keeps working.
 *
 * The CLI is resolved from `git config testx.cli` first (for example
 * `node src/cli.ts` in a checkout without an installed binary), then from the
 * project-local binary, then from `PATH`.
 */
export function hookBlock(): string {
  return `${HOOK_BEGIN}
# Keeps .testx/index.json in sync with the case files staged in this commit.
if git diff --cached --name-only -z | tr '\\0' '\\n' | grep -q '\\.testx\\.yaml$'; then
  testxify_cli="$(git config --get testx.cli || true)"
  if [ -n "$testxify_cli" ]; then
    sh -c "$testxify_cli testxify index" || exit 1
  elif [ -x node_modules/.bin/testx ]; then
    node_modules/.bin/testx testxify index || exit 1
  elif command -v testx >/dev/null 2>&1; then
    testx testxify index || exit 1
  else
    echo "pre-commit: testx CLI not found; install it, set 'git config testx.cli', or run 'testx testxify hook uninstall'" >&2
    exit 1
  fi
  git add -- .testx/index.json || echo "pre-commit: could not stage .testx/index.json" >&2
fi
${HOOK_END}
`;
}

export type HookInstallAction = 'created' | 'appended' | 'updated' | 'unchanged';
export type HookUninstallAction = 'removed' | 'cleaned' | 'missing';

export interface HookResult<A extends string> {
  path: string;
  action: A;
  /** True when the block was placed before an `exec` line of an existing hook */
  insertedBeforeExec: boolean;
}

function blockRange(content: string): { begin: number; end: number } | null {
  const begin = content.indexOf(HOOK_BEGIN);
  const end = content.indexOf(HOOK_END);
  if (begin === -1 || end === -1 || end < begin) return null;
  return { begin, end: end + HOOK_END.length };
}

function stripBlock(content: string): string {
  const range = blockRange(content);
  if (!range) return content;
  return `${content.slice(0, range.begin)}${content.slice(range.end).replace(/^\n/, '')}`;
}

function insertBlock(content: string, block: string): { text: string; insertedBeforeExec: boolean } {
  const body = content.trim() === '' ? `${SHEBANG}\n` : content;
  const exec = EXEC_LINE.exec(body);
  if (exec) {
    const head = body.slice(0, exec.index);
    const tail = body.slice(exec.index);
    const separator = head === '' || head.endsWith('\n') ? '' : '\n';
    return { text: `${head}${separator}${block}${tail}`, insertedBeforeExec: true };
  }
  const separator = body.endsWith('\n') ? '' : '\n';
  return { text: `${body}${separator}${block}`, insertedBeforeExec: false };
}

/** Write or refresh the testxify block in `<hooksDir>/pre-commit`. */
export function installHook(hooksDir: string): HookResult<HookInstallAction> {
  mkdirSync(hooksDir, { recursive: true });
  const path = join(hooksDir, HOOK_NAME);
  const block = hookBlock();

  if (!existsSync(path)) {
    const { text, insertedBeforeExec } = insertBlock('', block);
    writeFileSync(path, text, 'utf8');
    chmodSync(path, 0o755);
    return { path, action: 'created', insertedBeforeExec };
  }

  const current = readFileSync(path, 'utf8');
  const hadBlock = blockRange(current) !== null;
  const { text, insertedBeforeExec } = insertBlock(stripBlock(current), block);
  const action: HookInstallAction = text === current ? 'unchanged' : hadBlock ? 'updated' : 'appended';

  if (action !== 'unchanged') writeFileSync(path, text, 'utf8');
  chmodSync(path, 0o755);
  return { path, action, insertedBeforeExec };
}

/** Remove the testxify block from `<hooksDir>/pre-commit`. */
export function uninstallHook(hooksDir: string): HookResult<HookUninstallAction> {
  const path = join(hooksDir, HOOK_NAME);
  if (!existsSync(path)) return { path, action: 'missing', insertedBeforeExec: false };

  const current = readFileSync(path, 'utf8');
  if (!blockRange(current)) return { path, action: 'missing', insertedBeforeExec: false };

  const rest = stripBlock(current);
  if (rest.trim() === '' || rest.trim() === SHEBANG) {
    rmSync(path);
    return { path, action: 'removed', insertedBeforeExec: false };
  }

  writeFileSync(path, rest, 'utf8');
  return { path, action: 'cleaned', insertedBeforeExec: false };
}
