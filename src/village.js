// The places on the world map, built from blocks: villages and cities of
// timber, plaster, stone and thatch, and out in the wilds ruins, sealed
// dungeon doors and rings of standing stones.
//
// A place is laid out once from its own seed (`layoutPlace`): a list of
// pieces, each standing at a point, with its colliders (walls you bump
// into, so you can walk in through a doorway) and ceilings (so the camera
// stays under the roof when you're inside). The land (terrain.js) hands
// each piece to the chunk its point is in, and draws it with `drawPiece`
// when that chunk comes into view.
//
// Buildings are put together in their own frame (x along the front, z out
// of the front door, y up from the floor) and turned to face their street.
// Kinds of building:
//   cottage     small, timber or plaster, thatched, a chimney now and then
//   longhouse   long and low, thatched
//   barn        planks, a wide doorway
//   smithy      open-fronted, a forge and an anvil
//   chapel      stone, slate roof, a bell tower (one per village, on the square)
//   tavern      stone below, timber above, a hanging sign (on the square)
//   townhouse   tall and narrow, two floors' worth (cities)
// Props: a well on every square, barrels, crates, haystacks, fences,
// market stalls in cities. Cities also get a stone wall with gate towers.

import { Mesh, box, quadGrid } from './mesh.js';
import { makeRng } from './names.js';
import { ANCIENT_PIECES, layoutAncient } from './ancientbuild.js';

// --- Putting things together in a building's own frame -----------------------

const scratch = () => new Mesh(null);

// Copy `src` into `dst`, turned by (c, s) and moved to (ox, oy, oz).
function append(dst, src, ox, oy, oz, c, s) {
  const base = dst.vertexCount, p = src.positions, uv = src.uvs;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], z = p[i + 2];
    dst.addVertex(ox + x * c - z * s, oy + p[i + 1], oz + x * s + z * c, uv[(i / 3) * 2], uv[(i / 3) * 2 + 1]);
  }
  for (const k of src.indices) dst.indices.push(k + base);
}

// A frame at (x, y, z) turned by `angle`: local +z points along
// (-sin, cos), local +x along (cos, sin).
class Kit {
  constructor(mesh, x, y, z, angle) {
    this.mesh = mesh; this.x = x; this.y = y; this.z = z; this.angle = angle;
    this.c = Math.cos(angle); this.s = Math.sin(angle);
  }
  turn(a) { return new Kit(this.mesh, this.x, this.y, this.z, this.angle + a); }
  at(lx, lz, a = 0) {
    const [x, z] = this.world(lx, lz);
    return new Kit(this.mesh, x, this.y, z, this.angle + a);
  }
  world(lx, lz) { return [this.x + lx * this.c - lz * this.s, this.z + lx * this.s + lz * this.c]; }
  put(tex, build) {
    const m = scratch();
    build(m);
    append(this.mesh(tex), m, this.x, this.y, this.z, this.c, this.s);
  }
  box(tex, x0, y0, z0, x1, y1, z1, o = {}) {
    this.put(tex, (m) => box(m, x0, y0, z0, x1, y1, z1, { tile: 2, texScale: 2, ...o }));
  }
  quad(tex, p0, p1, p2, p3, nu, nv, ur, vr) {
    this.put(tex, (m) => quadGrid(m, p0, p1, p2, p3, nu, nv, ur, vr));
  }
  // A triangle, front facing the side it's counter-clockwise from; both
  // sides if `two`.
  tri(tex, a, b, c, two = false, scale = 2) {
    this.put(tex, (m) => {
      const uv = (p) => m.addVertex(p[0], p[1], p[2], (p[0] + p[2]) / scale, -p[1] / scale);
      const ia = uv(a), ib = uv(b), ic = uv(c);
      m.addTri(ia, ib, ic);
      if (two) m.addTri(ia, ic, ib);
    });
  }
}

// --- Pieces ------------------------------------------------------------------

// Records what a piece needs (colliders, ceilings) in world space, and a
// footprint for keeping pieces apart while laying out.
class Piece {
  constructor(kind, x, y, z, angle, opts = {}) {
    this.kind = kind; this.x = x; this.y = y; this.z = z; this.angle = angle;
    Object.assign(this, opts);
    this.cols = [];
    this.ceilings = [];
    this.c = Math.cos(angle); this.s = Math.sin(angle);
  }
  world(lx, lz) { return [this.x + lx * this.c - lz * this.s, this.z + lx * this.s + lz * this.c]; }
  // A solid block from (x0, z0) to (x1, z1) in the piece's frame, `top`
  // metres high.
  solid(x0, z0, x1, z1, top) {
    const [x, z] = this.world((x0 + x1) / 2, (z0 + z1) / 2);
    const hx = Math.abs(x1 - x0) / 2, hz = Math.abs(z1 - z0) / 2;
    this.cols.push({ type: 'obox', x, z, hx, hz, c: this.c, s: this.s, h: this.y + top, r: Math.sqrt(hx * hx + hz * hz) });
  }
  post(lx, lz, r, top) {
    const [x, z] = this.world(lx, lz);
    this.cols.push({ type: 'circle', x, z, r, h: this.y + top });
  }
  ceiling(x0, z0, x1, z1, y) {
    const [x, z] = this.world((x0 + x1) / 2, (z0 + z1) / 2);
    this.ceilings.push({ x, z, hx: Math.abs(x1 - x0) / 2, hz: Math.abs(z1 - z0) / 2, c: this.c, s: this.s, y: this.y + y });
  }
  // A named spot people use (see people.js): where they sleep, work, sit.
  // Kept in world space with the way to face there.
  spot(list, lx, lz, a = 0) {
    const [x, z] = this.world(lx, lz);
    ((this.spots ??= {})[list] ??= []).push({ x, z, a: this.angle + a });
  }
  // The way in: `door` just outside it, `inside` just within.
  entrance(lx, lzOut, lzIn) {
    const [x, z] = this.world(lx, lzOut), [ix, iz] = this.world(lx, lzIn);
    this.door = { x, z };
    this.inside = { x: ix, z: iz };
  }
}

const T = 0.3; // wall thickness

// Four walls round a W x D floor, `h` high, with a doorway in the front
// (centred on `door`, `dw` wide, `dh` high), plus the posts of a door
// frame. Walls of `tex`; colliders and a ceiling at the eaves.
function walls(k, p, tex, W, D, h, { door = 0, dw = 1.2, dh = 2.1, frame = 'wood', back = false, openFront = false } = {}) {
  const x0 = -W / 2, x1 = W / 2, z0 = -D / 2, z1 = D / 2;
  const o = { skip: ['bottom'] };
  k.box(tex, x0, 0, z0, x1, h, z0 + T, o); p.solid(x0, z0, x1, z0 + T, h);           // back
  k.box(tex, x0, 0, z0 + T, x0 + T, h, z1 - T, o); p.solid(x0, z0, x0 + T, z1, h);   // left
  k.box(tex, x1 - T, 0, z0 + T, x1, h, z1 - T, o); p.solid(x1 - T, z0, x1, z1, h);   // right
  if (!openFront) {
    const dl = door - dw / 2, dr = door + dw / 2;
    k.box(tex, x0, 0, z1 - T, dl, h, z1, o); p.solid(x0, z1 - T, dl, z1, h);
    k.box(tex, dr, 0, z1 - T, x1, h, z1, o); p.solid(dr, z1 - T, x1, z1, h);
    k.box(tex, dl, dh, z1 - T, dr, h, z1, { skip: [] });
    if (frame) {
      k.box(frame, dl - 0.12, 0, z1 - 0.02, dl, dh + 0.12, z1 + 0.06);
      k.box(frame, dr, 0, z1 - 0.02, dr + 0.12, dh + 0.12, z1 + 0.06);
      k.box(frame, dl, dh, z1 - 0.02, dr, dh + 0.12, z1 + 0.06, { skip: [] });
    }
    if (back) {
      // A back door too, so there's a way through.
      k.box('dark', door - 0.5, 0.02, z0 - 0.04, door + 0.5, 1.95, z0, { skip: ['bottom', '+z'] });
    }
  }
  p.ceiling(x0 + T, z0 + T, x1 - T, z1 - T, h);
  // Plank floor, just above the ground.
  k.box('wood', x0 + T, 0, z0 + T, x1 - T, 0.04, z1 - T, { skip: ['bottom', '+x', '-x', '+z', '-z'], tile: 2 });
}

