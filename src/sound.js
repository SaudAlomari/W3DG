// Sound effects, all made here in code (WebAudio, no sound files): footsteps,
// swings, hits, bows, fire, falls. Every sound comes from a place in the
// world, so it gets quieter with distance (and a little duller far off) and
// sits left or right of wherever you're looking.
//
// Two ways sounds start:
//   - sfx.at(name, x, y, z, opts): a one-off at a spot (arrows landing,
//     strikes, from combat.js and arrows.js).
//   - sfx.track(list): main.js hands over everyone near you each frame
//     (you, NPCs, monsters, horses, other players and the host's NPCs as
//     puppets) in one plain shape, and the changes from frame to frame make
//     the sounds: a new step in the walk cycle is a footstep, a swing
//     starting is a whoosh, fire is a crackle, a fall is a thud. Because a
//     puppet's pose carries the same numbers, everyone hears everyone else's
//     steps and swings the same way, host or guest.
//
// Kept light: short-lived nodes, a cap on how many play at once, and
// anything too far away to hear isn't made at all. Sound waits for the
// first click or key press (browsers insist). The volume is in SETTINGS.

import { settings } from './settings.js';
import { groundY } from './terrain.js';
import { WEAPONS, MONSTER_WEAPONS } from './weapons.js';

const MAX_VOICES = 44;
const BY_ID = Object.fromEntries([...WEAPONS, ...MONSTER_WEAPONS].map((w) => [w.id, w]));

let ctx = null, master = null, noiseBuf = null, voices = 0;
const listener = { x: 0, y: 0, z: 0, fx: 0, fz: 1 };
const startHooks = [];
// How many of each sound have played (for checking).
export const heard = {};
export const note = (name) => { heard[name] = (heard[name] ?? 0) + 1; };

function start() {
  if (ctx) { if (ctx.state === 'suspended' && !document.hidden) ctx.resume?.(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try { ctx = new AC(); } catch { return; }
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 6;
  master = ctx.createGain();
  master.gain.value = level();
  master.connect(comp).connect(ctx.destination);
  for (const f of startHooks) f(ctx, master);
}
if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, start, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend?.(); else ctx.resume?.();
  });
}

// The volume picked in SETTINGS, 0..1.
export function level() { return Math.max(0, Math.min(100, settings.sound ?? 80)) / 100; }

// Something else wants the sound set up once it can be (ambience.js).
export function onStart(f) { if (ctx) f(ctx, master); else startHooks.push(f); }
export const audio = () => (ctx && ctx.state === 'running' ? ctx : null);

// Where we hear from (the camera) and which way we face.
export function listen(eye, forward) {
  listener.x = eye[0]; listener.y = eye[1]; listener.z = eye[2];
  const l = Math.hypot(forward[0], forward[2]) || 1;
  listener.fx = forward[0] / l; listener.fz = forward[2] / l;
  if (master) master.gain.value = level();
}
export const hearer = () => listener;

// A voice: gain (by distance) -> a little dulling far off -> left/right ->
// the mix. Returns the node to plug the sound into, or null if it's too
// quiet to bother with (or too much is playing already).
export function voice(pos, vol, reach, dur) {
  if (!ctx || ctx.state !== 'running' || voices >= MAX_VOICES) return null;
  let g = vol, pan = 0, d = 0;
  if (pos) {
    const dx = pos[0] - listener.x, dy = (pos[1] ?? listener.y) - listener.y, dz = pos[2] - listener.z;
    d = Math.hypot(dx, dy * 0.5, dz);
    if (d > reach) return null;
    const k = 1 - d / reach;
    g *= k * k / (1 + d * 0.06);
    if (d > 0.5) {
      // Right of the way we face is +pan: the cross product of forward and the direction.
      const h = Math.hypot(dx, dz) || 1;
      pan = (listener.fx * dz - listener.fz * dx) / h * -0.85;
    }
  }
  if (!(g >= 0.003) || !Number.isFinite(pan)) return null;
  const out = ctx.createGain();
  out.gain.value = g;
  const chain = [out];
  let tail = out;
  if (d > 9) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(700, 14000 / (1 + (d - 9) / 6));
    tail = tail.connect(lp);
    chain.push(lp);
  }
  if (ctx.createStereoPanner && pan) {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    tail = tail.connect(p);
    chain.push(p);
  }
  tail.connect(master);
  voices++;
  setTimeout(() => { voices--; for (const n of chain) n.disconnect(); }, (dur + 0.15) * 1000);
  return out;
}

