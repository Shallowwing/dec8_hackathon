// Server entry: loads questions, starts HTTP + WebSocket, runs every game's tick loop.
// Teachers create games (each gets a code); students join one by its code.
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_PLAYERS, TICK_MS } from '../shared/constants';
import type { ServerMsg, StudentMsg, TeacherMsg } from '../shared/protocol';
import { QuestionAdmin } from './admin/QuestionAdmin';
import type { Game } from './rooms/Game';
import { GameRegistry } from './rooms/GameRegistry';
import { createHttpHandler } from './net/http';
import { MAX_MESSAGE_BYTES, parseClientMsg } from './net/validate';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
/** Messages per second a client may send (inputs are 30/s). Extra ones are dropped. */
const MSG_RATE = 60;
const MSG_BURST = 90;

const adminToken = process.env.ADMIN_TOKEN || randomBytes(9).toString('base64url');
/** Optional: when set, creating a game on the teacher page needs this password. */
const teacherPassword = process.env.TEACHER_PASSWORD || null;

const admin = new QuestionAdmin(ROOT);
const report = await admin.init();
for (const s of report.sources) {
  console.log(`[questions] ${s.id} (${s.kind}): ${s.loaded} loaded, ${s.rejected} rejected${s.error ? `, ERROR ${s.error}` : ''}`);
}
for (const e of admin.state().configErrors) console.warn(`[questions] ${e}`);
console.log(`[questions] ${admin.eligible().length} questions available to rounds`);

// One entry per WebSocket: a student in a game, a teacher running one, or not joined yet.
interface Conn {
  ws: WebSocket;
  role: 'none' | 'student' | 'teacher';
  game: Game | null;
}
const conns = new Map<string, Conn>();

function send(id: string, msg: ServerMsg): void {
  const ws = conns.get(id)?.ws;
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

const registry = new GameRegistry({
  send,
  disconnect(id) {
    const c = conns.get(id);
    if (!c) return;
    c.game = null; // already removed from the room by the kick
    c.ws.close();
  },
  bank: { eligible: () => admin.eligible(), curriculum: () => admin.settings.curriculum },
});

const http = createServer(createHttpHandler({ admin, adminToken, staticDir: `${ROOT}dist/client` }));
const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: MAX_MESSAGE_BYTES });

wss.on('connection', (ws) => {
  const id = randomUUID().slice(0, 8);
  const conn: Conn = { ws, role: 'none', game: null };
  conns.set(id, conn);
  let tokens = MSG_BURST;
  let last = Date.now();
  const deny = (action: string, reason: string) => send(id, { t: 'denied', action, reason });

  ws.on('message', (data, isBinary) => {
    const now = Date.now();
    tokens = Math.min(MSG_BURST, tokens + ((now - last) / 1000) * MSG_RATE);
    last = now;
    if (tokens < 1) return;
    tokens--;
    if (isBinary) return;
    const msg = parseClientMsg(data.toString());
    if (!msg) return;

    if (conn.role === 'none') {
      if (msg.t === 'join') {
        const game = registry.get(msg.code);
        if (!game) return deny('join', 'no_such_game');
        if ([...game.room.players.values()].filter((p) => p.connected).length >= MAX_PLAYERS) return deny('join', 'game_full');
        conn.role = 'student';
        conn.game = game;
        return game.room.addPlayer(id, msg.name);
      }
      if (msg.t === 'teach_create') {
        if (teacherPassword && msg.password !== teacherPassword) return deny('teach_create', 'wrong_password');
        const game = registry.create();
        if (!game) return deny('teach_create', 'server_full');
        conn.role = 'teacher';
        conn.game = game;
        console.log(`[games] ${game.code} created (${registry.games.size} running)`);
        return game.attachTeacher(id);
      }
      if (msg.t === 'teach_join') {
        const game = registry.get(msg.code);
        if (!game || !game.keyMatches(msg.key)) return deny('teach_join', 'no_such_game');
        conn.role = 'teacher';
        conn.game = game;
        return game.attachTeacher(id);
      }
      if (msg.t === 'ping') send(id, { t: 'pong', ts: msg.ts });
      return;
    }

    const game = conn.game;
    if (!game) return;
    if (conn.role === 'teacher') {
      // A teacher who was replaced by a newer tab can't act any more.
      if (game.teacherId === id && msg.t.startsWith('teach_')) game.handleTeacher(msg as TeacherMsg);
      return;
    }
    if (!msg.t.startsWith('teach_') && msg.t !== 'join') game.room.handle(id, msg as StudentMsg);
  });

  ws.on('close', () => {
    conns.delete(id);
    const game = conn.game;
    if (!game) return;
    if (conn.role === 'teacher') game.detachTeacher(id);
    else game.room.removePlayer(id);
  });
});

// Fixed-step loop that catches up if the event loop stalls, without spiralling.
let next = performance.now();
function loop(): void {
  const now = performance.now();
  let steps = 0;
  while (now >= next && steps < 5) {
    registry.update();
    next += TICK_MS;
    steps++;
  }
  if (now - next > TICK_MS * 5) next = now;
  setTimeout(loop, Math.max(0, next - performance.now()));
}
loop();

http.listen(PORT, () => {
  console.log(`[server] game server on http://localhost:${PORT} (WebSocket /ws)`);
  console.log(`[server] dev client: http://localhost:5173   teacher page: /teacher.html   admin page: /admin.html`);
  console.log(`[server] creating games: ${teacherPassword ? 'needs TEACHER_PASSWORD' : 'open to anyone (set TEACHER_PASSWORD to restrict)'}`);
  console.log(`[server] admin token: ${process.env.ADMIN_TOKEN ? '(from ADMIN_TOKEN)' : adminToken}`);
});