// A pitched roof with its ridge along x: `tex` on top, bare boards below,
// gable ends filled with `gable`.
function roof(k, tex, gable, W, D, eave, ridge, o = 0.45) {
  const X = W / 2 + o, Z = D / 2 + o;
  const front = [[-X, eave - 0.15, Z], [X, eave - 0.15, Z], [X, ridge, 0], [-X, ridge, 0]];
  const back = [[X, eave - 0.15, -Z], [-X, eave - 0.15, -Z], [-X, ridge, 0], [X, ridge, 0]];
  const nu = Math.max(2, Math.ceil(W / 1.6)), nv = Math.max(2, Math.ceil(Z / 1.6));
  const ur = (2 * X) / 2, vr = Math.hypot(Z, ridge - eave) / 2;
  k.quad(tex, ...front, nu, nv, ur, vr);
  k.quad(tex, ...back, nu, nv, ur, vr);
  k.quad('wood', front[1], front[0], front[3], front[2], nu, nv, ur, vr);
  k.quad('wood', back[1], back[0], back[3], back[2], nu, nv, ur, vr);
  // Gable ends.
  for (const x of [-W / 2, W / 2]) {
    k.tri(gable, [x, eave, -D / 2], [x, eave, D / 2], [x, ridge, 0], true);
  }
}

// A hipped-to-a-point roof over a square (towers, wells).
function spire(k, tex, half, y0, top) {
  const c = [[-half, y0, half], [half, y0, half], [half, y0, -half], [-half, y0, -half]];
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    k.tri(tex, a, b, [0, top, 0], false, 2);
    k.tri('wood', a, [0, top, 0], b, false, 2);
  }
}

function shutter(k, x, y, z) {
  k.box('wood', x - 0.45, y, z, x + 0.45, y + 0.8, z + 0.08, { skip: [] });
}

// --- Buildings ----------------------------------------------------------------

// Furniture inside a home: beds along the back wall (one per sleeper the
// house can hold, see people.js) and a table with a bench.
function furnish(k, p, W, D, beds, rich = false) {
  const bw = 0.95, bl = 2.0, z0 = -D / 2 + T;
  const n = Math.min(beds, Math.max(1, Math.floor((W - 2 * T) / (bw + 0.35))));
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + T + 0.25 + bw / 2 + i * (bw + 0.35);
    k.box('wood', x - bw / 2, 0, z0, x + bw / 2, 0.42, z0 + bl);
    k.box(rich ? 'plaster' : 'thatch', x - bw / 2 + 0.06, 0.42, z0 + 0.05, x + bw / 2 - 0.06, 0.55, z0 + bl - 0.05, { skip: ['bottom'] });
    p.solid(x - bw / 2, z0, x + bw / 2, z0 + bl, 0.55);
    // Lying on it, head to the wall.
    p.spot('bed', x, z0 + 1.15, Math.PI);
  }
  if (D - bl > 2.6 && W > 3.6) {
    const tx = W / 2 - T - 1.1, tz = z0 + bl + 0.9;
    k.box('wood', tx - 0.6, 0.72, tz - 0.4, tx + 0.6, 0.8, tz + 0.4);
    for (const [a, b] of [[-0.5, -0.3], [0.5, -0.3], [-0.5, 0.3], [0.5, 0.3]]) k.box('wood', tx + a - 0.05, 0, tz + b - 0.05, tx + a + 0.05, 0.72, tz + b + 0.05, { skip: ['bottom', 'top'] });
    p.solid(tx - 0.6, tz - 0.4, tx + 0.6, tz + 0.4, 0.8);
    p.spot('seat', tx - 1.0, tz, Math.PI / 2);
  }
}

// Rows of a crop on the ground (a field), following the land.
function crops(k, p) {
  const { W, D, crop } = p, tex = crop === 'wheat' ? 'thatch' : 'leaves';
  const ht = crop === 'wheat' ? 0.75 : 0.35;
  for (let x = -W / 2 + 0.5; x < W / 2; x += 1.2) {
    for (let z = -D / 2; z < D / 2 - 0.1; z += 2.5) {
      const z1 = Math.min(D / 2, z + 2.5);
      const y0 = p.groundAt ? p.groundAt(x, (z + z1) / 2) - p.y : 0;
      k.box(tex, x - 0.3, y0 - 0.1, z, x + 0.3, y0 + ht, z1, { skip: ['bottom', '-z', '+z'] });
    }
  }
  p.spot('work', 0, 0);
  p.spot('work', -W / 4, D / 4);
  p.spot('work', W / 4, -D / 4);
}

