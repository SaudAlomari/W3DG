// The sound of the land round you, made in code like everything else:
// birds by day in the woods and fields (a dawn chorus at sunrise), crows,
// a woodpecker; crickets and owls at night; frogs in the marsh (loudest in
// the evening and in the rain); hawks and wind up in the highlands; a
// river running; roosters crowing in towns at sunrise, hens, dogs, a smith's
// hammer by day and the hour bell; wolves howling far off at night;
// drips and a low hum down a dungeon, wind on a sky island.
//
// Each frame main.js says where you are (update below). What's round you is
// worked out twice a second from the land itself (how much marsh, forest,
// highland is here, how near a town or water is), so walking from one kind
// of land into another fades one set of sounds into the next. The weather
// it hears is whatever rain is falling where you stand (sky.rain), so it
// keeps working when rain is only in some parts of the world.
//
// Calls come from random spots round you (left, right, behind), as a few
// short sounds at a time; only the wind, the water and the dungeon hum are
// steady sounds, and they're just three noise loops faded up and down.

import { onStart, audio, voice, noise, tone, ring, hearer, note } from './sound.js';

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const band = (h, a, b, fade = 1) => smooth(a - fade, a, h) * (1 - smooth(b, b + fade, h)); // 1 between hours a and b
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// --- The calls -------------------------------------------------------------

