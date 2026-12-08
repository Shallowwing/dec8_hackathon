import type { ClientMsg, ServerMsg } from '../shared/protocol';

export type Handler = (msg: ServerMsg) => void;

/** Thin WebSocket wrapper. Connects to /ws on the page's host (Vite proxies it in dev). */
export class Net {
  private ws: WebSocket | null = null;
  rtt = 0;

  constructor(private readonly onMsg: Handler, private readonly onClose: () => void) {}

  connect(name: string): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.send({ t: 'join', name });
      setInterval(() => this.send({ t: 'ping', ts: performance.now() }), 2000);
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data as string) as ServerMsg;
      if (msg.t === 'pong') this.rtt = performance.now() - msg.ts;
      this.onMsg(msg);
    };
    ws.onclose = () => this.onClose();
  }

  send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}

let reqCounter = 0;
/** A fresh id for each purchase or cast, so the server can drop duplicates. */
export const newReqId = (): string => `${Date.now().toString(36)}-${(reqCounter++).toString(36)}`;
