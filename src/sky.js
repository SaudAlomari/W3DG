// Time of day and weather: the sky, the light, the fog, rain and lightning.
//
// The day runs on the world's own clock (`now`, in seconds): one game day is
// DAY seconds (24 minutes, so a game hour is a real minute), and the weather
// changes every SLOT seconds, picked from the world's seed. The clock only
// runs while someone is in the world and it isn't paused: whoever runs the
// world moves it on each frame and keeps it in the world's changes (see
// changes.js and main.js), so time stands still while nobody plays. When
// playing together the host's clock and sky are sent to everyone else.
//
// Weather belongs to places: the world is split into a 4 x 4 grid of
// weather regions (about 1 km square each), and each region has its own
// seeded schedule, changing at its own times. Near a border the regions on
// either side blend (over about 400 m), so walking from a dry region into
// a wet one the rain thickens, the fog closes in and the sky darkens bit by
// bit. Everything is worked out from the seed and the clock alone, so
// every player (host or guest) sees the same weather in the same place.
//
// `rain` and `storm` (each 0..1) are the weather where the player is now
// (see at()); weatherAt(x, z) is the weather anywhere. In each region it
// eases from one slot's weather to the next over half a minute or so:
//   clear   rain 0, storm 0
//   rain    rain 1, storm 0: grey sky, closer fog, rain streaks
//   storm   rain 1, storm 1: dark sky, heavy slanting rain, lightning
//
// Night is kept fairly bright on purpose (moonlight, bluish).
//
// Sound (made here in code, like everything else): rain hiss and thunder.
// Browsers only allow sound after a click or key press, so it starts then.

import { WORLD_HALF } from './terrain.js';

export const DAY = 24 * 60;          // seconds in a game day
const SLOT = 5 * 60;                 // seconds between weather changes
export const WEATHERS = ['clear', 'rain', 'storm'];
export const GRID = 4;               // weather regions along each side of the world
const CELL = (2 * WORLD_HALF) / GRID; // metres across a weather region
const BLEND = 0.2;                   // how far either side of a border it blends (of a region: ~200 m)
const LOCAL = 1 / 8;                 // how fast the weather round you follows the place (per second)
const EASE = 1 / 35;                 // weather change per second (about 35 s from clear to rain)

const lerp = (a, b, t) => a + (b - a) * t;
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