const CALLS = {
  // A songbird: a few quick sliding whistles, in one of a few songs.
  bird(o, t) {
    const song = Math.floor(Math.random() * 4), base = 2600 + Math.random() * 1800;
    const n = 3 + Math.floor(Math.random() * 5);
    let s = t;
    for (let i = 0; i < n; i++) {
      const d = song === 2 ? 0.035 : 0.06 + Math.random() * 0.06;
      const f = song === 1 ? base * (i % 2 ? 0.8 : 1.15) : song === 3 ? base * (1.3 - i * 0.07) : base * (0.9 + Math.random() * 0.3);
      tone(o, s, d, { f, f2: f * (song === 0 ? 1.4 : 0.75), peak: 0.13, a: 0.008 });
      s += d + (song === 2 ? 0.015 : 0.03 + Math.random() * 0.05);
    }
    return s - t;
  },
  crow(o, t) {
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) tone(o, t + i * 0.34, 0.24, { wave: 'sawtooth', f: 640, f2: 470, peak: 0.16, filter: 1250, q: 3, vib: 20, vibRate: 35 });
    return n * 0.34;
  },
  woodpecker(o, t) {
    for (let i = 0; i < 12; i++) tone(o, t + i * 0.055, 0.025, { wave: 'triangle', f: 900, f2: 700, peak: 0.25 * (1 - i / 16) });
    return 0.7;
  },
  hawk(o, t) {
    tone(o, t, 0.9, { f: 2600, f2: 1900, peak: 0.12, a: 0.06, vib: 60, vibRate: 22 });
    noise(o, t, 0.9, { f: 2400, f2: 1800, q: 4, peak: 0.08, a: 0.06 });
    return 0.9;
  },
  // Crickets: little pulse trains, over and over.
  crickets(o, t) {
    const f = 4200 + Math.random() * 900;
    for (let k = 0; k < 6; k++) for (let i = 0; i < 3; i++) tone(o, t + k * 0.32 + i * 0.03, 0.018, { f, peak: 0.07, a: 0.002 });
    return 2;
  },
  owl(o, t) {
    const notes = [[0, 0.32], [0.55, 0.16], [0.75, 0.42]];
    for (const [s, d] of notes) tone(o, t + s, d, { f: 390, f2: 350, peak: 0.2, a: 0.06 });
    return 1.3;
  },
  // Frogs: a croaking "rib-bit" or a high peep.
  frog(o, t) {
    if (Math.random() < 0.35) {
      for (let i = 0; i < 2; i++) tone(o, t + i * 0.12, 0.07, { f: 2700, f2: 3200, peak: 0.08 });
      return 0.3;
    }
    const f = 90 + Math.random() * 70, n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const s = t + i * 0.32;
      tone(o, s, 0.09, { wave: 'sawtooth', f: f * 1.1, f2: f, peak: 0.22, filter: 700, q: 3, vib: f * 0.3, vibRate: 28 });
      tone(o, s + 0.12, 0.12, { wave: 'sawtooth', f, f2: f * 0.85, peak: 0.2, filter: 650, q: 3, vib: f * 0.3, vibRate: 28 });
    }
    return n * 0.32;
  },
  // A mosquito drifting past.
  whine(o, t) { tone(o, t, 1.6, { wave: 'sawtooth', f: 560, f2: 620, peak: 0.025, a: 0.5, filter: 1200, q: 2, vib: 20, vibRate: 7 }); return 1.6; },
  // Cock-a-doodle-doo.
  rooster(o, t) {
    const notes = [[0, 0.1, 560, 600], [0.13, 0.12, 700, 720], [0.29, 0.14, 760, 780], [0.47, 0.62, 820, 520]];
    for (const [s, d, f, f2] of notes) {
      tone(o, t + s, d, { wave: 'sawtooth', f, f2, peak: 0.2, filter: 1300, q: 2.5, vib: 18, vibRate: 30, a: 0.02 });
      tone(o, t + s, d, { wave: 'sawtooth', f, f2, peak: 0.1, filter: 2600, q: 3, a: 0.02 });
    }
    return 1.1;
  },
  hens(o, t) {
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) tone(o, t + i * 0.16 + Math.random() * 0.06, 0.06, { wave: 'sawtooth', f: 380, f2: 300, peak: 0.12, filter: 1400, q: 3 });
    return n * 0.18;
  },
  dog(o, t) {
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const s = t + i * 0.3;
      tone(o, s, 0.13, { wave: 'sawtooth', f: 330, f2: 210, peak: 0.24, filter: 800, q: 2 });
      noise(o, s, 0.08, { f: 1200, q: 1, peak: 0.12 });
    }
    return n * 0.3;
  },
  anvil(o, t) {
    for (let i = 0; i < 3; i++) ring(o, t + i * 0.55, 0.7, 1150, 0.12);
    return 1.8;
  },
  bell(o, t) { for (let i = 0; i < 3; i++) ring(o, t + i * 1.6, 3, 330, 0.16); return 6; },
  howl(o, t) { tone(o, t, 2.6, { f: 420, f2: 680, f3: 480, peak: 0.12, a: 0.4, vib: 9, vibRate: 5 }); return 2.6; },
  drip(o, t) {
    const f = 900 + Math.random() * 700;
    tone(o, t, 0.05, { f, f2: f * 2.2, peak: 0.2 });
    tone(o, t + 0.11, 0.05, { f, f2: f * 2.2, peak: 0.05 }); // its echo
    return 0.2;
  },
  moan(o, t) { tone(o, t, 2.2, { wave: 'sawtooth', f: 110, f2: 80, peak: 0.05, filter: 400, q: 5, a: 0.6, vib: 4, vibRate: 3 }); return 2.2; },
};

// --- What plays where ------------------------------------------------------
//
// Each call has a rate (calls a minute) worked out from what's round you;
// `near` how far off they come from (metres, min..max); `vol` loudness.

const SPOTS = {
  bird: { near: [8, 30], vol: 0.8 },
  crow: { near: [20, 45], vol: 0.6 },
  woodpecker: { near: [15, 40], vol: 0.6 },
  hawk: { near: [30, 50], vol: 0.7 },
  crickets: { near: [4, 16], vol: 0.6 },
  owl: { near: [15, 40], vol: 0.8 },
  frog: { near: [4, 22], vol: 0.8 },
  whine: { near: [1, 3], vol: 0.6 },
  rooster: { near: [15, 45], vol: 1 },
  hens: { near: [8, 30], vol: 0.7 },
  dog: { near: [15, 50], vol: 0.7 },
  anvil: { near: [15, 45], vol: 0.6 },
  bell: { near: [30, 50], vol: 1 },
  howl: { near: [45, 55], vol: 1 },
  drip: { near: [2, 12], vol: 0.8 },
  moan: { near: [10, 25], vol: 0.7 },
};

