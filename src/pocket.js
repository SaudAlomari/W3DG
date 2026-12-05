// Pockets: places you go into that aren't on the land itself. The halls
// under a dungeon door, and the land floating in the sky.
//
// Each is built from its place's seed (so it's the same every time, and
// for everyone), out past the world's edge where nothing else is (x from
// POCKET_X), so other players in the same one see each other. A pocket
// stands in for the World (terrain.js) while you're in it: the same
// height(), objects, colliders, ceilings, collidersAt() and update(), and
// outside its own bounds it hands height() back to the world (the NPCs
// up there still stand on it).
//
// The dead in a pocket are shared: whoever runs the world runs them
// (pocket.npcs, see runPockets in main.js) for every player inside, and the
// guests see them as puppets. They come up out of the dark as anyone gets
// near each room, and once nobody is inside the pocket goes back as it was. The hoard at the bottom (and the island's chest) can be emptied
// once, for good (a world change, changes.js).
//
// Dungeons: a grid of square stone halls joined by doorways (a maze, with
// a loop or two), lit here and there by torches. Pillared halls, tombs,
// bones. You come down the stairs in one corner; the dead lord and his
// hoard are in the hall furthest from them.
//
// Sky islands: a ragged disc of grass on a great hanging root of rock, a
// ring of broken pillars, a chest, and a glowing stone that takes you back
// down. Watchers drift about it.

import { Mesh, box, cylinder } from './mesh.js';
import { Texture, brickTexture, woodTexture, hash } from './texture.js';
import * as T from './naturetex.js';
import { makeRng } from './names.js';
import { makeMonster } from './monsters.js';

export const POCKET_X = 4000;      // pockets start this far east (the world ends at 2048)
const ROOM = 12;                   // metres: each dungeon hall
const H = 4.2;                     // ceiling height
const WALL = 0.6;
const DOOR = 3;
const BUCKET = 12;                 // collider buckets

let TEX = null;
function textures() {
  if (TEX) return TEX;
  const paint = (size, fn) => {
    const t = new Texture(size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) t.set(x, y, ...fn(x, y));
    return t;
  };
  TEX = {
    wall: brickTexture(64, 9), floor: T.cobbleTexture(), ceil: T.darkTexture(), wood: woodTexture(64), iron: T.ironTexture(),
    rock: T.rockTexture(), grass: T.grassTexture(), bark: T.barkTexture(), leaves: T.leavesTexture(), stone: brickTexture(64, 5),
    bone: paint(16, (x, y) => { const k = 0.7 + hash(x, y, 3) * 0.3; return [196 * k, 186 * k, 156 * k]; }),
    flame: paint(16, (x, y) => { const k = Math.max(0, 1 - Math.abs(x - 7.5) / 8 - (15 - y) / 22); return [255 * k, 150 * k * k, 40 * k * k * k]; }),
    glow: paint(16, (x, y) => { const k = 0.6 + hash(x, y, 8) * 0.4; return [150 * k, 90 * k, 230 * k]; }),
    light: paint(8, () => [120, 110, 90]),
  };
  return TEX;
}

export class Pocket {
  constructor(kind, id, outer) {
    this.kind = kind;
    this.id = id;
    this.key = `${kind === 'dungeon' ? 'dungeon' : 'isle'}:${id}`;
    this.outer = outer;           // the World
    this.map = outer.map;
    this.meshes = new Map();      // "cell:tex" -> Mesh
    this.objects = [];
    this.colliders = [];
    this.ceilings = [];
    this.allCeilings = [];
    this.grid = new Map();        // bucket -> colliders
    this.npcs = [];
    this.torches = [];            // [x, y, z]
    this.uses = [];               // { label, x, z, act: name }
    this.rooms = [];              // { x, z, monsters: [...], up }
    this.queue = [];
    this.at = null;
    this.dark = kind === 'dungeon';
  }

  inside(x, z) { const b = this.bounds; return x > b[0] && x < b[2] && z > b[1] && z < b[3]; }
  floor() { return 0; }
  height(x, z) { return this.inside(x, z) ? this.floor(x, z) : this.outer.height(x, z); }

  mesh(cell, tex) {
    const key = `${cell}:${tex}`;
    let m = this.meshes.get(key);
    if (!m) this.meshes.set(key, m = new Mesh(textures()[tex]));
    return m;
  }

