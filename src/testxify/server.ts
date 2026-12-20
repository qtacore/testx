/**
 * Local read-only HTTP server for testxify.
 *
 * Routes:
 * - `/` and `/assets/*`: Vite-built browser UI assets
 * - `/api/index`: directory/case index scanned from the repository
 * - `/api/file?path=...`: raw case or `.testx.yaml` metadata file
 * - `/api/diff?range=base..head`: semantic diff between two Git revisions
 *   (`INDEX` reads the staging area, `WORKTREE` the working tree)
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffRepos, type CaseVersion } from '../diff/diff.ts';
import { loadCaseVersionsAtRev, parseRange, resolveRange } from '../repo/git.ts';
import { buildRepoIndexAt } from './index.ts';

const WEB_DIR = fileURLToPath(new URL('../../dist/testxify/web/', import.meta.url));

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

export interface TestxifyServerOptions {
  /** Repository root directory */
  root: string;
  host?: string;
  port?: number;
}

export interface TestxifyServer {
  server: Server;
  root: string;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

function isInside(baseDir: string, target: string): boolean {
  const rel = relative(baseDir, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = `${JSON.stringify(payload, null, 2)}\n`;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function sendText(res: ServerResponse, status: number, body: string, contentType: string): void {
  res.writeHead(status, {
    'content-type': contentType,
    'cache-control': 'no-store',
  });
  res.end(body);
}

function serveFile(req: IncomingMessage, res: ServerResponse, filePath: string, rootDir: string): boolean {
  const target = resolve(filePath);
  if (!isInside(resolve(rootDir), target)) return false;

  let body: Buffer;
  try {
    if (!statSync(target).isFile()) return false;
    body = readFileSync(target);
  } catch {
    return false;
  }

  const contentType = CONTENT_TYPES[extname(target)] ?? 'application/octet-stream';
  res.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

function decodePath(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

function routeWebAsset(req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
  const rel = decodePath(pathname.slice(1));
  if (rel === undefined || rel === '' || rel.includes('\0')) return false;
  const target = resolve(WEB_DIR, rel);
  if (!isInside(WEB_DIR, target)) return false;
  return serveFile(req, res, target, WEB_DIR);
}

function handleFileApi(root: string, res: ServerResponse, url: URL): void {
  const rel = url.searchParams.get('path');
  if (rel === null || rel === '') {
    sendJson(res, 400, { ok: false, error: 'path query parameter is required' });
    return;
  }
  if (rel.includes('\0') || isAbsolute(rel) || !rel.endsWith('.testx.yaml')) {
    sendJson(res, 400, { ok: false, error: `invalid testx file path: ${rel}` });
    return;
  }

  const target = resolve(root, rel);
  if (!isInside(root, target)) {
    sendJson(res, 403, { ok: false, error: 'path is outside the repository' });
    return;
  }

  try {
    const source = readFileSync(target, 'utf8');
    sendText(res, 200, source, 'text/plain; charset=utf-8');
  } catch {
    sendJson(res, 404, { ok: false, error: `file not found: ${rel}` });
  }
}

function versionsByFile(versions: ReadonlyMap<string, CaseVersion>): Map<string, CaseVersion> {
  const byFile = new Map<string, CaseVersion>();
  for (const version of versions.values()) byFile.set(version.file, version);
  return byFile;
}

function handleDiffApi(root: string, res: ServerResponse, url: URL): void {
  const spec = (url.searchParams.get('range') ?? '').trim();
  if (spec === '') {
    sendJson(res, 400, { ok: false, error: 'range query parameter is required (e.g. HEAD~1..HEAD)' });
    return;
  }
  if (parseRange(spec) === undefined) {
    sendJson(res, 400, { ok: false, error: `invalid revision range: ${spec} (expected <base>..<head>)` });
    return;
  }

  try {
    const range = resolveRange(root, spec);
    const base = loadCaseVersionsAtRev(root, range.base);
    const head = loadCaseVersionsAtRev(root, range.head);
    const diff = diffRepos(base, head);
    const baseByFile = versionsByFile(base);
    const headByFile = versionsByFile(head);
    sendJson(res, 200, {
      ok: true,
      range: spec,
      base: range.base,
      head: range.head,
      summary: {
        added: diff.added.length,
        removed: diff.removed.length,
        modified: diff.modified.length,
        formatOnly: diff.formatOnly.length,
      },
      added: diff.added.map((ref) => {
        const version = headByFile.get(ref.file);
        return version === undefined ? ref : { ...ref, data: version.data };
      }),
      removed: diff.removed.map((ref) => {
        const version = baseByFile.get(ref.file);
        return version === undefined ? ref : { ...ref, data: version.data };
      }),
      modified: diff.modified.map((change) => {
        const baseVersion = baseByFile.get(change.fromFile ?? change.file);
        const headVersion = headByFile.get(change.file);
        return {
          ...change,
          ...(baseVersion === undefined ? {} : { base: baseVersion.data }),
          ...(headVersion === undefined ? {} : { head: headVersion.data }),
        };
      }),
      formatOnly: diff.formatOnly.map((ref) => {
        const version = headByFile.get(ref.file);
        return version === undefined ? ref : { ...ref, data: version.data };
      }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 400, { ok: false, error: message });
  }
}

async function handleRequest(root: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed\n');
    return;
  }

  let url: URL;
  try {
    url = new URL(req.url ?? '/', 'http://localhost');
  } catch {
    sendJson(res, 400, { ok: false, error: 'invalid request URL' });
    return;
  }

  const { pathname } = url;
  if (pathname === '/' || pathname === '/index.html') {
    if (!serveFile(req, res, join(WEB_DIR, 'index.html'), WEB_DIR)) {
      sendJson(res, 500, { ok: false, error: 'testxify UI assets are missing; run pnpm build:web' });
    }
    return;
  }
  if (pathname.startsWith('/assets/')) {
    if (!routeWebAsset(req, res, pathname)) sendJson(res, 404, { ok: false, error: 'asset not found' });
    return;
  }
  if (pathname === '/api/index') {
    const loaded = buildRepoIndexAt(root);
    sendJson(res, 200, loaded.index);
    return;
  }
  if (pathname === '/api/file') {
    handleFileApi(root, res, url);
    return;
  }
  if (pathname === '/api/diff') {
    handleDiffApi(root, res, url);
    return;
  }

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { ok: false, error: 'unknown API endpoint' });
    return;
  }
  sendJson(res, 404, { ok: false, error: 'not found' });
}

export async function startTestxifyServer(options: TestxifyServerOptions): Promise<TestxifyServer> {
  const root = resolve(options.root);
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4173;
  if (!existsSync(root)) throw new Error(`repository root does not exist: ${root}`);
  if (!existsSync(join(WEB_DIR, 'index.html'))) {
    throw new Error(`testxify web assets are missing: ${join(WEB_DIR, 'index.html')} (run pnpm build:web)`);
  }

  const server = createServer((req, res) => {
    handleRequest(root, req, res).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: message });
      } else {
        res.end();
      }
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (err: Error): void => rejectListen(err);
    server.once('error', onError);
    server.listen(requestedPort, host, () => {
      server.off('error', onError);
      resolveListen();
    });
  });

  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : requestedPort;
  const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;
  const url = `http://${displayHost}:${port}/`;

  return {
    server,
    root,
    host,
    port,
    url,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.closeIdleConnections?.();
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}