export class Ambience {
  constructor() {
    this.here = null;          // what's round you (see sense)
    this.senseTimer = 0;
    this.timers = {};          // seconds until each call can come again
    this.lastHour = null;
    this.loops = null;
    onStart((ctx, master) => this.makeLoops(ctx, master));
  }

  // The three steady sounds: wind, running water, a dungeon's hum.
  makeLoops(ctx, master) {
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    // Brownish noise (smoother, for wind and water).
    let last = 0;
    for (let i = 0; i < d.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    const loop = (type, f, q) => {
      const s = ctx.createBufferSource();
      s.buffer = buf; s.loop = true;
      const fl = ctx.createBiquadFilter();
      fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      s.connect(fl).connect(g).connect(master);
      s.start(0, Math.random() * 2);
      return { g, fl };
    };
    this.loops = { wind: loop('lowpass', 500, 0.7), water: loop('bandpass', 900, 0.6), hum: loop('lowpass', 120, 1) };
    const o = ctx.createOscillator();
    o.frequency.value = 55;
    const og = ctx.createGain();
    og.gain.value = 0.25;
    o.connect(og).connect(this.loops.hum.g);
    o.start();
  }

  // Every frame. `where`: { x, z, land (the World, or null in a pocket),
  // pocket ('dungeon' | 'isle' | null), indoors, hour (0..24), rain, storm
  // (0..1, where you stand), quiet (paused / asleep / title: fade out) }.
  update(dt, where) {
    const ctx = audio();
    if (!ctx) return;
    this.senseTimer -= dt;
    if (this.senseTimer <= 0 || !this.here) { this.senseTimer = 0.5; this.here = this.sense(where); }
    const h = this.here, hour = where.hour, rain = where.rain ?? 0, storm = where.storm ?? 0;
    const inside = where.indoors ? 0.35 : 1, q = where.quiet ? 0 : 1;
    const day = band(hour, 5.5, 19.5), night = 1 - band(hour, 5, 20, 1.5);
    const dawn = band(hour, 5, 7.5, 0.5), dusk = band(hour, 17.5, 21, 1);
    const dry = 1 - 0.85 * rain;

    // Steady sounds.
    if (this.loops) {
      const L = this.loops, now = ctx.currentTime;
      const wind = h.dungeon ? 0 : (0.04 + 0.13 * h.rough + 0.12 * storm + 0.04 * rain + (h.isle ? 0.2 : 0)) * inside;
      L.wind.g.gain.setTargetAtTime(wind * q, now, 0.8);
      L.wind.fl.frequency.setTargetAtTime(380 + 260 * h.rough + 500 * storm + Math.sin(now * 0.23) * 120 + Math.sin(now * 0.61) * 60, now, 0.5);
      L.water.g.gain.setTargetAtTime(0.22 * h.water * inside * q, now, 0.8);
      L.hum.g.gain.setTargetAtTime(h.dungeon ? 0.06 * q : 0, now, 1);
    }
    if (where.quiet) return;

    // Calls a minute, by what's round you.
    const open = h.dungeon || h.isle ? 0 : 1, wild = open * (1 - h.town);
    const rates = {
      bird: open * dry * (day * (h.leafy * 8 + h.meadow * 4 + h.town * 1.5) + dawn * 10 * (h.leafy + h.meadow)),
      crow: open * dry * day * (h.meadow * 1.2 + h.leafy * 0.6 + h.town * 0.4),
      woodpecker: wild * dry * day * h.leafy * 0.8,
      hawk: wild * dry * day * h.rough * 1.5,
      crickets: open * (1 - rain * 0.7) * (night * 7 + dusk * 4) * (h.meadow + h.leafy * 0.7 + h.town * 0.5),
      owl: wild * night * h.leafy * 2,
      frog: open * h.wet * ((night + dusk) * 22 + day * 6) * (1 + rain * 0.6),
      whine: open * h.wet * day * (1 - rain) * 2,
      rooster: h.town * dawn * 7 + h.town * day * 0.25,
      hens: h.town * h.village * day * 2,
      dog: h.town * (1.2 + night * 0.6),
      anvil: h.town * band(hour, 8, 17.5, 0.3) * 1.6,
      howl: wild * night * (h.leafy + h.rough + h.meadow * 0.5) * 0.5,
      drip: h.dungeon ? 14 : 0,
      moan: h.dungeon ? 0.8 : 0,
    };
    for (const name in rates) {
      this.timers[name] = (this.timers[name] ?? Math.random() * 6) - dt;
      if (this.timers[name] > 0) continue;
      const r = rates[name] * inside;
      if (r > 0.01 && Math.random() < dt * r / 60) this.call(name, where);
    }
    // The hour bell, in a town with a chapel, from 6 in the morning till 9 at night.
    const hr = Math.floor(hour);
    if (this.lastHour !== null && hr !== this.lastHour && h.chapel && hr >= 6 && hr <= 21) this.call('bell', where);
    this.lastHour = hr;
  }

  // One call, from somewhere round you.
  call(name, where) {
    const spot = SPOTS[name];
    const a = Math.random() * Math.PI * 2, d = spot.near[0] + Math.random() * (spot.near[1] - spot.near[0]);
    const me = hearer();
    const o = voice([me.x + Math.cos(a) * d, me.y + (name === 'hawk' ? 25 : 0), me.z + Math.sin(a) * d], spot.vol, spot.near[1] + 25, 7);
    // Too quiet, or too much going on: try again soon.
    if (!o) { this.timers[name] = 1; return; }
    note(name);
    const len = CALLS[name](o, audio().currentTime);
    this.timers[name] = len + 0.5 + Math.random() * 1.5;
  }

  // What's round (x, z): each 0..1, so one fades into the next.
  sense({ x, z, land, pocket }) {
    const h = { rough: 0, wet: 0, leafy: 0, meadow: 0, water: 0, town: 0, village: 0, chapel: false, dungeon: pocket === 'dungeon', isle: pocket === 'isle' };
    if (pocket || !land?.weights) return h;
    // Biomes, averaged over a few spots round you so the edges blend.
    for (const [ox, oz] of [[0, 0], [25, 0], [-25, 0], [0, 25], [0, -25]]) {
      const w = land.weights(x + ox, z + oz);
      h.rough += w.rough / 5; h.wet += w.wet / 5; h.leafy += w.leafy * (1 - w.wet) * (1 - w.rough) / 5;
    }
    h.meadow = Math.max(0, 1 - h.rough - h.wet - h.leafy);
    const m = land.map;
    if (m) {
      const river = m.riverAt(x, z), lake = m.lakeAt(x, z);
      if (river) h.water = Math.max(h.water, 1 - smooth(river.w / 2, river.w / 2 + 35, river.d));
      if (lake) h.water = Math.max(h.water, 0.6 * (1 - smooth(lake.lake.r, lake.lake.r + 30, lake.d)));
      const town = m.nearest(x, z, ['city', 'village']);
      if (town) {
        const d = Math.hypot(town.x - x, town.z - z);
        h.town = 1 - smooth(town.r ?? 40, (town.r ?? 40) + 70, d);
        h.village = town.kind === 'village' ? 1 : 0.4;
        h.chapel = h.town > 0.3;
      }
    }
    // Towns are less wild.
    h.leafy *= 1 - h.town * 0.7;
    h.meadow *= 1 - h.town * 0.5;
    return h;
  }
}
