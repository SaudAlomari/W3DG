// The lobby: how browsers find each other before they connect.
//
// A logged-in browser keeps a WebSocket open to our server
// (server/worker.js), which checks the login: your username is your address
// there. Through it a browser can
//   - send to one player          (joining, and setting up the direct
//                                  connection the game then runs on)
//   - claim a world               "who's running world k3x9q2?": the server
//                                  answers with whoever is playing it now,
//                                  or makes you the one running it
//
// The lobby only carries those small messages. Once two players are
// connected, the game itself goes straight between the browsers (WebRTC,
// see net.js).
//
// ?lobby=ws://localhost:8787 points at a server running on this computer
// (cd server && npx wrangler dev); ?server= does the same for the accounts
// (see account.js).

// Where the lobby server lives (deployed from server/ to Cloudflare).
export const LOBBY_URL = 'wss://w3dg-lobby.corapeca.workers.dev';

export const lobbyUrl = () => new URLSearchParams(location.search).get('lobby') || LOBBY_URL;

const PING = 5;        // seconds between pings (the server counts a host
                       // as gone when these stop, see server/worker.js)
const PONG_WAIT = 12;  // seconds without a pong before the connection counts as dead

// Our lobby server. Reconnects by itself if the connection drops; messages
// sent while it's down are held and sent on reconnect.
// A connection can die without closing (a phone changing networks): no
// pong back for PONG_WAIT seconds counts as dead too, and so does no quick
// pong after the page comes back from the background.
export class ServerTransport {
  constructor(url, token) {
    this.url = `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
    this.queue = [];
    this.wait = 1;
    this.connected = false;
    this.onReconnect = null;
  }

  start(deliver) {
    this.deliver = deliver;
    this.open();
    this.timer = setInterval(() => this.ping(PONG_WAIT), PING * 1000);
    this.onVisible = () => { if (document.visibilityState === 'visible') this.ping(4); };
    document.addEventListener('visibilitychange', this.onVisible);
  }

  // Ping, and give up on the connection if no pong comes within `wait` s.
  ping(wait) {
    if (!this.connected) return;
    try { this.ws.send('ping'); } catch { /* closing */ }
    if (performance.now() - this.pong > wait * 1000) this.dead();
    else {
      clearTimeout(this.pongCheck);
      this.pongCheck = setTimeout(() => { if (this.connected && performance.now() - this.pong > wait * 1000) this.dead(); }, wait * 1000);
    }
  }

  // The connection is dead though it never closed: drop it and reconnect.
  dead() {
    const ws = this.ws;
    ws.onclose = ws.onmessage = ws.onopen = null;
    try { ws.close(); } catch { /* already */ }
    this.connected = false;
    clearTimeout(this.pongCheck);
    if (!this.stopped) this.retry();
  }

  open() {
    let ws;
    try { ws = this.ws = new WebSocket(this.url); } catch { return this.retry(); }
    ws.onopen = () => {
      this.connected = true;
      this.pong = performance.now();
      this.wait = 1;
      for (const m of this.queue.splice(0)) ws.send(m);
      this.onReconnect?.();
    };
    ws.onmessage = (e) => {
      this.pong = performance.now();
      if (e.data === 'pong') return;
      try { const m = JSON.parse(e.data); this.deliver(m.channel, m.msg); } catch { /* ignore */ }
    };
    ws.onclose = () => {
      this.connected = false;
      if (!this.stopped) this.retry();
    };
  }

  retry() {
    setTimeout(() => this.open(), this.wait * 1000);
    this.wait = Math.min(20, this.wait * 2);
  }

  publish(channel, msg) {
    const data = JSON.stringify({ channel, msg });
    if (this.connected) this.ws.send(data);
    else if (this.queue.length < 50) this.queue.push(data);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVisible);
    try { this.ws?.close(); } catch { /* already */ }
  }
}

const CLAIM_WAIT = 12; // seconds to wait for the server's answer

export class Lobby {
  // id: your username; token: your login.
  constructor(id, token) {
    this.id = id;
    this.transport = new ServerTransport(lobbyUrl(), token);
    this.handlers = [];
    this.claims = [];       // waiting for { t: 'host' } answers
    this.onLost = null;     // (world) someone else runs the world we were running
    this.transport.start((channel, msg) => this.deliver(channel, msg));
  }

  get connected() { return this.transport.connected; }

  onDirect(fn) { this.handlers.push(fn); }
  offDirect(fn) { this.handlers = this.handlers.filter((f) => f !== fn); }

  deliver(channel, msg) {
    if (!msg) return;
    if (channel === 'world') {
      if (msg.t === 'lost') { this.onLost?.(msg.world); return; }
      if (msg.t !== 'host') return;
      const i = this.claims.findIndex((c) => c.world === msg.world);
      if (i >= 0) this.claims.splice(i, 1)[0].done(msg);
      return;
    }
    if (channel === `to/${this.id}` && msg.from !== this.id) for (const fn of [...this.handlers]) fn(msg);
  }

  // Only player `id` hears it.
  send(id, msg) { this.transport.publish(`to/${id}`, msg); }

  // Who runs world `world`? Resolves { host, you } (you: true if it's now
  // you), or { error }. dead: a host we asked and got no answer from.
  // again: only checking we still run it (then our own login elsewhere
  // doesn't take it back from that other tab).
  claim(world, dead = null, again = false) {
    return new Promise((resolve) => {
      const c = { world, done: (m) => { clearTimeout(c.timer); resolve(m.error ? { error: m.error } : { host: m.host, you: !!m.you }); } };
      c.timer = setTimeout(() => {
        this.claims = this.claims.filter((x) => x !== c);
        resolve({ error: "CAN'T REACH THE GAME SERVER" });
      }, CLAIM_WAIT * 1000);
      this.claims.push(c);
      this.transport.publish('world', { t: 'claim', world, ...(dead ? { dead } : {}), ...(again ? { again } : {}) });
    });
  }

  // Stop running the world we claimed.
  release() { this.transport.publish('world', { t: 'release' }); }

  close() { this.transport.stop(); }
}