const BUILD = {
  cottage(k, p) {
    const { W, D, wall } = p, h = 2.5;
    walls(k, p, wall, W, D, h, { door: p.doorAt });
    roof(k, p.roofTex ?? 'thatch', wall, W, D, h, h + 1.9, 0.55);
    shutter(k, p.doorAt > 0 ? -W / 4 - 0.2 : W / 4 + 0.2, 1.0, D / 2);
    if (p.chimney) {
      const x = -W / 2 + 0.8;
      k.box('brick', x - 0.4, 0, -D / 2 - 0.5, x + 0.4, h + 2.4, -D / 2 + 0.3);
      p.solid(x - 0.4, -D / 2 - 0.5, x + 0.4, -D / 2, h + 2.4);
    }
    furnish(k, p, W, D, p.beds ?? 2);
    p.entrance(p.doorAt, D / 2 + 1.0, D / 2 - 0.9);
  },
  longhouse(k, p) {
    const { W, D, wall } = p, h = 2.6;
    walls(k, p, wall, W, D, h, { door: p.doorAt, back: true });
    roof(k, p.roofTex ?? 'thatch', wall, W, D, h, h + 2.1, 0.6);
    for (const x of [-W / 2 + 1.4, W / 2 - 1.4]) if (Math.abs(x - p.doorAt) > 1.5) shutter(k, x, 1.0, D / 2);
    furnish(k, p, W, D, p.beds ?? 4);
    p.entrance(p.doorAt, D / 2 + 1.0, D / 2 - 0.9);
  },
  barn(k, p) {
    const { W, D } = p, h = 3.4;
    walls(k, p, 'wood', W, D, h, { dw: 2.8, dh: 3.0 });
    roof(k, p.roofTex ?? 'thatch', 'wood', W, D, h, h + 2.6, 0.5);
    // Hay inside.
    k.box('thatch', -W / 2 + T, 0, -D / 2 + T, -W / 2 + 2.2, 1.3, -D / 2 + 2.4);
    p.solid(-W / 2 + T, -D / 2 + T, -W / 2 + 2.2, -D / 2 + 2.4, 1.3);
    p.entrance(0, D / 2 + 1.2, D / 2 - 1.2);
    p.spot('work', 1.0, -0.5);
  },
  smithy(k, p) {
    const { W, D } = p, h = 2.6, x0 = -W / 2, x1 = W / 2, z0 = -D / 2, z1 = D / 2;
    // Stone back wall, short side walls; open at the front on two posts.
    k.box('brick', x0, 0, z0, x1, h, z0 + 0.4); p.solid(x0, z0, x1, z0 + 0.4, h);
    k.box('brick', x0, 0, z0 + 0.4, x0 + 0.4, h, 0); p.solid(x0, z0, x0 + 0.4, 0, h);
    k.box('brick', x1 - 0.4, 0, z0 + 0.4, x1, h, 0); p.solid(x1 - 0.4, z0, x1, 0, h);
    for (const x of [x0 + 0.2, x1 - 0.2]) { k.box('wood', x - 0.15, 0, z1 - 0.3, x + 0.15, h, z1); p.post(x, z1 - 0.15, 0.2, h); }
    k.box('wood', x0, h - 0.3, z1 - 0.3, x1, h, z1, { skip: [] });
    roof(k, 'slate', 'wood', W, D, h, h + 1.5, 0.5);
    p.ceiling(x0, z0, x1, z1, h);
    // Forge against the back wall, anvil in front of it.
    k.box('brick', x0 + 0.5, 0, z0 + 0.4, x0 + 2.0, 1.0, z0 + 1.6); p.solid(x0 + 0.5, z0 + 0.4, x0 + 2.0, z0 + 1.6, 1.0);
    k.box('dark', x0 + 0.8, 1.0, z0 + 0.7, x0 + 1.7, 1.06, z0 + 1.4, { skip: ['bottom'] });
    k.box('brick', x0 + 0.7, 1.0, z0 + 0.4, x0 + 1.8, 3.6 + 0.6, z0 + 0.9);
    k.box('wood', 0.2, 0, -0.1, 0.7, 0.55, 0.4);
    k.box('iron', 0.0, 0.55, 0.0, 0.9, 0.8, 0.3, { skip: [] });
    p.solid(0.0, -0.1, 0.9, 0.4, 0.8);
    p.entrance(0, z1 + 1.2, z1 - 0.8);
    p.spot('work', 0.45, 1.0, Math.PI);
  },
  chapel(k, p) {
    const { W, D } = p, h = p.big ? 5.5 : 4.0;
    walls(k, p, 'brick', W, D, h, { dw: 1.6, dh: 2.6, frame: 'stone' });
    // Ridge runs front to back.
    roof(k.turn(Math.PI / 2), 'slate', 'brick', D, W, h, h + (p.big ? 3.6 : 2.6), 0.4);
    // Bell tower over the door.
    const tz = D / 2 - 1.2, th = p.big ? 6.5 : 3.6;
    k.box('brick', -1.2, h, tz - 1.2, 1.2, h + th, tz + 1.2, { skip: ['bottom'] });
    k.box('dark', -0.4, h + th - 1.4, tz + 1.2, 0.4, h + th - 0.4, tz + 1.24, { skip: ['bottom', '-z'] });
    spire(k.at(0, tz), 'slate', 1.5, h + th, h + th + (p.big ? 4 : 2.6));
    // A stone altar at the back, and benches.
    k.box('stone', -1.0, 0, -D / 2 + 0.6, 1.0, 1.0, -D / 2 + 1.4);
    p.solid(-1.0, -D / 2 + 0.6, 1.0, -D / 2 + 1.4, 1.0);
    for (let z = -D / 2 + 3.2; z < D / 2 - 2.2; z += 1.6) {
      for (const sx of [-1, 1]) {
        const xa = sx * 0.8, xb = sx * (W / 2 - T - 0.2);
        k.box('wood', Math.min(xa, xb), 0, z, Math.max(xa, xb), 0.45, z + 0.4);
        p.solid(Math.min(xa, xb), z, Math.max(xa, xb), z + 0.4, 0.45);
        p.spot('seat', (xa + xb) / 2, z + 0.75, Math.PI);
      }
    }
    p.entrance(0, D / 2 + 1.2, D / 2 - 1.0);
    p.spot('work', 0, -D / 2 + 2.0);
  },
  tavern(k, p) {
    const { W, D } = p, lo = 2.5, h = 4.8;
    // Stone downstairs, timber upstairs.
    walls(k, p, 'brick', W, D, lo, { door: p.doorAt, dw: 1.4, dh: 2.2 });
    k.box('timber', -W / 2 - 0.15, lo, -D / 2 - 0.15, W / 2 + 0.15, h, D / 2 + 0.15, { skip: ['bottom'] });
    roof(k, 'slate', 'timber', W + 0.3, D + 0.3, h, h + 2.4, 0.5);
    for (const x of [-W / 2 + 1.3, W / 2 - 1.3]) shutter(k, x, lo + 0.8, D / 2 + 0.15);
    // Sign on a bracket by the door.
    const sx = p.doorAt + 1.5;
    k.box('wood', sx - 0.06, 2.3, D / 2, sx + 0.06, 2.42, D / 2 + 1.1, { skip: [] });
    k.box('crate', sx - 0.04, 1.4, D / 2 + 0.4, sx + 0.04, 2.3, D / 2 + 1.05, { skip: [], local: true });
    // The bar along the back, a keg behind it, two tables.
    const bz = -D / 2 + 1.7;
    k.box('wood', -W / 2 + 1.0, 0, bz, W / 2 - 2.6, 1.05, bz + 0.5);
    p.solid(-W / 2 + 1.0, bz, W / 2 - 2.6, bz + 0.5, 1.05);
    k.box('wood', -W / 2 + 0.6, 0, -D / 2 + T, -W / 2 + 1.4, 1.0, -D / 2 + 1.1, { local: true });
    p.spot('work', 0, bz - 0.6);
    for (const tx of [-W / 4, W / 4]) {
      const tz = D / 2 - 2.0;
      if (Math.abs(tx - p.doorAt) < 1.4) continue;
      k.box('wood', tx - 0.55, 0.72, tz - 0.55, tx + 0.55, 0.8, tz + 0.55);
      k.box('wood', tx - 0.12, 0, tz - 0.12, tx + 0.12, 0.72, tz + 0.12, { skip: ['bottom', 'top'] });
      p.solid(tx - 0.55, tz - 0.55, tx + 0.55, tz + 0.55, 0.8);
      p.spot('seat', tx - 0.95, tz, Math.PI / 2);
      p.spot('seat', tx + 0.95, tz, -Math.PI / 2);
      p.spot('seat', tx, tz - 0.95, 0);
    }
    p.spot('seat', -0.6, bz + 0.9, Math.PI);
    p.spot('seat', 0.6, bz + 0.9, Math.PI);
    p.entrance(p.doorAt, D / 2 + 1.0, D / 2 - 0.9);
  },
  townhouse(k, p) {
    const { W, D, wall } = p, h = 4.8;
    walls(k, p, wall, W, D, h, { door: p.doorAt });
    roof(k, 'slate', wall, W, D, h, h + 2.0, 0.4);
    shutter(k, p.doorAt > 0 ? -W / 4 : W / 4, 1.0, D / 2);
    shutter(k, -W / 4, 3.0, D / 2);
    shutter(k, W / 4, 3.0, D / 2);
    furnish(k, p, W, D, p.beds ?? 3);
    p.entrance(p.doorAt, D / 2 + 1.0, D / 2 - 0.9);
  },
  // The biggest house in a village: two storeys, stone below, a chimney at
  // each end. Where the well-off live.
  manor(k, p) {
    const { W, D, wall } = p, lo = 2.7, h = 5.4;
    walls(k, p, 'stone', W, D, lo, { door: 0, dw: 1.5, dh: 2.3, frame: 'stone' });
    k.box(wall, -W / 2 - 0.12, lo, -D / 2 - 0.12, W / 2 + 0.12, h, D / 2 + 0.12, { skip: ['bottom'] });
    roof(k, 'slate', wall, W + 0.24, D + 0.24, h, h + 2.6, 0.5);
    for (const x of [-W / 2 + 0.2, W / 2 - 0.2]) {
      k.box('brick', x - 0.45, 0, -0.6, x + 0.45, h + 3.4, 0.6);
    }
    for (const x of [-W / 3, W / 3]) { shutter(k, x, 1.0, D / 2); shutter(k, x, lo + 0.9, D / 2 + 0.12); }
    shutter(k, 0, lo + 0.9, D / 2 + 0.12);
    // Steps up to the door.
    k.box('stone', -1.2, 0, D / 2, 1.2, 0.18, D / 2 + 0.8, { skip: ['bottom'] });
    furnish(k, p, W, D, p.beds ?? 3, true);
    p.entrance(0, D / 2 + 1.4, D / 2 - 0.9);
  },
  // A windmill: a tapering stone tower, a cap, four sails.
  mill(k, p) {
    const h = 7.5;
    k.box('stone', -2.0, 0, -2.0, 2.0, 3.5, 2.0);
    k.box('plaster', -1.7, 3.5, -1.7, 1.7, h, 1.7);
    spire(k, 'thatch', 2.0, h, h + 2.2);
    k.box('dark', -0.5, 0.02, 2.0, 0.5, 2.0, 2.04, { skip: ['bottom', '-z'] });
    k.box('wood', -0.25, h - 0.6, 1.7, 0.25, h - 0.1, 2.5);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.4, c = Math.cos(a), s = Math.sin(a);
      // A sail: a long thin lattice board turned in the plane of the front.
      k.put('wood', (m) => {
        const pts = [[-0.08, 0.3], [0.08, 0.3], [0.08, 6.2], [-0.08, 6.2]].map(([x, y]) => [x * c - y * s, h - 0.35 + x * s + y * c, 2.55]);
        const sail = [[0.1, 1.0], [1.1, 1.0], [1.1, 6.0], [0.1, 6.0]].map(([x, y]) => [x * c - y * s, h - 0.35 + x * s + y * c, 2.58]);
        for (const q of [pts, sail]) {
          const idx = q.map((v, n) => m.addVertex(v[0], v[1], v[2], n === 1 || n === 2 ? 1 : 0, n >= 2 ? -3 : 0));
          m.addQuad(idx[0], idx[1], idx[2], idx[3]);
          m.addQuad(idx[0], idx[3], idx[2], idx[1]);
        }
      });
    }
    p.solid(-2.0, -2.0, 2.0, 2.0, h);
    p.entrance(0, 3.0, 3.0);
    p.spot('work', 0.8, 2.9);
  },
  // Grain kept dry up on stone legs, out of the rats' reach.
  granary(k, p) {
    const { W, D } = p;
    for (const [x, z] of [[-W / 2 + 0.3, -D / 2 + 0.3], [W / 2 - 0.3, -D / 2 + 0.3], [-W / 2 + 0.3, D / 2 - 0.3], [W / 2 - 0.3, D / 2 - 0.3]]) {
      k.box('stone', x - 0.25, 0, z - 0.25, x + 0.25, 0.8, z + 0.25);
      p.post(x, z, 0.3, 0.8);
    }
    k.box('wood', -W / 2, 0.8, -D / 2, W / 2, 3.0, D / 2, { skip: [] });
    roof(k, p.roofTex ?? 'thatch', 'wood', W, D, 3.0, 4.4, 0.4);
    p.solid(-W / 2, -D / 2, W / 2, D / 2, 0.6);
  },
  // Open-fronted stalls for horses.
  stable(k, p) {
    const { W, D } = p, h = 2.6;
    k.box('wood', -W / 2, 0, -D / 2, W / 2, h, -D / 2 + 0.2); p.solid(-W / 2, -D / 2, W / 2, -D / 2 + 0.2, h);
    for (let x = -W / 2; x <= W / 2 + 0.01; x += W / 3) {
      k.box('wood', x - 0.1, 0, -D / 2 + 0.2, x + 0.1, h, D / 2);
      k.box('wood', x - 0.05, 0, -D / 2 + 0.2, x + 0.05, 1.3, D / 2 - 0.4, { skip: ['bottom'] });
      p.solid(x - 0.1, -D / 2, x + 0.1, D / 2 - 0.4, h);
    }
    roof(k, p.roofTex ?? 'thatch', 'wood', W, D, h, h + 1.4, 0.4);
    p.ceiling(-W / 2, -D / 2, W / 2, D / 2, h);
    k.box('thatch', -W / 2 + 0.2, 0, -D / 2 + 0.3, -W / 6, 0.3, D / 2 - 0.5, { skip: ['bottom'] });
    p.entrance(0, D / 2 + 1.0, 0);
    p.spot('work', 0, D / 2 + 0.8, Math.PI);
  },
  // A wooden watchtower on four legs, a ladder, a lookout on top.
  watchtower(k, p) {
    const s = 1.4, h = 6;
    for (const [x, z] of [[-s, -s], [s, -s], [-s, s], [s, s]]) {
      k.box('wood', x - 0.15, 0, z - 0.15, x + 0.15, h + 1.2, z + 0.15);
      p.post(x, z, 0.2, h + 1.2);
    }
    k.box('wood', -s - 0.3, h, -s - 0.3, s + 0.3, h + 0.2, s + 0.3, { skip: [] });
    for (const [x0, z0, x1, z1] of [[-s, -s, s, -s + 0.08], [-s, s - 0.08, s, s], [-s, -s, -s + 0.08, s], [s - 0.08, -s, s, s]]) k.box('wood', x0, h + 0.2, z0, x1, h + 1.0, z1, { skip: [] });
    spire(k, p.roofTex ?? 'thatch', s + 0.5, h + 1.2, h + 2.6);
    for (let y = 0.3; y < h; y += 0.45) k.box('wood', -0.4, y, s + 0.2, 0.4, y + 0.08, s + 0.28, { skip: [] });
    p.spot('work', 0.0, s + 1.0, 0);
  },
  // The lord's keep (cities): a square stone hall, a tower on each corner,
  // the gate in the front.
  keep(k, p) {
    const { W, D } = p, h = 9;
    walls(k, p, 'brick', W, D, h, { door: 0, dw: 2.4, dh: 3.4, frame: 'stone' });
    k.box('brick', -W / 2 - 0.1, h, -D / 2 - 0.1, W / 2 + 0.1, h + 0.4, D / 2 + 0.1, { skip: ['bottom'] });
    for (let x = -W / 2; x < W / 2 - 0.4; x += 1.6) {
      k.box('brick', x, h + 0.4, D / 2 - 0.5, x + 0.8, h + 1.2, D / 2 + 0.1, { skip: ['bottom'] });
      k.box('brick', x, h + 0.4, -D / 2 - 0.1, x + 0.8, h + 1.2, -D / 2 + 0.5, { skip: ['bottom'] });
    }
    for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) {
      k.box('brick', x - 1.6, 0, z - 1.6, x + 1.6, h + 3, z + 1.6, { tile: 2 });
      p.solid(x - 1.6, z - 1.6, x + 1.6, z + 1.6, h + 3);
      spire(k.at(x, z), 'slate', 2.0, h + 3, h + 6);
    }
    // Banners either side of the gate.
    for (const x of [-2.0, 2.0]) k.box('dark', x - 0.4, 3.6, D / 2 + 0.02, x + 0.4, 7.0, D / 2 + 0.06, { skip: ['bottom', '-z'] });
    // A great table inside, the lord's chair at its head.
    k.box('wood', -1.0, 0.75, -D / 2 + 3, 1.0, 0.85, D / 2 - 4);
    p.solid(-1.0, -D / 2 + 3, 1.0, D / 2 - 4, 0.85);
    k.box('wood', -0.5, 0, -D / 2 + 1.3, 0.5, 1.8, -D / 2 + 2.1);
    p.spot('work', 0, -D / 2 + 2.6, 0);
    p.spot('seat', -1.6, 0, Math.PI / 2);
    p.spot('seat', 1.6, 0, -Math.PI / 2);
    p.spot('guard', -2.2, D / 2 + 1.6, 0);
    p.spot('guard', 2.2, D / 2 + 1.6, 0);
    p.entrance(0, D / 2 + 1.4, D / 2 - 1.2);
  },
  // Soldiers' quarters: long, stone, rows of bunks.
  barracks(k, p) {
    const { W, D } = p, h = 3.0;
    walls(k, p, 'stone', W, D, h, { door: p.doorAt, frame: 'stone' });
    roof(k, 'slate', 'stone', W, D, h, h + 1.8, 0.4);
    furnish(k, p, W, D, 6);
    p.entrance(p.doorAt, D / 2 + 1.0, D / 2 - 0.9);
  },
  // A covered market: a roof on posts over the trestles.
  hall(k, p) {
    const { W, D } = p, h = 3.4;
    for (let x = -W / 2 + 0.2; x <= W / 2 - 0.19; x += (W - 0.4) / 3) {
      for (const z of [-D / 2 + 0.2, D / 2 - 0.2]) { k.box('wood', x - 0.18, 0, z - 0.18, x + 0.18, h, z + 0.18); p.post(x, z, 0.25, h); }
    }
    roof(k, p.roofTex ?? 'slate', 'wood', W, D, h, h + 1.8, 0.4);
    p.ceiling(-W / 2, -D / 2, W / 2, D / 2, h);
    for (const x of [-W / 4, W / 4]) {
      k.box('wood', x - 1.2, 0.8, -0.5, x + 1.2, 0.95, 0.5);
      k.box('crate', x - 0.9, 0.95, -0.3, x - 0.3, 1.4, 0.2, { local: true, texScale: 0.6 });
      p.solid(x - 1.2, -0.5, x + 1.2, 0.5, 0.95);
      p.spot('work', x, -1.0, 0);
    }
  },
};

