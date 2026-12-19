import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { HOOK_BEGIN, HOOK_END, hookBlock, installHook, uninstallHook } from './hook.ts';

const FOREIGN_HOOK = `#!/usr/bin/env sh
echo "existing hook"
`;

describe('testxify git hook', () => {
  const dirs: string[] = [];

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  function hooksDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'testx-hook-'));
    dirs.push(dir);
    return join(dir, 'hooks');
  }

  it('creates an executable hook when none exists', () => {
    const dir = hooksDir();
    const result = installHook(dir);
    const content = readFileSync(result.path, 'utf8');

    assert.equal(result.action, 'created');
    assert.match(content, /^#!\/usr\/bin\/env sh\n/);
    assert.ok(content.includes(HOOK_BEGIN));
    assert.ok(content.includes(HOOK_END));
    assert.ok(content.includes('testxify index'));
    assert.ok(content.includes("grep -q '\\.testx\\.yaml$'"));
    assert.equal(statSync(result.path).mode & 0o111, 0o111);
  });

  it('is idempotent and refreshes an outdated block', () => {
    const dir = hooksDir();
    const created = installHook(dir);
    assert.equal(installHook(dir).action, 'unchanged');

    const outdated = readFileSync(created.path, 'utf8').replace('testxify index ||', 'testxify index --stale ||');
    writeFileSync(created.path, outdated, 'utf8');
    assert.equal(installHook(dir).action, 'updated');
    assert.ok(readFileSync(created.path, 'utf8').includes('testxify index ||'));
  });

  it('appends to an existing hook and removes only its own block', () => {
    const dir = hooksDir();
    mkdirSync(dir, { recursive: true });
    const hookPath = join(dir, 'pre-commit');
    writeFileSync(hookPath, FOREIGN_HOOK, 'utf8');
    chmodSync(hookPath, 0o755);

    assert.equal(installHook(dir).action, 'appended');
    const installed = readFileSync(hookPath, 'utf8');
    assert.ok(installed.startsWith(FOREIGN_HOOK));
    assert.ok(installed.includes(HOOK_BEGIN));

    const removed = uninstallHook(dir);
    assert.equal(removed.action, 'cleaned');
    assert.equal(readFileSync(hookPath, 'utf8'), FOREIGN_HOOK);
  });

  it('inserts the block before an exec line so it still runs', () => {
    const dir = hooksDir();
    mkdirSync(dir, { recursive: true });
    const hookPath = join(dir, 'pre-commit');
    const foreign = `#!/usr/bin/env sh\necho "existing hook"\nexec node scripts/check.ts\n`;
    writeFileSync(hookPath, foreign, 'utf8');

    const result = installHook(dir);
    assert.equal(result.action, 'appended');
    assert.equal(result.insertedBeforeExec, true);

    const installed = readFileSync(hookPath, 'utf8');
    assert.ok(installed.startsWith('#!/usr/bin/env sh\necho "existing hook"\n'));
    assert.ok(installed.indexOf(HOOK_BEGIN) < installed.indexOf('exec node scripts/check.ts'));
    assert.ok(installed.trimEnd().endsWith('exec node scripts/check.ts'));
  });

  it('moves an existing block that sits after an exec line', () => {
    const dir = hooksDir();
    mkdirSync(dir, { recursive: true });
    const hookPath = join(dir, 'pre-commit');
    writeFileSync(hookPath, `#!/usr/bin/env sh\nexec node scripts/check.ts\n${hookBlock()}`, 'utf8');

    const result = installHook(dir);
    assert.equal(result.action, 'updated');
    const installed = readFileSync(hookPath, 'utf8');
    assert.ok(installed.indexOf(HOOK_BEGIN) < installed.indexOf('exec node scripts/check.ts'));
    assert.equal(installed.match(new RegExp(HOOK_BEGIN, 'g'))?.length, 1);
    assert.equal(installHook(dir).action, 'unchanged');
  });

  it('resolves the CLI from git config testx.cli before the local binary', () => {
    const block = hookBlock();
    assert.match(block, /git config --get testx\.cli/);
    assert.ok(block.indexOf('testx.cli') < block.indexOf('node_modules/.bin/testx'));
  });

  it('deletes the hook file when only the testxify block was installed', () => {
    const dir = hooksDir();
    const created = installHook(dir);
    assert.equal(uninstallHook(dir).action, 'removed');
    assert.throws(() => readFileSync(created.path, 'utf8'));
  });

  it('reports missing when there is nothing to uninstall', () => {
    const dir = hooksDir();
    assert.equal(uninstallHook(dir).action, 'missing');

    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'pre-commit'), FOREIGN_HOOK, 'utf8');
    assert.equal(uninstallHook(dir).action, 'missing');
  });
});
