// Fire from the flame glove: a flickering line of flame with billowing fire
// puffs riding along it, a warm light on everything nearby, and a splash of
// flame wherever it hits.
//
// It's drawn the way PS1 games drew fire: flat sprites that always face the
// camera, painted with a few hand-made flame frames, blended additively (see
// renderer.js), so where they overlap near the hand they burn out to white.
//
//   core   the "line": where the flame first touches something (or its
//          full range), worked out every frame along the exact aim. It
//          places the light and decides who gets burnt. It can also be
//          drawn as a bright wobbling ribbon (`showLine`); the flame glove
//          leaves that off, but a spark or lightning effect could use it.
//   puffs  sprites shot out of the glove that swell, cool from white-yellow
//          through orange to red, drift up, and spread out when they hit
//          something. They lag the aim a touch, so sweeping leaves a trail.
//   light  one point light at the glove and one where the flame lands.
//
// Anyone the flame touches is burnt (damage, and a flinch) at most every
// BURN_EVERY seconds, so holding the fire on someone keeps them reeling.
// Each fire-breather has their own Flames; it never burns its owner.

import { Mesh } from './mesh.js';
import { Texture, hash, fbm } from './texture.js';
import { pointHit } from './arrows.js';
import { strike } from './combat.js';

const SPEED = 13;        // m/s the puffs travel
const RATE = 75;         // puffs per second while firing
const SPREAD = 0.05;     // radians of random spread
const MAX_PUFFS = 420;
const BURN_EVERY = 0.35; // seconds between burns for someone in the flame
const STEP = 0.08;       // metres between collision checks along the line
const LIFT = 1.6;        // m/s^2 hot air rises

// --- Textures ----------------------------------------------------------------

// Puff sprites: a 4x4 sheet of 16x16 frames. Columns are different flame
// shapes (flickered between), rows are how hot it is: white-yellow, yellow-
// orange, orange, deep red. Black is see-through when drawn additively.
const HEAT = [[255, 236, 170], [255, 176, 64], [236, 96, 26], [150, 34, 14]];
function puffTexture() {
  const tex = new Texture(64);
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const dx = (x - 7.5) / 7.5, dy = (y - 7.5) / 7.5;
      // Tongues of flame: noise eats into the edge, more towards the top.
      const n = fbm(x / 16 + col * 0.37, y / 16 + col * 0.21, 3, 40 + col, 2);
      const d = Math.hypot(dx * 1.05, dy * (dy < 0 ? 0.85 : 1.1));
      let k = 1 - d - (n - 0.5) * 0.9;
      k = Math.max(0, Math.min(1, k * 1.6));
      const c = HEAT[row];
      const hot = k * k * 0.55; // dim: they stack up where they overlap
      tex.set(col * 16 + x, row * 16 + y, c[0] * hot, c[1] * hot, c[2] * hot);
    }
    // Keep a black border so neighbouring frames never bleed in.
    for (let i = 0; i < 16; i++) {
      tex.set(col * 16 + i, row * 16, 0, 0, 0); tex.set(col * 16 + i, row * 16 + 15, 0, 0, 0);
      tex.set(col * 16, row * 16 + i, 0, 0, 0); tex.set(col * 16 + 15, row * 16 + i, 0, 0, 0);
    }
  }
  return tex;
}

// Core streak: bright down the middle, dark at the sides (u), with flame
// licks along its length (v). Tiles along v, so it can scroll.
function coreTexture() {
  const tex = new Texture(32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const across = 1 - Math.abs(x - 15.5) / 16;
    const n = fbm(x / 32, y / 32, 4, 55, 3);
    let k = across * 1.5 - 0.35 + (n - 0.5) * 1.1;
    k = Math.max(0, Math.min(1, k));
    const hot = k * k * 0.8;
    const white = Math.max(0, k - 0.8) * 4;
    tex.set(x, y, 255 * hot, (120 + 100 * white) * hot, (30 + 120 * white) * hot);
  }
  return tex;
}

let puffTex = null, coreTex = null;

// --- The fire ----------------------------------------------------------------

const add = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