// --- Props ----------------------------------------------------------------------

const PROP = {
  well(k, p) {
    // A round-ish stone wall (eight blocks), two posts, a little roof.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      k.at(Math.cos(a) * 0.95, Math.sin(a) * 0.95, -a + Math.PI / 2).box('stone', -0.42, 0, -0.18, 0.42, 0.85, 0.18, { skip: ['bottom'] });
    }
    k.box('dark', -0.8, 0.5, -0.8, 0.8, 0.52, 0.8, { skip: ['bottom', '+x', '-x', '+z', '-z'] });
    for (const x of [-1.0, 1.0]) k.box('wood', x - 0.1, 0, -0.1, x + 0.1, 2.3, 0.1);
    k.box('wood', -1.1, 2.0, -0.06, 1.1, 2.12, 0.06, { skip: [] });
    roof(k, 'slate', 'wood', 2.2, 1.4, 2.25, 2.9, 0.2);
    p.post(0, 0, 1.25, 0.85);
  },
  barrel(k, p) {
    k.box('wood', -0.3, 0, -0.3, 0.3, 0.9, 0.3, { skip: ['bottom'], local: true });
    k.box('iron', -0.32, 0.18, -0.32, 0.32, 0.26, 0.32, { skip: ['bottom', 'top'] });
    k.box('iron', -0.32, 0.64, -0.32, 0.32, 0.72, 0.32, { skip: ['bottom', 'top'] });
    p.post(0, 0, 0.35, 0.9);
  },
  crate(k, p) {
    const s = p.size ?? 0.8;
    k.box('crate', -s / 2, 0, -s / 2, s / 2, s, s / 2, { local: true, texScale: s });
    p.solid(-s / 2, -s / 2, s / 2, s / 2, s);
  },
  hay(k, p) {
    k.box('thatch', -0.9, 0, -0.6, 0.9, 0.9, 0.6);
    k.box('thatch', -0.6, 0.9, -0.4, 0.6, 1.4, 0.4);
    p.solid(-0.9, -0.6, 0.9, 0.6, 1.4);
  },
  // A run of fence `len` long along x.
  fence(k, p) {
    const len = p.len;
    for (let x = -len / 2; x <= len / 2 + 0.01; x += len / Math.max(1, Math.round(len / 2))) k.box('wood', x - 0.08, 0, -0.08, x + 0.08, 1.1, 0.08);
    k.box('wood', -len / 2, 0.45, -0.04, len / 2, 0.6, 0.04, { skip: [] });
    k.box('wood', -len / 2, 0.85, -0.04, len / 2, 1.0, 0.04, { skip: [] });
    p.solid(-len / 2, -0.1, len / 2, 0.1, 1.1);
  },
  stall(k, p) {
    for (const [x, z] of [[-1.2, -0.8], [1.2, -0.8], [-1.2, 0.8], [1.2, 0.8]]) k.box('wood', x - 0.08, 0, z - 0.08, x + 0.08, 2.2, z + 0.08);
    k.box('wood', -1.3, 0.8, 0.3, 1.3, 0.95, 0.9, { skip: [] });
    roof(k, 'thatch', 'wood', 2.4, 1.6, 2.1, 2.6, 0.25);
    k.box('crate', -1.0, 0, -0.6, -0.3, 0.7, 0.1, { local: true, texScale: 0.7 });
    p.solid(-1.3, -0.9, 1.3, 0.9, 1.0);
  },
  // A field of crops (wheat or cabbages), following the lie of the land.
  field(k, p) { crops(k, p); },
  // A signpost: a post with an arm for each road out (p.arms: angles in
  // the piece's frame). What the arms say is read with the interact key.
  signpost(k, p) {
    k.box('wood', -0.08, 0, -0.08, 0.08, 2.4, 0.08);
    (p.arms ?? []).forEach((a, i) => {
      const y = 2.05 - i * 0.32;
      k.at(0, 0, a).box('wood', -0.04, y, 0.05, 0.04, y + 0.2, 0.95, { skip: [] });
      k.at(0, 0, a).tri('wood', [0, y - 0.05, 0.95], [0, y + 0.25, 0.95], [0, y + 0.1, 1.15], true);
    });
    p.post(0, 0, 0.15, 2.4);
  },
  // A run of sharpened stakes (a village palisade), `len` long along x.
  palisade(k, p) {
    const len = p.len;
    for (let x = -len / 2 + 0.17; x < len / 2; x += 0.34) {
      const h = 2.6 + ((x * 7.3) % 0.4);
      k.box('bark', x - 0.16, 0, -0.16, x + 0.16, h, 0.16, { skip: ['bottom', 'top'] });
      k.tri('bark', [x - 0.16, h, 0.16], [x + 0.16, h, 0.16], [x, h + 0.45, 0], false, 1);
      k.tri('bark', [x + 0.16, h, -0.16], [x - 0.16, h, -0.16], [x, h + 0.45, 0], false, 1);
    }
    k.box('wood', -len / 2, 1.5, 0.16, len / 2, 1.7, 0.26, { skip: [] });
    p.solid(-len / 2, -0.2, len / 2, 0.26, 2.6);
  },
  // Fish drying on a rack of poles.
  rack(k, p) {
    for (const x of [-1.2, 1.2]) for (const z of [-0.3, 0.3]) k.box('wood', x - 0.05, 0, z - 0.05, x + 0.05, 1.8, z + 0.05);
    k.box('wood', -1.3, 1.7, -0.04, 1.3, 1.8, 0.04, { skip: [] });
    for (let x = -1.0; x <= 1.0; x += 0.4) k.box('iron', x - 0.06, 1.15, -0.03, x + 0.06, 1.7, 0.03, { skip: [] });
    p.solid(-1.3, -0.35, 1.3, 0.35, 1.8);
    p.spot('work', 0, 0.9, Math.PI);
  },
  // A stack of cut logs.
  logs(k, p) {
    for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r; i++) {
      const z = -0.75 + i * 0.5 + r * 0.25, y = r * 0.42;
      k.box('bark', -1.4, y, z - 0.21, 1.4, y + 0.42, z + 0.21);
    }
    p.solid(-1.4, -0.8, 1.4, 0.8, 1.2);
    p.spot('work', 0, 1.4, Math.PI);
  },
  // A mine's mouth: a timber frame into a mound of rock, a cart by it.
  mine(k, p) {
    k.box('rock', -3.2, -0.3, -4.0, 3.2, 3.6, 0.6, { tile: 2 });
    p.solid(-3.2, -4.0, 3.2, 0.6, 3.6);
    k.box('dark', -1.1, 0, 0.6, 1.1, 2.4, 0.64, { skip: ['bottom', '-z'] });
    for (const x of [-1.3, 1.3]) k.box('wood', x - 0.15, 0, 0.6, x + 0.15, 2.6, 0.9);
    k.box('wood', -1.5, 2.4, 0.6, 1.5, 2.75, 0.9, { skip: [] });
    k.box('wood', 1.8, 0.3, 1.6, 2.9, 1.0, 2.4);
    k.box('rock', 1.9, 1.0, 1.7, 2.8, 1.25, 2.3, { skip: ['bottom'] });
    for (const [x, z] of [[1.9, 1.6], [2.8, 1.6], [1.9, 2.4], [2.8, 2.4]]) k.box('iron', x - 0.05, 0, z - 0.1, x + 0.05, 0.4, z + 0.1);
    p.solid(1.8, 1.6, 2.9, 2.4, 1.25);
    p.spot('work', 0, 1.5, Math.PI);
    p.spot('work', 1.2, 2.8, Math.PI);
  },
  // A plank bridge along x, `len` long and `w` wide, with rails, on piles.
  bridge(k, p) {
    const L = p.len / 2, Wd = p.w / 2;
    k.box('wood', -L, -0.7, -Wd, L, 0.04, Wd, { skip: [], tile: 2 });
    for (const side of [-1, 1]) {
      const z = side * (Wd - 0.08);
      for (let x = -L + 0.1; x <= L; x += 1.8) k.box('wood', x - 0.09, 0, z - 0.09, x + 0.09, 1.05, z + 0.09);
      k.box('wood', -L, 0.85, z - 0.05, L, 1.0, z + 0.05, { skip: [] });
      p.solid(-L, z - 0.12, L, z + 0.12, 1.05);
      for (const x of [-L + 1.2, -L / 3, L / 3, L - 1.2]) k.box('bark', x - 0.18, -3.5, z - 0.18, x + 0.18, -0.7, z + 0.18);
    }
  },
  // A piece of the city wall, `len` long, with a walkway parapet.
  wall(k, p) {
    const len = p.len, h = 5.2;
    k.box('brick', -len / 2, 0, -0.7, len / 2, h, 0.7, { tile: 2 });
    for (let x = -len / 2 + 0.3; x < len / 2 - 0.5; x += 1.6) k.box('brick', x, h, 0.3, x + 0.8, h + 0.7, 0.7, { skip: ['bottom'] });
    p.solid(-len / 2, -0.7, len / 2, 0.7, h);
  },
  tower(k, p) {
    const s = 1.9, h = 8;
    k.box('brick', -s, 0, -s, s, h, s, { tile: 2 });
    for (const [x, z] of [[-s, -s], [s - 0.8, -s], [-s, s - 0.8], [s - 0.8, s - 0.8]]) k.box('brick', x, h, z, x + 0.8, h + 0.8, z + 0.8, { skip: ['bottom'] });
    k.box('dark', -0.35, 4.5, s, 0.35, 5.6, s + 0.04, { skip: ['bottom', '-z'] });
    p.solid(-s, -s, s, s, h);
  },
  // Ruins: broken walls round where a building stood.
  ruin(k, p) {
    const rng = makeRng(p.seed), W = p.W, D = p.D;
    const sides = [[-W / 2, -D / 2, W / 2, -D / 2], [W / 2, -D / 2, W / 2, D / 2], [W / 2, D / 2, -W / 2, D / 2], [-W / 2, D / 2, -W / 2, -D / 2]];
    for (const [ax, az, bx, bz] of sides) {
      const len = Math.hypot(bx - ax, bz - az), n = Math.ceil(len / 2);
      for (let i = 0; i < n; i++) {
        if (rng() < 0.25) continue;
        const h = 0.4 + rng() * rng() * 3.4;
        const t0 = i / n, t1 = (i + 1) / n;
        const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0, x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
        const lx0 = Math.min(x0, x1) - 0.35, lx1 = Math.max(x0, x1) + 0.35, lz0 = Math.min(z0, z1) - 0.35, lz1 = Math.max(z0, z1) + 0.35;
        k.box('brick', lx0, -0.2, lz0, lx1, h, lz1);
        p.solid(lx0, lz0, lx1, lz1, h);
      }
    }
    // Fallen blocks.
    for (let i = 0; i < 6; i++) {
      const x = (rng() - 0.5) * (W + 4), z = (rng() - 0.5) * (D + 4), s = 0.4 + rng() * 0.5;
      k.at(x, z, rng() * 3).box('stone', -s, -0.1, -s * 0.7, s, s, s * 0.7);
    }
  },
  // A dungeon's way in: a stone doorway in a low mound, an iron door shut fast.
  dungeon(k, p) {
    k.box('stone', -3, 0, -3.5, 3, 2.2, 1.0, { tile: 2 });
    k.box('stone', -2.2, 2.2, -3.0, 2.2, 3.0, 0.4, { tile: 2 });
    p.solid(-3, -3.5, 3, 1.0, 3.0);
    k.box('brick', -1.7, 0, 1.0, -1.0, 3.0, 1.6); p.solid(-1.7, 1.0, -1.0, 1.6, 3.0);
    k.box('brick', 1.0, 0, 1.0, 1.7, 3.0, 1.6); p.solid(1.0, 1.0, 1.7, 1.6, 3.0);
    k.box('brick', -1.9, 3.0, 0.9, 1.9, 3.6, 1.7, { skip: [] });
    k.box('iron', -1.0, 0, 1.02, 1.0, 2.6, 1.1, { skip: ['bottom'] });
    for (const x of [-0.6, 0, 0.6]) k.box('dark', x - 0.05, 0.3, 1.1, x + 0.05, 2.4, 1.13, { skip: ['bottom', '-z'] });
    // Steps down to it, worn.
    k.box('stone', -1.0, 0, 1.6, 1.0, 0.15, 2.4, { skip: ['bottom'] });
  },
  stone(k, p) {
    const h = p.h;
    k.box('rock', -0.5, -0.3, -0.35, 0.5, h * 0.55, 0.35);
    k.box('rock', -0.42, h * 0.55, -0.3, 0.38, h, 0.27);
    p.solid(-0.5, -0.35, 0.5, 0.35, h);
  },
  fallen(k, p) {
    k.box('rock', -1.3, -0.15, -0.45, 1.3, 0.7, 0.45);
    p.solid(-1.3, -0.45, 1.3, 0.45, 0.7);
  },
};
Object.assign(PROP, ANCIENT_PIECES);

