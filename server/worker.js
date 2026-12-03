// The W3DG server. Three jobs:
//  - accounts: log in / register, stored in R2 (see accounts.js, /auth/*)
//  - worlds: each user's worlds and the characters in them, also in R2
//    (see worlds.js, /worlds/*)
//  - the lobby, below.
//
// The lobby only passes short messages between browsers so they can set up
// a direct connection, and keeps track of who is running each world right
// now. The game itself then runs straight between the browsers; nothing
// about it comes through here.
//
// Each browser opens a WebSocket to wss://<this worker>/?token=<session
// token>; the server checks the login, and the player's username is their
// address. It sends { channel, msg } and receives the same shape:
//   channel 'to/<username>'  goes only to that player
//   channel 'world'          to the server itself:
//       { t: 'claim', world }  "I want to play world <id>": the server
//                              checks you're a member, then answers
//                              { t: 'host', world, host, you } with who runs
//                              it: someone already playing it, or you
//                              (you: true; you run it until you leave or
//                              send release)
//                              dead: <username> means "I asked that host
//                              and got no answer": they count as gone
//                              sooner (see STALE); again: true means "just
//                              checking I still run it" (so your own other
//                              tab keeps it)
//       { t: 'release' }       stop running the world you claimed
//                              (also happens when the connection closes)
//   and from the server:
//       { t: 'lost', world }   you were running <world> but someone took it
//                              over (you looked gone, or you went in again
//                              from another tab)
//
// A connection that just vanished (a phone that lost signal, a tab the
// browser froze) can look open here for minutes. Every browser sends 'ping'
// every few seconds, so a host whose pings stopped counts as gone and can't
// keep anyone else out of the world.
//
// GET /turn (logged in) hands out TURN relay servers for WebRTC, for networks
// that block direct connections (mobile carriers often do). It uses
// Cloudflare's TURN service if the worker has the secrets TURN_KEY_ID and
// TURN_KEY_API_TOKEN; without them it gives plain STUN and direct
// connections only.
// The server stamps msg.from with the sender's username, so nobody can
// pretend to be someone else.
//
// Everyone meets in one Durable Object (a single always-the-same instance),
// using WebSocket hibernation so an idle lobby costs nothing. Who runs
// which world is kept on each connection (serializeAttachment), so it
// survives the object sleeping.

import { DurableObject } from 'cloudflare:workers';
import { handleAuth, tokenUser, sessionUser, getJSON, reply, cors, USERNAME } from './accounts.js';
import { handleWorlds, isMember, WORLD_ID } from './worlds.js';

