// The outdoors: a world of rolling land grown from a seed, so everyone in a
// world walks the same hills, and a new world is a new place.
//
// The land is a height grid, one point every CELL metres, cut into CHUNK
// sized squares. A chunk is made the first time anything needs it: its
// heights and what grows on it (cheap data), then, when it comes into view,
// its meshes. Chunks far behind are thrown away again.
//
// Biomes come from a few slow, smooth noise maps laid over the world, so
// they blend into each other instead of meeting at a line:
//   meadow     rolling grass, a lone tree or bush now and then
//   forest     pines and broad-leaved trees, dark mossy floor
//   highlands  steep hills, heath and boulders, the odd standing stone
//   marsh      low and flat, shallow pools, reeds and dead trees
// Steep ground anywhere shows bare rock. Low ground floods to WATER, never
// deeper than you can wade.
//
// The ground is the same triangles the renderer draws, so groundY() puts
// feet, arrows and cameras exactly on it.
//
// Colliders are like the courtyard's (see collide.js) but `h` is now the
// world height of the top of the thing, since the ground isn't at 0.

import { Mesh } from './mesh.js';
import * as T from './naturetex.js';

export const CELL = 2;                  // metres between height points
export const CELLS = 8;                 // cells along a chunk's side
export const CHUNK = CELL * CELLS;      // 16 m
export const WATER = 0;                 // height of the water surface
export const WORLD_HALF = 540;          // the world is about 1 km across (saves keep within ±500 m)
const EDGE = 90;                        // mountains rise over the last 90 m
const KEEP = 14;                        // chunks further than this (in chunks) are dropped
export const SPAWN = { x: 0, z: 0, yaw: 0 };
const CLEARING = 9;                     // flat, open ground round the spawn point
const RING = 6.5;                       // standing stones round the spawn point

export const BIOMES = ['meadow', 'forest', 'highlands', 'marsh'];
const MEADOW = 0, FOREST = 1, HIGHLANDS = 2, MARSH = 3;

// --- The world in play ------------------------------------------------------

let active = null;
export function setWorld(w) { active = w; }
// Height of the ground at (x, z), in the world being played (0 with none).
export function groundY(x, z) { return active ? active.height(x, z) : 0; }

// --- Seeded noise -------------------------------------------------------------

function h2(x, z, s) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(s | 0, 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function noise(x, z, s) {
  const x0 = Math.floor(x), z0 = Math.floor(z);
  const fx = x - x0, fz = z - z0;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = h2(x0, z0, s), b = h2(x0 + 1, z0, s), c = h2(x0, z0 + 1, s), d = h2(x0 + 1, z0 + 1, s);
  const top = a + (b - a) * sx, bot = c + (d - c) * sx;
  return top + (bot - top) * sz;
}

function fbm(x, z, s, octaves) {
  let sum = 0, amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise(x, z, s + o * 101) * amp;
    norm += amp;
    amp *= 0.5;
    x *= 2.03; z *= 2.03;
  }
  return sum / norm;
}

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// A world's seed from its id, for worlds made before seeds were kept.
export function seedFromId(id) {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

// --- Textures (made once, shared by every world) -------------------------------

let TEX = null;
function textures() {
  if (TEX) return TEX;
  TEX = {
    grass: T.grassTexture(), forest: T.forestFloorTexture(), mud: T.mudTexture(), heath: T.heathTexture(),
    rock: T.rockTexture(), water: T.waterTexture(), bark: T.barkTexture(), dead: T.deadwoodTexture(),
    leaves: T.leavesTexture(), pine: T.pineTexture(), reed: T.reedTexture(),
  };
  return TEX;
}
const GROUND_TEX = ['grass', 'forest', 'heath', 'mud'];

// --- Building blocks for things that grow on the land ---------------------------

// A ring of corners round (cx, cz) at height y: `n` corners, radius r (or
// a function of the corner), turned by `rot`.
function ringAt(cx, y, cz, n, r, rot, dx = 0, dz = 0) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = rot - (k / n) * Math.PI * 2;
    const rr = typeof r === 'function' ? r(k) : r;
    out.push([cx + dx + Math.cos(a) * rr, y, cz + dz + Math.sin(a) * rr]);
  }
  return out;
}

