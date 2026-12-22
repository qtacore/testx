/**
 * Local HTTP server for testxify.
 *
 * Routes:
 * - `/` and `/assets/*`: Vite-built browser UI assets
 * - `/api/index`: directory/case index scanned from the repository
 * - `/api/file?path=...`: raw case or `.testx.yaml` metadata file
 * - `/api/diff?range=base..head`: semantic diff between two Git revisions
 *   (`INDEX` reads the staging area, `WORKTREE` the working tree)
 * - `/api/review/state?range=...`: local review drafts and rounds; when started
 *   with `--review`, also returns the per-session mutation token
 * - `/api/review/drafts`, `drafts/update`, `drafts/delete`, `submit`, `confirm`:
 *   POST-only review mutations, enabled only with `--review` on a loopback host
 *   and protected by the session token and same-origin checks
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Code } from '../core/diagnostics.ts';
import { diffRepos, type DirMetaVersion } from '../diff/diff.ts';
import { loadCaseVersionsAtRev, loadDirMetaVersionsAtRev, parseRange } from '../repo/git.ts';
import { buildRepoIndexAt } from './index.ts';
import {
  confirmComment,
  createDraft,
  deleteDraft,
  getReviewState,
  resolveReviewRange,
  ReviewError,
  submitRound,
  updateDraft,
} from './review.ts';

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
  /** Enable the opt-in diff review comment mode (loopback hosts only) */
  review?: boolean;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase());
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

function versionsByFile(
  versions: ReadonlyMap<string, { file: string; data: Record<string, unknown> }>,
): Map<string, { file: string; data: Record<string, unknown> }> {
  const byFile = new Map<string, { file: string; data: Record<string, unknown> }>();
  for (const version of versions.values()) byFile.set(version.file, version);
  return byFile;
}

function dirMetaVersionsByFile(versions: ReadonlyMap<string, DirMetaVersion>): Map<string, DirMetaVersion> {
  const byFile = new Map<string, DirMetaVersion>();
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
    const identity = resolveReviewRange(root, spec);
    const base = loadCaseVersionsAtRev(root, identity.baseRev);
    const head = loadCaseVersionsAtRev(root, identity.headRev);
    const baseDirMetas = loadDirMetaVersionsAtRev(root, identity.baseRev);
    const headDirMetas = loadDirMetaVersionsAtRev(root, identity.headRev);
    const diff = diffRepos(base, head, baseDirMetas, headDirMetas);
    const baseByFile = versionsByFile(base);
    const headByFile = versionsByFile(head);
    const baseMetaByFile = dirMetaVersionsByFile(baseDirMetas);
    const headMetaByFile = dirMetaVersionsByFile(headDirMetas);
    sendJson(res, 200, {
      ok: true,
      range: spec,
      rangeKey: identity.key,
      base: identity.baseRev,
      head: identity.headRev,
      baseRevision: identity.baseRevision,
      headRevision: identity.headRevision,
      baseSnapshot: identity.baseSnapshot,
      headSnapshot: identity.headSnapshot,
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
      dirMetas: diff.dirMetas.map((meta) => {
        if (meta.kind === 'modified') {
          const baseVersion = baseMetaByFile.get(meta.file);
          const headVersion = headMetaByFile.get(meta.file);
          return {
            ...meta,
            ...(baseVersion === undefined ? {} : { base: baseVersion.data }),
            ...(headVersion === undefined ? {} : { head: headVersion.data }),
          };
        }
        const versions = meta.kind === 'removed' ? baseMetaByFile : headMetaByFile;
        const version = versions.get(meta.file);
        return version === undefined ? meta : { ...meta, data: version.data };
      }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 400, { ok: false, error: message });
  }
}

const MAX_REVIEW_BODY_BYTES = 128 * 1024;

function reviewErrorStatus(code: string): number {
  if (code === Code.ReviewRoundNotFound || code === Code.ReviewCommentNotFound) return 404;
  if (code === Code.ReviewClaimConflict) return 409;
  return 400;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_REVIEW_BODY_BYTES) {
        settled = true;
        rejectBody(new ReviewError(Code.ReviewInvalidOperation, 'review request body is too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (text === '') {
        resolveBody({});
        return;
      }
      try {
        resolveBody(JSON.parse(text));
      } catch {
        rejectBody(new ReviewError(Code.ReviewInvalidOperation, 'review request body is not valid JSON'));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        rejectBody(err);
      }
    });
  });
}

