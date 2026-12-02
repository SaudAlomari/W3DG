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
//       { t: 'release' }       stop running the world you claimed
//                              (also happens when the connection closes)
// The server stamps msg.from with the sender's username, so nobody can
// pretend to be someone else.
//
// Everyone meets in one Durable Object (a single always-the-same instance),
// using WebSocket hibernation so an idle lobby costs nothing. Who runs
// which world is kept on each connection (serializeAttachment), so it
// survives the object sleeping.

import { DurableObject } from 'cloudflare:workers';
import { handleAuth, tokenUser, getJSON, USERNAME } from './accounts.js';
import { handleWorlds, isMember, WORLD_ID } from './worlds.js';

const MAX_MESSAGE = 16 * 1024; // bytes; lobby messages are small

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
    server.serializeAttachment({ user, hosting: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  info(ws) { return ws.deserializeAttachment() ?? { user: this.ctx.getTags(ws)[0], hosting: null }; }

  // Whoever is running world `id` right now (an open connection), or null.
  hostOf(id) {
    for (const s of this.ctx.getWebSockets()) {
      const a = this.info(s);
      if (a.hosting === id && s.readyState === WebSocket.OPEN) return a.user;
    }
    return null;
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > MAX_MESSAGE) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m.channel !== 'string' || !m.msg || typeof m.msg !== 'object') return;
    const me = this.info(ws);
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
        const host = this.hostOf(id);
        if (host && now.hosting !== id) return tell({ t: 'host', world: id, host, you: false });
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const auth = await handleAuth(request, env);
    if (auth) return auth;
    const worlds = await handleWorlds(request, env);
    if (worlds) return worlds;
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