// --- The building blocks -------------------------------------------------

function env(g, t, a, dur, peak) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

// A burst of noise through a filter (whose frequency can slide f -> f2).
export function noise(o, t, dur, { type = 'bandpass', f = 1000, f2 = f, q = 1, a = 0.004, peak = 0.5, rate = 1 } = {}) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.playbackRate.value = rate;
  const fl = ctx.createBiquadFilter();
  fl.type = type; fl.Q.value = q;
  fl.frequency.setValueAtTime(f, t);
  if (f2 !== f) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
  const g = ctx.createGain();
  env(g, t, a, dur, peak);
  s.connect(fl).connect(g).connect(o);
  s.start(t, Math.random() * 0.8, dur + 0.05);
}

// A tone sliding f -> f2 (and on to f3 by the end, if given).
export function tone(o, t, dur, { wave = 'sine', f = 440, f2 = f, f3 = null, a = 0.005, peak = 0.3, filter = null, q = 1, vib = 0, vibRate = 6 } = {}) {
  const s = ctx.createOscillator();
  s.type = wave;
  s.frequency.setValueAtTime(f, t);
  if (f3) { s.frequency.exponentialRampToValueAtTime(f2, t + dur * 0.4); s.frequency.exponentialRampToValueAtTime(f3, t + dur); }
  else if (f2 !== f) s.frequency.exponentialRampToValueAtTime(f2, t + dur);
  if (vib) {
    const lfo = ctx.createOscillator(), lg = ctx.createGain();
    lfo.frequency.value = vibRate; lg.gain.value = vib;
    lfo.connect(lg).connect(s.frequency);
    lfo.start(t); lfo.stop(t + dur + 0.05);
  }
  const g = ctx.createGain();
  env(g, t, a, dur, peak);
  let n = s;
  if (filter) {
    const fl = ctx.createBiquadFilter();
    fl.type = 'bandpass'; fl.frequency.value = filter; fl.Q.value = q;
    n = s.connect(fl);
  }
  n.connect(g).connect(o);
  s.start(t); s.stop(t + dur + 0.05);
}

// Metal ringing: a few out-of-tune partials.
export function ring(o, t, dur, base = 900, peak = 0.25) {
  [1, 2.41, 3.9, 5.43].forEach((m, i) => tone(o, t, dur / (1 + i * 0.6), { f: base * m * (1 + (Math.random() - 0.5) * 0.02), peak: peak / (1 + i * 0.7), a: 0.002 }));
}

// --- Footsteps ------------------------------------------------------------
//
// Ground kinds: grass, leaves (forest floor), gravel (highlands), stone
// (roads in towns, dungeons), dirt (roads, village streets), wood
// (floors, bridges), mud (marsh), water (wading). `p` pitch (big feet go
// lower), `v` loudness.