  solid(x0, z0, x1, z1, h = 9) {
    const c = { type: 'box', x0, z0, x1, z1, h };
    for (let j = Math.floor((z0 - 1) / BUCKET); j <= Math.floor((z1 + 1) / BUCKET); j++) {
      for (let i = Math.floor((x0 - 1) / BUCKET); i <= Math.floor((x1 + 1) / BUCKET); i++) {
        const k = i * 100003 + j;
        if (!this.grid.has(k)) this.grid.set(k, []);
        this.grid.get(k).push(c);
      }
    }
  }

  finish() {
    for (const m of this.meshes.values()) if (m.vertexCount) { m.computeBounds(); this.objects.push(m); }
    for (const m of this.meshes.values()) if (m.texture === TEX.flame || m.texture === TEX.glow) m.additive = true;
  }

  collidersAt(x, z) { return this.grid.get(Math.floor(x / BUCKET) * 100003 + Math.floor(z / BUCKET)) ?? NONE; }

  // Gather the colliders round the player (like World.update).
  update(x, z, far, px = x, pz = z) {
    const at = Math.floor(px / BUCKET) * 100003 + Math.floor(pz / BUCKET);
    if (at === this.at) return;
    this.at = at;
    const set = new Set(), bi = Math.floor(px / BUCKET), bj = Math.floor(pz / BUCKET);
    for (let j = bj - 1; j <= bj + 1; j++) for (let i = bi - 1; i <= bi + 1; i++) for (const c of this.grid.get(i * 100003 + j) ?? NONE) set.add(c);
    this.colliders = [...set];
    this.ceilings = this.allCeilings.filter((c) => c.x1 > px - 20 && c.x0 < px + 20 && c.z1 > pz - 20 && c.z0 < pz + 20);
  }

  // The torches nearest (x, z) as lights.
  lights(list, x, z, time) {
    const near = this.torches.map((t) => [Math.hypot(t[0] - x, t[2] - z), t]).filter(([d]) => d < 18).sort((a, b) => a[0] - b[0]).slice(0, 3);
    for (const [, t] of near) list.push({ pos: t, color: t[3] ?? [1.0, 0.62, 0.3], radius: (t[4] ?? 9) + Math.sin(time * 11 + t[0]) * 0.4 });
  }

  // Bring out the dead of each room as you come near it (one a frame).
  tick(px, pz) {
    for (const r of this.rooms) {
      if (r.woken || Math.hypot(r.x - px, r.z - pz) > (r.wake ?? 15)) continue;
      r.woken = true;
      this.queue.push(...r.monsters);
    }
    const next = this.queue.shift();
    if (next) {
      const m = makeMonster(next.kind, next.x, next.z, next.seed, { roam: next.roam ?? 3.5 });
      m.collider.x = m.x; m.collider.z = m.z;
      m.pocketed = true;
      m.onDied = () => this.onDeath?.(m);
      this.npcs.push(m);
    }
    // The dead that have sunk away.
    for (let i = this.npcs.length - 1; i >= 0; i--) if (this.npcs[i].gone) this.npcs.splice(i, 1);
  }

  // Keep the player on the floor (only islands have an edge to fall off).
  contain() {}
}
const NONE = [];

// --- Dungeons -------------------------------------------------------------------

