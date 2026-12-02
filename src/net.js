// Playing together, with no server of our own: the browsers talk straight
// to each other over WebRTC. To get connected they have to swap connection
// details once, and since there's nothing in the middle to carry them, the
// players carry them: as codes copied and pasted through any chat app.
//
//   1. The host (the one whose world it is) presses INVITE A PLAYER and
//      sends the code it shows (the "offer").
//   2. The joiner pastes it on the JOIN OTHER GAME page and sends back the
//      reply code that appears (the "answer").
//   3. The host pastes the reply. The browsers connect, the joiner says
//      who they are, and the host gets ACCEPT / DECLINE. The host can KICK
//      anyone later.
//
// A code is the browser's connection description, squeezed (deflate) and
// written as base64, with a W3DG prefix so a wrong paste is caught.
//
// The one outside thing used is a public STUN server: each browser asks it
// "what's my address on the internet?" so the other one can reach it.
// No game data goes through it. Without it only players on the same
// network could connect. Some strict networks (some offices, some mobile
// carriers) block direct connections altogether; those would need a relay
// server, which we don't have.
//
// Once connected, messages are small JSON objects:
//   joiner -> host   { t: 'hello', name }      who's asking to join
//                    { t: 'me', s }            my pose, ~15 times a second
//   host -> joiner   { t: 'welcome' }          accepted, come in
//                    { t: 'no' }               declined
//                    { t: 'kick' }             removed by the host
//                    { t: 'world', players, npcs }  everyone else's pose,
//                                              ~15 times a second

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const PREFIX = 'W3DG';

// --- Codes -------------------------------------------------------------------

async function squeeze(str) {
  const bytes = new TextEncoder().encode(str);
  if (typeof CompressionStream === 'undefined') return 'P' + toBase64(bytes);
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  return 'Z' + toBase64(new Uint8Array(out));
}

async function unsqueeze(str) {
  const bytes = fromBase64(str.slice(1));
  if (str[0] === 'P') return new TextDecoder().decode(bytes);
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  return new TextDecoder().decode(out);
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromBase64(str) {
  const s = atob(str);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

// kind: 'H' (host's invite) or 'R' (joiner's reply).
async function makeCode(kind, desc) {
  return `${PREFIX}${kind}${await squeeze(desc.sdp)}`;
}

// Returns the SDP, or throws an Error whose message is shown to the player.
async function readCode(code, kind) {
  code = (code ?? '').replace(/\s+/g, '');
  if (!code.startsWith(PREFIX)) throw new Error("THAT DOESN'T LOOK LIKE A W3DG CODE");
  if (code[PREFIX.length] !== kind) {
    throw new Error(kind === 'H' ? "THAT'S A REPLY CODE: PASTE THE HOST'S INVITE" : "THAT'S AN INVITE CODE: PASTE THEIR REPLY");
  }
  try {
    return await unsqueeze(code.slice(PREFIX.length + 1));
  } catch {
    throw new Error('THE CODE IS INCOMPLETE: COPY IT AGAIN');
  }
}

// Wait until the browser has found all its addresses (so they're all in
// the code), or a few seconds, whichever comes first.
function gathered(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 4000);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
  });
}

// Copy text to the clipboard (with an old-fashioned fallback).
export async function copyText(str) {
  try {
    await navigator.clipboard.writeText(str);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* no luck */ }
    ta.remove();
    return ok;
  }
}

function send(ch, msg) {
  if (ch && ch.readyState === 'open') ch.send(JSON.stringify(msg));
}

// --- Host --------------------------------------------------------------------

let nextId = 1;

// Each joiner is a "guest": { id, name, pc, ch, state, pose, since }.
// state: 'invited' (code made) -> 'connecting' (reply pasted) -> 'asking'
// (said hello, waiting for ACCEPT) -> 'in' -> 'gone'.
export class Host {
  // on.request(guest)  someone is asking to join
  // on.change()        the guest list changed (joined, left)
  constructor(on) {
    this.on = on;
    this.guests = [];
    this.invite = null; // the guest whose invite code is out, awaiting a reply
  }

  get players() { return this.guests.filter((g) => g.state === 'in'); }