// Sides between a bottom ring and a top ring of corners (same count, or a
// single apex for a point), plus a top cap if asked. Rings go clockwise
// seen from above, which makes the outsides face out.
function prism(m, bottom, top, { cap = true, base = false, texScale = 1 } = {}) {
  const n = bottom.length;
  let u = 0;
  const y0 = bottom[0][1];
  for (let k = 0; k < n; k++) {
    const b0 = bottom[k], b1 = bottom[(k + 1) % n];
    const w = Math.hypot(b1[0] - b0[0], b1[2] - b0[2]) / texScale;
    if (top.length === 1) {
      const t = top[0];
      m.addTri(
        m.addVertex(b0[0], b0[1], b0[2], u, 0),
        m.addVertex(b1[0], b1[1], b1[2], u + w, 0),
        m.addVertex(t[0], t[1], t[2], u + w / 2, -(t[1] - y0) / texScale));
    } else {
      const t0 = top[k], t1 = top[(k + 1) % n];
      m.addQuad(
        m.addVertex(b0[0], b0[1], b0[2], u, -(b0[1] - y0) / texScale),
        m.addVertex(b1[0], b1[1], b1[2], u + w, -(b1[1] - y0) / texScale),
        m.addVertex(t1[0], t1[1], t1[2], u + w, -(t1[1] - y0) / texScale),
        m.addVertex(t0[0], t0[1], t0[2], u, -(t0[1] - y0) / texScale));
    }
    u += w;
  }
  const fan = (ring, flip) => {
    const idx = ring.map((p) => m.addVertex(p[0], p[1], p[2], p[0] / texScale, p[2] / texScale));
    for (let k = 1; k < idx.length - 1; k++) {
      if (flip) m.addTri(idx[0], idx[k + 1], idx[k]); else m.addTri(idx[0], idx[k], idx[k + 1]);
    }
  };
  if (cap && top.length > 2) fan(top, false);
  if (base) fan(bottom, true);
}

// --- A world -------------------------------------------------------------------

