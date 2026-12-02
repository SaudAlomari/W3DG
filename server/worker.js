// The W3DG server. Two jobs:
//  - accounts: log in / register, stored in R2 (see accounts.js, /auth/*)
//  - the lobby, below.
//
// The lobby only passes short
// messages between browsers so they can find each other (public games,
// invites, join requests, and setting up the direct connection). The game
// itself then runs straight between the browsers; nothing about it comes
// through here, and nothing is stored.
//
// Each browser opens a WebSocket to wss://<this worker>/?id=<player id>.
// It sends { channel, msg } and receives the same shape:
//   channel 'pub'        goes to everyone else connected
//   channel 'to/<id>'    goes only to player <id>
// The server stamps msg.from with the sender's id, so nobody can pretend
// to be someone else.
//
// Everyone meets in one Durable Object (a single always-the-same instance),
// using WebSocket hibernation so an idle lobby costs nothing.

import { DurableObject } from 'cloudflare:workers';
import { handleAuth } from './accounts.js';

const MAX_MESSAGE = 16 * 1024; // bytes; lobby messages are small
const ID = /^[a-z0-9]{1,12}$/;

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Keep-alive pings are answered without waking the object up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const id = new URL(request.url).searchParams.get('id');
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [id]);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > MAX_MESSAGE) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m.channel !== 'string' || !m.msg || typeof m.msg !== 'object') return;
    const [from] = this.ctx.getTags(ws);
    const out = JSON.stringify({ channel: m.channel, msg: { ...m.msg, from } });
    let targets = [];
    if (m.channel === 'pub') targets = this.ctx.getWebSockets().filter((s) => s !== ws);
    else if (m.channel.startsWith('to/') && ID.test(m.channel.slice(3))) targets = this.ctx.getWebSockets(m.channel.slice(3));
    for (const s of targets) {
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
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('W3DG lobby: up and running.\n', { headers: { 'content-type': 'text/plain' } });
    }
    const id = (url.searchParams.get('id') ?? '').toLowerCase();
    if (!ID.test(id)) return new Response('player id needed', { status: 400 });
    return env.LOBBY.get(env.LOBBY.idFromName('main')).fetch(request);
  },
};