  // Make a fresh invite code. Throws if this browser can't do WebRTC.
  async makeInvite() {
    if (this.invite && this.invite.state === 'invited') this.drop(this.invite);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const guest = { id: nextId++, name: '?', pc, ch: pc.createDataChannel('w3dg'), state: 'invited', pose: null, since: 0 };
    this.invite = guest;
    this.guests.push(guest);
    guest.ch.onmessage = (e) => this.message(guest, e.data);
    guest.ch.onclose = () => this.drop(guest);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.drop(guest);
    };
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    guest.code = await makeCode('H', pc.localDescription);
    return guest.code;
  }

  // The joiner's reply code was pasted. Throws an Error to show if it's
  // not right.
  async takeReply(code) {
    const guest = this.invite;
    if (!guest || guest.state !== 'invited') throw new Error('MAKE AN INVITE CODE FIRST');
    const sdp = await readCode(code, 'R');
    await guest.pc.setRemoteDescription({ type: 'answer', sdp });
    guest.state = 'connecting';
    this.invite = null;
  }

  message(guest, data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === 'hello' && guest.state === 'connecting') {
      guest.name = String(m.name ?? '?').slice(0, 12).toUpperCase();
      guest.state = 'asking';
      this.on.request(guest);
    } else if (m.t === 'me' && guest.state === 'in') {
      guest.pose = m.s;
      guest.since = 0;
    }
  }

  accept(guest) {
    if (guest.state !== 'asking') return;
    guest.state = 'in';
    send(guest.ch, { t: 'welcome' });
    this.on.change();
  }

  decline(guest) {
    send(guest.ch, { t: 'no' });
    setTimeout(() => this.drop(guest), 300);
  }

  kick(guest) {
    send(guest.ch, { t: 'kick' });
    guest.state = 'gone';
    this.on.change();
    setTimeout(() => this.drop(guest), 300);
  }

  drop(guest) {
    if (!this.guests.includes(guest)) return;
    const was = guest.state;
    guest.state = 'gone';
    this.guests = this.guests.filter((g) => g !== guest);
    if (this.invite === guest) this.invite = null;
    try { guest.ch.close(); } catch { /* already */ }
    try { guest.pc.close(); } catch { /* already */ }
    if (was === 'in' || was === 'asking') this.on.change(guest);
  }

  // Send each joined guest everyone else: the host, the other guests, NPCs.
  broadcast(hostPlayer, npcs) {
    const all = [{ id: 0, name: hostPlayer.name, s: hostPlayer.pose }, ...this.players.map((g) => ({ id: g.id, name: g.name, s: g.pose }))];
    for (const g of this.players) {
      send(g.ch, { t: 'world', players: all.filter((p) => p.id !== g.id && p.s), npcs });
    }
  }

  closeAll() {
    for (const g of [...this.guests]) { send(g.ch, { t: 'kick', ended: true }); this.drop(g); }
  }
}

// --- Guest (joining someone else's game) -------------------------------------

export class Guest {
  // on.welcome()  the host accepted
  // on.end(why)   declined / kicked / lost the connection
  // on.world(m)   a world update
  constructor(name, on) {
    this.name = name;
    this.on = on;
    this.state = 'idle'; // 'replying' -> 'waiting' -> 'in' -> 'over'
  }

  // The host's invite was pasted: make the reply code. Throws an Error to
  // show if the code isn't right.
  async answer(code) {
    const sdp = await readCode(code, 'H');
    const pc = this.pc = new RTCPeerConnection({ iceServers: ICE });
    pc.ondatachannel = (e) => {
      this.ch = e.channel;
      this.ch.onopen = () => send(this.ch, { t: 'hello', name: this.name });
      this.ch.onmessage = (ev) => this.message(ev.data);
      this.ch.onclose = () => this.end('THE CONNECTION TO THE HOST CLOSED');
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') this.end("COULDN'T CONNECT TO THE HOST");
    };
    this.state = 'replying';
    await pc.setRemoteDescription({ type: 'offer', sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    this.state = 'waiting';
    return makeCode('R', pc.localDescription);
  }

  message(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === 'welcome' && this.state === 'waiting') { this.state = 'in'; this.on.welcome(); }
    else if (m.t === 'no') this.end('THE HOST SAID NO');
    else if (m.t === 'kick') this.end(m.ended ? 'THE HOST ENDED THE GAME' : 'THE HOST REMOVED YOU FROM THE GAME');
    else if (m.t === 'world' && this.state === 'in') this.on.world(m);
  }

  sendPose(s) {
    if (this.state === 'in') send(this.ch, { t: 'me', s });
  }

  end(why) {
    if (this.state === 'over') return;
    this.state = 'over';
    try { this.ch?.close(); } catch { /* already */ }
    try { this.pc?.close(); } catch { /* already */ }
    this.on.end(why);
  }

  leave() {
    if (this.state === 'over') return;
    this.state = 'over';
    try { this.ch?.close(); } catch { /* already */ }
    try { this.pc?.close(); } catch { /* already */ }
  }
}