// Draw a piece into a chunk's meshes (`mesh(texName)` gives the mesh).
export function drawPiece(mesh, piece) {
  const k = new Kit(mesh, piece.x, piece.y, piece.z, piece.angle);
  const fake = new Piece(piece.kind, piece.x, piece.y, piece.z, piece.angle, piece);
  fake.spots = {};
  (BUILD[piece.kind] ?? PROP[piece.kind])(k, fake);
}

// Make a piece and work out its colliders and ceilings (by building it
// once into a throwaway mesh).
function makePiece(kind, x, y, z, angle, opts) {
  const p = new Piece(kind, x, y, z, angle, opts);
  const sink = () => scratch();
  const k = new Kit(sink, x, y, z, angle);
  (BUILD[kind] ?? PROP[kind])(k, p);
  return p;
}

// A bridge from the world map (see worldmap.js makeBridges).
export function makeBridge(b) {
  return makePiece('bridge', b.x, b.h, b.z, b.angle, { len: b.len, w: b.w });
}

// --- Laying out a place --------------------------------------------------------

// Do two turned rectangles overlap (with `gap` to spare)? Each is
// { x, z, hx, hz, c, s }.
function overlap(A, B, gap) {
  const axes = [[A.c, A.s], [-A.s, A.c], [B.c, B.s], [-B.s, B.c]];
  const dx = B.x - A.x, dz = B.z - A.z;
  for (const [ax, az] of axes) {
    const ra = (A.hx + gap) * Math.abs(A.c * ax + A.s * az) + (A.hz + gap) * Math.abs(-A.s * ax + A.c * az);
    const rb = B.hx * Math.abs(B.c * ax + B.s * az) + B.hz * Math.abs(-B.s * ax + B.c * az);
    if (Math.abs(dx * ax + dz * az) > ra + rb) return false;
  }
  return true;
}