export class Flames {
  // `showLine`: draw the core as a bright ribbon as well as the puffs.
  constructor({ showLine = false } = {}) {
    this.showLine = showLine;
    puffTex = puffTex || puffTexture();
    coreTex = coreTex || coreTexture();
    this.puffs = [];     // { p, v, age, life, size, seed, splat }
    this.core = null;    // this frame's line: { from, dir, len, end, hit }
    this.burnt = new Map(); // body -> seconds until it can be burnt again
    this.owner = null;   // who's breathing it (never burnt by it)
    this.damage = 0;     // per burn
    this.carry = 0;      // fractional puffs owed from last frame
    this.time = 0;
    this.glow = 0;       // 0..1, fades the lights in and out
  }

  // Breathe fire this frame from `from` along unit `dir`, reaching up to
  // `range` metres; `owner` breathes it, each burn does `damage`.
  fire(from, dir, range, dt, scene, bodies, owner, damage) {
    this.owner = owner;
    this.damage = damage;
    // The line: march out until it touches something.
    let len = range, hit = null;
    for (let t = STEP; t < range; t += STEP) {
      hit = pointHit(add(from, dir, t), scene, bodies, owner);
      if (hit) { len = t; break; }
    }
    this.core = { from, dir, len, end: add(from, dir, len), hit };
    if (hit?.body) this.burn(hit.body, dir);

    // Puffs.
    this.carry += RATE * dt;
    while (this.carry >= 1) {
      this.carry--;
      const s = Math.random();
      // Random direction in a narrow cone round `dir`.
      const side = norm(cross(dir, Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const up = cross(side, dir);
      const a = Math.random() * Math.PI * 2, r = Math.random() * SPREAD;
      const d = norm(add(add(dir, side, Math.cos(a) * r), up, Math.sin(a) * r));
      const speed = SPEED * (0.85 + Math.random() * 0.3);
      this.puffs.push({
        // Spread the launches through the frame so they don't bunch up.
        p: add(from, d, speed * dt * Math.random()),
        v: [d[0] * speed, d[1] * speed, d[2] * speed],
        age: 0, life: (range / speed) * (0.75 + Math.random() * 0.3),
        size: 0.85 + Math.random() * 0.4, seed: s * 1000 | 0, splat: false,
      });
    }
    if (this.puffs.length > MAX_PUFFS) this.puffs.splice(0, this.puffs.length - MAX_PUFFS);
  }

  burn(body, dir) {
    if ((this.burnt.get(body) ?? 0) > 0) return;
    const h = Math.hypot(dir[0], dir[2]) || 1;
    strike(body, { amount: this.damage, dx: dir[0] / h, dz: dir[2] / h, by: this.owner, kind: 'flame' });
    this.burnt.set(body, BURN_EVERY);
  }

  // Call once a frame, after any fire(). `firing` false lets the line go
  // out; the puffs already in the air finish their flight.
  update(dt, scene, bodies, firing) {
    this.time += dt;
    if (!firing) this.core = null;
    this.glow += ((firing ? 1 : 0) - this.glow) * Math.min(1, dt * (firing ? 18 : 6));
    for (const [npc, t] of this.burnt) this.burnt.set(npc, t - dt);

    this.puffs = this.puffs.filter((f) => {
      f.age += dt;
      if (f.age >= f.life) return false;
      const drag = f.splat ? 4 : 0.6;
      f.v[0] -= f.v[0] * drag * dt; f.v[2] -= f.v[2] * drag * dt;
      f.v[1] += (LIFT - f.v[1] * drag) * dt;
      const next = add(f.p, f.v, dt);
      if (!f.splat) {
        const hit = pointHit(next, scene, bodies, this.owner);
        if (hit) {
          // Splash: stop at the surface, spill sideways and up, flare and die.
          if (hit.body) this.burn(hit.body, norm(f.v));
          const sp = Math.hypot(...f.v);
          f.v = [(Math.random() - 0.5) * sp * 0.35, 0.6 + Math.random() * 1.2, (Math.random() - 0.5) * sp * 0.35];
          f.splat = true;
          f.life = Math.min(f.life, f.age + 0.22 + Math.random() * 0.18);
          f.size *= 1.25;
          return true;
        }
      }
      f.p = next;
      return true;
    });
  }

  // Warm lights for the renderer (pushed onto renderer.lights).
  lights(out) {
    if (this.glow < 0.02) return;
    const flick = 0.8 + 0.2 * Math.sin(this.time * 37) * Math.sin(this.time * 23 + 1);
    if (this.core) {
      out.push({ pos: this.core.from, color: [1.0 * flick * this.glow, 0.5 * flick * this.glow, 0.12 * this.glow], radius: 3.2 });
      const end = this.core.hit ? add(this.core.from, this.core.dir, this.core.len - 0.25) : this.core.end;
      out.push({ pos: end, color: [1.8 * flick * this.glow, 0.85 * flick * this.glow, 0.2 * this.glow], radius: 4.5 });
    }
  }

  draw(renderer) {
    const v = renderer.view;
    const right = [v[0], v[4], v[8]], up = [v[1], v[5], v[9]];
    // Camera position from the view matrix (inverse of a rigid transform).
    const eye = [
      -(v[0] * v[12] + v[1] * v[13] + v[2] * v[14]),
      -(v[4] * v[12] + v[5] * v[13] + v[6] * v[14]),
      -(v[8] * v[12] + v[9] * v[13] + v[10] * v[14]),
    ];
    if (this.core && this.showLine) renderer.drawMesh(this.coreMesh(eye), IDENTITY);
    if (this.puffs.length) renderer.drawMesh(this.puffMesh(right, up), IDENTITY);
  }

  // The line: a camera-facing ribbon in short segments whose middles wobble,
  // widening from a pencil-thin jet at the glove. The texture scrolls along
  // it so the flame streams outward.
  coreMesh(eye) {
    const { from, dir, len } = this.core;
    const m = new Mesh(coreTex);
    m.additive = true;
    const n = Math.max(2, Math.ceil(len / 0.5));
    const scroll = -this.time * 6;
    const side = norm(cross(dir, [0, 1, 0]));
    const lift = cross(side, dir);
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const t = i / n, d = t * len;
      const wob = i === 0 || i === n ? 0 : 0.035 + 0.05 * t;
      const seed = Math.floor(this.time * 24);
      const ox = (hash(i, seed, 61) - 0.5) * 2 * wob, oy = (hash(i, seed, 62) - 0.5) * 2 * wob;
      const p = add(add(add(from, dir, d), side, ox), lift, oy + 0.12 * t * t);
      const toEye = norm([eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]]);
      const s = norm(cross(dir, toEye));
      const w = (0.012 + 0.09 * Math.sqrt(t)) * (0.85 + 0.3 * hash(i, seed, 63));
      const vv = d / 1.2 + scroll;
      const a = m.addVertex(p[0] - s[0] * w, p[1] - s[1] * w, p[2] - s[2] * w, 0, vv);
      const b = m.addVertex(p[0] + s[0] * w, p[1] + s[1] * w, p[2] + s[2] * w, 1, vv);
      if (prev) m.addQuad(prev[0], prev[1], b, a);
      prev = [a, b];
    }
    return m;
  }

