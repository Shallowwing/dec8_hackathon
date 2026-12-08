// HTTP: the admin API (token-protected) and, in production, the built client.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import type { QuestionAdmin } from '../admin/QuestionAdmin';

const MAX_BODY = 2_000_000;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        fail(new Error('body is not valid JSON'));
      }
    });
    req.on('error', fail);
  });
}

function tokenOk(req: IncomingMessage, token: string): boolean {
  const given = req.headers['x-admin-token'];
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createHttpHandler(opts: { admin: QuestionAdmin; adminToken: string; staticDir: string }) {
  const { admin, adminToken } = opts;
  const staticRoot = resolve(opts.staticDir);

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    if (!tokenOk(req, adminToken)) return send(res, 401, { error: 'wrong or missing admin token' });
    try {
      if (req.method === 'GET' && path === '/admin/api/state') return send(res, 200, admin.state());
      if (req.method === 'POST' && path === '/admin/api/settings') {
        const body = (await readBody(req)) as Record<string, unknown>;
        await admin.updateSettings(body);
        return send(res, 200, admin.state());
      }
      if (req.method === 'POST' && path === '/admin/api/reload') {
        await admin.reload();
        return send(res, 200, admin.state());
      }
      if (req.method === 'POST' && path === '/admin/api/import') {
        const body = await readBody(req);
        const list = Array.isArray(body) ? body : (body as { questions?: unknown }).questions;
        if (!Array.isArray(list)) return send(res, 400, { error: 'send an array of questions or { "questions": [...] }' });
        if (list.length > 2000) return send(res, 400, { error: 'at most 2000 questions per import' });
        const report = await admin.importQuestions(list);
        return send(res, 200, { report, state: admin.state() });
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      return send(res, 400, { error: (e as Error).message });
    }
  }

  async function serveStatic(res: ServerResponse, path: string): Promise<void> {
    const rel = path === '/' ? 'index.html' : path === '/admin' ? 'admin.html' : path.slice(1);
    const file = normalize(join(staticRoot, decodeURIComponent(rel)));
    if (!file.startsWith(staticRoot)) return send(res, 403, { error: 'forbidden' });
    try {
      const s = await stat(file);
      if (!s.isFile()) throw new Error('not a file');
      // Built assets have a content hash in their name, so they can be cached forever.
      // The HTML pages must always be re-fetched, or browsers keep showing an old UI after a deploy.
      const hashed = rel.startsWith('assets/');
      res.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found. In development, open the Vite server (npm run dev) on port 5173.');
    }
  }

  return (req: IncomingMessage, res: ServerResponse): void => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path.startsWith('/admin/api/')) void api(req, res, path);
    else if (req.method === 'GET') void serveStatic(res, path);
    else send(res, 405, { error: 'method not allowed' });
  };
}