function corners(R) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [R.x + a * R.hx * R.c - b * R.hz * R.s, R.z + a * R.hx * R.s + b * R.hz * R.c]);
}

// Angle that turns a frame's +z (its front) to face along (fx, fz).
const facing = (fx, fz) => Math.atan2(-fx, fz);

const SIZES = {
  cottage: (r) => [5 + r() * 1.6, 4.4 + r() * 1.0],
  longhouse: (r) => [9 + r() * 2.5, 5 + r() * 0.6],
  barn: (r) => [7 + r() * 1.0, 7.5 + r() * 1.5],
  smithy: () => [6, 5],
  chapel: () => [6.4, 10.5],
  cathedral: () => [9, 16],
  tavern: (r) => [9 + r() * 1.5, 7],
  townhouse: (r) => [5 + r() * 1.2, 6 + r() * 1.0],
  manor: (r) => [10 + r() * 1.5, 7.5],
  mill: () => [4.4, 4.4],
  granary: () => [3.6, 3.0],
  stable: () => [7.5, 3.6],
  watchtower: () => [3.4, 3.4],
  keep: () => [14, 13],
  barracks: () => [11, 6],
  hall: () => [9, 6],
};

// How a region builds (by the biome a place stands in): what the walls
// and roofs are made of.
const STYLES = [
  { name: 'meadow', walls: ['timber', 'plaster', 'timber'], roof: 'thatch' },
  { name: 'forest', walls: ['log', 'log', 'timber'], roof: 'thatch' },
  { name: 'highlands', walls: ['stone', 'stone', 'plaster'], roof: 'slate' },
  { name: 'marsh', walls: ['wood', 'timber', 'wood'], roof: 'thatch' },
];
// How many houses a village of each size may have along its streets.
const HOUSES = { hamlet: 6, village: 13, large: 22, city: 999 };

// What a town is like, from its seed and where it is: its building style,
// what it lives by (`trade`), and its size. people.js reads this too.
export function townNature(place, map) {
  const rng = makeRng(place.seed ^ 0x2545f491);
  const biome = map.b[map.cell(place.x, place.z)];
  const style = STYLES[biome] ?? STYLES[0];
  const nearWater = (map.riverFar?.[map.cell(place.x, place.z)] ?? 99) * 32 < 80 ||
    map.lakes.some((l) => Math.hypot(l.x - place.x, l.z - place.z) < l.r + 120);
  let trade = 'farming';
  if (place.kind === 'city') trade = 'market';
  else if (nearWater && rng() < 0.7) trade = 'fishing';
  else if (style.name === 'highlands') trade = 'mining';
  else if (style.name === 'forest') trade = 'logging';
  else if (style.name === 'marsh') trade = rng() < 0.5 ? 'fishing' : 'farming';
  const roll = rng();
  const size = place.kind === 'city' ? 'city' : roll < 0.25 ? 'hamlet' : roll < 0.75 ? 'village' : 'large';
  // Villages out in the wild places put up a palisade.
  const palisade = place.kind === 'village' && size !== 'hamlet' && (style.name !== 'meadow' ? rng() < 0.55 : rng() < 0.2);
  return { style: style.name, walls: style.walls, roof: style.roof, trade, size, palisade };
}

