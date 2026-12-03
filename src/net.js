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
//                                                   player is { id, name, s (pose), k (look) };
//                                                   wp: everyone is paused, so the world is
//                    { t: 'hit', amount, dx, dz, kind }  something in the world hit you
//
// A public STUN server is used so each browser can learn its own address
// on the internet; no game data goes through it. Some strict networks
// (offices, some mobile carriers) block direct connections altogether.

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const ASK_WAIT = 20;     // seconds a joiner waits for the host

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
      const g = { id: m.from, name: String(m.char ?? '?').slice(0, 12).toUpperCase(), state: 'connecting', pose: null, ice: [], num: ++this.nextNum, look: m.look ?? null };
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
  broadcast(hostPose, npcs, wp, env) {
    const all = [{ id: 0, name: this.name, s: hostPose, k: this.look }, ...this.players.map((g) => ({ id: g.num, name: g.name, s: g.pose, k: g.look }))];
    for (const g of this.players) {
      send(g.ch, { t: 'world', players: all.filter((p) => p.id !== g.num && p.s), npcs, wp: !!wp, env });
    }
  }

  // Is every guest in their pause menu?
  get allPaused() { return this.players.every((g) => g.pose?.pz); }

  // Guest number `num` was hit by something in our world: tell them.
  hit(num, h) {
    const g = this.players.find((x) => x.num === num);
    if (g) send(g.ch, { t: 'hit', amount: h.amount, dx: h.dx, dz: h.dz, kind: h.kind });
  }

  // Leaving: tell everyone, so one of them takes over.
  closeAll() {
    this.closed = true;
    this.lobby.offDirect(this.listener);
    for (const g of [...this.guests]) { send(g.ch, { t: 'kick', ended: true }); this.drop(g); }
  }
}

// --- Joining (a guest in a world someone else is running) -------------------

export class Guest {
  // on.welcome()             in
  // on.end(why, hostLeft)    not let in / removed / lost the connection;
  //                          hostLeft: the host went (or the connection to
  //                          them did), so go back in: someone else may run it now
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
    this.lobby.send(host, { t: 'ask', world: this.world, char: this.char, look: this.look });
    this.timeout = setTimeout(() => { if (this.state === 'asking') this.end('NO ANSWER FROM WHOEVER IS RUNNING THE WORLD', true); }, ASK_WAIT * 1000);
  }

  async direct(m) {
    if (m.from !== this.hostId || this.state === 'over' || this.state === 'idle') return;
    if (m.t === 'no') return this.end(m.why || "COULDN'T JOIN", !!m.left);
    if (m.t === 'ice') { if (this.pc) addIce(this.pc, this.ice, m.c); else this.ice.push(m.c); return; }
    if (m.t !== 'offer' || this.pc) return;
    clearTimeout(this.timeout);
    this.state = 'connecting';
    const pc = this.pc = new RTCPeerConnection({ iceServers: ICE });
    pc.ondatachannel = (e) => {
      this.ch = e.channel;
      this.ch.onmessage = (ev) => this.message(ev.data);
      this.ch.onclose = () => this.end('LOST THE CONNECTION', true);
    };
    pc.onicecandidate = (e) => { if (e.candidate) this.lobby.send(this.hostId, { t: 'ice', c: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') this.end(`COULDN'T CONNECT TO ${this.hostId} (A STRICT NETWORK?)`, false);
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      flushIce(pc, this.ice);
      await pc.setLocalDescription(await pc.createAnswer());
      this.lobby.send(this.hostId, { t: 'answer', sdp: pc.localDescription.sdp });
    } catch {
      this.end(`COULDN'T CONNECT TO ${this.hostId}`, false);
    }
  }

  message(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === 'welcome' && this.state === 'connecting') { this.state = 'in'; this.on.welcome(); }
    else if (m.t === 'kick') this.end('THE HOST LEFT', true);
    else if (m.t === 'world' && this.state === 'in') this.on.world(m);
    else if (m.t === 'hit' && this.state === 'in') this.on.hit(m);
  }

  sendPose(s) {
    if (this.state === 'in') send(this.ch, { t: 'me', s });
  }

  end(why, hostLeft) {
    if (this.state === 'over') return;
    this.close();
    this.on.end(why, hostLeft);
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
    clearTimeout(this.timeout);
    try { this.ch?.close(); } catch { /* already */ }
    try { this.pc?.close(); } catch { /* already */ }
  }
}
