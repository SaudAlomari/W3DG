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
// What carries the lobby messages is a "transport". For now there is one
// that only reaches other tabs of the same browser (BroadcastChannel),
// which is enough to try everything out on one computer: open the game in
// two tabs, with ?pid=someone in the address of one of them so the two tabs
// get different player ids.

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
  start(deliver) {
    this.bc = new BroadcastChannel('w3dg-lobby');
    this.bc.onmessage = (e) => deliver(e.data.channel, e.data.msg);
  }
  subscribe() { /* every tab hears everything; the lobby filters */ }
  publish(channel, msg) { this.bc.postMessage({ channel, msg }); }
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