export class World {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.tex = textures();
    this.chunks = new Map();     // key -> chunk data (heights, biomes, things, colliders, meshes)
    this.objects = [];           // meshes to draw this frame (see update)
    this.colliders = [];         // colliders round the player (for walking and the camera)
    this.ceilings = [];          // nothing to stand under out here
    this.spawn = SPAWN;
    this.at = null;              // the chunk the colliders were gathered round
    // The spawn clearing sits at the height the land would have there,
    // kept above the water.
    this.spawnH = Math.max(WATER + 0.8, this.landHeight(SPAWN.x, SPAWN.z, false));
  }

  // How much of each biome is at (x, z), 0..1 each.
  weights(x, z) {
    const s = this.seed;
    const d = Math.hypot(x - SPAWN.x, z - SPAWN.z);
    const clear = smooth(CLEARING + 8, CLEARING, d);
    // No mountains right by the spawn point: you arrive in gentler land.
    const rough = smooth(0.54, 0.68, fbm(x / 300, z / 300, s + 11, 2)) * (1 - 0.85 * smooth(80, 30, d));
    const wet = smooth(0.56, 0.68, fbm(x / 240, z / 240, s + 23, 2)) * (1 - clear) * (1 - rough * 0.8);
    const leafy = smooth(0.47, 0.57, fbm(x / 140, z / 140, s + 37, 2)) * (1 - rough * 0.6);
    return { rough, wet, leafy, clear };
  }

  biomeAt(x, z) {
    const w = this.weights(x, z);
    return w.wet > 0.5 ? MARSH : w.rough > 0.5 ? HIGHLANDS : w.leafy > 0.5 ? FOREST : MEADOW;
  }

  // The land's height straight from the noise (the grid points use this).
  landHeight(x, z, clearing = true) {
    const s = this.seed, w = this.weights(x, z);
    let h = (fbm(x / 160, z / 160, s + 1, 4) - 0.5) * 12 + 1.8;
    h += (noise(x / 9, z / 9, s + 3) - 0.5) * 0.7;
    const ridge = 1 - Math.abs(fbm(x / 95, z / 95, s + 5, 3) * 2 - 1);
    h += w.rough * (ridge * ridge * 22 + 2);
    // Marsh: sinks to just round the water line (pools and mud banks).
    h = lerp(h, WATER - 0.08 + (noise(x / 7, z / 7, s + 7) - 0.5) * 1.3, smooth(0.2, 0.6, w.wet));
    if (clearing && w.clear > 0) h = lerp(h, this.spawnH, w.clear);
    h = Math.max(h, WATER - 0.7);
    const d = Math.max(Math.abs(x), Math.abs(z)) - (WORLD_HALF - EDGE);
    if (d > 0) h += (d / EDGE) ** 2 * 45 + (noise(x / 12, z / 12, s + 9) - 0.5) * 4 * Math.min(1, d / 20);
    return h;
  }

  // Height of the ground at (x, z): on the same triangles that are drawn.
  height(x, z) {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const c = this.data(cx, cz);
    let fx = (x - c.x0) / CELL, fz = (z - c.z0) / CELL;
    const i = Math.min(CELLS - 1, Math.floor(fx)), j = Math.min(CELLS - 1, Math.floor(fz));
    fx -= i; fz -= j;
    const H = c.h, r = j * (CELLS + 1) + i;
    const h00 = H[r], h10 = H[r + 1], h01 = H[r + CELLS + 1], h11 = H[r + CELLS + 2];
    // Each cell is split along its (x0,z0)-(x1,z1) diagonal.
    return fx > fz
      ? h00 + (h10 - h00) * fx + (h11 - h10) * fz
      : h00 + (h01 - h00) * fz + (h11 - h01) * fx;
  }

  // Colliders that could be at (x, z) (what's in its chunk, plus anything
  // from next door that pokes over the edge).
  collidersAt(x, z) {
    return this.ready(Math.floor(x / CHUNK), Math.floor(z / CHUNK)).cols;
  }

  // A chunk with its neighbours made too, so it knows about everything of
  // theirs that pokes over into it.
  ready(cx, cz) {
    const c = this.data(cx, cz);
    if (!c.linked) {
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.data(cx + dx, cz + dz);
      c.linked = true;
    }
    return c;
  }

  // Chunk data: heights, biomes, what grows there and their colliders.
  data(cx, cz) {
    const key = cx * 100003 + cz;
    let c = this.chunks.get(key);
    if (c) return c;
    c = { cx, cz, x0: cx * CHUNK, z0: cz * CHUNK, h: new Float32Array((CELLS + 1) ** 2), cell: new Uint8Array(CELLS * CELLS), things: [], cols: [], meshes: null };
    this.chunks.set(key, c);
    for (let j = 0; j <= CELLS; j++) for (let i = 0; i <= CELLS; i++) {
      c.h[j * (CELLS + 1) + i] = this.landHeight(c.x0 + i * CELL, c.z0 + j * CELL);
    }
    this.grow(c);
    // Colliders from neighbouring chunks that reach into this one.
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const n = this.chunks.get((cx + dx) * 100003 + cz + dz);
      if (!n) continue;
      for (const col of n.own) if (touches(col, c) && !c.cols.includes(col)) c.cols.push(col);
      for (const col of c.own) if (touches(col, n) && !n.cols.includes(col)) n.cols.push(col);
    }
    return c;
  }

  // Decide the ground texture of each cell and what grows in it.
  grow(c) {
    const s = this.seed;
    c.own = [];
    const things = c.things;
    const add = (thing, col) => { things.push(thing); if (col) { c.own.push(col); c.cols.push(col); } };
    for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) {
      const x = c.x0 + i * CELL, z = c.z0 + j * CELL;
      const r = j * (CELLS + 1) + i;
      const hs = [c.h[r], c.h[r + 1], c.h[r + CELLS + 1], c.h[r + CELLS + 2]];
      const lo = Math.min(...hs), hi = Math.max(...hs);
      const w = this.weights(x + CELL / 2, z + CELL / 2);
      const biome = w.wet > 0.5 ? MARSH : w.rough > 0.5 ? HIGHLANDS : w.leafy > 0.5 ? FOREST : MEADOW;
      const steep = hi - lo > 1.5;
      c.cell[j * CELLS + i] = steep ? 4 : hi < WATER + 0.05 && biome !== MARSH ? MARSH : biome;

      // What grows here, if anything. Not in the spawn clearing, not on
      // cliffs, and only reeds stand in the water.
      if (w.clear > 0.2 || steep) continue;
      const gx = Math.round(x / CELL), gz = Math.round(z / CELL);
      const roll = h2(gx, gz, s + 1), pick = h2(gx, gz, s + 2);
      const px = x + 0.35 + h2(gx, gz, s + 3) * 1.3, pz = z + 0.35 + h2(gx, gz, s + 4) * 1.3;
      const ground = this.cellHeight(c, px, pz);
      const wetFeet = ground < WATER + 0.08;
      const size = 0.8 + h2(gx, gz, s + 5) * 0.5, rot = h2(gx, gz, s + 6) * Math.PI;
      const t = { x: px, z: pz, y: ground, size, rot, seed: (gx * 31 + gz) | 0 };
      const chance = [
        // meadow, forest, highlands, marsh
        { tree: 0.012, pine: 0.004, bush: 0.03, rock: 0.008 },
        { tree: 0.05, pine: 0.1, bush: 0.04, rock: 0.006 },
        { tree: 0, pine: 0.018, bush: 0.012, rock: 0.07, stone: 0.004 },
        { dead: 0.03, bush: 0.012, reeds: 0.14 },
      ][biome];
      let acc = 0;
      const kind = Object.entries(chance).find(([, p]) => roll < (acc += p))?.[0];
      if (!kind) continue;
      if (wetFeet && kind !== 'reeds' && kind !== 'dead') continue;
      if (kind === 'reeds' && ground > WATER + 0.6) continue;
      t.kind = kind;
      if (kind === 'tree') add(t, { type: 'circle', x: px, z: pz, r: 0.3 * size, h: ground + 5 * size });
      else if (kind === 'pine') add(t, { type: 'circle', x: px, z: pz, r: 0.28 * size, h: ground + 6.5 * size });
      else if (kind === 'dead') add(t, { type: 'circle', x: px, z: pz, r: 0.22 * size, h: ground + 3.5 * size });
      else if (kind === 'rock') { t.size = 0.5 + pick * 1.2; add(t, { type: 'circle', x: px, z: pz, r: 0.75 * t.size, h: ground + 0.9 * t.size }); }
      else if (kind === 'stone') add(t, { type: 'circle', x: px, z: pz, r: 0.4, h: ground + 2.4 * size });
      else add(t, null); // bushes and reeds: walk through them
    }
    // The ring of standing stones round the spawn point.
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + 0.3;
      const px = SPAWN.x + Math.cos(a) * RING, pz = SPAWN.z + Math.sin(a) * RING;
      if (Math.floor(px / CHUNK) !== c.cx || Math.floor(pz / CHUNK) !== c.cz) continue;
      const fallen = k === 4;
      const t = { kind: fallen ? 'fallen' : 'stone', x: px, z: pz, y: this.cellHeight(c, px, pz), size: 1.15 - (k % 3) * 0.08, rot: -a, seed: k };
      add(t, fallen
        ? { type: 'circle', x: px, z: pz, r: 0.7, h: t.y + 0.7 }
        : { type: 'circle', x: px, z: pz, r: 0.45, h: t.y + 2.4 * t.size });
    }
  }

  // Ground height inside a chunk being made (before it's in the map).
  cellHeight(c, x, z) {
    let fx = (x - c.x0) / CELL, fz = (z - c.z0) / CELL;
    const i = Math.max(0, Math.min(CELLS - 1, Math.floor(fx))), j = Math.max(0, Math.min(CELLS - 1, Math.floor(fz)));
    fx -= i; fz -= j;
    const H = c.h, r = j * (CELLS + 1) + i;
    const h00 = H[r], h10 = H[r + 1], h01 = H[r + CELLS + 1], h11 = H[r + CELLS + 2];
    return fx > fz ? h00 + (h10 - h00) * fx + (h11 - h10) * fz : h00 + (h01 - h00) * fz + (h11 - h01) * fx;
  }

  // Once a frame: pick the chunks to draw round the camera at (x, z) out to
  // `far` metres, make the meshes of any new ones (a few per frame, nearest
  // first, so walking doesn't stutter), and gather the colliders round the
  // player at (px, pz).
  update(x, z, far, px = x, pz = z, budget = 2) {
    const reach = far + CHUNK * 0.75;
    const n = Math.ceil(reach / CHUNK);
    const ccx = Math.floor(x / CHUNK), ccz = Math.floor(z / CHUNK);
    const want = [];
    for (let dz = -n; dz <= n; dz++) for (let dx = -n; dx <= n; dx++) {
      const cx = ccx + dx, cz = ccz + dz;
      const mx = (cx + 0.5) * CHUNK - x, mz = (cz + 0.5) * CHUNK - z;
      const d = Math.hypot(mx, mz);
      if (d < reach) want.push([d, cx, cz]);
    }
    want.sort((a, b) => a[0] - b[0]);
    const objects = [];
    for (const [, cx, cz] of want) {
      const c = this.data(cx, cz);
      if (!c.meshes) {
        if (budget <= 0) continue;
        budget--;
        this.build(c);
      }
      for (const m of c.meshes) objects.push(m);
    }
    this.objects = objects;

    // Colliders round the player: their chunk and the eight around it.
    const pcx = Math.floor(px / CHUNK), pcz = Math.floor(pz / CHUNK);
    const at = pcx * 100003 + pcz;
    if (at !== this.at) {
      this.at = at;
      const set = new Set();
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        for (const col of this.ready(pcx + dx, pcz + dz).cols) set.add(col);
      }
      this.colliders = [...set];
      // Forget chunks far away.
      for (const [key, c] of this.chunks) {
        if (Math.max(Math.abs(c.cx - pcx), Math.abs(c.cz - pcz)) > KEEP) this.chunks.delete(key);
      }
    }
  }

  // Make a chunk's meshes: the ground (one mesh per ground texture), water,
  // and everything growing on it (one mesh per texture).
  build(c) {
    const tex = this.tex;
    const byTex = new Map();
    const mesh = (name) => {
      let m = byTex.get(name);
      if (!m) byTex.set(name, m = new Mesh(tex[name]));
      return m;
    };
    const S = 4; // metres per repeat of a ground texture
    for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) {
      const r = j * (CELLS + 1) + i;
      const x0 = c.x0 + i * CELL, z0 = c.z0 + j * CELL, x1 = x0 + CELL, z1 = z0 + CELL;
      const h00 = c.h[r], h10 = c.h[r + 1], h01 = c.h[r + CELLS + 1], h11 = c.h[r + CELLS + 2];
      const kind = c.cell[j * CELLS + i];
      const m = mesh(kind === 4 ? 'rock' : GROUND_TEX[kind]);
      const u0 = (i * CELL) / S, u1 = ((i + 1) * CELL) / S, v0 = (j * CELL) / S, v1 = ((j + 1) * CELL) / S;
      const a = m.addVertex(x0, h00, z0, u0, v0), b = m.addVertex(x1, h10, z0, u1, v0);
      const cc = m.addVertex(x1, h11, z1, u1, v1), d = m.addVertex(x0, h01, z1, u0, v1);
      // Facing up; split along a-cc (see height()).
      m.addTri(a, cc, b);
      m.addTri(a, d, cc);
      if (Math.min(h00, h10, h01, h11) < WATER) {
        const w = mesh('water');
        const wa = w.addVertex(x0, WATER, z0, u0, v0), wb = w.addVertex(x1, WATER, z0, u1, v0);
        const wc = w.addVertex(x1, WATER, z1, u1, v1), wd = w.addVertex(x0, WATER, z1, u0, v1);
        w.addTri(wa, wc, wb);
        w.addTri(wa, wd, wc);
      }
    }
    for (const t of c.things) grower[t.kind](mesh, t);
    c.meshes = [...byTex.values()].map((m) => m.computeBounds());
  }
}