function h1(n, s) {
  let h = Math.imul(n | 0, 374761393) + Math.imul(s | 0, 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// The look of the sky at night, at sunrise/sunset and by day.
const NIGHT = { top: [22, 30, 56], horizon: [56, 66, 92], sun: [0.26, 0.3, 0.42], ambient: [0.38, 0.41, 0.52], far: 19 };
const DUSK = { top: [64, 72, 112], horizon: [172, 116, 92], sun: [0.66, 0.46, 0.34], ambient: [0.46, 0.41, 0.44], far: 21 };
const NOON = { top: [86, 118, 158], horizon: [146, 156, 164], sun: [0.78, 0.76, 0.68], ambient: [0.46, 0.46, 0.48], far: 22 };

// The stars: fixed directions in the upper sky.
const STARS = [];
for (let i = 0; i < 90; i++) {
  const a = h1(i, 5) * Math.PI * 2, y = 0.08 + h1(i, 6) * 0.92, r = Math.sqrt(1 - y * y);
  STARS.push({ d: [Math.cos(a) * r, y, Math.sin(a) * r], b: 0.4 + h1(i, 7) * 0.6 });
}

export class Sky {
  constructor() {
    this.seed = 0;
    this.tod = 0.35;      // time of day 0..1: 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset
    this.rain = 0;
    this.storm = 0;
    this.forced = Array(GRID * GRID).fill(null); // weather picked with [5] for a region, or null for its schedule
    this.regions = [];    // [rain, storm] of each region now
    this.x = 0; this.z = 0; // where the player is (the weather round them is `rain` and `storm`)
    this.now = 0;         // the world's clock in seconds (day = now / DAY); kept in the world's changes
    this.flashes = 0;     // lightning strikes so far (sent to guests so they flash too)
    this.flash = 0;       // brightness of the current flash, 0..1
    this.pending = [];    // [seconds from now, strength] flashes still to come
    this.fresh = true;    // jump straight to the weather the first time
    this.wind = 0;
    this.drops = [];
    this.audio = new SkyAudio();
    this.time = 0;
    this.synced = false; // a guest has had the host's sky at least once
  }

  // A new land: until the world's own clock is known (main.js sets it from
  // the save), a time of day from the real clock (for the title screen).
  setSeed(seed) { this.seed = seed >>> 0; this.fresh = true; this.now = Date.now() / 1000 + (this.seed % DAY); }

  // Set the world's clock (from its save, or moved on: sleep, the [6] key).
  setClock(t) { if (Number.isFinite(t)) { this.now = t; this.tod = ((t / DAY) % 1 + 1) % 1; } }

  // The game clock in seconds.
  clock() { return this.now; }

  // What region k's schedule says for its slot `s`.
  scheduled(k, s) {
    const r = h1(s, this.seed + 77 + k * 7919);
    return r < 0.5 ? 'clear' : r < 0.82 ? 'rain' : 'storm';
  }

  // Each region's [rain, storm] at clock time t: its slots start at their
  // own times, and it eases from the last slot's weather into this one's.
  updateRegions(t) {
    const val = (w) => [w === 'clear' ? 0 : 1, w === 'storm' ? 1 : 0];
    for (let k = 0; k < GRID * GRID; k++) {
      if (this.forced[k]) { this.regions[k] = val(this.forced[k]); continue; }
      const u = t + h1(k, this.seed + 91) * SLOT, s = Math.floor(u / SLOT);
      const a = val(this.scheduled(k, s - 1)), b = val(this.scheduled(k, s));
      const e = Math.min(1, (u - s * SLOT) * EASE);
      this.regions[k] = [lerp(a[0], b[0], e), lerp(a[1], b[1], e)];
    }
  }

  // Which region (column, row) is (x, z) in?
  regionOf(x, z) {
    const c = (v) => Math.max(0, Math.min(GRID - 1, Math.floor((v + WORLD_HALF) / CELL)));
    return [c(x), c(z)];
  }

  // The weather at (x, z): [rain, storm], blended between the regions
  // round it near their borders.
  weatherAt(x, z) {
    if (!this.regions.length) this.updateRegions(this.clock());
    const axis = (v) => {
      const u = (v + WORLD_HALF) / CELL - 0.5, i = Math.floor(u);
      const c = (n) => Math.max(0, Math.min(GRID - 1, n));
      return [c(i), c(i + 1), smooth(0.5 - BLEND, 0.5 + BLEND, u - i)];
    };
    const [x0, x1, fx] = axis(x), [z0, z1, fz] = axis(z);
    const R = this.regions, g = (i, j) => R[j * GRID + i];
    const a = g(x0, z0), b = g(x1, z0), c = g(x0, z1), d = g(x1, z1);
    return [0, 1].map((n) => lerp(lerp(a[n], b[n], fx), lerp(c[n], d[n], fx), fz));
  }

  // Where the player is (each frame, before tick()).
  at(x, z) { if (Number.isFinite(x) && Number.isFinite(z)) { this.x = x; this.z = z; } }

  // What [5] has set for the region round the player (or null: its own).
  get forcedHere() { const [i, j] = this.regionOf(this.x, this.z); return this.forced[j * GRID + i]; }
  set forcedHere(w) { const [i, j] = this.regionOf(this.x, this.z); this.forced[j * GRID + i] = w; }

  // Move the clock on by dt (unless `run` is false: the world is paused)
  // and the sky along with it. Everyone does this (a guest's clock is set
  // again from the host's each time it arrives, see set()).
  tick(dt, run = true) {
    if (run) this.now += dt;
    const t = this.clock();
    this.tod = ((t / DAY) % 1 + 1) % 1;
    this.updateRegions(t);
    const [rain, storm] = this.weatherAt(this.x, this.z);
    if (this.fresh) { this.rain = rain; this.storm = storm; this.fresh = false; }
    // The place already changes gradually; this only smooths jumps (waking
    // somewhere else, [5]), over about 8 s.
    const step = LOCAL * dt;
    this.rain += Math.max(-step, Math.min(step, rain - this.rain));
    this.storm += Math.max(-step, Math.min(step, storm - this.storm));
    // Lightning, every 6 s or so in a full storm.
    if (this.storm > 0.6 && Math.random() < dt * this.storm / 6) this.strike();
    // A storm in the next region: far thunder now and then, no flash.
    else if (this.storm < 0.4 && Math.random() < dt / 9 && this.nearStorm() > 0.6) this.audio.thunder(1 + Math.random() * 3, 0.12 + Math.random() * 0.12);
    this.animate(dt);
  }

  // The worst storm about 700 m away, in any of 8 directions.
  nearStorm() {
    let s = 0;
    for (let i = 0; i < 8; i++) s = Math.max(s, this.weatherAt(this.x + Math.cos(i * Math.PI / 4) * 700, this.z + Math.sin(i * Math.PI / 4) * 700)[1]);
    return s;
  }

  // A guest: the host's clock and any weather picked with [5] ({ d, w, fw };
  // see env()). The weather itself comes from the seed and the clock.
  set(env) {
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    this.tod = ((n(env.d) % 1) + 1) % 1;
    if (Number.isFinite(env.w)) this.now = env.w;
    const fw = typeof env.fw === 'string' ? env.fw : '';
    for (let k = 0; k < GRID * GRID; k++) this.forced[k] = { c: 'clear', r: 'rain', s: 'storm' }[fw[k]] ?? null;
    if (!this.synced) this.fresh = true;
    this.synced = true;
  }

  // The sky in a few numbers, for the host to send: the time of day, the
  // clock, and any region's weather picked with [5] ('-' for none).
  env() {
    const fw = this.forced.some(Boolean) ? this.forced.map((w) => (w ? w[0] : '-')).join('') : undefined;
    return { d: Math.round(this.tod * 1e5) / 1e5, w: Math.round(this.now * 10) / 10, fw };
  }

  strike() {
    this.flashes++;
    this.pending.push([0, 1], [0.12 + Math.random() * 0.1, 0.6]);
    if (Math.random() < 0.5) this.pending.push([0.35 + Math.random() * 0.2, 0.8]);
    this.audio.thunder(0.5 + Math.random() * 2.2, 0.6 + Math.random() * 0.4);
  }

  // Flashes fading, wind, rain sound: every frame, host or guest.
  animate(dt) {
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt * 7);
    for (const p of this.pending) {
      p[0] -= dt;
      if (p[0] <= 0) this.flash = Math.max(this.flash, p[1]);
    }
    this.pending = this.pending.filter((p) => p[0] > 0);
    this.wind = this.storm * (0.6 + 0.4 * Math.sin(this.time * 0.3));
    this.audio.update(this.rain, this.storm);
  }

  // "14:20"
  get clockText() {
    const m = Math.floor(this.tod * 24 * 60);
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }

  // Hours (0..24) on the clock now.
  get hour() { return this.tod * 24; }

  // Night: from sunset (18:00) until sunrise (06:00), when you can sleep.
  get night() { const h = this.hour; return h >= 18 || h < 6; }

  // What part of the day it is, in words.
  get partOfDay() {
    const h = this.hour;
    return h < 5 ? 'NIGHT' : h < 7 ? 'SUNRISE' : h < 12 ? 'MORNING' : h < 14 ? 'NOON' : h < 17 ? 'AFTERNOON' : h < 19 ? 'SUNSET' : h < 22 ? 'EVENING' : 'NIGHT';
  }

  // Seconds of clock from now until the next sunrise (06:00).
  untilSunrise() { return ((0.25 - this.tod + 1) % 1) * DAY; }

  get weatherName() {
    return this.storm > 0.5 ? 'storm' : this.rain > 0.5 ? 'rain' : 'clear';
  }

  // How high the sun is: 1 overhead at noon, -1 underfoot at midnight.
  get elevation() { return Math.sin((this.tod - 0.25) * Math.PI * 2); }

  get sunDir() {
    const a = (this.tod - 0.25) * Math.PI * 2;
    return norm([Math.cos(a), Math.sin(a), 0.35]);
  }

  // Set the renderer's light, fog and sky colours for now.
  light(renderer) {
    const el = this.elevation;
    const look = el < 0
      ? blend(NIGHT, DUSK, smooth(-0.28, 0, el))
      : blend(DUSK, NOON, smooth(0, 0.4, el));
    let { top, horizon, sun, ambient, far } = look;
    // Clouds: greyer and darker the worse the weather.
    const grey = (c, k) => { const l = (c[0] * 0.3 + c[1] * 0.5 + c[2] * 0.2) * k; return [l, l * 1.02, l * 1.06]; };
    const overcast = this.rain * 0.85;
    top = mix(top, grey(horizon, 0.82 - 0.3 * this.storm), overcast);
    horizon = mix(horizon, grey(horizon, 0.86 - 0.32 * this.storm), overcast);
    sun = sun.map((c) => c * (1 - 0.6 * this.rain - 0.25 * this.storm));
    ambient = ambient.map((c) => c * (1 + 0.06 * this.rain - 0.12 * this.storm));
    far = far - 6 * this.rain - 5 * this.storm;
    if (this.testFar) far = this.testFar; // screenshots from afar (tests)
    // Lightning lights everything up for a moment.
    if (this.flash > 0) {
      const f = this.flash;
      ambient = ambient.map((c, i) => c + f * [0.7, 0.72, 0.85][i]);
      top = mix(top, [190, 196, 220], f * 0.8);
      horizon = mix(horizon, [200, 205, 225], f * 0.8);
    }
    // Sun by day, moon by night, never from too low.
    let d = el >= 0 ? this.sunDir : this.sunDir.map((v) => -v);
    if (d[1] < 0.25) d = norm([d[0], 0.25, d[2]]);
    renderer.light = d;
    renderer.sun = sun;
    renderer.ambient = ambient;
    renderer.fog.color = horizon.map((c) => Math.round(Math.max(0, Math.min(255, c))));
    renderer.fog.near = Math.min(4, far * 0.2);
    renderer.fog.far = far;
    renderer.sky = { top, horizon: renderer.fog.color };
  }

  // Sun, moon and stars, drawn onto the sky right after renderer.clear()
  // (the land and everything else then covers them).
  drawHeavens(renderer) {
    const el = this.elevation, clear = 1 - this.rain;
    if (clear < 0.05) return;
    const W = renderer.width, H = renderer.height, color = renderer.color;
    const put = (x, y, rgb, a) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const i = y * W + x, old = color[i];
      const r = lerp(old & 255, rgb[0], a), g = lerp((old >> 8) & 255, rgb[1], a), b = lerp((old >> 16) & 255, rgb[2], a);
      color[i] = 0xff000000 | (b << 16) | (g << 8) | r;
    };
    const disc = (at, rad, rgb, a, cut = null) => {
      const [cx, cy] = at;
      for (let y = -rad; y <= rad; y++) for (let x = -rad; x <= rad; x++) {
        if (x * x + y * y > rad * rad + 1) continue;
        if (cut && (x - cut[0]) ** 2 + (y - cut[1]) ** 2 <= rad * rad) continue;
        put(Math.round(cx + x), Math.round(cy + y), rgb, a);
      }
    };
    const stars = smooth(0.05, -0.25, el) * clear;
    if (stars > 0.02) {
      for (const s of STARS) {
        const at = renderer.projectDir(s.d);
        if (at) put(Math.round(at[0]), Math.round(at[1]), [230, 230, 255], stars * s.b * (0.75 + 0.25 * Math.sin(this.time * 3 + s.b * 40)));
      }
    }
    const sun = this.sunDir;
    if (el > -0.12) {
      const at = renderer.projectDir(sun);
      const low = smooth(0.25, 0, el);
      if (at) {
        disc(at, 9, [255, 220 - 60 * low, 150 - 70 * low], 0.25 * clear);
        disc(at, 6, [255, 244 - 50 * low, 200 - 90 * low], clear);
      }
    }
    if (el < 0.12) {
      const at = renderer.projectDir(sun.map((v) => -v));
      if (at) disc(at, 5, [226, 230, 236], clear * smooth(0.12, -0.05, el), [2, -1]);
    }
  }

  // Rain: streaks falling round the camera at `eye`, hidden behind things
  // nearer than them, see-through.
  drawRain(renderer, eye, dt) {
    const amount = this.rain;
    const want = Math.round(amount * (340 + 360 * this.storm));
    const drops = this.drops;
    const BX = 9, BY = 7;
    while (drops.length < want) {
      drops.push([eye[0] + (Math.random() * 2 - 1) * BX, eye[1] + (Math.random() * 2 - 1) * BY, eye[2] + (Math.random() * 2 - 1) * BX]);
    }
    if (drops.length > want) drops.length = want;
    if (!want) return;
    const fall = 13 + 6 * this.storm, wx = this.wind * 5, wz = this.wind * 2;
    const len = 0.06;
    const v = renderer.view, p = renderer.proj, W = renderer.width, H = renderer.height;
    const color = renderer.color, depth = renderer.depth;
    const amb = renderer.ambient;
    const tint = [170 * amb[0] + 70, 180 * amb[1] + 70, 200 * amb[2] + 70];
    const toScreen = (x, y, z) => {
      const vx = v[0] * x + v[4] * y + v[8] * z + v[12];
      const vy = v[1] * x + v[5] * y + v[9] * z + v[13];
      const vz = v[2] * x + v[6] * y + v[10] * z + v[14];
      if (vz > -0.2) return null;
      return [(p[0] * vx / -vz * 0.5 + 0.5) * W, (0.5 - p[5] * vy / -vz * 0.5) * H, -1 / vz];
    };
    const wrap = (d, r) => (d > r ? d - 2 * r : d < -r ? d + 2 * r : d);
    for (const d of drops) {
      d[0] += wx * dt; d[1] -= fall * dt; d[2] += wz * dt;
      // Keep them in a box round the camera.
      d[0] = eye[0] + wrap(d[0] - eye[0], BX);
      d[1] = eye[1] + wrap(d[1] - eye[1], BY);
      d[2] = eye[2] + wrap(d[2] - eye[2], BX);
      const a = toScreen(d[0], d[1], d[2]);
      const b = toScreen(d[0] - wx * len, d[1] + fall * len, d[2] - wz * len);
      if (!a || !b) continue;
      const steps = Math.min(40, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))) + 1);
      for (let i = 0; i < steps; i++) {
        const t = steps > 1 ? i / (steps - 1) : 0;
        const x = Math.round(lerp(a[0], b[0], t)), y = Math.round(lerp(a[1], b[1], t));
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const k = y * W + x;
        if (depth[k] > lerp(a[2], b[2], t)) continue; // something nearer
        const old = color[k];
        const r = ((old & 255) * 0.4 + tint[0] * 0.6) | 0, g = (((old >> 8) & 255) * 0.4 + tint[1] * 0.6) | 0, bb = (((old >> 16) & 255) * 0.4 + tint[2] * 0.6) | 0;
        color[k] = 0xff000000 | (Math.min(255, bb) << 16) | (Math.min(255, g) << 8) | Math.min(255, r);
      }
    }
  }
}