export function makeDungeon(place, outer) {
  const P = new Pocket('dungeon', place.id, outer);
  const rng = makeRng((place.seed ^ 0x0d00d1e5) >>> 0);
  const G = rng() < 0.5 ? 4 : 5;
  const X0 = POCKET_X + place.id * 100, Z0 = 0;
  P.bounds = [X0 - 4, Z0 - 4, X0 + G * ROOM + 4, Z0 + G * ROOM + 4];
  const cellOf = (x, z) => Math.max(0, Math.min(G - 1, Math.floor((x - X0) / ROOM))) + Math.max(0, Math.min(G - 1, Math.floor((z - Z0) / ROOM))) * G;
  const B = (tex, x0, y0, z0, x1, y1, z1, skip = ['bottom']) => box(P.mesh(cellOf((x0 + x1) / 2, (z0 + z1) / 2), tex), x0, y0, z0, x1, y1, z1, { tile: 2, texScale: 2, skip });

  // The maze: a random walk joining every hall, then a loop or two.
  const open = new Set(), key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const seen = new Set([0]), stack = [0];
  const nbrs = (c) => { const i = c % G, j = Math.floor(c / G); return [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < G && b < G).map(([a, b]) => a + b * G); };
  while (stack.length) {
    const c = stack[stack.length - 1];
    const n = nbrs(c).filter((x) => !seen.has(x));
    if (!n.length) { stack.pop(); continue; }
    const pick = n[Math.floor(rng() * n.length)];
    open.add(key(c, pick)); seen.add(pick); stack.push(pick);
  }
  for (let k = 0; k < G - 2; k++) {
    const c = Math.floor(rng() * G * G), n = nbrs(c);
    open.add(key(c, n[Math.floor(rng() * n.length)]));
  }
  // How deep each hall is (doors from the stairs); the deepest is the lord's.
  const depth = new Array(G * G).fill(-1);
  depth[0] = 0;
  for (const q = [0]; q.length;) {
    const c = q.shift();
    for (const n of nbrs(c)) if (depth[n] < 0 && open.has(key(c, n))) { depth[n] = depth[c] + 1; q.push(n); }
  }
  const lordRoom = depth.indexOf(Math.max(...depth));

  // Walls on the grid lines, with doorways where halls join.
  const wallRun = (vertical, line, from, to) => {
    if (to - from < 0.05) return;
    if (vertical) { B('wall', line - WALL / 2, 0, from, line + WALL / 2, H, to, ['bottom', 'top']); P.solid(line - WALL / 2, from, line + WALL / 2, to); }
    else { B('wall', from, 0, line - WALL / 2, to, H, line + WALL / 2, ['bottom', 'top']); P.solid(from, line - WALL / 2, to, line + WALL / 2); }
  };
  for (let i = 0; i <= G; i++) for (let j = 0; j < G; j++) {
    // Line x = X0 + i*ROOM, between halls (i-1, j) and (i, j).
    const x = X0 + i * ROOM, z0 = Z0 + j * ROOM - WALL / 2, z1 = Z0 + (j + 1) * ROOM + WALL / 2, mid = Z0 + (j + 0.5) * ROOM;
    if (i > 0 && i < G && open.has(key(i - 1 + j * G, i + j * G))) {
      wallRun(true, x, z0, mid - DOOR / 2); wallRun(true, x, mid + DOOR / 2, z1);
      B('wall', x - WALL / 2, 2.9, mid - DOOR / 2, x + WALL / 2, H, mid + DOOR / 2, ['top']);
    } else wallRun(true, x, z0, z1);
  }
  for (let j = 0; j <= G; j++) for (let i = 0; i < G; i++) {
    const z = Z0 + j * ROOM, x0 = X0 + i * ROOM - WALL / 2, x1 = X0 + (i + 1) * ROOM + WALL / 2, mid = X0 + (i + 0.5) * ROOM;
    if (j > 0 && j < G && open.has(key(i + (j - 1) * G, i + j * G))) {
      wallRun(false, z, x0, mid - DOOR / 2); wallRun(false, z, mid + DOOR / 2, x1);
      B('wall', mid - DOOR / 2, 2.9, z - WALL / 2, mid + DOOR / 2, H, z + WALL / 2, ['top']);
    } else wallRun(false, z, x0, x1);
  }

  // The halls themselves.
  for (let c = 0; c < G * G; c++) {
    const i = c % G, j = Math.floor(c / G);
    const x0 = X0 + i * ROOM, z0 = Z0 + j * ROOM, x1 = x0 + ROOM, z1 = z0 + ROOM, cx = x0 + ROOM / 2, cz = z0 + ROOM / 2;
    B('floor', x0, -0.4, z0, x1, 0, z1, ['bottom', '+x', '-x', '+z', '-z']);
    B('ceil', x0, H, z0, x1, H + 0.4, z1, ['top', '+x', '-x', '+z', '-z']);
    P.allCeilings.push({ x0, z0, x1, z1, y: H });
    const room = { x: cx, z: cz, monsters: [], depth: depth[c] };
    P.rooms.push(room);
    const r = rng();
    const lord = c === lordRoom;
    // A torch on the north wall (away from the doorway in its middle).
    if (c === 0 || lord || rng() < 0.6) {
      const tx = cx + (rng() < 0.5 ? -3.6 : 3.6), tz = z0 + WALL / 2;
      B('iron', tx - 0.08, 2.0, tz, tx + 0.08, 2.35, tz + 0.25);
      const m = P.mesh(c, 'flame');
      box(m, tx - 0.14, 2.35, tz + 0.06, tx + 0.14, 2.8, tz + 0.2, { tile: 1, texScale: 0.5, skip: ['bottom'] });
      P.torches.push([tx, 2.6, tz + 0.7]);
    }
    if (c === 0) {
      // The stairs back up, against the west wall, light from above.
      for (let s = 0; s < 7; s++) {
        const sx = x0 + WALL / 2 + s * 0.6;
        B('stone', x0 + WALL / 2, 0, cz - 1.2, sx + 0.6, 0.5 + s * 0.5, cz + 1.2);
      }
      P.solid(x0, cz - 1.25, x0 + WALL / 2 + 4.2, cz + 1.25, 9);
      P.torches.push([x0 + 2, 3.8, cz, [0.5, 0.55, 0.6], 7]);
      P.uses.push({ label: 'CLIMB OUT', x: x0 + WALL / 2 + 4.6, z: cz, act: 'out', reach: 2.6 });
      P.spawn = { x: x0 + 6.5, z: cz, yaw: -Math.PI / 2 };
      continue;
    }
    if (lord) {
      // The hoard: a great chest on a dais, the lord before it.
      B('stone', cx - 2.5, 0, z0 + 1.2, cx + 2.5, 0.3, z0 + 4.2);
      B('wood', cx - 0.75, 0.3, z0 + 2, cx + 0.75, 1.1, z0 + 2.9);
      B('iron', cx - 0.8, 0.55, z0 + 1.96, cx + 0.8, 0.68, z0 + 2.94);
      B('iron', cx - 0.8, 0.9, z0 + 1.96, cx + 0.8, 1.02, z0 + 2.94);
      P.solid(cx - 0.8, z0 + 1.95, cx + 0.8, z0 + 2.95, 1.1);
      P.uses.push({ label: 'OPEN THE CHEST', x: cx, z: z0 + 3.4, act: 'hoard', reach: 2.2 });
      room.monsters.push({ kind: 'lord', x: cx, z: cz, seed: place.seed + 1, roam: 2 });
      room.monsters.push({ kind: 'skeleton', x: cx - 3, z: cz + 2, seed: place.seed + 2 });
      room.monsters.push({ kind: 'skeleton', x: cx + 3, z: cz + 2, seed: place.seed + 3 });
      P.torches.push([cx, 2.4, z0 + 4, [1.0, 0.4, 0.25], 10]);
      continue;
    }
    if (r < 0.3) {
      // Pillared hall.
      for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
        B('stone', cx + dx - 0.4, 0, cz + dz - 0.4, cx + dx + 0.4, H, cz + dz + 0.4, ['bottom', 'top']);
        P.solid(cx + dx - 0.4, cz + dz - 0.4, cx + dx + 0.4, cz + dz + 0.4);
      }
    } else if (r < 0.6) {
      // Tombs.
      const n = 1 + Math.floor(rng() * 3);
      for (let k = 0; k < n; k++) {
        const tx = cx + (k - (n - 1) / 2) * 2.6;
        B('stone', tx - 0.5, 0, cz - 1.1, tx + 0.5, 0.85, cz + 1.1);
        B('stone', tx - 0.58, 0.85, cz - 1.18, tx + 0.58, 0.98, cz + 1.18);
        P.solid(tx - 0.58, cz - 1.18, tx + 0.58, cz + 1.18, 1);
      }
    }
    // Bones about the floor.
    for (let k = 0; k < 4; k++) {
      const bx = x0 + 1.5 + rng() * (ROOM - 3), bz = z0 + 1.5 + rng() * (ROOM - 3), a = rng() < 0.5;
      B('bone', bx, 0, bz, bx + (a ? 0.5 : 0.08), 0.07, bz + (a ? 0.08 : 0.5));
    }
    // Who's waiting here: more the deeper you go.
    const n = rng() < 0.25 ? 0 : depth[c] <= 1 ? 1 : 1 + Math.floor(rng() * 2) + (depth[c] > 3 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      room.monsters.push({ kind: rng() < 0.72 ? 'skeleton' : 'spider', x: cx + (rng() - 0.5) * 6, z: cz + (rng() - 0.5) * 6, seed: (place.seed + c * 13 + k) >>> 0 });
    }
  }
  P.finish();
  return P;
}

