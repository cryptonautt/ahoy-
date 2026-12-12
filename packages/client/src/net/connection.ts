// WebSocket connection to the authoritative server. Owner: lead. CONTRACT for world/ and ui/.
import { PROTOCOL_VERSION, encode, type ClientMessage, type ServerMessage } from '@ahoy/shared';
import type { Store } from '../state/store';

const TOKEN_KEY = 'ahoy.token';
const NAME_KEY = 'ahoy.name';

function safeGet(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

export function serverUrl(): string {
  const q = new URLSearchParams(location.search).get('server');
  if (q) return q;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  // Dev (Vite on :5173): the game server runs separately on DEFAULT_SERVER_PORT; vite.config.ts proxies /ws to it, so the
  // page's own origin works on localhost, over the network and behind Codespaces' per-port URLs alike.
  if (import.meta.env.DEV) return `${proto}://${location.host}/ws`;
  // Split hosting (static client on e.g. Vercel, game server on e.g. Railway): set VITE_SERVER_URL
  // at build time to the server's WebSocket URL, e.g. wss://ahoy-server.up.railway.app/ws.
  const configured = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
  if (configured) return configured;
  // Default: the game server serves the built client, so connect to the same origin (path /ws).
  return `${proto}://${location.host}/ws`;
}

export class Connection {
  private ws: WebSocket | null = null;
  private retry = 0;
  constructor(private store: Store) {}

  get playerName(): string { return safeGet(NAME_KEY) ?? ''; }

  connect(): void {
    this.store.setStatus('connecting');
    const ws = new WebSocket(serverUrl());
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      let name = safeGet(NAME_KEY);
      if (!name) { name = `Pirate${Math.floor(Math.random() * 9000 + 1000)}`; safeSet(NAME_KEY, name); }
      this.send({ t: 'hello', v: PROTOCOL_VERSION, name, token: safeGet(TOKEN_KEY) ?? undefined });
    };
    ws.onmessage = (ev) => {
      let msg: ServerMessage;
      try { msg = JSON.parse(ev.data as string); } catch { return; }
      if (msg.t === 'welcome') safeSet(TOKEN_KEY, msg.token);
      this.store.handle(msg);
    };
    ws.onclose = () => {
      this.store.setStatus('disconnected');
      const delay = Math.min(10000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }

  /** Change the display name; takes effect on next hello (reconnect). */
  setName(name: string): void {
    safeSet(NAME_KEY, name);
    this.ws?.close();
  }

  /** Forget this device's guest/account token and start fresh as a new guest. */
  logout(): void {
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
    this.ws?.close();
  }

  send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(encode(msg));
  }
}
