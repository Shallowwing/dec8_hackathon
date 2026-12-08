// Server entry: loads questions, starts HTTP + WebSocket, runs the tick loop.
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { TICK_MS } from '../shared/constants';
import type { ServerMsg } from '../shared/protocol';
import { QuestionAdmin } from './admin/QuestionAdmin';
import { Room } from './game/Room';
import { createHttpHandler } from './net/http';
import { MAX_MESSAGE_BYTES, parseClientMsg } from './net/validate';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
const MAX_PLAYERS = 16;
/** Messages per second a client may send (inputs are 30/s). Extra ones are dropped. */
const MSG_RATE = 60;
const MSG_BURST = 90;

const adminToken = process.env.ADMIN_TOKEN || randomBytes(9).toString('base64url');

const admin = new QuestionAdmin(ROOT);
const report = await admin.init();
for (const s of report.sources) {
  console.log(`[questions] ${s.id} (${s.kind}): ${s.loaded} loaded, ${s.rejected} rejected${s.error ? `, ERROR ${s.error}` : ''}`);
}
for (const e of admin.state().configErrors) console.warn(`[questions] ${e}`);
console.log(`[questions] ${admin.eligible().length} questions available to rounds`);

const sockets = new Map<string, WebSocket>();
const room = new Room({
  send(id: string, msg: ServerMsg) {
    const ws = sockets.get(id);
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  },
  eligibleQuestions: () => admin.eligible(),
  bankInfo: () => admin.bankInfo(),
});

const http = createServer(createHttpHandler({ admin, adminToken, staticDir: `${ROOT}dist/client` }));
const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: MAX_MESSAGE_BYTES });

wss.on('connection', (ws) => {
  let id: string | null = null;
  let tokens = MSG_BURST;
  let last = Date.now();

  ws.on('message', (data, isBinary) => {
    const now = Date.now();
    tokens = Math.min(MSG_BURST, tokens + ((now - last) / 1000) * MSG_RATE);
    last = now;
    if (tokens < 1) return;
    tokens--;
    if (isBinary) return;
    const msg = parseClientMsg(data.toString());
    if (!msg) return;

    if (!id) {
      if (msg.t !== 'join') return;
      if (room.players.size >= MAX_PLAYERS) {
        ws.send(JSON.stringify({ t: 'denied', action: 'join', reason: 'room_full' } satisfies ServerMsg));
        return void ws.close();
      }
      id = randomUUID().slice(0, 8);
      sockets.set(id, ws);
      room.addPlayer(id, msg.name);
      return;
    }
    room.handle(id, msg);
  });

  ws.on('close', () => {
    if (!id) return;
    sockets.delete(id);
    room.removePlayer(id);
  });
});

// Fixed-step loop that catches up if the event loop stalls, without spiralling.
let next = performance.now();
function loop(): void {
  const now = performance.now();
  let steps = 0;
  while (now >= next && steps < 5) {
    room.update();
    next += TICK_MS;
    steps++;
  }
  if (now - next > TICK_MS * 5) next = now;
  setTimeout(loop, Math.max(0, next - performance.now()));
}
loop();

http.listen(PORT, () => {
  console.log(`[server] game server on http://localhost:${PORT} (WebSocket /ws)`);
  console.log(`[server] dev client: http://localhost:5173   admin page: http://localhost:5173/admin.html`);
  console.log(`[server] admin token: ${process.env.ADMIN_TOKEN ? '(from ADMIN_TOKEN)' : adminToken}`);
});
