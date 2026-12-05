// Playing together. Every world is run by one of the players in it (the
// "host"): whoever went in first. The server (lobby.js, server/worker.js)
// keeps track of who that is, so anyone else going into the world joins
// them, over a direct connection between the browsers (WebRTC data
// channels; the lobby carries the few messages needed to set that up).
//
// The owner doesn't have to be there: any member can run the world. When
// the host leaves, the others are dropped and go straight back in: the
// first of them becomes the new host and the rest join them.
//
// Lobby messages (all carry `from`, the sender's username, stamped by the
// server so it can't be faked):
//   player -> host    { t: 'ask', world, char, look }  let me in; char: my character's name,
//                                                      look: their appearance (appearance.js)
//   host -> player    { t: 'no', why }                 not let in
//   both ways         { t: 'offer' | 'answer', sdp } { t: 'ice', c }  connection set-up
// The host checks with the server that whoever asks is a member of the
// world before letting them in.
//
// Game messages, once connected:
//   joiner -> host   { t: 'me', s }            my pose, ~15 times a second;
//                                              s.pz: 1 while I'm in the pause menu
//   host -> joiner   { t: 'welcome' }          you're in
//                    { t: 'kick', ended }      the host left
//                    { t: 'world', players, npcs, wp }  everyone else's pose; each
//                                                   player is { id, name, u (username), s (pose), k (look) };
//                                                   wp: everyone is paused, so the world is
//                    { t: 'hit', amount, dx, dz, kind }  something in the world hit you
//                    { t: 'gift', l: { items, coins } }  what you got off something
//                                              you killed in the host's world
//                   (the world message also carries `af`: an ancient lord's fight, ancients.js)
//   both ways        { t: 'hb' }               "still here", every second
//                    { t: 'cmd', cmd, to, by } an admin's command (main.js): the host
//                                              passes on one for a guest, stamping `by`
//                                              with who sent it; whoever it's for checks
//                                              with the server that `by` is an admin
//   both ways        { t: 'shot', a: [nock, vel] }  an arrow loosed, for show (the
//                                              host passes a guest's on to the rest)
//   joiner -> host   { t: 'act', a }           I hit an NPC / woke an ancient lord
//                                              (Guest.sendAct)
//   joiner -> host   { t: 'wc', c }            something I changed in the world; the
//                                              host stamps tent changes with my username
//
// Staying connected: both sides send 'hb' every second from a timer (it
// keeps going while the game itself is paused), and each side counts the
// other as gone after SILENT seconds of hearing nothing at all. Without
// this a connection that died quietly (a phone losing signal, a frozen
// background tab) looked open forever, and the players just vanished from
// each other with nothing saying so.
//
// Getting through: a STUN server lets each browser learn its own address on
// the internet, for a direct connection. Many mobile networks don't allow
// those, so the server also hands out TURN relays (GET /turn, see
// server/worker.js) when it has them: the connection then goes through
// Cloudflare's relay instead. No game data touches our own server either way.

import { API, account } from './account.js';

const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const ASK_WAIT = 12;      // seconds a joiner waits for the host to answer at all
const CONNECT_WAIT = 25;  // seconds from the host answering to being in
const SILENT = 10;        // seconds of silence before the other side counts as gone
const BEAT = 1000;        // ms between 'hb's

