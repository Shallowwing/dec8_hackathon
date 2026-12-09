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
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

/**
 * A single "bytes=a-b" range, or null for the whole file. Browsers seek in
 * videos with these, and Safari will not play a video without them.
 * 'bad' when the range can't be satisfied.
 */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null; // multiple or odd ranges: send the whole file
  let start: number;
  let end: number;
  if (!m[1]) {
    // "bytes=-500": the last 500 bytes.
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || start > end) return 'bad';
  return { start, end };
}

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

  async function serveStatic(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const rel = path === '/' ? 'index.html' : path === '/admin' ? 'admin.html' : path.slice(1);
    const file = normalize(join(staticRoot, decodeURIComponent(rel)));
    if (!file.startsWith(staticRoot)) return send(res, 403, { error: 'forbidden' });
    try {
      const s = await stat(file);
      if (!s.isFile()) throw new Error('not a file');
      // Built assets have a content hash in their name, so they can be cached forever.
      // The HTML pages must always be re-fetched, or browsers keep showing an old UI after a deploy.
      const hashed = rel.startsWith('assets/');
      const headers = {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
        'accept-ranges': 'bytes',
      };
      const range = parseRange(req.headers.range, s.size);
      if (range === 'bad') {
        res.writeHead(416, { 'content-range': `bytes */${s.size}` });
        res.end();
        return;
      }
      if (range) {
        res.writeHead(206, {
          ...headers,
          'content-range': `bytes ${range.start}-${range.end}/${s.size}`,
          'content-length': range.end - range.start + 1,
        });
        createReadStream(file, range).pipe(res);
        return;
      }
      res.writeHead(200, { ...headers, 'content-length': s.size });
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found. In development, open the Vite server (npm run dev) on port 5173.');
    }
  }

  return (req: IncomingMessage, res: ServerResponse): void => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path.startsWith('/admin/api/')) void api(req, res, path);
    else if (req.method === 'GET') void serveStatic(req, res, path);
    else send(res, 405, { error: 'method not allowed' });
  };
}
