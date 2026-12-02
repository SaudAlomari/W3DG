// Playing together. Players find each other through the lobby (lobby.js),
// then the game runs over a direct connection between the browsers
// (WebRTC data channels; the lobby carries the few messages needed to set
// that up).
//
// Hosting (the one whose world it is), from the pause menu's MULTIPLAYER:
//   GO PUBLIC        the game is announced to everyone looking for one.
//                    Someone asking to join gets ACCEPT / DECLINE.
//   INVITE           "hyst15/SAUD" invites character SAUD of player hyst15.
//                    The invite shows on that character's JOIN OTHER GAME
//                    page; picking it gets them straight in (the invite was
//                    the host's yes).
//   PLAYERS          who's in, with KICK.
//
// Lobby messages (all carry `from`, the sender's player id):
//   host -> everyone  { t: 'game', name, players }   a public game, every few s
//   host -> player    { t: 'invite', name, char }    an invite, every few s
//   player -> host    { t: 'ask', char, via, look }  let me in (via 'public' | 'invite');
//                                                    look: their appearance (appearance.js)
//   host -> player    { t: 'no' }                    declined
//   both ways         { t: 'offer' | 'answer', sdp } { t: 'ice', c }  connection set-up
//
// Game messages, once connected:
//   joiner -> host   { t: 'me', s }            my pose, ~15 times a second
//   host -> joiner   { t: 'welcome' }          you're in
//                    { t: 'kick', ended }      removed by the host / host left
//                    { t: 'world', players, npcs }  everyone else's pose; each
//                                                   player is { id, name, s (pose), k (look) }
//
// A public STUN server is used so each browser can learn its own address
// on the internet; no game data goes through it. Some strict networks
// (offices, some mobile carriers) block direct connections altogether.

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const ANNOUNCE = 3;      // seconds between public announcements / invite repeats
const FRESH = 10;        // a listing not heard of for this long is gone
const INVITE_LIFE = 180; // seconds an invite stays out
const ASK_WAIT = 45;     // seconds a joiner waits for an answer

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

// "hyst15/saud" -> { id: 'hyst15', char: 'SAUD' }, or null.
export function parseInvite(str) {
  const m = /^\s*([a-z0-9]+)\s*\/\s*(.+?)\s*$/i.exec(str ?? '');
  return m ? { id: m[1].toLowerCase(), char: m[2].toUpperCase() } : null;
}

// --- Host --------------------------------------------------------------------

// Each joiner is a guest: { id (player id), name (character), pc, ch,
// state: 'asking' | 'connecting' | 'in' | 'gone', pose }.
export class Host {
  // on.request(guest)  someone is asking to join a public game
  // on.change()        someone joined or left
  constructor(lobby, name, look, on) {
    this.lobby = lobby;
    this.name = name;
    this.look = look;      // the host's own appearance, for the guests
    this.on = on;
    this.public = false;
    this.invites = [];     // { id, char, age }
    this.guests = [];
    this.timer = 0;
    this.nextNum = 0;      // guests get 1, 2, 3... (stable, for their puppets)
    lobby.onDirect((m) => this.direct(m));
  }

  get players() { return this.guests.filter((g) => g.state === 'in'); }
  guest(id) { return this.guests.find((g) => g.id === id && g.state !== 'gone'); }

  setPublic(on) {
    this.public = on;
    this.timer = ANNOUNCE; // announce straight away
  }

  invite(id, char) {
    this.invites = this.invites.filter((v) => !(v.id === id && v.char === char));
    this.invites.push({ id, char, age: 0 });
    this.lobby.send(id, { t: 'invite', name: this.name, char });
  }

  update(dt) {
    for (const v of this.invites) v.age += dt;
    this.invites = this.invites.filter((v) => v.age < INVITE_LIFE);
    if ((this.timer += dt) < ANNOUNCE) return;
    this.timer = 0;
    if (this.public) this.lobby.shout({ t: 'game', name: this.name, players: this.players.length });
    for (const v of this.invites) this.lobby.send(v.id, { t: 'invite', name: this.name, char: v.char });
  }