const MAX_MESSAGE = 16 * 1024; // bytes; lobby messages are small
// A host is gone after this long without a ping (they ping every 5 s)...
const STALE = 20 * 1000;
// ...or this long, when someone who asked them got no answer.
const STALE_DEAD = 9 * 1000;
const TURN_TTL = 12 * 3600; // seconds a TURN login lasts

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Keep-alive pings are answered without waking the object up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const user = request.headers.get('X-W3DG-User');
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [user]);
    server.serializeAttachment({ user, hosting: null, at: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  info(ws) { return ws.deserializeAttachment() ?? { user: this.ctx.getTags(ws)[0], hosting: null, at: 0 }; }

  // When we last heard from this connection: its last ping (answered
  // without waking us, but the time is kept), or its last message.
  seen(ws) {
    const ping = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    return Math.max(ping, this.info(ws).at ?? 0);
  }

  // The connection running world `id` right now, or null. One that has gone
  // quiet (older than `stale` ms) no longer counts: it's let go of the
  // world, told (in case it's still there) and closed.
  hostOf(id, stale = STALE) {
    let found = null;
    for (const s of this.ctx.getWebSockets()) {
      const a = this.info(s);
      if (a.hosting !== id) continue;
      if (s.readyState === WebSocket.OPEN && Date.now() - this.seen(s) < stale && !found) { found = s; continue; }
      this.drop(s, id);
    }
    return found;
  }

  // `ws` isn't running world `id` any more.
  drop(ws, id) {
    try { ws.serializeAttachment({ ...this.info(ws), hosting: null }); } catch { /* closed */ }
    try { ws.send(JSON.stringify({ channel: 'world', msg: { t: 'lost', world: id, from: '' } })); } catch { /* gone */ }
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > MAX_MESSAGE) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m.channel !== 'string' || !m.msg || typeof m.msg !== 'object') return;
    const me = { ...this.info(ws), at: Date.now() };
    ws.serializeAttachment(me);
    const tell = (msg) => { try { ws.send(JSON.stringify({ channel: 'world', msg: { ...msg, from: '' } })); } catch { /* closing */ } };

    if (m.channel === 'world') {
      if (m.msg.t === 'release') {
        ws.serializeAttachment({ ...me, hosting: null });
      } else if (m.msg.t === 'claim') {
        const id = String(m.msg.world ?? '');
        if (!WORLD_ID.test(id)) return tell({ t: 'host', world: id, error: 'NO SUCH WORLD' });
        const w = await getJSON(this.env.ACCOUNTS, `worlds/${id}`);
        if (!isMember(w, me.user)) return tell({ t: 'host', world: id, error: 'NO SUCH WORLD (OR YOU ARE NOT IN IT)' });
        // Checked and set with nothing in between, so two claims at once
        // can't both win.
        const now = this.info(ws);
        const dead = typeof m.msg.dead === 'string' ? m.msg.dead : null;
        let host = this.hostOf(id);
        // They said this host didn't answer: give it less time.
        if (host && dead && this.info(host).user === dead && Date.now() - this.seen(host) >= STALE_DEAD) { this.drop(host, id); host = null; }
        // You, from another tab or an older connection: this one takes over
        // (unless this is only the old one checking it still runs it).
        if (host && host !== ws && this.info(host).user === me.user && !m.msg.again) { this.drop(host, id); host = null; }
        if (host && host !== ws) return tell({ t: 'host', world: id, host: this.info(host).user, you: false });
        ws.serializeAttachment({ ...now, hosting: id });
        tell({ t: 'host', world: id, host: me.user, you: true });
      }
      return;
    }

    if (!m.channel.startsWith('to/')) return;
    const to = m.channel.slice(3);
    if (!USERNAME.test(to)) return;
    const out = JSON.stringify({ channel: m.channel, msg: { ...m.msg, from: me.user } });
    for (const s of this.ctx.getWebSockets(to)) {
      try { s.send(out); } catch { /* closing */ }
    }
  }

  webSocketClose(ws, code) {
    try { ws.close(code, 'bye'); } catch { /* already closed */ }
  }
}

// TURN relay servers for a logged-in player (see the top of this file).
const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
async function turn(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) });
  const s = env.ACCOUNTS && await sessionUser(env.ACCOUNTS, request);
  if (!s) return reply(request, 401, { error: 'PLEASE LOG IN AGAIN' });
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return reply(request, 200, { iceServers: STUN, turn: false });
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TURN_TTL }),
    });
    const d = await r.json();
    if (!r.ok || !Array.isArray(d.iceServers)) throw new Error(`TURN ${r.status}`);
    return reply(request, 200, { iceServers: d.iceServers, turn: true });
  } catch {
    return reply(request, 200, { iceServers: STUN, turn: false });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const auth = await handleAuth(request, env);
    if (auth) return auth;
    const worlds = await handleWorlds(request, env);
    if (worlds) return worlds;
    if (url.pathname === '/turn') return turn(request, env);
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('W3DG lobby: up and running.\n', { headers: { 'content-type': 'text/plain' } });
    }
    const s = env.ACCOUNTS && await tokenUser(env.ACCOUNTS, url.searchParams.get('token'));
    if (!s) return new Response('please log in', { status: 401 });
    // Pass the checked username on (a fresh request, so nobody can set it).
    const headers = new Headers(request.headers);
    headers.set('X-W3DG-User', s.user.username);
    return env.LOBBY.get(env.LOBBY.idFromName('main')).fetch(new Request(request.url, { headers }));
  },
};