const FOOT = {
  grass(o, t, p, v) { noise(o, t, 0.11, { f: 2200 * p, q: 0.7, peak: 0.32 * v }); noise(o, t, 0.06, { type: 'lowpass', f: 260 * p, peak: 0.5 * v }); },
  leaves(o, t, p, v) { for (let i = 0; i < 3; i++) noise(o, t + i * 0.018 + Math.random() * 0.01, 0.05, { type: 'highpass', f: 2600 * p, peak: 0.24 * v }); noise(o, t, 0.06, { type: 'lowpass', f: 240 * p, peak: 0.45 * v }); },
  gravel(o, t, p, v) { for (let i = 0; i < 4; i++) noise(o, t + i * 0.014 + Math.random() * 0.01, 0.035, { f: 3200 * p, q: 1.5, peak: 0.28 * v }); noise(o, t, 0.05, { type: 'lowpass', f: 300 * p, peak: 0.45 * v }); },
  stone(o, t, p, v) { noise(o, t, 0.035, { f: 2400 * p, q: 2.5, peak: 0.45 * v }); noise(o, t, 0.06, { type: 'lowpass', f: 380 * p, peak: 0.55 * v }); },
  dirt(o, t, p, v) { noise(o, t, 0.07, { f: 1300 * p, q: 0.9, peak: 0.26 * v }); noise(o, t, 0.07, { type: 'lowpass', f: 320 * p, peak: 0.6 * v }); },
  wood(o, t, p, v) { tone(o, t, 0.09, { wave: 'triangle', f: 190 * p, f2: 130 * p, peak: 0.5 * v }); noise(o, t, 0.04, { f: 1500 * p, q: 1.2, peak: 0.25 * v }); },
  mud(o, t, p, v) { noise(o, t, 0.16, { f: 380 * p, f2: 950 * p, q: 3, peak: 0.55 * v, a: 0.02 }); noise(o, t, 0.06, { type: 'lowpass', f: 220 * p, peak: 0.4 * v }); },
  water(o, t, p, v) { noise(o, t, 0.22, { f: 800 * p, f2: 2600 * p, q: 1.1, peak: 0.45 * v, a: 0.015 }); noise(o, t + 0.05, 0.16, { f: 1800 * p, f2: 3600 * p, q: 1.5, peak: 0.25 * v }); },
};
const HARD = { stone: 1, wood: 1, dirt: 0.7, gravel: 0.8 };

function footstep(pos, ground, kind, size, run) {
  const vol = (0.42 + 0.3 * run) * Math.min(2, size);
  const o = voice(pos, vol, 26 + 8 * size, 0.4);
  if (!o) return;
  const t = ctx.currentTime, p = 1 / Math.sqrt(size);
  note(`step ${kind} ${ground}`);
  if (kind === 'spider') {
    // Many legs: soft ticks.
    for (let i = 0; i < 3; i++) noise(o, t + i * 0.03 + Math.random() * 0.02, 0.025, { f: 3800 * p, q: 3, peak: 0.25 });
    return;
  }
  if (kind === 'wolf') {
    // Pads: soft, with a scrape of claws on hard ground.
    noise(o, t, 0.06, { type: 'lowpass', f: 420, peak: 0.35 });
    if (HARD[ground]) noise(o, t + 0.01, 0.02, { f: 4200, q: 3, peak: 0.15 });
    else if (ground === 'water' || ground === 'mud') FOOT[ground](o, t, 1.2, 0.5);
    return;
  }
  if (kind === 'horse') {
    // Hooves: a clop on anything hard, a thud on soft ground; a trot or
    // gallop puts two down close together.
    const hits = run > 0.3 ? 2 : 1;
    for (let i = 0; i < hits; i++) {
      const s = t + i * 0.075;
      if (HARD[ground]) {
        tone(o, s, 0.06, { wave: 'triangle', f: 560, f2: 380, peak: 0.45 * HARD[ground] });
        noise(o, s, 0.04, { f: 1700, q: 2, peak: 0.3 * HARD[ground] });
        noise(o, s, 0.07, { type: 'lowpass', f: 260, peak: 0.6 });
      } else if (ground === 'water' || ground === 'mud') FOOT[ground](o, s, 0.8, 0.9);
      else { noise(o, s, 0.08, { type: 'lowpass', f: 200, peak: 0.85 }); noise(o, s, 0.06, { f: 1500, q: 0.8, peak: 0.18 }); }
    }
    return;
  }
  (FOOT[ground] ?? FOOT.grass)(o, t, p, 1);
}