function blend(a, b, t) {
  return {
    top: mix(a.top, b.top, t), horizon: mix(a.horizon, b.horizon, t),
    sun: mix(a.sun, b.sun, t), ambient: mix(a.ambient, b.ambient, t), far: lerp(a.far, b.far, t),
  };
}

// Rain and thunder, made from noise.
class SkyAudio {
  constructor() {
    this.ctx = null;
    this.rainGain = null;
    const start = () => this.start();
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, start, { once: false, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend?.(); else this.ctx.resume?.();
    });
  }

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC(); } catch { return; }
    const ctx = this.ctx;
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    // Rain: noise through a band-pass, louder in a storm.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1400;
    band.Q.value = 0.4;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 4000;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    src.connect(band).connect(low).connect(this.rainGain).connect(ctx.destination);
    src.start();
  }

  update(rain, storm) {
    if (!this.rainGain) return;
    const target = rain * (0.07 + 0.07 * storm);
    this.rainGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.5);
  }

  // A roll of thunder `delay` seconds from now.
  thunder(delay, strength) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.5;
    src.loop = true;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.setValueAtTime(500, t);
    low.frequency.exponentialRampToValueAtTime(90, t + 2.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5 * strength, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.25 * strength, t + 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
    src.connect(low).connect(g).connect(ctx.destination);
    src.start(t, Math.random(), 3.4);
  }
}
