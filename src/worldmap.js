// The world map: the big picture of a world, worked out from its seed
// before any of the land is grown. Everyone in a world gets the very same
// map, because it's made only from the seed.
//
//   regions   the lands the world is split into, each with a name
//   rivers    running downhill from the hills to the lakes and marshes,
//             wider the more water they carry (always shallow enough to wade)
//   lakes     where a river has nowhere lower to go
//   places    cities, villages, ruins, dungeons and stone circles, each with
//             a name, the region it's in and the flat ground it sits on
//   roads     between the cities and villages, along the easiest ground
//
// The land (terrain.js) asks the map what's at a point: is there a road
// here (flatten it, make it dirt), a river (cut a channel, fill it with
// water), a place (level the ground)? The map keeps everything in 64 m
// buckets so those questions are quick.
//
// Later steps build on this data (who lives where, rumours of places,
// dungeons); `summary()` gives it as plain data.

import { makeRng, Namer } from './names.js';
import { noise, h2 } from './noise.js';

export const STEP = 32;          // metres between the map's height samples
const BUCKET = 64;               // metres per lookup bucket
const RIVER_FLOW = 40;           // cells of land draining through a spot before it's a river
const SITE_BLEND = 22;
export const RIVER_REACH = 22;     // metres beyond a river's edge that its valley can cut into the land           // metres over which a place's level ground blends into the land

// How big each kind of place is (radius of its level ground, in metres).
export const PLACE_SIZE = { city: 50, village: 36, ruin: 11, dungeon: 9, stones: 10, ancient: 22 };

// Browsers can differ in the last digit of sin, cos and atan2. Anything a
// later choice depends on is rounded first, so every player's browser
// makes the same choices from the same seed.
export const ANCIENT_NAMES = ['THE OBSIDIAN STAIR', 'THE SUN COURT', 'THE ROOT GATE'];
export const quantize = (v) => Math.round(v * 1e6) / 1e6;

// A tiny binary heap of numbers (cell indices) keyed by a Float64Array.
class Heap {
  constructor(key) { this.key = key; this.a = []; }
  get size() { return this.a.length; }
  push(v) {
    const a = this.a, k = this.key;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[a[p]] <= k[v]) break;
      a[i] = a[p]; i = p;
    }
    a[i] = v;
  }
  pop() {
    const a = this.a, k = this.key, top = a[0], last = a.pop();
    if (a.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mv = last;
        if (l < a.length && k[a[l]] < k[mv]) { m = l; mv = a[l]; }
        if (r < a.length && k[a[r]] < k[mv]) { m = r; mv = a[r]; }
        if (m === i) break;
        a[i] = a[m]; i = m;
      }
      a[i] = last;
    }
    return top;
  }
}

const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