// --- Weapons and hits ------------------------------------------------------

function whoosh(o, t, dur, f0, f1, peak) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const fl = ctx.createBiquadFilter();
  fl.type = 'bandpass'; fl.Q.value = 1.6;
  fl.frequency.setValueAtTime(f0, t);
  fl.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.45);
  fl.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.45);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(fl).connect(g).connect(o);
  s.start(t, Math.random() * 0.5, dur + 0.05);
}

// A swing (or bite, or punch) starting; timed so the loudest part is the
// moment it lands.
function swing(pos, wp, size) {
  const def = BY_ID[wp] ?? BY_ID.fists;
  const land = Math.max(0, (def.swingTime ?? 0.5) * (def.hitAt ?? 0.5));
  const o = voice(pos, 0.6 * Math.min(1.8, size), 30, land + 0.6);
  if (!o) return;
  const t = ctx.currentTime;
  note(`swing ${wp}`);
  if (wp === 'bite' || wp === 'fangs' || wp === 'webfangs') {
    // A snarl, then the jaws snap shut.
    const low = wp === 'bite' ? 1 : 0.6 / Math.sqrt(size);
    if (wp === 'bite') tone(o, t, land + 0.1, { wave: 'sawtooth', f: 150, f2: 110, peak: 0.12, filter: 700, q: 2, vib: 25, vibRate: 31 });
    else noise(o, t, land + 0.1, { type: 'highpass', f: 2600 * low, peak: 0.22, a: 0.08 });
    noise(o, t + land, 0.03, { f: 2200 * low, q: 2, peak: 0.45 });
    tone(o, t + land, 0.04, { wave: 'square', f: 260 * low, f2: 120 * low, peak: 0.15 });
    return;
  }
  const blade = def.pose === 'sword';
  const len = blade ? Math.min(1.6, Math.max(0.6, (def.reach ?? 2) / 2)) : 0.5;
  const dur = blade ? 0.22 + 0.12 * len : 0.15;
  const s = t + Math.max(0, land - dur * 0.45);
  whoosh(o, s, dur, blade ? 500 / len : 700, blade ? 2400 / Math.sqrt(len) : 1500, blade ? 0.5 : 0.3);
}

// A blow landing on someone. `kind` melee / arrow / flame; `blocked` it
// met a guard; `blade` it was a blade; `big` how hard (0..1).
function impact(pos, { kind = 'melee', blocked = false, blade = false, big = 0.5, shield = true } = {}) {
  const o = voice(pos, 0.55 + 0.4 * big, 38, 1.2);
  if (!o) return;
  const t = ctx.currentTime;
  note(`hit ${kind}${blocked ? ' blocked' : ''}`);
  if (kind === 'flame') { noise(o, t, 0.3, { type: 'highpass', f: 3500, peak: 0.25, a: 0.02 }); return; }
  if (blocked && shield) {
    // Steel on steel (or wood).
    ring(o, t, 0.5 + 0.3 * big, 700 + Math.random() * 300, 0.22);
    noise(o, t, 0.05, { f: 3000, q: 1, peak: 0.4 });
    return;
  }
  if (kind === 'arrow') {
    noise(o, t, 0.05, { f: 1100, q: 1.5, peak: 0.5 });
    tone(o, t, 0.09, { f: 140, f2: 70, peak: 0.45 });
    return;
  }
  // A heavy thud, with a slice on top for a blade.
  tone(o, t, 0.14, { f: 120 + 40 * Math.random(), f2: 55, peak: 0.55 + 0.3 * big });
  noise(o, t, 0.08, { type: 'lowpass', f: 900, peak: 0.6 });
  if (blade) noise(o, t, 0.14, { type: 'highpass', f: 2400, f2: 5000, peak: 0.3 });
}