async function handleReviewMutation(
  root: string,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  token: string,
): Promise<void> {
  const provided = req.headers['x-testx-review-token'];
  if (typeof provided !== 'string' || provided !== token) {
    sendJson(res, 403, { ok: false, code: Code.ReviewInvalidOperation, error: 'invalid review token' });
    return;
  }
  const origin = req.headers.origin;
  const hostHeader = req.headers.host;
  if (typeof origin === 'string' && origin !== '' && origin !== `http://${hostHeader}`) {
    sendJson(res, 403, { ok: false, code: Code.ReviewInvalidOperation, error: 'cross-origin review write rejected' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const input = isRecord(body) ? body : {};
    switch (url.pathname) {
      case '/api/review/drafts': {
        const draft = createDraft(root, {
          range: input['range'],
          rangeKey: input['rangeKey'],
          anchor: input['anchor'],
          body: input['body'],
          category: input['category'],
          severity: input['severity'],
        });
        sendJson(res, 200, { ok: true, draft });
        return;
      }
      case '/api/review/drafts/update': {
        const draft = updateDraft(root, {
          id: input['id'],
          body: input['body'],
          category: input['category'],
          severity: input['severity'],
        });
        sendJson(res, 200, { ok: true, draft });
        return;
      }
      case '/api/review/drafts/delete': {
        const deleted = deleteDraft(root, input['id']);
        sendJson(res, 200, { ok: true, ...deleted });
        return;
      }
      case '/api/review/submit': {
        const round = submitRound(root, {
          range: input['range'],
          rangeKey: input['rangeKey'],
          summary: input['summary'],
        });
        sendJson(res, 200, { ok: true, round });
        return;
      }
      case '/api/review/confirm': {
        const result = confirmComment(root, {
          commentId: input['commentId'],
          roundId: input['roundId'],
          action: input['action'],
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }
      default:
        sendJson(res, 404, { ok: false, error: 'unknown review API endpoint' });
    }
  } catch (err) {
    if (err instanceof ReviewError) {
      sendJson(res, reviewErrorStatus(err.code), { ok: false, code: err.code, error: err.message });
      return;
    }
    throw err;
  }
}

async function handleRequest(
  root: string,
  req: IncomingMessage,
  res: ServerResponse,
  reviewToken: string | null,
): Promise<void> {
  const method = req.method ?? 'GET';
  let url: URL;
  try {
    url = new URL(req.url ?? '/', 'http://localhost');
  } catch {
    sendJson(res, 400, { ok: false, error: 'invalid request URL' });
    return;
  }

  const { pathname } = url;
  if (method === 'POST') {
    if (reviewToken !== null && pathname.startsWith('/api/review/') && pathname !== '/api/review/state') {
      await handleReviewMutation(root, req, res, url, reviewToken);
      return;
    }
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed\n');
    return;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed\n');
    return;
  }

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
  if (pathname === '/api/review/state') {
    if (reviewToken === null) {
      sendJson(res, 200, { ok: true, enabled: false, drafts: [], rounds: [] });
      return;
    }
    try {
      const range = url.searchParams.get('range') ?? '';
      const rangeKey = url.searchParams.get('rangeKey') ?? '';
      const state = getReviewState(root, range, rangeKey === '' ? undefined : rangeKey);
      sendJson(res, 200, { ok: true, enabled: true, token: reviewToken, ...state });
    } catch (err) {
      if (err instanceof ReviewError) {
        sendJson(res, reviewErrorStatus(err.code), { ok: false, enabled: false, code: err.code, error: err.message });
        return;
      }
      throw err;
    }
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
  const review = options.review === true;
  if (!existsSync(root)) throw new Error(`repository root does not exist: ${root}`);
  if (!existsSync(join(WEB_DIR, 'index.html'))) {
    throw new Error(`testxify web assets are missing: ${join(WEB_DIR, 'index.html')} (run pnpm build:web)`);
  }
  if (review && !isLoopbackHost(host)) {
    throw new Error(`review mode requires a loopback host (127.0.0.1, ::1, or localhost); refusing to bind ${host}`);
  }
  if (review) {
    // Fail fast when the repository is not a Git repository or the store is corrupt.
    getReviewState(root);
  }
  const reviewToken = review ? randomUUID() : null;

  const server = createServer((req, res) => {
    handleRequest(root, req, res, reviewToken).catch((err: unknown) => {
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