// Lay out a place: a list of pieces. Towns also get `pieces.town`: what
// people need to live there (see people.js). `ground(x, z)` is the land's
// height (fields lie on it).
export function layoutPlace(place, map, ground = () => place.h) {
  const rng = makeRng(place.seed);
  if (place.kind === 'city' || place.kind === 'village') {
    // Every town has a smithy (arms, armour and mending). The odd village
    // whose houses came out without one is laid out again with its first
    // house a smithy; the rest stay just as they always were.
    const t = layoutTown(place, map, rng, ground);
    if (t.town.buildings.some((b) => b.kind === 'smithy')) return t;
    return layoutTown(place, map, makeRng(place.seed), ground, true);
  }
  if (place.kind === 'ancient') return layoutAncient(place, makePiece, rng);
  const pieces = [], y = place.h;
  const turn = rng() * Math.PI * 2;
  if (place.kind === 'ruin') {
    pieces.push(makePiece('ruin', place.x, y, place.z, turn, { seed: place.seed, W: 7 + rng() * 5, D: 6 + rng() * 4 }));
  } else if (place.kind === 'dungeon') {
    pieces.push(makePiece('dungeon', place.x, y, place.z, turn));
    for (let i = 0; i < 3; i++) {
      const a = turn + Math.PI + (rng() - 0.5) * 2, d = 4 + rng() * 2;
      pieces.push(makePiece('stone', place.x + Math.cos(a) * d, y, place.z + Math.sin(a) * d, rng() * 3, { h: 1 + rng() * 1.4 }));
    }
  } else if (place.kind === 'stones') {
    const n = 7 + Math.floor(rng() * 4), R = 6 + rng() * 2;
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * Math.PI * 2;
      const x = place.x + Math.cos(a) * R, z = place.z + Math.sin(a) * R;
      if (rng() < 0.15) pieces.push(makePiece('fallen', x, y, z, a + rng()));
      else pieces.push(makePiece('stone', x, y, z, a + Math.PI / 2, { h: 2.0 + rng() * 1.0 }));
    }
    pieces.push(makePiece('stone', place.x, y, place.z, turn, { h: 1.2 }));
  }
  pieces.turn = turn;
  return pieces;
}