// Someone grunting as they're hurt (people) or yelping (wolves).
function hurtCry(pos, kind, size) {
  const o = voice(pos, 0.35, 28, 0.5);
  if (!o) return;
  const t = ctx.currentTime;
  if (kind === 'wolf') { tone(o, t, 0.25, { f: 1100, f2: 600, peak: 0.25, vib: 40, vibRate: 18 }); return; }
  if (kind === 'spider') { noise(o, t, 0.3, { type: 'highpass', f: 3000, peak: 0.25 }); return; }
  if (kind === 'watcher') { tone(o, t, 0.4, { wave: 'sawtooth', f: 300, f2: 90, peak: 0.12, filter: 900, q: 4 }); return; }
  const f = (95 + Math.random() * 40) / Math.sqrt(size);
  tone(o, t, 0.18, { wave: 'sawtooth', f: f * 1.2, f2: f * 0.85, peak: 0.16, filter: 650 + Math.random() * 200, q: 3 });
  tone(o, t, 0.18, { wave: 'sawtooth', f: f * 1.2, f2: f * 0.85, peak: 0.08, filter: 1300, q: 4 });
}

// A body hitting the ground.
function fallThud(pos, size) {
  const o = voice(pos, 0.6 * Math.min(2, size), 30, 0.6);
  if (!o) return;
  const t = ctx.currentTime;
  note('fall');
  tone(o, t, 0.25, { f: 90 / Math.sqrt(size), f2: 40, peak: 0.6 });
  noise(o, t, 0.15, { type: 'lowpass', f: 600, peak: 0.5 });
  noise(o, t + 0.12, 0.1, { type: 'lowpass', f: 500, peak: 0.25 });
}

const ONE_OFF = {
  // A bowstring let go.
  twang(o, t) {
    tone(o, t, 0.28, { wave: 'triangle', f: 210, f2: 165, peak: 0.35 });
    tone(o, t, 0.1, { wave: 'sawtooth', f: 420, f2: 330, peak: 0.06, filter: 1500, q: 2 });
    noise(o, t, 0.03, { f: 2500, q: 1, peak: 0.3 });
    whoosh(o, t, 0.25, 900, 2600, 0.12);
  },
  // An arrow into wood, earth or stone.
  thunk(o, t) {
    tone(o, t, 0.1, { wave: 'triangle', f: 300, f2: 180, peak: 0.35 });
    noise(o, t, 0.04, { f: 1600, q: 1.5, peak: 0.35 });
    tone(o, t + 0.01, 0.15, { f: 520, f2: 500, peak: 0.08, vib: 30, vibRate: 40 });
  },
  // Fire bursting out of a glove.
  whoomph(o, t) { noise(o, t, 0.4, { type: 'lowpass', f: 300, f2: 1400, peak: 0.6, a: 0.05 }); },
  // Fire roaring: one crackle of it.
  crackle(o, t) {
    noise(o, t, 0.12, { f: 500 + Math.random() * 900, q: 0.7, peak: 0.28, a: 0.01 });
    if (Math.random() < 0.5) noise(o, t + Math.random() * 0.05, 0.015, { type: 'highpass', f: 3000, peak: 0.35 });
  },
  // A bowstring drawn back.
  creak(o, t) { tone(o, t, 0.5, { wave: 'sawtooth', f: 60, f2: 85, peak: 0.07, filter: 1400, q: 6, a: 0.1 }); },
};

// --- What main.js and the others call ------------------------------------

