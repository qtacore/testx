import { accessSync, constants, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';
import { META_FILE } from '../core/constants.ts';
import { findGitTopLevel, readGitConfig, resolveGitHooksDir, writeGitConfigLocal } from '../repo/git-setup.ts';
import { installHook, type HookInstallAction, type HookResult } from '../testxify/hook.ts';
import { indexStats, writeRepoIndex } from '../testxify/index.ts';
import { EXIT_OK, YAML_STRINGIFY_OPTIONS, emitJson, fail, resolveDirectoryOption } from './shared.ts';

const MERGE_DRIVER_NAME = 'TestX field-level merge';
const MERGE_ATTRIBUTE_LINES = ['*.testx.yaml merge=testx', '.testx.yaml -merge'] as const;

type FileAction = 'created' | 'updated' | 'unchanged';

const HOOK_MESSAGES: Record<HookInstallAction, string> = {
  created: 'Installed testxify index hook:',
  appended: 'Appended testxify index hook:',
  updated: 'Updated testxify index hook:',
  unchanged: 'testxify index hook already installed:',
};

function findAncestorMeta(target: string): string | undefined {
  let dir = dirname(target);
  for (;;) {
    if (existsSync(join(dir, META_FILE))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function configContent(title: string | undefined): string {
  const data: Record<string, unknown> = { schema: 'testx/dir@1' };
  if (title !== undefined) data['title'] = title;
  const text = stringify(data, YAML_STRINGIFY_OPTIONS);
  return text.endsWith('\n') ? text : `${text}\n`;
}

function ensureGitAttributes(root: string): FileAction {
  const path = join(root, '.gitattributes');
  if (!existsSync(path)) {
    writeFileSync(path, `${MERGE_ATTRIBUTE_LINES.join('\n')}\n`, 'utf8');
    return 'created';
  }
  if (!statSync(path).isFile()) fail(`cannot update .gitattributes: ${path} is not a file`);
  const current = readFileSync(path, 'utf8');
  const existing = new Set(current.split(/\r?\n/).map((line) => line.trim()));
  const missing = MERGE_ATTRIBUTE_LINES.filter((line) => !existing.has(line));
  if (missing.length === 0) return 'unchanged';

  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const prefix = current.length > 0 && !current.endsWith('\n') ? `${current}${eol}` : current;
  writeFileSync(path, `${prefix}${missing.join(eol)}${eol}`, 'utf8');
  return 'updated';
}

function ensureGitConfig(cwd: string, key: string, value: string): boolean {
  if (readGitConfig(cwd, key) === value) return false;
  writeGitConfigLocal(cwd, key, value);
  return true;
}

function executableOnPath(name: string): boolean {
  const pathEnv = process.env['PATH'] ?? '';
  const candidates = process.platform === 'win32' ? [`${name}.cmd`, `${name}.exe`, name] : [name];
  for (const dir of pathEnv.split(delimiter)) {
    if (dir === '') continue;
    for (const candidate of candidates) {
      try {
        accessSync(join(dir, candidate), constants.X_OK);
        return true;
      } catch {
        // keep searching
      }
    }
  }
  return false;
}

function resolveMergeDriverCommand(gitTop: string, warnings: string[]): string {
  const configured = readGitConfig(gitTop, 'testx.cli');
  if (configured !== undefined) return `${configured} merge-driver %O %A %B`;

  try {
    accessSync(join(gitTop, 'node_modules', '.bin', 'testx'), constants.X_OK);
    return 'node_modules/.bin/testx merge-driver %O %A %B';
  } catch {
    // no project-local binary
  }

  if (!executableOnPath('testx')) {
    warnings.push(
      "`testx` was not found on PATH; install the CLI, set 'git config testx.cli', or re-run 'testx init' so the Git merge driver can run",
    );
  }
  return 'testx merge-driver %O %A %B';
}

export function runInit(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      title: { type: 'string' },
      'no-git': { type: 'boolean', default: false },
      'no-hooks': { type: 'boolean', default: false },
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });

  if (positionals.length > 1) fail('init accepts at most one directory path');
  const target = resolveDirectoryOption(positionals[0] ?? values.root);
  const asJson = values.format === 'json';

  let title: string | undefined;
  if (values.title !== undefined) {
    title = values.title.trim();
    if (title === '') fail('--title must not be empty');
  }

  const ancestor = findAncestorMeta(target);
  if (ancestor !== undefined) {
    fail(
      `already inside a TestX repository at ${ancestor}; run 'testx init' at that repository root or choose a directory outside it`,
    );
  }

  // Resolve the Git context before writing anything so a refused hooks path
  // leaves the target directory untouched.
  let gitSkipReason: string | undefined;
  let gitTop: string | undefined;
  let hooksDir: string | undefined;
  if (values['no-git']) {
    gitSkipReason = '--no-git';
  } else {
    gitTop = findGitTopLevel(target);
    if (gitTop === undefined) gitSkipReason = 'not a git repository';
    else if (!values['no-hooks']) {
      try {
        hooksDir = resolveGitHooksDir(target);
      } catch (err) {
        fail(`${err instanceof Error ? err.message : String(err)}\nRe-run with --no-hooks to skip hook installation.`);
      }
    }
  }

  const configPath = join(target, META_FILE);
  let configAction: 'created' | 'unchanged';
  if (existsSync(configPath)) {
    if (!statSync(configPath).isFile()) fail(`cannot initialize: ${configPath} exists and is not a file`);
    configAction = 'unchanged';
  } else {
    writeFileSync(configPath, configContent(title), 'utf8');
    configAction = 'created';
  }

  const warnings: string[] = [];
  let attributesAction: FileAction | 'skipped' = 'skipped';
  let mergeDriverAction: 'updated' | 'unchanged' | 'skipped' = 'skipped';
  let hookAction: HookInstallAction | 'skipped' = 'skipped';
  let hookResult: HookResult<HookInstallAction> | undefined;

  if (gitSkipReason === undefined && gitTop !== undefined) {
    attributesAction = ensureGitAttributes(target);
    const driverCommand = resolveMergeDriverCommand(gitTop, warnings);
    const nameChanged = ensureGitConfig(target, 'merge.testx.name', MERGE_DRIVER_NAME);
    const driverChanged = ensureGitConfig(target, 'merge.testx.driver', driverCommand);
    mergeDriverAction = nameChanged || driverChanged ? 'updated' : 'unchanged';

    if (hooksDir !== undefined) {
      hookResult = installHook(hooksDir);
      hookAction = hookResult.action;
    }
  }

  const indexResult = writeRepoIndex(target);
  const stats = indexStats(indexResult.index);

  if (asJson) {
    emitJson({
      ok: true,
      root: target,
      config: { path: configPath, action: configAction },
      git: {
        skipped: gitSkipReason !== undefined,
        ...(gitSkipReason === undefined ? {} : { reason: gitSkipReason }),
        ...(gitTop === undefined ? {} : { topLevel: gitTop }),
        ...(hooksDir === undefined ? {} : { hooksPath: hooksDir }),
        attributes: attributesAction,
        mergeDriver: mergeDriverAction,
        hook: hookAction,
        ...(hookResult === undefined ? {} : { insertedBeforeExec: hookResult.insertedBeforeExec }),
      },
      index: { path: indexResult.path, changed: indexResult.changed },
      warnings,
    });
    return EXIT_OK;
  }

  const lines: string[] = [`Initialized TestX repository at ${target}`];
  lines.push(configAction === 'created' ? `  Created ${META_FILE}` : `  Kept existing ${META_FILE}`);
  if (gitSkipReason !== undefined) {
    lines.push(`  Skipped Git setup: ${gitSkipReason}`);
  } else {
    if (attributesAction === 'created') lines.push('  Created .gitattributes');
    else if (attributesAction === 'updated') lines.push('  Updated .gitattributes');
    else lines.push('  .gitattributes already configured');
    lines.push(
      mergeDriverAction === 'updated'
        ? '  Configured Git merge driver (merge.testx)'
        : '  Git merge driver already configured',
    );
    if (hookResult !== undefined) {
      const note = hookResult.insertedBeforeExec ? ' (inserted before the existing exec line)' : '';
      lines.push(`  ${HOOK_MESSAGES[hookResult.action]} ${hookResult.path}${note}`);
    } else {
      lines.push('  Skipped Git hook installation: --no-hooks');
    }
  }
  const indexVerb = indexResult.changed ? 'Wrote' : 'Unchanged';
  lines.push(`  ${indexVerb} ${indexResult.path} (${stats.directories} directories, ${stats.cases} cases)`);
  process.stdout.write(`${lines.join('\n')}\n`);
  for (const warning of warnings) process.stderr.write(`Warning: ${warning}\n`);
  return EXIT_OK;
}