function touches(col, c) {
  const pad = col.r + 0.5;
  return col.x > c.x0 - pad && col.x < c.x0 + CHUNK + pad && col.z > c.z0 - pad && col.z < c.z0 + CHUNK + pad;
}

// How each kind of thing is built. `mesh(name)` is the chunk's mesh for
// that texture; t = { x, z, y (ground), size, rot, seed }.
const grower = {
  // Broad-leaved tree: a tapering trunk and two blocky crowns.
  tree(mesh, t) {
    const s = t.size, y = t.y - 0.2;
    prism(mesh('bark'), ringAt(t.x, y, t.z, 4, 0.3 * s, t.rot), ringAt(t.x, y + 2.6 * s, t.z, 4, 0.2 * s, t.rot), { cap: false, texScale: 1.5 });
    const crown = (y0, y1, r0, r1, rot) => prism(mesh('leaves'), ringAt(t.x, y0, t.z, 6, r0, rot), ringAt(t.x, y1, t.z, 6, r1, rot), { base: true, texScale: 2 });
    crown(y + 2.0 * s, y + 3.9 * s, 1.7 * s, 1.4 * s, t.rot);
    crown(y + 3.9 * s, y + 5.0 * s, 1.2 * s, 0.6 * s, t.rot + 0.5);
  },
  // Pine: a thin trunk and three stacked cones of needles.
  pine(mesh, t) {
    const s = t.size, y = t.y - 0.2;
    prism(mesh('bark'), ringAt(t.x, y, t.z, 4, 0.22 * s, t.rot), ringAt(t.x, y + 2.2 * s, t.z, 4, 0.14 * s, t.rot), { cap: false, texScale: 1.5 });
    const tiers = [[1.3, 3.6, 1.6], [2.9, 5.2, 1.2], [4.4, 6.7, 0.8]];
    tiers.forEach(([a, b, r], k) => {
      prism(mesh('pine'), ringAt(t.x, y + a * s, t.z, 5, r * s, t.rot + k * 0.6), [[t.x, y + b * s, t.z]], { base: true, texScale: 2 });
    });
  },
  // Dead tree: a bare grey trunk with two crooked branches.
  dead(mesh, t) {
    const s = t.size, y = t.y - 0.3, m = mesh('dead');
    prism(m, ringAt(t.x, y, t.z, 4, 0.22 * s, t.rot), ringAt(t.x, y + 3.4 * s, t.z, 4, 0.08 * s, t.rot, 0.2 * s, 0.1 * s), { texScale: 1.5 });
    for (const [h, a, l] of [[1.8, t.rot, 1.2], [2.5, t.rot + 2.6, 0.9]]) {
      const bx = Math.cos(a) * l * s, bz = Math.sin(a) * l * s;
      prism(m, ringAt(t.x, y + h * s, t.z, 3, 0.09 * s, a), ringAt(t.x, y + (h + 0.9) * s, t.z, 3, 0.03 * s, a, bx, bz), { texScale: 1.5 });
    }
  },
  // A low leafy lump.
  bush(mesh, t) {
    const s = t.size * 0.8, y = t.y - 0.1;
    prism(mesh('leaves'), ringAt(t.x, y, t.z, 5, 0.7 * s, t.rot), ringAt(t.x, y + 0.8 * s, t.z, 5, 0.35 * s, t.rot + 0.4), { texScale: 1.5 });
  },
  // Boulder: a lumpy stone, wider in the middle, half buried.
  rock(mesh, t) {
    const s = t.size, y = t.y - 0.3 * s, m = mesh('rock');
    const lump = (k) => (0.75 + ((t.seed * 7 + k * 13) % 5) * 0.08) * s;
    const mid = ringAt(t.x, y + 0.55 * s, t.z, 5, lump, t.rot);
    prism(m, ringAt(t.x, y, t.z, 5, (k) => lump(k) * 0.8, t.rot), mid, { cap: false, texScale: 1.5 });
    prism(m, mid, ringAt(t.x, y + 1.2 * s, t.z, 5, (k) => lump(k + 2) * 0.45, t.rot + 0.3), { texScale: 1.5 });
  },
  // Standing stone: tall, tapering, a little lean.
  stone(mesh, t) {
    const s = t.size, y = t.y - 0.3;
    prism(mesh('rock'), ringAt(t.x, y, t.z, 4, 0.5, t.rot), ringAt(t.x, y + 2.7 * s, t.z, 4, 0.32, t.rot + 0.1, 0.08, 0.05), { texScale: 1.5 });
  },
  // A standing stone that fell over: a long block on its side.
  fallen(mesh, t) {
    const y = t.y - 0.15, ca = Math.cos(t.rot), sa = Math.sin(t.rot);
    const pts = [[-1.3, -0.45], [1.3, -0.45], [1.3, 0.45], [-1.3, 0.45]].map(([a, b]) => [t.x + a * ca - b * sa, y, t.z + a * sa + b * ca]);
    const bottom = [pts[0], pts[3], pts[2], pts[1]];
    prism(mesh('rock'), bottom, bottom.map((p) => [p[0], y + 0.8, p[2]]), { texScale: 1.5 });
  },
  // A clump of reeds: thin pointed stalks.
  reeds(mesh, t) {
    const m = mesh('reed');
    for (let k = 0; k < 4; k++) {
      const a = t.rot + k * 1.7, d = 0.25 + (k % 2) * 0.2;
      const x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
      prism(m, ringAt(x, t.y - 0.1, z, 3, 0.06, a), [[x + Math.cos(a) * 0.15, t.y + (1.0 + (k % 3) * 0.3) * t.size, z + Math.sin(a) * 0.15]], { texScale: 1 });
    }
  },
};