let lastHits = [];
export const sfx = {
  // A one-off sound at (x, y, z).
  at(name, x, y, z, vol = 1) {
    const f = ONE_OFF[name];
    const o = f && voice([x, y, z], vol, name === 'crackle' ? 24 : 36, 0.8);
    if (o) { note(name); f(o, ctx.currentTime); }
  },

  // A blow landed (combat.js strike): `target` who it hit, `hit` as strike
  // has it ({ kind, blocked, amount, by }).
  hit(target, hit) {
    if (!ctx) return;
    const y = groundY(target.x, target.z) + 1.1;
    const pos = [target.x, y, target.z];
    if (!this.fresh(pos, hit.kind === 'flame' ? 0.3 : 0.12)) return;
    const wp = hit.by?.weapon;
    const kind = target.character?.kind ?? 'human';
    const shield = !!(target.weapon?.mesh) || kind === 'human';
    impact(pos, { kind: hit.kind, blocked: hit.blocked, blade: hit.kind === 'melee' && wp?.pose === 'sword', big: Math.min(1, (hit.amount ?? 10) / 30), shield });
    if (!hit.blocked && hit.kind !== 'flame' && (hit.amount ?? 0) > 2 && Math.random() < 0.6) hurtCry(pos, kind, target.character?.scale ?? 1);
  },

  // No second hit sound on the same spot within `gap` seconds (a guest
  // hears its own blow land and then sees the puppet flinch for it).
  fresh(pos, gap) {
    const now = ctx?.currentTime ?? 0;
    lastHits = lastHits.filter((h) => now - h[3] < 0.4);
    if (lastHits.some((h) => now - h[3] < gap && Math.hypot(h[0] - pos[0], h[2] - pos[2]) < 1.2)) return false;
    lastHits.push([pos[0], pos[1], pos[2], now]);
    return true;
  },

  // Everyone near us this frame. Each: { id, kind ('human' | 'wolf' |
  // 'spider' | 'watcher' | 'horse'), x, y (feet), z, size, walk, run,
  // phase, attack, wp, heat, draw, fall, air (off the ground: flying,
  // riding, lying), remote (a puppet: flinches make the hit sound) }.
  // `ground(x, z)` says what they're standing on.
  track(list, ground, dt) {
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    for (const c of list) {
      if (Math.abs(c.x - listener.x) > 40 || Math.abs(c.z - listener.z) > 40) continue;
      const was = seen.get(c.id);
      const s = was ?? { step: Math.floor(c.phase / Math.PI), attack: c.attack, heat: c.heat, draw: c.draw, fall: c.fall, flinch: c.flinch ?? 0, burn: 0 };
      s.last = now;
      if (!was) { seen.set(c.id, s); continue; }
      const pos = [c.x, c.y + 0.1, c.z];
      // A step: the walk cycle passed another half turn.
      const step = Math.floor(c.phase / Math.PI);
      if (step !== s.step) {
        if (c.walk > 0.3 && !c.air && c.fall < 0.3 && c.kind !== 'watcher') footstep(pos, ground(c.x, c.z), c.kind, c.size, c.run);
        s.step = step;
      }
      const mid = [c.x, c.y + 1.1 * c.size, c.z];
      // A swing starting.
      if (c.attack >= 0 && c.attack < 0.5 && (s.attack < 0 || c.attack < s.attack - 0.2)) swing(mid, c.wp, c.size);
      s.attack = c.attack;
      // Bow drawn back.
      if (c.draw > 0.05 && s.draw <= 0.05) this.at('creak', ...mid, 0.8);
      s.draw = c.draw;
      // Fire: a burst as it starts, then crackling while it lasts.
      if (c.heat > 0.3) {
        if (s.heat <= 0.3) this.at('whoomph', ...mid);
        s.burn -= dt;
        if (s.burn <= 0) { this.at('crackle', ...mid, c.heat); s.burn = 0.06 + Math.random() * 0.05; }
      }
      s.heat = c.heat;
      // Falling down (dead, or knocked flat).
      if (c.fall > 0.6 && s.fall <= 0.6) fallThud(pos, c.size);
      s.fall = c.fall;
      // A puppet flinching: something hit it on someone else's screen.
      const fl = c.flinch ?? 0;
      if (c.remote && fl > s.flinch + 0.25 && this.fresh(mid, 0.3)) impact(mid, { kind: 'melee', big: fl });
      s.flinch = fl;
    }
    // Forget anyone not seen for a while.
    if (Math.random() < dt) for (const [id, s] of seen) if (now - s.last > 3) seen.delete(id);
  },
};
const seen = new Map();
