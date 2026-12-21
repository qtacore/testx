/**
 * Starts the product's testxify server on a generated fixture repository.
 *
 * testx resolves the repository root by walking up to the outermost
 * `.testx.yaml`, so a fixture repository under `uat/.runs/` would otherwise
 * resolve to the main checkout. This wrapper imports the built product server
 * from the target project, passes the fixture root explicitly, and overrides
 * `/api/index` with an index scanned from the fixture working tree.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

const IGNORED_DIRS = new Set(['.git', '.testx', 'node_modules', 'dist']);

/** Builds a repository index scoped to the fixture root without findRoot(). */
export function buildFixtureIndex(root) {
  const dirs = new Map();

  const ensure = (path) => {
    let entry = dirs.get(path);
    if (entry !== undefined) return entry;
    entry = { path, cases: [], dirs: [] };
    dirs.set(path, entry);
    if (path !== '') {
      const slash = path.lastIndexOf('/');
      const parent = ensure(slash === -1 ? '' : path.slice(0, slash));
      parent.dirs.push(path);
    }
    return entry;
  };

  const walk = (absDir, relDir) => {
    const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absPath = join(absDir, entry.name);
      const relPath = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        ensure(relPath);
        walk(absPath, relPath);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.testx.yaml')) continue;
      if (entry.name === '.testx.yaml') {
        try {
          const data = parseYaml(readFileSync(absPath, 'utf8'));
          const target = ensure(relDir);
          if (typeof data?.title === 'string') target.title = data.title;
          if (typeof data?.description === 'string') target.description = data.description;
        } catch {
          ensure(relDir);
        }
      } else {
        ensure(relDir).cases.push(relPath);
      }
    }
  };

  ensure('');
  walk(root, '');

  const sortedDirs = {};
  for (const path of [...dirs.keys()].sort()) {
    const dir = dirs.get(path);
    sortedDirs[path] = {
      path: dir.path,
      ...(dir.title === undefined ? {} : { title: dir.title }),
      ...(dir.description === undefined ? {} : { description: dir.description }),
      cases: [...new Set(dir.cases)].sort(),
      dirs: [...new Set(dir.dirs)].sort(),
    };
  }
  return { schema: 'testx/index@1', rootName: basename(root), dirs: sortedDirs };
}

/**
 * Starts the fixture server.
 *
 * @param {{ root: string, projectRoot: string, host?: string, port?: number }} options
 * @returns {Promise<{ url: string, host: string, port: number, root: string, close: () => Promise<void> }>}
 */
export async function startFixtureServer(options) {
  const root = resolve(options.root);
  const projectRoot = resolve(options.projectRoot);
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 0;

  if (!existsSync(root)) throw new Error(`fixture repository does not exist: ${root}`);
  const serverModulePath = join(projectRoot, 'dist', 'testxify', 'server.js');
  if (!existsSync(serverModulePath)) {
    throw new Error(`built testxify server not found: ${serverModulePath} (run pnpm build for the target revision)`);
  }

  const { startTestxifyServer } = await import(pathToFileURL(serverModulePath).href);
  const internal = await startTestxifyServer({ root, host: '127.0.0.1', port: 0 });
  const fixtureIndex = buildFixtureIndex(root);

  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/api/index') {
      const body = `${JSON.stringify(fixtureIndex, null, 2)}\n`;
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    const upstream = httpRequest(
      { host: '127.0.0.1', port: internal.port, method: req.method, path: req.url, headers: req.headers },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('upstream error\n');
    });
    req.pipe(upstream);
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, resolveListen);
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;

  return {
    root,
    host: displayHost,
    port: actualPort,
    url: `http://${displayHost}:${actualPort}/`,
    close: async () => {
      await new Promise((resolveClose) => {
        server.closeIdleConnections?.();
        server.close(() => resolveClose());
      });
      await internal.close().catch(() => undefined);
    },
  };
}
