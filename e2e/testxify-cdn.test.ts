import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VITE_BIN = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
const OUT_DIR = fileURLToPath(new URL('../dist/testxify/cdn/', import.meta.url));

describe('testxify CDN bundle', () => {
  it('builds fixed-name assets that read .testx/index.json without an API', () => {
    const result = spawnSync(process.execPath, [VITE_BIN, 'build', '--mode', 'cdn'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);

    assert.deepEqual(readdirSync(OUT_DIR).sort(), ['testxify.css', 'testxify.js']);

    const script = readFileSync(join(OUT_DIR, 'testxify.js'), 'utf8');
    assert.match(script, /\.testx\/index\.json/);
    assert.match(script, /data-base/);
    assert.doesNotMatch(script, /\/api\/index/);
    assert.doesNotMatch(script, /\/api\/file/);
    assert.doesNotMatch(script, /process\.env\.NODE_ENV/);

    const css = readFileSync(join(OUT_DIR, 'testxify.css'), 'utf8');
    assert.match(css, /\.app-shell/);
  });
});
