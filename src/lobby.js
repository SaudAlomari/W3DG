// The lobby: how browsers find each other before they connect.
//
// Every browser has a player id, made up at random the first time the game
// opens and kept after that (e.g. "hyst15"). Through the lobby a browser can
//   - shout to everyone        (public games announce themselves this way)
//   - send to one player id    (invites, join requests, and setting up the
//                               direct connection the game then runs on)
//
// The lobby only carries those small messages. Once two players are
// connected, the game itself goes straight between the browsers (WebRTC,
// see net.js).
//
// What carries the lobby messages is a "transport":
//   ServerTransport  our lobby server on Cloudflare (server/worker.js), over
//                    a WebSocket. The normal one.
//   LocalTransport   other tabs of this same browser only. Used when no
//                    server is set, or with ?lobby=local; handy for trying
//                    things on one computer.
// ?lobby=ws://localhost:8787 points at a server running on this computer
// (cd server && npx wrangler dev). For several tabs in one browser add
// ?pid=someone so they get different player ids.

// Where the lobby server lives (deployed from server/ to Cloudflare).
export const LOBBY_URL = 'wss://w3dg-lobby.corapeca.workers.dev';

const ID_KEY = 'w3dg.playerId';
const LETTERS = 'bcdfghjklmnprstvwxyz', VOWELS = 'aeiou';

// This browser's player id: four letters and two digits, e.g. "hyst15"
// (consonant, vowel, consonant, consonant, so it's easy to say). A ?pid=
// in the address overrides it, for testing with several tabs.
export function myPlayerId() {
  const forced = new URLSearchParams(location.search).get('pid');
  if (forced) return forced.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'tester';
  let id = null;
  try { id = localStorage.getItem(ID_KEY); } catch { /* storage blocked */ }
  if (!id) {
    const pick = (s) => s[Math.floor(Math.random() * s.length)];
    id = pick(LETTERS) + pick(VOWELS) + pick(LETTERS) + pick(LETTERS) + String(Math.floor(Math.random() * 90) + 10);
    try { localStorage.setItem(ID_KEY, id); } catch { /* keep it for this visit */ }
  }
  return id;
}

// Tabs of this browser only.
export class LocalTransport {
  get connected() { return true; }
  start(deliver) {
    this.bc = new BroadcastChannel('w3dg-lobby');
    this.bc.onmessage = (e) => deliver(e.data.channel, e.data.msg);
  }
  subscribe() { /* every tab hears everything; the lobby filters */ }
  publish(channel, msg) { this.bc.postMessage({ channel, msg }); }
}

// Our lobby server. Reconnects by itself if the connection drops; messages
// sent while it's down are held and sent on reconnect (lobby messages repeat
// every few seconds anyway).
export class ServerTransport {
  constructor(url, id) {
    this.url = `${url}${url.includes('?') ? '&' : '?'}id=${encodeURIComponent(id)}`;
    this.queue = [];
    this.wait = 1;
    this.connected = false;
  }

  start(deliver) {
    this.deliver = deliver;
    this.open();
    setInterval(() => { if (this.connected) this.ws.send('ping'); }, 30000);
  }

  open() {
    let ws;
    try { ws = this.ws = new WebSocket(this.url); } catch { return this.retry(); }
    ws.onopen = () => {
      this.connected = true;
      this.wait = 1;
      for (const m of this.queue.splice(0)) ws.send(m);
    };
    ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      try { const m = JSON.parse(e.data); this.deliver(m.channel, m.msg); } catch { /* ignore */ }
    };
    ws.onclose = () => { this.connected = false; this.retry(); };
  }

  retry() {
    setTimeout(() => this.open(), this.wait * 1000);
    this.wait = Math.min(20, this.wait * 2);
  }

  subscribe() { /* the server sends us 'pub' and our own 'to/<id>' */ }

  publish(channel, msg) {
    const data = JSON.stringify({ channel, msg });
    if (this.connected) this.ws.send(data);
    else if (this.queue.length < 50) this.queue.push(data);
  }
}

// The transport to use (see the top of this file).
export function pickTransport(id) {
  const want = new URLSearchParams(location.search).get('lobby');
  if (want === 'local') return new LocalTransport();
  const url = want || LOBBY_URL;
  return url ? new ServerTransport(url, id) : new LocalTransport();
}

export class Lobby {
  constructor(id, transport) {
    this.id = id;
    this.transport = transport;
    this.handlers = { public: [], direct: [] };
    transport.start((channel, msg) => this.deliver(channel, msg));
    transport.subscribe('pub');
    transport.subscribe(`to/${id}`);
  }

  get connected() { return this.transport.connected; }

  onPublic(fn) { this.handlers.public.push(fn); }
  onDirect(fn) { this.handlers.direct.push(fn); }

  deliver(channel, msg) {
    if (!msg || msg.from === this.id) return;
    if (channel === 'pub') for (const fn of this.handlers.public) fn(msg);
    else if (channel === `to/${this.id}`) for (const fn of this.handlers.direct) fn(msg);
  }

  // Everyone hears it.
  shout(msg) { this.transport.publish('pub', { ...msg, from: this.id }); }

  // Only player `id` hears it.
  send(id, msg) { this.transport.publish(`to/${id}`, { ...msg, from: this.id }); }
}