  puffMesh(right, up) {
    const m = new Mesh(puffTex);
    m.additive = true;
    for (const f of this.puffs) {
      const t = f.age / f.life;
      const row = Math.min(3, Math.floor(t * 4.2 + (f.splat ? 1 : 0)));
      // Flicker between flame shapes.
      const col = Math.floor(hash(f.seed, Math.floor(f.age * 22), 71) * 4);
      const size = f.size * (0.03 + 0.3 * Math.sqrt(t));
      const ang = f.seed + f.age * (f.seed & 1 ? 3 : -3);
      const c = Math.cos(ang) * size, s = Math.sin(ang) * size;
      const rx = [right[0] * c + up[0] * s, right[1] * c + up[1] * s, right[2] * c + up[2] * s];
      const ry = [up[0] * c - right[0] * s, up[1] * c - right[1] * s, up[2] * c - right[2] * s];
      const u0 = (col * 16 + 0.5) / 64, u1 = (col * 16 + 15.5) / 64;
      const v0 = (row * 16 + 0.5) / 64, v1 = (row * 16 + 15.5) / 64;
      const p = f.p;
      const q = [
        m.addVertex(p[0] - rx[0] - ry[0], p[1] - rx[1] - ry[1], p[2] - rx[2] - ry[2], u0, v1),
        m.addVertex(p[0] + rx[0] - ry[0], p[1] + rx[1] - ry[1], p[2] + rx[2] - ry[2], u1, v1),
        m.addVertex(p[0] + rx[0] + ry[0], p[1] + rx[1] + ry[1], p[2] + rx[2] + ry[2], u1, v0),
        m.addVertex(p[0] - rx[0] + ry[0], p[1] - rx[1] + ry[1], p[2] - rx[2] + ry[2], u0, v0),
      ];
      m.addQuad(q[0], q[1], q[2], q[3]);
    }
    return m;
  }
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