  direct(m) {
    if (m.t === 'ask') {
      if (this.guest(m.from)) return; // already asking / in
      const g = { id: m.from, name: String(m.char ?? '?').slice(0, 12).toUpperCase(), state: 'asking', pose: null, ice: [], num: ++this.nextNum, look: m.look ?? null };
      const inv = this.invites.find((v) => v.id === g.id && v.char === g.name);
      if (m.via === 'invite' && inv) {
        this.invites = this.invites.filter((v) => v !== inv);
        this.guests.push(g);
        this.accept(g);
      } else if (this.public) {
        this.guests.push(g);
        this.on.request(g);
      } else {
        this.lobby.send(g.id, { t: 'no', why: m.via === 'invite' ? 'THE INVITE RAN OUT' : 'THE GAME IS NO LONGER PUBLIC' });
      }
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
    if (g.state !== 'asking') return;
    g.state = 'connecting';
    const pc = g.pc = new RTCPeerConnection({ iceServers: ICE });
    g.ch = pc.createDataChannel('w3dg');
    g.ch.onopen = () => {
      if (g.state !== 'connecting') return;
      g.state = 'in';
      send(g.ch, { t: 'welcome' });
      this.on.change();
    };
    g.ch.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'me' && g.state === 'in') g.pose = m.s;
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

  decline(g) {
    this.lobby.send(g.id, { t: 'no', why: 'THE HOST SAID NO' });
    this.drop(g);
  }

  kick(g) {
    send(g.ch, { t: 'kick' });
    this.lobby.send(g.id, { t: 'no', why: 'THE HOST REMOVED YOU FROM THE GAME' });
    setTimeout(() => this.drop(g), 300);
    g.state = 'gone';
    this.on.change();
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

  // Send each joined guest everyone else: the host, the other guests, NPCs.
  broadcast(hostPose, npcs) {
    const all = [{ id: 0, name: this.name, s: hostPose, k: this.look }, ...this.players.map((g) => ({ id: g.num, name: g.name, s: g.pose, k: g.look }))];
    for (const g of this.players) {
      send(g.ch, { t: 'world', players: all.filter((p) => p.id !== g.num && p.s), npcs });
    }
  }

  closeAll() {
    this.public = false;
    for (const g of [...this.guests]) { send(g.ch, { t: 'kick', ended: true }); this.drop(g); }
  }
}

// --- Looking for games (on the JOIN OTHER GAME page) ------------------------

export class Seeker {
  constructor(lobby) {
    this.games = new Map();   // host id -> { id, name, players, seen }
    this.invites = new Map(); // host id + char -> { id, name, char, seen }
    lobby.onPublic((m) => {
      if (m.t === 'game') this.games.set(m.from, { id: m.from, name: String(m.name ?? '?'), players: m.players | 0, seen: performance.now() });
    });
    lobby.onDirect((m) => {
      if (m.t === 'invite') this.invites.set(`${m.from}/${m.char}`, { id: m.from, name: String(m.name ?? '?'), char: String(m.char ?? '').toUpperCase(), seen: performance.now() });
    });
  }

  // What character `char` can join: its invites first, then public games.
  list(char) {
    const now = performance.now(), fresh = (e) => now - e.seen < FRESH * 1000;
    const invites = [...this.invites.values()].filter((v) => fresh(v) && v.char === char).map((v) => ({ ...v, via: 'invite' }));
    const games = [...this.games.values()].filter((g) => fresh(g) && !invites.some((v) => v.id === g.id)).map((g) => ({ ...g, via: 'public' }));
    return [...invites, ...games];
  }

  // How many invites any of this browser's characters have.
  inviteCount() {
    const now = performance.now();
    return [...this.invites.values()].filter((v) => now - v.seen < FRESH * 1000).length;
  }
}

// --- Joining (a guest in someone else's game) --------------------------------

export class Guest {
  // on.welcome()  in
  // on.end(why)   declined / kicked / lost the connection
  // on.world(m)   a world update
  constructor(lobby, char, look, on) {
    this.lobby = lobby;
    this.char = char;
    this.look = look;
    this.on = on;
    this.state = 'idle';  // 'asking' -> 'connecting' -> 'in' -> 'over'
    this.ice = [];
    lobby.onDirect((m) => this.direct(m));
  }

  ask(entry) {
    this.hostId = entry.id;
    this.state = 'asking';
    this.lobby.send(entry.id, { t: 'ask', char: this.char, via: entry.via, look: this.look });
    this.timeout = setTimeout(() => { if (this.state === 'asking') this.end('NO ANSWER FROM THE HOST'); }, ASK_WAIT * 1000);
  }

  async direct(m) {
    if (m.from !== this.hostId || this.state === 'over' || this.state === 'idle') return;
    if (m.t === 'no') return this.end(m.why || 'THE HOST SAID NO');
    if (m.t === 'ice') { if (this.pc) addIce(this.pc, this.ice, m.c); else this.ice.push(m.c); return; }
    if (m.t !== 'offer' || this.pc) return;
    clearTimeout(this.timeout);
    this.state = 'connecting';
    const pc = this.pc = new RTCPeerConnection({ iceServers: ICE });
    pc.ondatachannel = (e) => {
      this.ch = e.channel;
      this.ch.onmessage = (ev) => this.message(ev.data);
      this.ch.onclose = () => this.end('THE CONNECTION TO THE HOST CLOSED');
    };
    pc.onicecandidate = (e) => { if (e.candidate) this.lobby.send(this.hostId, { t: 'ice', c: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') this.end("COULDN'T CONNECT TO THE HOST");
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      flushIce(pc, this.ice);
      await pc.setLocalDescription(await pc.createAnswer());
      this.lobby.send(this.hostId, { t: 'answer', sdp: pc.localDescription.sdp });
    } catch {
      this.end("COULDN'T CONNECT TO THE HOST");
    }
  }

  message(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === 'welcome' && this.state === 'connecting') { this.state = 'in'; this.on.welcome(); }
    else if (m.t === 'kick') this.end(m.ended ? 'THE HOST ENDED THE GAME' : 'THE HOST REMOVED YOU FROM THE GAME');
    else if (m.t === 'world' && this.state === 'in') this.on.world(m);
  }

  sendPose(s) {
    if (this.state === 'in') send(this.ch, { t: 'me', s });
  }

  end(why) {
    if (this.state === 'over') return;
    this.close();
    this.on.end(why);
  }

  // Leave quietly (cancel, or leaving the game ourselves).
  leave() {
    if (this.state === 'over') return;
    if (this.hostId) this.lobby.send(this.hostId, { t: 'leave' });
    this.close();
  }

  close() {
    this.state = 'over';
    clearTimeout(this.timeout);
    try { this.ch?.close(); } catch { /* already */ }
    try { this.pc?.close(); } catch { /* already */ }
  }
}