// The servers WebRTC may use (STUN, and TURN relays if the server has
// them), asked for once and kept for a few hours.
let ice = null, iceAt = 0;
export function iceServers() {
  if (!ice || performance.now() - iceAt > 4 * 3600 * 1000) {
    iceAt = performance.now();
    const ask = fetch(`${API}/turn`, { headers: { Authorization: `Bearer ${account.token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (Array.isArray(d?.iceServers) ? d.iceServers : STUN))
      .catch(() => STUN);
    // Never hold up a connection on this for more than a few seconds.
    ice = Promise.race([ask, new Promise((r) => setTimeout(() => r(STUN), 4000))]);
    ice.then((list) => { if (list === STUN) iceAt = -Infinity; }); // ask again next time
  }
  return ice;
}

function send(ch, msg) {
  if (ch && ch.readyState === 'open') ch.send(JSON.stringify(msg));
}

// Candidates can arrive before the description they belong to: hold them.
function addIce(pc, queue, c) {
  if (pc.remoteDescription) pc.addIceCandidate(c).catch(() => {});
  else queue.push(c);
}
function flushIce(pc, queue) {
  for (const c of queue.splice(0)) pc.addIceCandidate(c).catch(() => {});
}

// --- Host --------------------------------------------------------------------

// Each joiner is a guest: { id (username), name (character), pc, ch,
// state: 'connecting' | 'in' | 'gone', pose }.
export class Host {
  // on.member(username) -> Promise<bool>  are they in this world? (asks the server)
  // on.change()                           someone joined or left
  constructor(lobby, world, name, look, on) {
    this.lobby = lobby;
    this.world = world;    // the world's id
    this.name = name;      // the host's character
    this.look = look;      // the host's own appearance, for the guests
    this.on = on;
    this.guests = [];
    this.nextNum = 0;      // guests get 1, 2, 3... (stable, for their puppets)
    this.listener = (m) => this.direct(m);
    lobby.onDirect(this.listener);
    this.beat = setInterval(() => this.check(), BEAT);
  }

  // Every second: "still here" to everyone in; let go of anyone we haven't
  // heard from, or who never finished connecting.
  check() {
    const now = performance.now();
    for (const g of [...this.guests]) {
      if (g.state === 'in') {
        send(g.ch, { t: 'hb' });
        if (now - g.heard > SILENT * 1000) this.drop(g);
      } else if (g.state === 'connecting' && now - g.since > CONNECT_WAIT * 1000) {
        this.drop(g);
      }
    }
  }

  get players() { return this.guests.filter((g) => g.state === 'in'); }
  guest(id) { return this.guests.find((g) => g.id === id && g.state !== 'gone'); }

  update() { /* nothing on a timer for now */ }

  async direct(m) {
    if (m.t === 'ask') {
      if (m.world !== this.world) return this.lobby.send(m.from, { t: 'no', why: 'THEY ARE NOT IN THIS WORLD ANY MORE' });
      const old = this.guest(m.from);
      if (old) this.drop(old); // back again (a dropped connection): start over
      if (!await this.on.member(m.from)) return this.lobby.send(m.from, { t: 'no', why: 'YOU ARE NOT IN THIS WORLD' });
      if (this.closed) return this.lobby.send(m.from, { t: 'no', why: 'THE HOST LEFT', left: true });
      const g = { id: m.from, name: String(m.char ?? '?').slice(0, 12).toUpperCase(), state: 'connecting', pose: null, ice: [], num: ++this.nextNum, look: m.look ?? null, since: performance.now(), heard: performance.now() };
      this.guests.push(g);
      this.accept(g);
      return;
    }
    const g = this.guest(m.from);
    if (!g || !g.pc) return;
    if (m.t === 'answer') g.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).then(() => flushIce(g.pc, g.ice)).catch(() => this.drop(g));
    else if (m.t === 'ice') addIce(g.pc, g.ice, m.c);
    else if (m.t === 'leave') this.drop(g);
  }

  // Let them in: set up the direct connection.
  async accept(g) {
    const servers = await iceServers();
    if (g.state === 'gone' || this.closed) return;
    const pc = g.pc = new RTCPeerConnection({ iceServers: servers });
    g.ch = pc.createDataChannel('w3dg');
    g.ch.onopen = () => {
      if (g.state !== 'connecting') return;
      g.state = 'in';
      g.heard = performance.now();
      send(g.ch, { t: 'welcome' });
      this.on.change();
    };
    g.ch.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      g.heard = performance.now();
      if (m.t === 'me' && g.state === 'in') g.pose = m.s;
      else if (m.t === 'wc' && g.state === 'in') this.on.worldChange?.(m.c, g.id);
      else if (m.t === 'cmd' && g.state === 'in') this.on.command?.({ ...m, by: g.id });
      else if (m.t === 'act' && g.state === 'in') this.on.act?.(m.a, g);
      else if (m.t === 'shot' && g.state === 'in') { this.on.shot?.(m.a); this.shot(m.a, g.num); }
    };
    g.ch.onclose = () => this.drop(g);
    pc.onicecandidate = (e) => { if (e.candidate) this.lobby.send(g.id, { t: 'ice', c: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.drop(g);
    };
    try {
      await pc.setLocalDescription(await pc.createOffer());
      this.lobby.send(g.id, { t: 'offer', sdp: pc.localDescription.sdp });
    } catch {
      this.drop(g);
    }
  }

  drop(g) {
    if (!this.guests.includes(g)) return;
    const was = g.state;
    g.state = 'gone';
    this.guests = this.guests.filter((x) => x !== g);
    try { g.ch?.close(); } catch { /* already */ }
    try { g.pc?.close(); } catch { /* already */ }
    if (was !== 'gone') this.on.change();
  }

  // Send each joined guest everyone else: the host, the other guests, NPCs,
  // and whether the whole world is paused.
  // `env` is the sky (time of day and weather, see sky.js).
  broadcast(hostPose, npcs, wp, env, extra = null) {
    const all = [{ id: 0, name: this.name, u: this.lobby.id, s: hostPose, k: this.look }, ...this.players.map((g) => ({ id: g.num, name: g.name, u: g.id, s: g.pose, k: g.look }))];
    for (const g of this.players) {
      // `npcs` may be a function of the guest (only those near them).
      send(g.ch, { t: 'world', players: all.filter((p) => p.id !== g.num && p.s), npcs: typeof npcs === 'function' ? npcs(g) : npcs, wp: !!wp, env, ...extra });
    }
  }

  // What players changed in the world (changes.js), to every guest (and
  // to one who just came in).
  sendChanges(c, only = null) {
    for (const g of this.players) if (!only || g === only) send(g.ch, { t: 'wc', c });
  }

  // Is every guest in their pause menu?
  get allPaused() { return this.players.every((g) => g.pose?.pz); }

  // Is every guest asleep?
  get allAsleep() { return this.players.every((g) => g.pose?.sl); }

  // Pass an admin's command on to the guest with username `to`. False if
  // they aren't here.
  command(to, m) {
    const g = this.players.find((x) => x.id === to);
    if (g) send(g.ch, { t: 'cmd', cmd: m.cmd, to, by: m.by });
    return !!g;
  }

  // Guest number `num` was hit by something in our world: tell them.
  hit(num, h) {
    const g = this.players.find((x) => x.num === num);
    if (g) send(g.ch, { t: 'hit', amount: h.amount, dx: h.dx, dz: h.dz, kind: h.kind });
  }

  // An arrow loosed in the world (by us, an NPC, or guest `except`), so
  // everyone sees it fly: [nock, velocity].
  shot(a, except = -1) {
    for (const g of this.players) if (g.num !== except) send(g.ch, { t: 'shot', a });
  }

  // Hand guest number `num` what they got off something they killed in
  // our world (main.js).
  gift(num, l) {
    const g = this.players.find((x) => x.num === num);
    if (g) send(g.ch, { t: 'gift', l });
  }

  // Leaving: tell everyone, so one of them takes over.
  closeAll() {
    this.closed = true;
    clearInterval(this.beat);
    this.lobby.offDirect(this.listener);
    for (const g of [...this.guests]) { send(g.ch, { t: 'kick', ended: true }); this.drop(g); }
  }
}

// --- Joining (a guest in a world someone else is running) -------------------

export class Guest {
  // on.welcome()             in
  // on.connecting()          the host answered: making the connection
  // on.end(why, how)         not let in / removed / lost the connection. how:
  //                            'left'      the host went, or the connection to them
  //                                        did: go back in (someone else may run it now)
  //                            'silent'    the host never answered: go back in, and
  //                                        tell the server they look gone
  //                            'connect'   couldn't make the connection
  //                            'refused'   not let in
  // on.world(m)              a world update
  // on.hit(h)                something in the world hit us
  constructor(lobby, world, char, look, on) {
    this.lobby = lobby;
    this.world = world;
    this.char = char;
    this.look = look;
    this.on = on;
    this.state = 'idle';  // 'asking' -> 'connecting' -> 'in' -> 'over'
    this.ice = [];
    this.listener = (m) => this.direct(m);
    lobby.onDirect(this.listener);
  }

  ask(host) {
    this.hostId = host;
    this.state = 'asking';
    iceServers(); // start fetching these now, for when the offer comes
    this.lobby.send(host, { t: 'ask', world: this.world, char: this.char, look: this.look });
    this.since = performance.now();
    this.beat = setInterval(() => this.check(), BEAT);
  }

  // Every second: "still here" to the host, and give up on any step that's
  // taking too long, so going in never just hangs.
  check() {
    const t = (performance.now() - this.since) / 1000;
    if (this.state === 'asking' && t > ASK_WAIT) this.end(`NO ANSWER FROM ${this.hostId}`, 'silent');
    else if (this.state === 'connecting' && t > CONNECT_WAIT) this.end(`COULDN'T CONNECT TO ${this.hostId} (THEIR NETWORK OR YOURS MAY BLOCK IT)`, 'connect');
    else if (this.state === 'in') {
      send(this.ch, { t: 'hb' });
      if (t > SILENT) this.end(`LOST THE CONNECTION TO ${this.hostId}`, 'left');
    }
  }

  async direct(m) {
    if (m.from !== this.hostId || this.state === 'over' || this.state === 'idle') return;
    if (m.t === 'no') return this.end(m.why || "COULDN'T JOIN", m.left ? 'left' : 'refused');
    if (m.t === 'ice') { if (this.pc) addIce(this.pc, this.ice, m.c); else this.ice.push(m.c); return; }
    if (m.t !== 'offer' || this.pc || this.state !== 'asking') return;
    this.state = 'connecting';
    this.since = performance.now();
    this.on.connecting?.();
    const servers = await iceServers();
    if (this.state !== 'connecting') return; // gave up meanwhile
    const pc = this.pc = new RTCPeerConnection({ iceServers: servers });
    pc.ondatachannel = (e) => {
      this.ch = e.channel;
      this.ch.onmessage = (ev) => this.message(ev.data);
      this.ch.onclose = () => this.end(`LOST THE CONNECTION TO ${this.hostId}`, 'left');
    };
    pc.onicecandidate = (e) => { if (e.candidate) this.lobby.send(this.hostId, { t: 'ice', c: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== 'failed') return;
      if (this.state === 'in') this.end(`LOST THE CONNECTION TO ${this.hostId}`, 'left');
      else this.end(`COULDN'T CONNECT TO ${this.hostId} (THEIR NETWORK OR YOURS MAY BLOCK IT)`, 'connect');
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      flushIce(pc, this.ice);
      await pc.setLocalDescription(await pc.createAnswer());
      this.lobby.send(this.hostId, { t: 'answer', sdp: pc.localDescription.sdp });
    } catch {
      this.end(`COULDN'T CONNECT TO ${this.hostId}`, 'connect');
    }
  }

  message(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    this.since = performance.now(); // heard from them (see check)
    if (m.t === 'welcome' && this.state === 'connecting') { this.state = 'in'; this.on.welcome(); }
    else if (m.t === 'kick') this.end('THE HOST LEFT', 'left');
    else if (m.t === 'world' && this.state === 'in') this.on.world(m);
    else if (m.t === 'hit' && this.state === 'in') this.on.hit(m);
    else if (m.t === 'wc' && this.state === 'in') this.on.changes?.(m.c);
    else if (m.t === 'cmd' && this.state === 'in') this.on.command?.(m);
    else if (m.t === 'gift' && this.state === 'in') this.on.gift?.(m.l);
    else if (m.t === 'shot' && this.state === 'in') this.on.shot?.(m.a);
  }

  // An admin's command for someone else in the world (the host passes it on).
  sendCommand(cmd, to) {
    if (this.state === 'in') send(this.ch, { t: 'cmd', cmd, to });
  }

  // Something we changed in the host's world (changes.js apply()).
  // Something we did to the host's world: { k: 'hit', i: npc id, amount,
  // dx, dz, kind } (we hit one of its NPCs), { k: 'summon', i } (woke an
  // ancient lord, ancients.js).
  sendAct(a) {
    if (this.state === 'in') send(this.ch, { t: 'act', a });
  }

  // An arrow we loosed (the host shows it and passes it on).
  sendShot(a) {
    if (this.state === 'in') send(this.ch, { t: 'shot', a });
  }

  sendChange(c) {
    if (this.state === 'in') send(this.ch, { t: 'wc', c });
  }

  sendPose(s) {
    if (this.state === 'in') send(this.ch, { t: 'me', s });
  }

  end(why, how) {
    if (this.state === 'over') return;
    this.close();
    this.on.end(why, how);
  }

  // Leave quietly (cancel, or leaving the game ourselves).
  leave() {
    if (this.state === 'over') return;
    if (this.hostId) this.lobby.send(this.hostId, { t: 'leave' });
    this.close();
  }

  close() {
    this.state = 'over';
    this.lobby.offDirect(this.listener);
    clearInterval(this.beat);
    try { this.ch?.close(); } catch { /* already */ }
    try { this.pc?.close(); } catch { /* already */ }
  }
}
