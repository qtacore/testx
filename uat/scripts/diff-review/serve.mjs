#!/usr/bin/env node
/**
 * Serves a diff-review fixture repository with the product's testxify server
 * for manual inspection. UAT capture starts its own server in-process; use
 * this when reviewing the fixture interactively in a browser.
 *
 * Usage:
 *   node uat/scripts/diff-review/serve.mjs \
 *     --root=uat/.runs/<run-id>/workspaces/<case-id>/repo \
 *     [--project=<product-root>] [--port=4174] [--host=127.0.0.1] \
 *     [--range=base..format] [--format=json]
 */

import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { startFixtureServer } from './fixture-server.mjs';

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    project: { type: 'string' },
    port: { type: 'string', default: '4174' },
    host: { type: 'string', default: '127.0.0.1' },
    range: { type: 'string', default: 'base..format' },
    format: { type: 'string' },
  },
});

if (values.root === undefined || values.root.trim() === '') {
  console.error('missing required option: --root=<fixture-repo-dir>');
  process.exit(2);
}

const port = Number.parseInt(values.port, 10);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`invalid port: ${values.port}`);
  process.exit(2);
}

const projectRoot = resolve(values.project ?? resolve(import.meta.dirname, '..', '..', '..'));
const running = await startFixtureServer({ root: values.root, projectRoot, host: values.host, port });

const url = new URL(running.url);
url.searchParams.set('view', 'review');
url.searchParams.set('range', values.range);
url.searchParams.set('lang', 'en');

if (values.format === 'json') {
  process.stdout.write(
    `${JSON.stringify({ ok: true, root: running.root, host: running.host, port: running.port, url: url.toString() })}\n`,
  );
} else {
  console.log(`Diff fixture repository: ${running.root}`);
  console.log(`Open: ${url.toString()}`);
  console.log('Ranges:');
  console.log('  base..format       all equivalence classes');
  console.log('  base..semantic     semantic changes only (added/removed/modified)');
  console.log('  semantic..format   formatting-only changes only');
  console.log('  format..format     empty diff');
  console.log('Press Ctrl+C to stop.');
}

const shutdown = () => {
  void running
    .close()
    .catch(() => undefined)
    .finally(() => process.exit(0));
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