// --- Sky islands --------------------------------------------------------------------

export function makeIsland(isl, outer) {
  const P = new Pocket('isle', isl.id, outer);
  P.dark = false;
  const rng = makeRng((isl.seed ^ 0x15e1a7d) >>> 0);
  const X0 = POCKET_X + isl.id * 100, Z0 = 6000, S = 4, N = 14;
  const cx = X0 + (N * S) / 2, cz = Z0 + (N * S) / 2, R = 20 + rng() * 6;
  P.bounds = [X0 - 30, Z0 - 30, X0 + N * S + 30, Z0 + N * S + 30];
  P.cells = new Set();
  const cellKey = (i, j) => i * 1000 + j;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = X0 + (i + 0.5) * S, z = Z0 + (j + 0.5) * S;
    const d = Math.hypot(x - cx, z - cz), edge = R * (0.82 + 0.3 * hash(i, j, isl.seed & 0xffff));
    if (d > edge) continue;
    P.cells.add(cellKey(i, j));
    const q = (x > cx ? 1 : 0) + (z > cz ? 2 : 0);
    box(P.mesh(q, 'grass'), x - S / 2, -0.6, z - S / 2, x + S / 2, 0, z + S / 2, { tile: 2, texScale: 2, skip: ['bottom'] });
    const deep = 2 + (1 - d / R) * 16 + rng() * 3;
    box(P.mesh(q, 'rock'), x - S / 2 + 0.3, -deep, z - S / 2 + 0.3, x + S / 2 - 0.3, -0.6, z + S / 2 - 0.3, { tile: 2, texScale: 2, skip: ['top'] });
  }
  P.onLand = (x, z) => P.cells.has(cellKey(Math.floor((x - X0) / S), Math.floor((z - Z0) / S)));
  P.floor = (x, z) => (P.onLand(x, z) ? 0 : -80);
  // A ring of broken pillars round the middle.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + rng(), px = cx + Math.cos(a) * 9, pz = cz + Math.sin(a) * 9, h = 1 + rng() * 3.5;
    if (!P.onLand(px, pz)) continue;
    box(P.mesh(4, 'stone'), px - 0.5, 0, pz - 0.5, px + 0.5, h, pz + 0.5, { tile: 2, texScale: 2 });
    P.solid(px - 0.5, pz - 0.5, px + 0.5, pz + 0.5, h);
  }
  // Trees, twisted and old.
  for (let k = 0; k < 4; k++) {
    const a = rng() * Math.PI * 2, d = 12 + rng() * 5, tx = cx + Math.cos(a) * d, tz = cz + Math.sin(a) * d;
    if (!P.onLand(tx, tz)) continue;
    cylinder(P.mesh(5, 'bark'), tx, tz, 0.3, 0, 3.4, { sides: 6, cap: false });
    box(P.mesh(5, 'leaves'), tx - 1.6, 2.6, tz - 1.6, tx + 1.6, 4.6, tz + 1.6, { tile: 2, texScale: 2, skip: [] });
    P.solid(tx - 0.35, tz - 0.35, tx + 0.35, tz + 0.35);
  }
  // The chest in the middle, and the stone that takes you back.
  box(P.mesh(6, 'wood'), cx - 0.7, 0, cz - 0.45, cx + 0.7, 0.8, cz + 0.45, { tile: 1, texScale: 1 });
  box(P.mesh(6, 'iron'), cx - 0.74, 0.5, cz - 0.49, cx + 0.74, 0.62, cz + 0.49, { tile: 1, texScale: 1 });
  P.solid(cx - 0.7, cz - 0.45, cx + 0.7, cz + 0.45, 0.8);
  P.uses.push({ label: 'OPEN THE CHEST', x: cx, z: cz + 1.1, act: 'hoard', reach: 2 });
  let sx = cx, sz = cz + R * 0.55;
  if (!P.onLand(sx, sz)) sz = cz + 6;
  box(P.mesh(7, 'glow'), sx - 0.4, 0, sz - 0.3, sx + 0.4, 1.6, sz + 0.3, { tile: 1, texScale: 1 });
  P.solid(sx - 0.4, sz - 0.3, sx + 0.4, sz + 0.3, 1.6);
  P.torches.push([sx, 1.4, sz + 0.8, [0.6, 0.35, 1.0], 6]);
  P.uses.push({ label: 'TOUCH THE STONE', x: sx, z: sz + 0.9, act: 'out', reach: 2.2 });
  P.spawn = { x: sx, z: sz + 2.2, yaw: 0 };
  P.rooms.push({ x: cx, z: cz, wake: 40, monsters: [0, 1].map((k) => ({ kind: 'watcher', x: cx + (k ? 5 : -5), z: cz - 4, seed: (isl.seed + k) >>> 0, roam: 6 })) });
  P.last = [P.spawn.x, P.spawn.z];
  // Don't walk off the edge.
  P.contain = (b) => {
    if (P.onLand(b.x, b.z) && P.onLand(b.x + 0.4, b.z) && P.onLand(b.x - 0.4, b.z) && P.onLand(b.x, b.z + 0.4) && P.onLand(b.x, b.z - 0.4)) P.last = [b.x, b.z];
    else { b.x = P.last[0]; b.z = P.last[1]; }
  };
  P.finish();
  return P;
}