function layoutTown(place, map, rng, ground, smithyFirst = false) {
  const city = place.kind === 'city';
  const nature = townNature(place, map);
  const { x: X, z: Z, r: R, h: Y } = place;
  const pieces = [], rects = [];
  const half = (city ? 4 : 3) / 2;
  const plaza = city ? 12 : 8;
  const streets = place.streets.map((a) => [Math.cos(a), Math.sin(a)]);
  const reach = city ? R - 2 : R - 3;
  const town = { ...nature, x: X, z: Z, plaza, streets: place.streets, buildings: [], fields: [], signs: [], gates: [] };
  pieces.town = town;

  // Is a rectangle clear of the streets, the square, other buildings, and
  // inside `limit` metres of the middle?
  const fits = (rect, limit = reach) => {
    for (const [cx, cz] of corners(rect)) {
      const dx = cx - X, dz = cz - Z, d = Math.sqrt(dx * dx + dz * dz);
      if (d > limit) return false;
      for (const [ux, uz] of streets) {
        const t = Math.max(0, dx * ux + dz * uz);
        if ((dx - ux * t) ** 2 + (dz - uz * t) ** 2 < (half + 0.8) ** 2) return false;
      }
    }
    // The square: the rectangle's nearest point to the centre.
    const lx = (X - rect.x) * rect.c + (Z - rect.z) * rect.s, lz = -(X - rect.x) * rect.s + (Z - rect.z) * rect.c;
    const nx = Math.max(-rect.hx, Math.min(rect.hx, lx)), nz = Math.max(-rect.hz, Math.min(rect.hz, lz));
    if ((lx - nx) ** 2 + (lz - nz) ** 2 < (plaza + 1) ** 2) return false;
    for (const o of rects) if (overlap(rect, o, 1.0)) return false;
    return true;
  };
  // Clear of the roads out of town (outside it, where there are no streets).
  const offRoad = (rect, pad = 3) => corners(rect).concat([[rect.x, rect.z]]).every(([cx, cz]) => {
    const r = map.roadAt(cx, cz);
    return !r || r.d > r.w / 2 + pad;
  });
  const place_ = (kind, x, z, angle, opts, W, D, limit = reach) => {
    const c = Math.cos(angle), s = Math.sin(angle);
    const rect = { x, z, hx: W / 2, hz: D / 2, c, s };
    if (!fits(rect, limit)) return null;
    if (limit > reach && !offRoad(rect)) return null;
    // Keep the way to the door clear too (a strip in front of it).
    let apron = null;
    if (BUILD[kind] && !['smithy', 'granary', 'watchtower', 'hall'].includes(kind)) {
      const door = opts.doorAt ?? 0;
      apron = { x: x + door * c - (D / 2 + 1.2) * s, z: z + door * s + (D / 2 + 1.2) * c, hx: 1.0, hz: 1.0, c, s };
      if (rects.some((o) => overlap(apron, o, 0.2))) return null;
    }
    rects.push(rect);
    if (apron) rects.push(apron);
    const p = makePiece(kind, x, Y, z, angle, { roofTex: nature.roof, ...opts, W, D });
    pieces.push(p);
    if (BUILD[kind]) town.buildings.push(p);
    return p;
  };
  const wallTex = () => nature.walls[Math.floor(rng() * nature.walls.length)];

  // The well in the middle of the square.
  pieces.push(makePiece('well', X, Y, Z, rng() * Math.PI));
  town.well = { x: X, z: Z };

  // The big buildings face the square from between the streets.
  const gaps = [];
  const sorted = [...place.streets].sort((a, b) => a - b);
  sorted.forEach((a, i) => {
    const b = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + Math.PI * 2;
    gaps.push([b - a, a + (b - a) / 2]);
  });
  gaps.sort((a, b) => Math.round((b[0] - a[0]) * 1e4) || a[1] - b[1]);
  const specials = city ? ['keep', 'cathedral', 'tavern', 'hall', 'tavern', 'barracks']
    : nature.size === 'hamlet' ? (rng() < 0.5 ? ['tavern'] : [])
      : nature.size === 'large' ? ['chapel', 'tavern', 'manor'] : ['chapel', 'tavern'];
  specials.forEach((kind, i) => {
    const g = gaps[i % gaps.length];
    if (!g) return;
    const lap = Math.floor(i / gaps.length);
    const a = g[1] + (lap ? (lap % 2 ? 0.42 : -0.42) * Math.min(1, g[0] / 1.6) : 0);
    const [W, D] = SIZES[kind](rng);
    const build = kind === 'cathedral' ? 'chapel' : kind;
    for (let d = plaza + D / 2 + 1.2 + (lap ? 6 : 0); d < plaza + D / 2 + 16; d += 1) {
      const x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
      if (place_(build, x, z, facing(-Math.cos(a), -Math.sin(a)), { doorAt: 0, big: kind === 'cathedral', wall: wallTex() }, W, D)) break;
    }
  });

  // Houses down both sides of every street, fronts to the street.
  const mix = city
    ? ['townhouse', 'townhouse', 'townhouse', 'cottage', 'smithy', 'longhouse', 'stable']
    : {
      farming: ['cottage', 'cottage', 'cottage', 'longhouse', 'barn', 'smithy', 'cottage', 'granary'],
      fishing: ['cottage', 'cottage', 'cottage', 'longhouse', 'smithy', 'cottage'],
      mining: ['cottage', 'longhouse', 'cottage', 'smithy', 'cottage', 'longhouse'],
      logging: ['cottage', 'longhouse', 'cottage', 'smithy', 'barn', 'cottage'],
    }[nature.trade];
  let smithies = 0, stables = 0, houses = 0;
  const cap = HOUSES[nature.size];
  for (const [ux, uz] of streets) {
    for (const side of [-1, 1]) {
      const nx = -uz * side, nz = ux * side; // from the street towards the houses
      let s = plaza - 1 + rng() * 2;
      while (s < reach && houses < cap) {
        let kind = mix[Math.floor(rng() * mix.length)];
        if (smithyFirst && !smithies) kind = 'smithy';
        if (kind === 'smithy' && smithies >= (city ? 2 : 1)) kind = 'cottage';
        if (kind === 'stable' && stables >= 2) kind = 'townhouse';
        const [W, D] = SIZES[kind](rng);
        const off = half + 1.0 + D / 2 + rng() * (city ? 0.3 : 1.6);
        const along = s + W / 2;
        const x = X + ux * along + nx * off, z = Z + uz * along + nz * off;
        const p = place_(kind, x, z, facing(-nx, -nz), {
          wall: wallTex(), doorAt: ['barn', 'granary', 'stable'].includes(kind) ? 0 : (rng() - 0.5) * (W - 2.4), chimney: rng() < 0.5,
        }, W, D);
        if (p) {
          houses++;
          if (kind === 'smithy') smithies++;
          if (kind === 'stable') stables++;
          // Odds and ends by the house.
          if (!city && rng() < 0.6) {
            const kx = (W / 2 + 1.0) * (rng() < 0.5 ? -1 : 1), kz = D / 2 - 0.6;
            const [px, pz] = p.world(kx, kz);
            const what = kind === 'barn' ? 'hay' : nature.trade === 'fishing' && rng() < 0.5 ? 'rack' : nature.trade === 'logging' && rng() < 0.5 ? 'logs' : rng() < 0.5 ? 'barrel' : 'crate';
            const sz = what === 'hay' ? [2.0, 1.4] : what === 'rack' ? [2.8, 0.8] : what === 'logs' ? [3.0, 1.8] : [0.8, 0.8];
            place_(what, px, pz, p.angle + (what === 'rack' || what === 'logs' ? 0 : rng() * 0.6), { size: 0.7 + rng() * 0.3 }, ...sz);
          }
          // A fenced garden behind some cottages.
          if (!city && kind === 'cottage' && rng() < 0.5) {
            const [fx, fz] = p.world(0, -D / 2 - 3.2);
            place_('fence', fx, fz, p.angle, { len: W + 1 }, W + 1, 0.3);
          }
          s += W + (city ? 0.6 : 1.5 + rng() * 2.5);
        } else {
          s += 1.5;
        }
      }
    }
  }

  // Cities fill in behind the street fronts, and have market stalls and a
  // wall with gate towers where the streets go out.
  if (city) {
    for (let i = 0; i < 90; i++) {
      const a = rng() * Math.PI * 2, d = plaza + 8 + rng() * (reach - plaza - 10);
      const x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
      // Face the nearest street.
      let best = null, bd = Infinity;
      for (const [ux, uz] of streets) {
        const t = Math.max(0, (x - X) * ux + (z - Z) * uz);
        const px = X + ux * t, pz = Z + uz * t, dd = (px - x) ** 2 + (pz - z) ** 2;
        if (dd < bd) { bd = dd; best = [px - x, pz - z]; }
      }
      const kind = rng() < 0.75 ? 'townhouse' : 'cottage';
      const [W, D] = SIZES[kind](rng);
      place_(kind, x, z, facing(best[0], best[1]), { wall: wallTex(), doorAt: (rng() - 0.5) * (W - 2.4), chimney: rng() < 0.4 }, W, D);
    }
    for (let i = 0; i < 6; i++) {
      const a = rng() * Math.PI * 2, d = plaza - 4 + rng() * 2;
      const x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
      const clear = streets.every(([ux, uz]) => {
        const t = Math.max(0, (x - X) * ux + (z - Z) * uz);
        return (x - X - ux * t) ** 2 + (z - Z - uz * t) ** 2 > (half + 1.6) ** 2;
      });
      if (clear && pieces.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 > 3.5 ** 2)) {
        const st = makePiece('stall', x, Y, z, facing(X - x, Z - z));
        st.spot('work', 0, -1.4, 0);
        st.role = 'stall';
        pieces.push(st);
        town.buildings.push(st);
      }
    }
    const wr = R + 3, segs = 36;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2, am = (a0 + a1) / 2;
      // Leave gates where the streets go out.
      const gate = place.streets.some((s) => Math.abs(Math.atan2(Math.sin(am - s), Math.cos(am - s))) < 3.5 / wr);
      const mx = X + Math.cos(am) * wr, mz = Z + Math.sin(am) * wr;
      if (gate) continue;
      const len = 2 * wr * Math.sin(Math.PI / segs) + 0.3;
      pieces.push(makePiece('wall', mx, Y, mz, am + Math.PI / 2, { len }));
    }
    for (const s of place.streets) {
      town.gates.push({ x: X + Math.cos(s) * (wr + 2.5), z: Z + Math.sin(s) * (wr + 2.5), a: s });
      for (const side of [-1, 1]) {
        const a = s + side * (5.6 / wr);
        pieces.push(makePiece('tower', X + Math.cos(a) * wr, Y, Z + Math.sin(a) * wr, s + Math.PI / 2));
      }
    }
  }

  // A village palisade: sharpened stakes all round, open where the
  // streets go out, a watchtower by the first gate.
  if (nature.palisade) {
    const wr = R - 0.5, segs = Math.round((2 * Math.PI * wr) / 4);
    for (let i = 0; i < segs; i++) {
      const am = ((i + 0.5) / segs) * Math.PI * 2;
      if (place.streets.some((s) => Math.abs(Math.atan2(Math.sin(am - s), Math.cos(am - s))) < 3.2 / wr)) continue;
      const len = 2 * wr * Math.sin(Math.PI / segs) + 0.2;
      const pc = makePiece('palisade', X + Math.cos(am) * wr, Y, Z + Math.sin(am) * wr, am + Math.PI / 2, { len });
      pieces.push(pc);
      rects.push({ x: pc.x, z: pc.z, hx: len / 2, hz: 0.4, c: pc.c, s: pc.s });
    }
    for (const s of place.streets) town.gates.push({ x: X + Math.cos(s) * (wr + 2), z: Z + Math.sin(s) * (wr + 2), a: s });
  }
  if (nature.palisade || nature.size === 'large' || city) {
    const s = place.streets[0], d = reach - 3;
    for (const side of [-1, 1]) {
      const x = X + Math.cos(s) * d - Math.sin(s) * side * (half + 3), z = Z + Math.sin(s) * d + Math.cos(s) * side * (half + 3);
      if (place_('watchtower', x, z, facing(-Math.sin(s) * side, Math.cos(s) * side) + Math.PI, {}, ...SIZES.watchtower(), R)) break;
    }
  }

  // What the village lives by, round its edge: fields and a mill, the
  // mine, the woodpile.
  const gapAngles = gaps.map((g) => g[1]);
  const outer = (kind, W, D, d0, d1, opts = {}, tries = 12) => {
    for (let t = 0; t < tries; t++) {
      const a = gapAngles[t % gapAngles.length] + (rng() - 0.5) * 0.7, d = d0 + rng() * (d1 - d0);
      const x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
      const p = place_(kind, x, z, facing(X - x, Z - z), opts, W, D, d1 + Math.max(W, D));
      if (p) return p;
    }
    return null;
  };
  if (!city) {
    if (nature.trade === 'farming') {
      const n = { hamlet: 2, village: 4, large: 6 }[nature.size];
      for (let i = 0; i < n; i++) {
        const f = outer('field', 9 + rng() * 5, 7 + rng() * 4, R + 6, R + 13, { crop: rng() < 0.6 ? 'wheat' : 'cabbage', groundAt: null });
        if (f) town.fields.push(f);
      }
      if (nature.style === 'meadow' || rng() < 0.4) outer('mill', 4.4, 4.4, R + 4, R + 10);
      place.clear = R + 22;
    } else if (nature.trade === 'mining') {
      const m = outer('mine', 6.4, 5.0, R + 4, R + 9);
      if (m) town.buildings.push(m);
    } else if (nature.trade === 'logging') {
      for (let i = 0; i < 2; i++) { const l = outer('logs', 3.0, 1.8, R - 8, R - 2); if (l) town.buildings.push(l); }
    } else if (nature.trade === 'fishing') {
      for (let i = 0; i < 2; i++) { const l = outer('rack', 2.8, 0.8, R - 8, R - 2); if (l) town.buildings.push(l); }
    }
  }
  // Fields lie on the land: their rows follow the ground.
  for (const f of town.fields) {
    f.groundAt = (lx, lz) => { const [x, z] = f.world(lx, lz); return ground(x, z); };
  }

  // A signpost where each road leaves town, an arm for every town that way.
  const ways = new Map();
  for (const road of map.roads) {
    if (road.lane || (road.from !== place.id && road.to !== place.id)) continue;
    const pts = road.from === place.id ? road.pts : [...road.pts].reverse();
    const q = pts[1], a = Math.atan2(q.z - Z, q.x - X);
    let si = 0, bd = Infinity;
    place.streets.forEach((s, i) => { const d = Math.abs(Math.atan2(Math.sin(a - s), Math.cos(a - s))); if (d < bd) { bd = d; si = i; } });
    const to = road.from === place.id ? road.to : road.from;
    // Which way the road heads once it's out in the country.
    const far = pts[Math.min(pts.length - 1, 8)];
    if (!ways.has(si)) ways.set(si, []);
    ways.get(si).push({ to, a: Math.atan2(far.z - Z, far.x - X) });
  }
  for (const [si, roads] of ways) {
    const s = place.streets[si], d = city ? R + 9 : R + 3, side = half + 1.4;
    const x = X + Math.cos(s) * d - Math.sin(s) * side, z = Z + Math.sin(s) * d + Math.cos(s) * side;
    const arms = roads.map((r) => r.a - Math.PI / 2);
    const sp = makePiece('signpost', x, ground(x, z), z, 0, { arms });
    pieces.push(sp);
    town.signs.push({ x, z, place: place.id, roads: roads.map((r) => ({ to: r.to, a: r.a })) });
  }
  // A signpost on the square too, naming the town itself.
  return pieces;
}