// Smooth a polyline of {x, z, ...} points by cutting corners (Chaikin),
// keeping both ends. Other number fields are blended too.
function chaikin(pts, times) {
  for (let t = 0; t < times; t++) {
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const q = {}, r = {};
      for (const k in a) { q[k] = a[k] * 0.75 + b[k] * 0.25; r[k] = a[k] * 0.25 + b[k] * 0.75; }
      if (i > 0) out.push(q);
      if (i < pts.length - 2) out.push(r);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

// Points every `step` metres along a polyline (fields blended).
function resample(pts, step) {
  const out = [pts[0]];
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = Math.sqrt((b.x - a.x) ** 2 + (b.z - a.z) ** 2);
    let s = step - carry;
    while (s < len) {
      const t = s / len, p = {};
      for (const k in a) p[k] = a[k] + (b[k] - a[k]) * t;
      out.push(p);
      s += step;
    }
    carry = len - (s - step);
  }
  const last = pts[pts.length - 1], prev = out[out.length - 1];
  if (Math.sqrt((last.x - prev.x) ** 2 + (last.z - prev.z) ** 2) < step * 0.4 && out.length > 1) out[out.length - 1] = last;
  else out.push(last);
  return out;
}

// Nearest point on segment a-b to (x, z): { d2, t }.
function onSegment(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const px = ax + dx * t - x, pz = az + dz * t - z;
  return { d2: px * px + pz * pz, t };
}

export class WorldMap {
  // `base(x, z)`: the land's height before the map shapes it; `biome(x, z)`:
  // 0 meadow, 1 forest, 2 highlands, 3 marsh.
  constructor(seed, { half, edge, water, base, biome }) {
    this.seed = seed >>> 0;
    this.half = half;
    this.edge = edge;
    this.water = water;
    this.base = base;
    this.rng = makeRng(this.seed ^ 0x9e3779b9);
    this.namer = new Namer(this.seed);
    this.n = Math.round((2 * half) / STEP);
    const n = this.n;
    this.h = new Float32Array(n * n);
    this.b = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = this.cx(i), z = this.cx(j);
      this.h[j * n + i] = base(x, z);
      this.b[j * n + i] = biome(x, z);
    }
    this.rivers = [];
    this.lakes = [];
    this.places = [];
    this.roads = [];
    this.makeRegions();
    this.makeRivers();
    this.makePlaces();
    this.makeRoads();
    this.makeAncients();
    this.makeIndex();
    this.makeBridges();
  }

  cx(i) { return -this.half + (i + 0.5) * STEP; }
  cell(x, z) {
    const n = this.n;
    const i = Math.max(0, Math.min(n - 1, Math.floor((x + this.half) / STEP)));
    const j = Math.max(0, Math.min(n - 1, Math.floor((z + this.half) / STEP)));
    return j * n + i;
  }
  // Metres from (x, z) to the world's edge.
  toEdge(x, z) { return this.half - Math.max(Math.abs(x), Math.abs(z)); }

  // --- Regions ----------------------------------------------------------------

  makeRegions() {
    const rng = this.rng, inner = this.half - this.edge - 150;
    const count = 7 + Math.floor(rng() * 3);
    const pts = [];
    for (let tries = 0; pts.length < count && tries < 400; tries++) {
      const x = (rng() * 2 - 1) * inner, z = (rng() * 2 - 1) * inner;
      if (pts.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 > 950 ** 2)) pts.push({ x, z });
    }
    this.regions = pts.map((p) => ({ name: this.namer.region(), x: p.x, z: p.z }));
  }

  // Which region (index) (x, z) is in: the nearest region centre, with the
  // borders wobbled by noise so they wander like real ones.
  regionAt(x, z) {
    const s = this.seed;
    const wx = x + (noise(x / 260, z / 260, s + 71) - 0.5) * 380;
    const wz = z + (noise(x / 260, z / 260, s + 73) - 0.5) * 380;
    let best = 0, bd = Infinity;
    this.regions.forEach((r, k) => {
      const d = (r.x - wx) ** 2 + (r.z - wz) ** 2;
      if (d < bd) { bd = d; best = k; }
    });
    return best;
  }

  // --- Rivers and lakes ---------------------------------------------------------

  // Water runs downhill: fill every hollow from the lowest water outwards
  // (priority flood), so each cell knows the next cell its water goes to,
  // then count how much land drains through each cell. Where enough does,
  // there's a river.
  makeRivers() {
    const n = this.n, N = n * n, H = this.h, water = this.water;
    const fill = new Float64Array(N), down = new Int32Array(N).fill(-1), seen = new Uint8Array(N);
    const heap = new Heap(fill);
    const inEdge = (k) => this.toEdge(this.cx(k % n), this.cx((k / n) | 0)) < this.edge + 40;
    for (let k = 0; k < N; k++) {
      if (H[k] < water + 0.2 && !inEdge(k)) { fill[k] = H[k]; seen[k] = 1; heap.push(k); }
    }
    // Nowhere wet: the lowest spot inside the mountains gets a lake.
    if (!heap.size) {
      let low = -1;
      for (let k = 0; k < N; k++) if (!inEdge(k) && (low < 0 || H[k] < H[low])) low = k;
      fill[low] = H[low]; seen[low] = 1; heap.push(low);
    }
    const order = [];
    while (heap.size) {
      const k = heap.pop();
      order.push(k);
      const i = k % n, j = (k / n) | 0;
      for (const [di, dj] of N8) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const q = b * n + a;
        if (seen[q]) continue;
        seen[q] = 1;
        fill[q] = Math.max(H[q], fill[k] + 0.001);
        down[q] = k;
        heap.push(q);
      }
    }
    const acc = new Float32Array(N).fill(1);
    for (let o = order.length - 1; o >= 0; o--) {
      const k = order[o];
      if (down[k] >= 0) acc[down[k]] += acc[k];
    }
    this.acc = acc;

    // River sources: big enough, with nothing big enough flowing into them.
    const bigUp = new Uint8Array(N);
    for (let k = 0; k < N; k++) if (acc[k] >= RIVER_FLOW && down[k] >= 0) bigUp[down[k]] = 1;
    const sources = [];
    for (let k = 0; k < N; k++) if (acc[k] >= RIVER_FLOW && !bigUp[k]) sources.push(k);
    sources.sort((a, b) => H[b] - H[a] || a - b);

    const owner = new Int32Array(N).fill(-1);  // which river a cell's water is in
    for (const src of sources) {
      const cells = [];
      let k = src, joins = -1;
      while (k >= 0) {
        if (owner[k] >= 0) { joins = owner[k]; cells.push(k); break; }
        cells.push(k);
        if (H[k] < water + 0.2 && cells.length > 1) break; // reached the marsh / lake water
        k = down[k];
      }
      if (cells.length < 6) continue;
      const id = this.rivers.length;
      for (const c of cells) if (owner[c] < 0) owner[c] = id;
      const end = cells[cells.length - 1];
      // A river that ends at the lowest spot of a dry world makes a lake.
      if (joins < 0 && H[end] >= water + 0.2 && !this.lakes.some((l) => l.cell === end)) {
        this.lakes.push({ cell: end, x: this.cx(end % n), z: this.cx((end / n) | 0), r: 34, surf: H[end] - 0.5, name: this.namer.place('lake') });
      }
      this.rivers.push(this.shapeRiver(cells, joins));
    }
    this.riverCell = owner;
  }

  // Turn a chain of map cells into a smooth winding river with a water
  // level that only ever goes down.
  shapeRiver(cells, joins) {
    const n = this.n, s = this.seed;
    let pts = cells.map((k) => ({ x: this.cx(k % n), z: this.cx((k / n) | 0), a: this.acc[k] }));
    pts = resample(chaikin(pts, 3), 8);
    // Meander: push each point sideways by slow noise (not the ends).
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i], a = pts[i - 1], b = pts[i + 1];
      let dx = b.x - a.x, dz = b.z - a.z;
      const l = Math.sqrt(dx * dx + dz * dz) || 1;
      dx /= l; dz /= l;
      const fade = Math.min(1, i / 4, (pts.length - 1 - i) / 4);
      const m = (noise(p.x / 70, p.z / 70, s + 81) - 0.5) * 18 * fade;
      p.x += -dz * m; p.z += dx * m;
    }
    pts = chaikin(pts, 1);
    // A river that joins another ends on it.
    if (joins >= 0) {
      const main = this.rivers[joins], last = pts[pts.length - 1];
      let best = null, bd = Infinity;
      for (const q of main.pts) {
        const d = (q.x - last.x) ** 2 + (q.z - last.z) ** 2;
        if (d < bd) { bd = d; best = q; }
      }
      last.x = best.x; last.z = best.z;
      last.joinSurf = best.surf;
    }
    for (const p of pts) {
      p.w = Math.min(9, 2.6 + Math.sqrt(p.a / RIVER_FLOW) * 1.6);
      p.surf = this.base(p.x, p.z) - 0.7;
    }
    // Downhill only, and not too steep a drop between points.
    for (let i = 1; i < pts.length; i++) pts[i].surf = Math.min(pts[i].surf, pts[i - 1].surf);
    const last = pts[pts.length - 1];
    if (last.joinSurf !== undefined) last.surf = Math.min(last.surf, last.joinSurf);
    for (let i = pts.length - 2; i >= 0; i--) pts[i].surf = Math.min(pts[i].surf, pts[i + 1].surf + 1.0);
    for (const p of pts) { delete p.a; delete p.joinSurf; }
    return { name: this.namer.place('river') + ' River', pts };
  }

  // --- Places -----------------------------------------------------------------

  makePlaces() {
    const n = this.n, H = this.h, water = this.water, rng = this.rng;
    // How far each cell is from a river (in cells), by a quick two-pass sweep.
    const far = new Float32Array(n * n).fill(1e9);
    for (const r of this.rivers) for (const p of r.pts) far[this.cell(p.x, p.z)] = 0;
    for (const l of this.lakes) far[l.cell] = 0;
    const sweep = (i, j, di, dj) => {
      const k = j * n + i;
      for (const [a, b, c] of [[di, 0, 1], [0, dj, 1], [di, dj, 1.414]]) {
        const x = i - a, z = j - b;
        if (x < 0 || z < 0 || x >= n || z >= n) continue;
        far[k] = Math.min(far[k], far[z * n + x] + c);
      }
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) sweep(i, j, 1, 1);
    for (let j = n - 1; j >= 0; j--) for (let i = n - 1; i >= 0; i--) sweep(i, j, -1, -1);
    this.riverFar = far;

    // How uneven the land is round each cell (biggest rise to a neighbour).
    const rough = new Float32Array(n * n);
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      let m = 0;
      for (const [di, dj] of N8) m = Math.max(m, Math.abs(H[k] - H[(j + dj) * n + i + di]));
      rough[k] = m;
    }

    const take = (kind, count, spacing, score) => {
      const r = PLACE_SIZE[kind];
      const cands = [];
      for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
        const k = j * n + i, x = this.cx(i), z = this.cx(j);
        if (this.toEdge(x, z) < this.edge + 80 + r) continue;
        if (H[k] < water + 0.6) continue;
        if (far[k] * STEP < r + 14) continue;
        if (this.lakes.some((l) => (l.x - x) ** 2 + (l.z - z) ** 2 < (l.r + r + 20) ** 2)) continue;
        const v = score(k, x, z);
        if (v > -Infinity) cands.push([v + rng() * 2, x + (rng() - 0.5) * 12, z + (rng() - 0.5) * 12]);
      }
      cands.sort((a, b) => b[0] - a[0]);
      let got = 0;
      for (const [, x, z] of cands) {
        if (got >= count) break;
        const near = this.places.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (Math.max(spacing, p.spacing ?? 0) + 0) ** 2);
        if (near) continue;
        this.places.push(this.makePlace(kind, x, z, spacing));
        got++;
      }
    };
    const flat = (k) => -rough[k] * 1.6;
    const biomeIs = (k, ...bs) => bs.includes(this.b[k]);
    take('city', 2 + (rng() < 0.5 ? 1 : 0), 1000, (k) => rough[k] > 2.5 ? -Infinity : flat(k) + (far[k] < 8 ? 2 : 0) + (biomeIs(k, 0) ? 2 : 0) - (biomeIs(k, 3) ? 4 : 0));
    take('village', 12, 360, (k) => rough[k] > 3.2 ? -Infinity : flat(k) + (far[k] < 10 ? 1 : 0) - (biomeIs(k, 3) ? 3 : 0) - (biomeIs(k, 2) ? 1 : 0));
    take('ruin', 8, 260, (k) => rough[k] > 4.5 ? -Infinity : flat(k) * 0.3);
    take('dungeon', 6, 300, (k) => rough[k] > 5 ? -Infinity : (biomeIs(k, 2, 1) ? 3 : 0) + flat(k) * 0.3);
    take('stones', 4, 300, (k) => rough[k] > 4 ? -Infinity : (biomeIs(k, 2, 0) ? 2 : 0) + flat(k) * 0.3);
  }

  makePlace(kind, x, z, spacing) {
    const r = PLACE_SIZE[kind];
    // Level ground at the average height round about (kept out of the water).
    let sum = 0, cnt = 0;
    for (let k = 0; k < 9; k++) {
      const a = (k / 8) * Math.PI * 2, rr = k === 8 ? 0 : r * 0.9;
      sum += this.base(x + Math.cos(a) * rr, z + Math.sin(a) * rr); cnt++;
    }
    const h = Math.max(this.water + 0.9, sum / cnt);
    const id = this.places.length;
    return {
      id, kind, name: this.namer.place(kind), x, z, r, h, spacing,
      region: this.regionAt(x, z),
      seed: (Math.imul(this.seed, 31) + id * 7919) >>> 0,
      streets: [],
    };
  }

  // The three ancient ruins (ancients.js): out in the wilds, well apart,
  // away from towns, roads and rivers, one of each style. They're laid
  // down after everything else, with their own random numbers, so a world
  // made before them keeps every other place, road and name as it was;
  // they only take the ids after the rest.
  makeAncients() {
    const n = this.n, H = this.h, rng = makeRng(this.seed ^ 0xa17c0de5), r = PLACE_SIZE.ancient;
    const cands = [];
    for (let j = 2; j < n - 2; j++) for (let i = 2; i < n - 2; i++) {
      const k = j * n + i, x = this.cx(i), z = this.cx(j);
      if (this.toEdge(x, z) < this.edge + 140) continue;
      if (H[k] < this.water + 1) continue;
      if (this.riverFar[k] * STEP < r + 30) continue;
      // Level enough round about.
      let rough = 0;
      for (const [di, dj] of N8) rough = Math.max(rough, Math.abs(H[k] - H[(j + dj) * n + i + di]));
      if (rough > 3.5) continue;
      if (this.lakes.some((l) => (l.x - x) ** 2 + (l.z - z) ** 2 < (l.r + r + 40) ** 2)) continue;
      if (this.places.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (p.kind === 'city' || p.kind === 'village' ? 240 : 110) ** 2)) continue;
      // Off the roads (two cells round).
      let road = false;
      for (let dj = -2; dj <= 2 && !road; dj++) for (let di = -2; di <= 2; di++) if (this.roadCell?.[(j + dj) * n + i + di]) { road = true; break; }
      if (road) continue;
      cands.push([rng() - rough * 0.05, quantize(x + (rng() - 0.5) * 10), quantize(z + (rng() - 0.5) * 10)]);
    }
    cands.sort((a, b) => b[0] - a[0]);
    // Three, as far apart as the land allows.
    const picked = [];
    for (const gap of [1300, 1000, 750, 500, 300, 0]) {
      for (const c of cands) {
        if (picked.length >= 3) break;
        if (picked.every((q) => (q[1] - c[1]) ** 2 + (q[2] - c[2]) ** 2 >= gap * gap)) picked.push(c);
      }
      if (picked.length >= 3) break;
    }
    // Which style stands where.
    const styles = [0, 1, 2];
    for (let i = 2; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [styles[i], styles[j]] = [styles[j], styles[i]]; }
    picked.forEach(([, x, z], k) => {
      const id = this.places.length;
      this.places.push({
        id, kind: 'ancient', style: styles[k], name: ANCIENT_NAMES[styles[k]], x, z, r,
        h: Math.max(this.water + 1, [0, 1, 2, 3, 4, 5, 6, 7, 8].reduce((t, q) => t + this.base(x + (q < 8 ? Math.cos(q * Math.PI / 4) * r * 0.9 : 0), z + (q < 8 ? Math.sin(q * Math.PI / 4) * r * 0.9 : 0)), 0) / 9), spacing: 300,
        region: this.regionAt(x, z), seed: (Math.imul(this.seed, 31) + id * 7919) >>> 0, streets: [],
      });
    });
    this.ancients = this.places.filter((p) => p.kind === 'ancient').sort((a, b) => a.style - b.style);
  }

  // --- Roads --------------------------------------------------------------------

  makeRoads() {
    const towns = this.places.filter((p) => p.kind === 'city' || p.kind === 'village');
    if (towns.length < 2) { this.addLanes(towns); return; }
    // Join every town up as cheaply as possible (a minimum spanning tree),
    // then add a few more roads between near neighbours so there are loops.
    const d = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2);
    const inTree = new Set([0]), edges = [];
    while (inTree.size < towns.length) {
      let best = null;
      for (const i of inTree) for (let j = 0; j < towns.length; j++) {
        if (inTree.has(j)) continue;
        const v = d(towns[i], towns[j]);
        if (!best || v < best[2]) best = [i, j, v];
      }
      inTree.add(best[1]);
      edges.push(best);
    }
    const has = (i, j) => edges.some(([a, b]) => (a === i && b === j) || (a === j && b === i));
    towns.forEach((t, i) => {
      const order = towns.map((u, j) => [d(t, u), j]).filter(([, j]) => j !== i).sort((a, b) => a[0] - b[0]);
      for (const [v, j] of order.slice(0, 2)) {
        if (v < 650 && !has(i, j) && h2(i, j, this.seed + 5) < 0.45) edges.push([i, j, v]);
      }
    });
    edges.sort((a, b) => a[2] - b[2]);
    this.roadCell = new Uint8Array(this.n * this.n);
    // Which place (if any) covers each map cell, so roads go round them.
    this.placeCell = new Int16Array(this.n * this.n).fill(-1);
    for (const p of this.places) {
      for (let j = 0; j < this.n; j++) for (let i = 0; i < this.n; i++) {
        if ((p.x - this.cx(i)) ** 2 + (p.z - this.cx(j)) ** 2 < (p.r + 20) ** 2) this.placeCell[j * this.n + i] = p.id;
      }
    }
    for (const [i, j] of edges) {
      const a = towns[i], b = towns[j];
      const big = a.kind === 'city' || b.kind === 'city';
      const road = this.route(a, b, big ? 4 : 3);
      if (road) this.roads.push(road);
    }
    this.addLanes(towns);
  }

  // The easiest way across the land from place a to place b (A* over the
  // map cells: hills, water and river crossings cost extra, and joining an
  // existing road costs less), smoothed into a winding road.
  route(a, b, w) {
    const n = this.n, N = n * n, H = this.h, water = this.water;
    const start = this.cell(a.x, a.z), goal = this.cell(b.x, b.z);
    const g = new Float64Array(N).fill(Infinity), f = new Float64Array(N).fill(Infinity);
    const from = new Int32Array(N).fill(-1), done = new Uint8Array(N);
    const heap = new Heap(f);
    const gi = goal % n, gj = (goal / n) | 0;
    const guess = (k) => Math.sqrt(((k % n) - gi) ** 2 + (((k / n) | 0) - gj) ** 2) * STEP * 0.6;
    g[start] = 0; f[start] = guess(start); heap.push(start);
    while (heap.size) {
      const k = heap.pop();
      if (done[k]) continue;
      done[k] = 1;
      if (k === goal) break;
      const i = k % n, j = (k / n) | 0;
      for (const [di, dj] of N8) {
        const x = i + di, z = j + dj;
        if (x < 0 || z < 0 || x >= n || z >= n) continue;
        const q = z * n + x;
        if (done[q]) continue;
        const len = (di && dj ? 1.414 : 1) * STEP;
        const slope = Math.abs(H[q] - H[k]) / len;
        let cost = len * (1 + slope * 40 + (slope > 0.2 ? 30 : 0));
        if (H[q] < water + 0.3) cost += len * 6;
        if (this.riverCell[q] >= 0 && this.riverCell[k] < 0) cost += 120; // a ford
        if (this.toEdge(this.cx(x), this.cx(z)) < this.edge + 30) cost += 5000;
        // Other places are in the way unless they're where we're going.
        const p = this.placeCell[q];
        if (p >= 0 && p !== a.id && p !== b.id) cost += 3000;
        if (this.roadCell[q]) cost *= 0.55;
        const v = g[k] + cost;
        if (v < g[q]) { g[q] = v; f[q] = v + guess(q); from[q] = k; heap.push(q); }
      }
    }
    if (from[goal] < 0) return null;
    const cells = [];
    for (let k = goal; k >= 0; k = from[k]) cells.push(k);
    cells.reverse();
    for (const k of cells) this.roadCell[k] = 1;
    // Straight out of each town's square, then across country.
    const outside = (p, q) => (q.x - p.x) ** 2 + (q.z - p.z) ** 2 > (p.r + 14) ** 2;
    let pts = cells.map((k) => ({ x: this.cx(k % n), z: this.cx((k / n) | 0) })).filter((q) => outside(a, q) && outside(b, q));
    if (!pts.length) pts = [{ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }];
    const exit = (p, q) => {
      // Where the road leaves p's level ground, heading for q.
      const dx = q.x - p.x, dz = q.z - p.z, l = Math.sqrt(dx * dx + dz * dz) || 1;
      return { x: p.x + (dx / l) * (p.r + 6), z: p.z + (dz / l) * (p.r + 6) };
    };
    const ea = exit(a, pts[0]), eb = exit(b, pts[pts.length - 1]);
    pts = resample(chaikin([ea, ...pts, eb], 3), 6);
    pts = [{ x: a.x, z: a.z }, ...pts, { x: b.x, z: b.z }];
    // The road's own height: the land's, gently evened out along the way.
    const raw = pts.map((p) => this.base(p.x, p.z));
    pts.forEach((p, i) => {
      let s = 0, c = 0;
      for (let k = -3; k <= 3; k++) { const v = raw[i + k]; if (v !== undefined) { s += v; c++; } }
      p.h = Math.max(this.water + 0.3, s / c);
    });
    pts[0].h = a.h; pts[pts.length - 1].h = b.h;
    pts[1].h = a.h; pts[pts.length - 2].h = b.h;
    for (const [p, end] of [[a, pts[1]], [b, pts[pts.length - 2]]]) p.streets.push(quantize(Math.atan2(end.z - p.z, end.x - p.x)));
    return { from: a.id, to: b.id, w, pts };
  }

  // Every town gets at least two streets (three for a city) out from its
  // square; the ones no road came in by are lanes that end in the town.
  addLanes(towns) {
    for (const t of towns) {
      const want = t.kind === 'city' ? 4 : 2 + (h2(t.id, 3, this.seed) < 0.5 ? 1 : 0);
      // Streets closer than 40 degrees count as one.
      t.streets.sort((a, b) => a - b);
      t.streets = t.streets.filter((a, i, all) => i === 0 || a - all[i - 1] > 0.7);
      if (t.streets.length > 1 && t.streets[0] + Math.PI * 2 - t.streets[t.streets.length - 1] < 0.7) t.streets.pop();
      t.lanes = [];
      if (!t.streets.length) t.streets.push(quantize(h2(t.id, 9, this.seed) * Math.PI * 2));
      while (t.streets.length < want) {
        // Into the widest gap between the streets there are.
        const s = [...t.streets].sort((a, b) => a - b);
        let gap = 0, at = 0;
        s.forEach((a, i) => {
          const b = i + 1 < s.length ? s[i + 1] : s[0] + Math.PI * 2;
          if (b - a > gap) { gap = b - a; at = a + (b - a) / 2; }
        });
        t.streets.push(quantize(at));
        t.lanes.push(quantize(at));
      }
      for (const a of t.lanes) {
        const len = t.r - 3;
        this.roads.push({
          from: t.id, to: t.id, w: t.kind === 'city' ? 4 : 3, lane: true,
          pts: [{ x: t.x, z: t.z, h: t.h }, { x: t.x + Math.cos(a) * len, z: t.z + Math.sin(a) * len, h: t.h }],
        });
      }
    }
  }

  // Where a road crosses a river it goes over a bridge: the road keeps
  // above the water there (the land under it isn't cut away) and a wooden
  // bridge lies on top.
  makeBridges() {
    this.bridges = [];
    for (const road of this.roads) {
      if (road.lane) continue;
      const pts = road.pts;
      let run = null;
      const finish = () => {
        if (!run) return;
        const { best } = run;
        const p = pts[best.i], a = pts[Math.max(0, best.i - 2)], b = pts[Math.min(pts.length - 1, best.i + 2)];
        const deck = Math.max(p.h, best.surf + 1.0);
        this.bridges.push({ x: p.x, z: p.z, angle: Math.atan2(b.z - a.z, b.x - a.x), len: best.w + 7, w: road.w + 0.6, h: deck });
        // Raise the road up onto the bridge and down again.
        for (const q of pts) {
          const d = Math.sqrt((q.x - p.x) ** 2 + (q.z - p.z) ** 2);
          q.h = Math.max(q.h, deck - Math.max(0, d - best.w / 2 - 2) * 0.12);
        }
        run = null;
      };
      pts.forEach((q, i) => {
        const r = this.riverAt(q.x, q.z);
        if (r && r.d < r.w / 2 + 2) {
          if (!run || r.d < run.best.d) run = { best: { i, d: r.d, w: r.w, surf: r.surf } };
        } else finish();
      });
      finish();
    }
  }

  // Is (x, z) on a bridge's road?
  onBridge(x, z) {
    for (const b of this.bridges) {
      const dx = x - b.x, dz = z - b.z, c = Math.cos(b.angle), s = Math.sin(b.angle);
      if (Math.abs(dx * c + dz * s) < b.len / 2 + 1 && Math.abs(-dx * s + dz * c) < b.w / 2 + 0.6) return b;
    }
    return null;
  }

  // --- Lookups -------------------------------------------------------------------

  makeIndex() {
    const nb = Math.ceil((2 * this.half) / BUCKET);
    this.nb = nb;
    this.buckets = Array.from({ length: nb * nb }, () => ({ roads: [], rivers: [], sites: [], lakes: [] }));
    const put = (list, item, x0, z0, x1, z1) => {
      const b = (v) => Math.max(0, Math.min(nb - 1, Math.floor((v + this.half) / BUCKET)));
      for (let j = b(z0); j <= b(z1); j++) for (let i = b(x0); i <= b(x1); i++) this.buckets[j * nb + i][list].push(item);
    };
    const segs = (list, line, pad, extra) => {
      for (let i = 0; i < line.pts.length - 1; i++) {
        const a = line.pts[i], b = line.pts[i + 1];
        const s = { ax: a.x, az: a.z, bx: b.x, bz: b.z, a, b, ...extra };
        const p = pad(a, b);
        put(list, s, Math.min(a.x, b.x) - p, Math.min(a.z, b.z) - p, Math.max(a.x, b.x) + p, Math.max(a.z, b.z) + p);
      }
    };
    for (const r of this.roads) segs('roads', r, () => r.w / 2 + 4, { w: r.w });
    for (const r of this.rivers) segs('rivers', r, (a, b) => Math.max(a.w, b.w) / 2 + RIVER_REACH, {});
    for (const p of this.places) put('sites', p, p.x - p.r - SITE_BLEND, p.z - p.r - SITE_BLEND, p.x + p.r + SITE_BLEND, p.z + p.r + SITE_BLEND);
    for (const l of this.lakes) put('lakes', l, l.x - l.r - 10, l.z - l.r - 10, l.x + l.r + 10, l.z + l.r + 10);
  }

  bucket(x, z) {
    const nb = this.nb;
    const i = Math.floor((x + this.half) / BUCKET), j = Math.floor((z + this.half) / BUCKET);
    if (i < 0 || j < 0 || i >= nb || j >= nb) return null;
    return this.buckets[j * nb + i];
  }

  // The nearest road to (x, z), if one is close: { d, h, w }.
  roadAt(x, z) {
    const b = this.bucket(x, z);
    if (!b) return null;
    let best = null, bd = Infinity;
    for (const s of b.roads) {
      const r = onSegment(x, z, s.ax, s.az, s.bx, s.bz);
      if (r.d2 < bd) { bd = r.d2; best = [s, r.t]; }
    }
    if (!best) return null;
    const [s, t] = best;
    return { d: Math.sqrt(bd), h: s.a.h + (s.b.h - s.a.h) * t, w: s.w };
  }

  // The nearest river to (x, z), if one is close: { d, surf, w }.
  riverAt(x, z) {
    const b = this.bucket(x, z);
    if (!b) return null;
    let best = null, bd = Infinity;
    for (const s of b.rivers) {
      const r = onSegment(x, z, s.ax, s.az, s.bx, s.bz);
      if (r.d2 < bd) { bd = r.d2; best = [s, r.t]; }
    }
    if (!best) return null;
    const [s, t] = best;
    return { d: Math.sqrt(bd), surf: s.a.surf + (s.b.surf - s.a.surf) * t, w: s.a.w + (s.b.w - s.a.w) * t };
  }

  // The place whose level ground reaches (x, z), if any: { place, d }.
  siteAt(x, z) {
    const b = this.bucket(x, z);
    if (!b) return null;
    let best = null, bd = Infinity;
    for (const p of b.sites) {
      const d = Math.sqrt((p.x - x) ** 2 + (p.z - z) ** 2);
      if (d < p.r + SITE_BLEND && d - p.r < bd) { bd = d - p.r; best = { place: p, d }; }
    }
    return best;
  }

  lakeAt(x, z) {
    const b = this.bucket(x, z);
    if (!b) return null;
    for (const l of b.lakes) {
      const d = Math.sqrt((l.x - x) ** 2 + (l.z - z) ** 2);
      if (d < l.r + 10) return { lake: l, d };
    }
    return null;
  }

  // The place nearest to (x, z), of the given kinds (all, if none given).
  nearest(x, z, kinds = null) {
    let best = null, bd = Infinity;
    for (const p of this.places) {
      if (kinds && !kinds.includes(p.kind)) continue;
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  // The whole map as plain data, for later steps (and for checking).
  summary() {
    const r1 = (v) => Math.round(v * 10) / 10;
    return {
      seed: this.seed,
      size: this.half * 2,
      regions: this.regions.map((r) => r.name),
      places: this.places.map((p) => ({ id: p.id, kind: p.kind, name: p.name, x: r1(p.x), z: r1(p.z), region: this.regions[p.region].name })),
      rivers: this.rivers.map((r) => ({ name: r.name, points: r.pts.length })),
      lakes: this.lakes.map((l) => ({ name: l.name, x: r1(l.x), z: r1(l.z) })),
      roads: this.roads.filter((r) => !r.lane).map((r) => ({ from: this.places[r.from].name, to: this.places[r.to].name, length: Math.round(r.pts.reduce((s, p, i, a) => s + (i ? Math.sqrt((p.x - a[i - 1].x) ** 2 + (p.z - a[i - 1].z) ** 2) : 0), 0)) })),
    };
  }
}

export { SITE_BLEND };
