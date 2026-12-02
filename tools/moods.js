// Mood sampler: three original directions in the spirit of bleak late-90s
// PS1 dark fantasy / gothic horror (heavy darkness, fog, torchlight, grim
// characters and creatures). Open tools/moods.html. The game doesn't use it.

import { Renderer } from '../src/renderer.js';
import { perspective, lookAt, multiply, translation, rotationX, rotationY, rotationZ } from '../src/math.js';
import { Mesh, panel, box as wbox, cylinder } from '../src/mesh.js';
import { Texture, hash, fbm } from '../src/texture.js';
import { Character } from '../src/character.js';
import { swordMesh } from '../src/sword.js';

const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const grey = (c, t) => { const g = (c[0] + c[1] + c[2]) / 3; return mixc(c, [g, g, g], t); };

function painter(tex) {
  return (rect, fn) => {
    const [rx, ry, rw, rh] = rect;
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const c = fn(x, y, rw, rh);
      tex.set(rx + x, ry + y, c[0], c[1], c[2]);
    }
  };
}

// Tapered box around a joint (like character.js), with an x offset too.
function box(m, S, { w, d, wt = w, dt = d, y0, y1, x = 0, z = 0 }, faces) {
  const P = (sx, sy, sz) => {
    const hw = (sy > 0 ? wt : w) / 2, hd = (sy > 0 ? dt : d) / 2;
    return [x + sx * hw, sy > 0 ? y1 : y0, z + sz * hd];
  };
  const quads = {
    front: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    back: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
    left: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
    right: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
    top: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
    bottom: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
  };
  const st = [[0, 1], [1, 1], [1, 0], [0, 0]];
  for (const [name, rect] of Object.entries(faces)) {
    if (!rect) continue;
    const [rx, ry, rw, rh, flip] = rect;
    const idx = quads[name].map((c, i) => {
      const p = P(...c);
      const s = flip ? 1 - st[i][0] : st[i][0];
      return m.addVertex(p[0], p[1], p[2], (rx + 0.25 + s * (rw - 0.5)) / S, (ry + 0.25 + st[i][1] * (rh - 0.5)) / S);
    });
    m.addQuad(idx[0], idx[1], idx[2], idx[3]);
  }
}
const sides = (side, top, bottom = top) => ({ front: side, back: side, left: side, right: [...side, true], top, bottom });

// Tapered n-sided tube (elliptical), the texture `wrap` region going once
// round it with the front (+Z) in the middle of the region. A flat face
// points straight forward. Optional planar caps.
function prism(m, S, { n = 8, rx, rz = rx, rxt = rx, rzt = rxt * (rz / rx), y0, y1, x = 0, z = 0 }, { wrap, top, bottom }) {
  const step = (Math.PI * 2) / n;
  const angles = [-Math.PI];
  for (let k = 0; k < n; k++) angles.push(-Math.PI + (k + 0.5) * step);
  angles.push(Math.PI);
  const [wx, wy, ww, wh] = wrap;
  const ring = (r1, r2, y, v) => angles.map((a) => m.addVertex(x + Math.sin(a) * r1, y, z + Math.cos(a) * r2,
    (wx + 0.25 + ((a + Math.PI) / (Math.PI * 2)) * (ww - 0.5)) / S, (wy + 0.25 + v * (wh - 0.5)) / S));
  const lo = ring(rx, rz, y0, 1), hi = ring(rxt, rzt, y1, 0);
  for (let i = 0; i < angles.length - 1; i++) m.addQuad(lo[i], lo[i + 1], hi[i + 1], hi[i]);
  const cap = (r1, r2, y, rect, up) => {
    if (!rect || r1 <= 0) return;
    const [cx, cy, cw, ch] = rect;
    const uv = (px, pz) => [(cx + 0.25 + (px / r1 * 0.5 + 0.5) * (cw - 0.5)) / S, (cy + 0.25 + (pz / r2 * 0.5 + 0.5) * (ch - 0.5)) / S];
    const c = m.addVertex(x, y, z, ...uv(0, 0));
    const pts = angles.slice(1, -1).map((a) => m.addVertex(x + Math.sin(a) * r1, y, z + Math.cos(a) * r2, ...uv(Math.sin(a) * r1, Math.cos(a) * r2)));
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      if (up) m.addTri(c, p, q); else m.addTri(c, q, p);
    }
  };
  cap(rxt, rzt, y1, top, true);
  cap(rx, rz, y0, bottom, false);
}

// A rig that uses Character's pose() and draw(): the same joints, built from
// a style's own plan [{ name, parent, at, build(mesh) }].
function rig(plan, tex, scale) {
  const r = Object.create(Character.prototype);
  r.parts = []; r.joint = {}; r.scale = scale; r.texture = tex;
  for (const p of plan) {
    const mesh = new Mesh(tex);
    p.build(mesh);
    mesh.computeBounds();
    const part = { name: p.name, parent: p.parent ? r.joint[p.parent] : null, at: p.at, mesh, rot: [0, 0, 0], lift: 0, world: null };
    r.joint[p.name] = part;
    r.parts.push(part);
  }
  return r;
}
const L_R = (fn) => ['L', 'R'].flatMap((s) => fn(s, s === 'L' ? 1 : -1));

// --- World textures ----------------------------------------------------------

function T(size, fn) {
  const t = new Texture(size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const c = fn(x, y); t.set(x, y, c[0], c[1], c[2]); }
  return t;
}
// Big dressed stone blocks, damp stains running down.
const blocks = (tint, seed, moss = null) => T(64, (x, y) => {
  const row = y >> 4, off = (row & 1) * 16, bx = (x + off) & 63;
  const mortar = (y & 15) === 0 || (bx & 31) === 0;
  let c = mul(tint, 0.78 + fbm(x / 64, y / 64, 4, seed) * 0.4 + hash(bx >> 5, row, seed) * 0.12);
  if (moss && fbm(x / 64, y / 64, 3, seed + 5) > 0.58) c = mixc(c, moss, 0.5);
  const stain = fbm(x / 64, 0, 8, seed + 9);
  if (stain > 0.6) c = mul(c, 1 - (stain - 0.6) * 0.8 * (1 - y / 64));
  if ((y & 15) === 1) c = mul(c, 1.08);
  return mortar ? mul(tint, 0.3) : c;
});
const flags = (tint, seed) => T(64, (x, y) => {
  const row = y >> 5, off = (row & 1) * 13, bx = (x + off) & 63;
  if ((y & 31) === 0 || bx % 21 === 0) return mul(tint, 0.28);
  let c = mul(tint, 0.75 + fbm(x / 64, y / 64, 4, seed) * 0.4 + hash(Math.floor(bx / 21), row, seed) * 0.15);
  if (hash(x, y, seed) > 0.97) c = mul(c, 0.7);
  return c;
});
const cobble = (seed) => T(64, (x, y) => {
  const cx = x >> 3, cy = y >> 3, lx = (x & 7) - 3.5, ly = (y & 7) - 3.5;
  const r = Math.hypot(lx, ly);
  if (r > 3.6) return [22, 22, 26];
  const c = mul([86, 84, 82], 0.7 + hash(cx, cy, seed) * 0.4 - r * 0.04 + (ly < -1 ? 0.1 : 0));
  return mixc(c, [60, 72, 96], 0.15);
});
// Timber-framed plaster facade with a window; `lit` windows glow.
const facade = (seed, lit) => T(64, (x, y) => {
  if (x < 4 || y < 4 || (y >= 30 && y < 33)) return mul([46, 34, 26], 0.8 + hash(x >> 1, y, seed) * 0.3);
  if (x >= 20 && x < 46 && y >= 10 && y < 27) {
    if (x === 32 || x === 33 || y === 18) return [36, 28, 22];
    return lit ? mul([200, 150, 70], 0.8 + hash(x, y, seed) * 0.3) : mul([18, 20, 28], 0.8 + hash(x, y, seed) * 0.3);
  }
  if (x >= 18 && x < 48 && y >= 27 && y < 29) return [70, 60, 50];
  let c = mul([112, 104, 92], 0.7 + fbm(x / 64, y / 64, 4, seed) * 0.45);
  if (fbm(x / 64, y / 64, 2, seed + 3) > 0.6) c = mul(c, 0.7);
  return c;
});
const ironTex = T(8, (x, y) => mul([40, 38, 36], 0.8 + hash(x, y, 2) * 0.3));
const woodTex = T(16, (x, y) => mul([70, 48, 30], 0.7 + hash(x, y >> 2, 4) * 0.4));
const glow = (c) => T(8, (x, y) => mul(c, 0.75 + hash(x, y, 1) * 0.35));

// Inward-facing room pieces.
const X = [1, 0, 0], NX = [-1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], NZ = [0, 0, -1];
const floorP = (m, x0, z0, x1, z1, y = 0, ts = 2) => panel(m, [x0, y, z1], X, NZ, x1 - x0, z1 - z0, 1, ts);
const ceilP = (m, x0, z0, x1, z1, y, ts = 2) => panel(m, [x0, y, z0], X, Z, x1 - x0, z1 - z0, 1, ts);
const wallPX = (m, x, z0, z1, y0, y1, ts = 2) => panel(m, [x, y0, z1], NZ, Y, z1 - z0, y1 - y0, 1, ts);
const wallNX = (m, x, z0, z1, y0, y1, ts = 2) => panel(m, [x, y0, z0], Z, Y, z1 - z0, y1 - y0, 1, ts);
const wallPZ = (m, z, x0, x1, y0, y1, ts = 2) => panel(m, [x0, y0, z], X, Y, x1 - x0, y1 - y0, 1, ts);
const wallNZ = (m, z, x0, x1, y0, y1, ts = 2) => panel(m, [x1, y0, z], NX, Y, x1 - x0, y1 - y0, 1, ts);

function world(objects) {
  return (tex, build, additive = false) => { const m = new Mesh(tex); build(m); m.additive = additive; objects.push(m.computeBounds()); return m; };
}

// --- Creatures ---------------------------------------------------------------

function skeleton() {
  const S = 64, tex = new Texture(S), paint = painter(tex);
  const R = { face: [0, 0, 16, 16], side: [16, 0, 16, 16], back: [32, 0, 16, 16], helm: [48, 0, 16, 16],
    ribs: [0, 16, 16, 24], ribsB: [16, 16, 16, 24], ribsS: [32, 16, 8, 24], bone: [40, 16, 8, 8], rag: [48, 16, 8, 8],
    rust: [56, 16, 8, 8], pel: [0, 40, 16, 8], jaw: [16, 40, 16, 8] };
  const BONE = [196, 184, 150], DARK = [16, 14, 12];
  const bone = (x, y, s = 0) => { let c = mul(BONE, 0.72 + fbm(x / 16, y / 16, 2, 70 + s) * 0.4); if (hash(x, y, 71 + s) > 0.93) c = mul(c, 0.7); return grey(c, 0.1); };
  const rust = (x, y) => mixc(mul([96, 92, 86], 0.8 + hash(x, y, 72) * 0.3), [112, 62, 34], fbm(x / 16, y / 16, 2, 73) * 0.9);
  paint(R.face, (x, y) => {
    let c = bone(x, y);
    if (y >= 6 && y <= 9 && ((x >= 3 && x <= 6) || (x >= 9 && x <= 12))) c = DARK;
    if (y === 8 && (x === 5 || x === 10)) c = [200, 40, 24];          // embers in the sockets
    if (y >= 10 && y <= 12 && (x === 7 || x === 8)) c = DARK;
    if (y >= 13 && x >= 4 && x <= 11) c = (x & 1) ? mul(BONE, 0.9) : mul(DARK, 2);
    if (x === 11 && y >= 1 && y <= 5) c = mul(c, 0.5);                  // crack
    return c;
  });
  paint(R.side, (x, y) => (x >= 3 && x <= 5 && y >= 7 && y <= 9 ? DARK : bone(x, y, 1)));
  paint(R.back, (x, y) => bone(x, y, 2));
  paint(R.helm, (x, y) => { const c = rust(x, y); return y >= 13 ? mul(c, 0.7) : y <= 1 ? mul(c, 1.2) : c; });
  paint(R.rust, rust);
  const ribs = (front) => (x, y) => {
    if (front ? (x === 7 || x === 8) && y < 16 : (x === 7 || x === 8)) return bone(x, y, 3);
    if ((y % 4) < 2 && x >= 1 && x <= 14 && y < 18) return bone(x, y, 4);
    if (y >= 20) return bone(x, y, 5);
    return DARK;
  };
  paint(R.ribs, ribs(true)); paint(R.ribsB, ribs(false));
  paint(R.ribsS, (x, y) => ((y % 4) < 2 && y < 18 ? bone(x, y, 6) : DARK));
  paint(R.bone, (x, y) => bone(x, y, 7));
  paint(R.rag, (x, y) => mul([62, 50, 36], 0.6 + fbm(x / 8, y / 8, 2, 74) * 0.6));
  paint(R.pel, (x, y) => (y >= 5 && hash(x, 0, 75) > 0.45 ? DARK : mul([62, 50, 36], 0.6 + fbm(x / 16, y / 8, 2, 74) * 0.6)));
  paint(R.jaw, (x, y) => (y <= 2 && x >= 3 && x <= 12 ? ((x & 1) ? mul(BONE, 0.9) : DARK) : bone(x, y, 8)));
  const B = sides(R.bone, R.bone);
  const plan = [
    { name: 'hips', parent: null, at: [0, 0.92, 0], build: (m) => {
      box(m, S, { w: 0.22, d: 0.13, y0: -0.08, y1: 0.03 }, B);
      box(m, S, { w: 0.27, d: 0.17, wt: 0.25, dt: 0.16, y0: -0.2, y1: 0.02 }, { front: R.pel, back: R.pel, left: R.rag, right: R.rag });
    } },
    { name: 'torso', parent: 'hips', at: [0, 0.03, 0], build: (m) => {
      box(m, S, { w: 0.05, d: 0.05, y0: 0, y1: 0.22, z: -0.05 }, B);
      box(m, S, { w: 0.24, d: 0.18, wt: 0.34, dt: 0.21, y0: 0.18, y1: 0.48 }, { front: R.ribs, back: R.ribsB, left: R.ribsS, right: R.ribsS, top: R.bone, bottom: R.bone });
    } },
    { name: 'head', parent: 'torso', at: [0, 0.48, 0], build: (m) => {
      box(m, S, { w: 0.05, d: 0.05, y0: 0, y1: 0.07 }, B);
      box(m, S, { w: 0.15, d: 0.19, wt: 0.18, dt: 0.21, y0: 0.07, y1: 0.27, z: 0.01 }, { front: R.face, back: R.back, left: R.side, right: [...R.side, true], top: R.bone, bottom: R.bone });
      box(m, S, { w: 0.11, d: 0.1, wt: 0.13, y0: 0.03, y1: 0.08, z: 0.05 }, { front: R.jaw, left: R.bone, right: R.bone, bottom: R.bone, back: R.bone });
      box(m, S, { w: 0.205, d: 0.235, wt: 0.17, dt: 0.2, y0: 0.2, y1: 0.31, z: 0.005 }, sides(R.helm, R.rust, R.rust));
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.2, 0.44, 0], build: (m) => {
        box(m, S, { w: 0.075, d: 0.075, y0: -0.04, y1: 0.04 }, B);
        box(m, S, { w: 0.04, d: 0.04, y0: -0.29, y1: 0.0 }, B);
      } },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.29, 0], build: (m) => {
        box(m, S, { w: 0.035, d: 0.035, y0: -0.24, y1: 0.0 }, B);
        box(m, S, { w: 0.05, d: 0.07, wt: 0.06, y0: -0.33, y1: -0.23 }, B);
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.08, -0.06, 0], build: (m) => box(m, S, { w: 0.045, d: 0.045, y0: -0.41, y1: 0.02 }, B) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.41, 0], build: (m) => {
        box(m, S, { w: 0.065, d: 0.065, y0: -0.03, y1: 0.03 }, B);
        box(m, S, { w: 0.04, d: 0.04, y0: -0.41, y1: 0.0 }, B);
      } },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.41, 0], build: (m) => box(m, S, { w: 0.07, d: 0.17, wt: 0.05, y0: -0.04, y1: 0.03, z: 0.04 }, B) },
    ]),
  ];
  return rig(plan, tex, 1);
}

function ghoul() {
  const S = 64, tex = new Texture(S), paint = painter(tex);
  const R = { face: [0, 0, 16, 16], side: [16, 0, 16, 16], back: [32, 0, 16, 16], top: [48, 0, 16, 16],
    torF: [0, 16, 16, 24], torB: [16, 16, 16, 24], torS: [32, 16, 8, 24], skin: [40, 16, 8, 8], claw: [48, 16, 8, 8],
    rag: [56, 16, 8, 8], jaw: [40, 24, 16, 8], pel: [0, 40, 16, 8], leg: [16, 40, 8, 16] };
  const SK = [116, 124, 96];
  const skin = (x, y, s = 0) => { let c = mul(SK, 0.7 + fbm(x / 16, y / 16, 2, 80 + s) * 0.45); if (fbm(x / 8, y / 8, 2, 81 + s) > 0.65) c = mixc(c, [90, 60, 70], 0.4); return c; };
  paint(R.face, (x, y) => {
    let c = skin(x, y);
    if (y === 5 && x >= 2 && x <= 13) c = mul(c, 0.6);
    if (y >= 6 && y <= 8 && ((x >= 3 && x <= 6) || (x >= 9 && x <= 12))) c = [14, 12, 10];
    if (y === 7 && (x === 4 || x === 11)) c = [236, 206, 64];
    if (y === 10 && (x === 7 || x === 8)) c = [20, 16, 14];
    if (y >= 12 && (x <= 1 || x >= 14)) c = mul(c, 0.7);
    return c;
  });
  paint(R.jaw, (x, y) => {
    if (y <= 4 && x >= 2 && x <= 13) return y === 0 || y === 4 ? ((x & 1) ? [206, 196, 150] : [40, 20, 18]) : [30, 8, 8];
    return skin(x, y, 1);
  });
  paint(R.side, (x, y) => { const c = skin(x, y, 2); return (x === 6 && y > 3) ? mul(c, 0.8) : c; });
  paint(R.back, (x, y) => { const c = skin(x, y, 3); return x === 7 && y % 3 === 0 ? mul(c, 1.2) : c; });
  paint(R.top, (x, y) => skin(x, y, 4));
  const tor = (front) => (x, y) => {
    let c = skin(x, y, 5);
    if (front && y >= 3 && y <= 14 && y % 3 === 0 && x !== 7 && x !== 8) c = mul(c, 0.65);   // ribs
    if (!front && (x === 7 || x === 8) && y % 3 === 0) c = mul(c, 1.25);                      // spine knobs
    if (y >= 18) c = mul(c, 0.85);
    return c;
  };
  paint(R.torF, tor(true)); paint(R.torB, tor(false)); paint(R.torS, (x, y) => skin(x, y, 6));
  paint(R.skin, (x, y) => skin(x, y, 7));
  paint(R.claw, (x, y) => mul([58, 48, 36], 0.8 + hash(x, y, 82) * 0.3));
  paint(R.rag, (x, y) => mul([54, 44, 34], 0.6 + fbm(x / 8, y / 8, 2, 83) * 0.6));
  paint(R.pel, (x, y) => (y >= 5 && hash(x, 0, 84) > 0.5 ? [20, 16, 12] : mul([54, 44, 34], 0.6 + fbm(x / 16, y / 8, 2, 83) * 0.6)));
  paint(R.leg, (x, y) => (y < 7 ? mul([54, 44, 34], 0.6 + fbm(x / 8, y / 16, 2, 83) * 0.6) : y === 7 && hash(x, 0, 85) > 0.5 ? [20, 16, 12] : skin(x, y, 8)));
  const K = sides(R.skin, R.skin), C = sides(R.claw, R.claw);
  const claws = (m, y0) => [-0.025, 0, 0.025].forEach((cx) => box(m, S, { w: 0.014, d: 0.014, wt: 0.002, dt: 0.002, y0: y0 - 0.13, y1: y0, x: cx, z: 0.02 }, C));
  const plan = [
    { name: 'hips', parent: null, at: [0, 0.84, 0], build: (m) => box(m, S, { w: 0.27, d: 0.18, y0: -0.12, y1: 0.04 }, { front: R.pel, back: R.pel, left: R.rag, right: R.rag, top: R.rag }) },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => {
      box(m, S, { w: 0.25, d: 0.16, wt: 0.38, dt: 0.22, y0: 0, y1: 0.46 }, { front: R.torF, back: R.torB, left: R.torS, right: R.torS, top: R.skin, bottom: R.skin });
      box(m, S, { w: 0.26, d: 0.1, wt: 0.3, y0: 0.28, y1: 0.47, z: -0.1 }, { ...K, back: R.torB });
    } },
    { name: 'head', parent: 'torso', at: [0, 0.44, 0.05], build: (m) => {
      box(m, S, { w: 0.08, d: 0.08, y0: -0.02, y1: 0.06 }, K);
      box(m, S, { w: 0.16, d: 0.19, wt: 0.17, dt: 0.2, y0: 0.06, y1: 0.24, z: 0.02 }, { front: R.face, back: R.back, left: R.side, right: [...R.side, true], top: R.top, bottom: R.skin });
      box(m, S, { w: 0.15, d: 0.13, wt: 0.16, y0: 0.0, y1: 0.07, z: 0.06 }, { front: R.jaw, left: R.skin, right: R.skin, bottom: R.skin, back: R.skin });
      for (const ex of [-1, 1]) box(m, S, { w: 0.015, d: 0.05, wt: 0.004, dt: 0.01, y0: 0.13, y1: 0.26, x: ex * 0.09, z: -0.01 }, K);
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.21, 0.4, 0], build: (m) => box(m, S, { w: 0.065, d: 0.07, wt: 0.08, dt: 0.085, y0: -0.36, y1: 0.03 }, K) },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.36, 0], build: (m) => {
        box(m, S, { w: 0.055, d: 0.06, wt: 0.065, y0: -0.34, y1: 0.0 }, K);
        box(m, S, { w: 0.08, d: 0.09, wt: 0.06, y0: -0.43, y1: -0.33 }, K);
        claws(m, -0.42);
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.09, -0.05, 0], build: (m) => box(m, S, { w: 0.08, d: 0.09, wt: 0.1, dt: 0.11, y0: -0.4, y1: 0.02 }, sides(R.rag, R.rag)) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.4, 0], build: (m) => box(m, S, { w: 0.06, d: 0.07, wt: 0.075, y0: -0.38, y1: 0.0 }, sides(R.leg, R.rag, R.skin)) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.38, 0], build: (m) => { box(m, S, { w: 0.1, d: 0.24, wt: 0.07, dt: 0.18, y0: -0.01, y1: 0.06, z: 0.06 }, K); } },
    ]),
  ];
  const r = rig(plan, tex, 0.95);
  r.hunch = (j) => {
    j.hips.lift -= 0.07; j.torso.rot[0] += 0.6; j.head.rot[0] -= 0.75;
    j.thighL.rot[0] -= 0.35; j.thighR.rot[0] -= 0.35; j.shinL.rot[0] += 0.55; j.shinR.rot[0] += 0.55;
    j.footL.rot[0] = -0.2; j.footR.rot[0] = -0.2;
    j.armL.rot = [-0.55, 0, 0.35]; j.armR.rot = [-1.0, 0, -0.25]; j.foreL.rot[0] = -0.5; j.foreR.rot[0] = -0.7;
  };
  return r;
}

function wraith() {
  const S = 64, tex = new Texture(S), paint = painter(tex);
  const R = { mask: [0, 0, 16, 16], hoodS: [16, 0, 16, 16], hoodB: [32, 0, 16, 16], hoodT: [48, 0, 16, 16],
    robeF: [0, 16, 16, 32], robeB: [16, 16, 16, 32], robeS: [32, 16, 8, 32], cloth: [40, 16, 8, 8], hand: [48, 16, 8, 8],
    sleeve: [40, 24, 8, 16], claw: [56, 16, 8, 8], dark: [48, 24, 8, 8] };
  const RB = [46, 52, 40];
  const cloth = (x, y, s = 0) => { let c = mul(RB, 0.65 + fbm(x / 16, y / 16, 3, 90 + s) * 0.5); if (x % 5 === 0) c = mul(c, 0.75); if (hash(x, y, 91 + s) > 0.95) c = [10, 12, 8]; return c; };
  paint(R.mask, (x, y) => {
    if (x <= 1 || x >= 14 || y <= 1) return mul(cloth(x, y), 1.15);
    let c = [8, 10, 7];
    if (x >= 4 && x <= 11 && y >= 3 && y <= 14) {
      c = mul([214, 206, 182], 0.8 + hash(x, y, 92) * 0.2 - (y - 3) * 0.015);
      if (y >= 6 && y <= 8 && (x === 5 || x === 6 || x === 9 || x === 10)) c = [6, 6, 6];
      if (y === 7 && (x === 6 || x === 9)) c = [150, 230, 140];
      if (y === 12 && x >= 6 && x <= 9) c = [20, 16, 14];
      if (x === 8 && (y === 3 || y === 4 || y === 9 || y === 10)) c = mul(c, 0.55);         // crack
      if (x === 4 || x === 11) c = mul(c, 0.75);
    }
    return c;
  });
  paint(R.hoodS, (x, y) => cloth(x, y, 1)); paint(R.hoodB, (x, y) => cloth(x, y, 2)); paint(R.hoodT, (x, y) => cloth(x, y, 3));
  const robe = (s) => (x, y, w, h) => { const tear = h - 1 - Math.floor(hash(x, 0, 93 + s) * 6); return y > tear ? [8, 10, 7] : y > tear - 3 ? mul(cloth(x, y, s), 0.6) : cloth(x, y, s); };
  paint(R.robeF, robe(4)); paint(R.robeB, robe(5)); paint(R.robeS, robe(6));
  paint(R.cloth, (x, y) => cloth(x, y, 7));
  paint(R.sleeve, robe(8));
  paint(R.hand, (x, y) => mul([150, 150, 128], 0.7 + hash(x, y, 94) * 0.3));
  paint(R.claw, (x, y) => mul([40, 36, 30], 0.8 + hash(x, y, 95) * 0.3));
  paint(R.dark, () => [8, 10, 7]);
  const Cl = sides(R.cloth, R.cloth), H = sides(R.hand, R.hand), C = sides(R.claw, R.claw);
  const plan = [
    { name: 'hips', parent: null, at: [0, 1.0, 0], build: (m) => box(m, S, { w: 0.42, d: 0.34, wt: 0.32, dt: 0.22, y0: -0.95, y1: 0.04 },
      { front: R.robeF, back: R.robeB, left: R.robeS, right: R.robeS, top: R.cloth, bottom: R.dark }) },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => {
      box(m, S, { w: 0.32, d: 0.22, wt: 0.44, dt: 0.26, y0: 0, y1: 0.56 }, { front: R.robeF, back: R.robeB, left: R.robeS, right: R.robeS, top: R.cloth, bottom: R.cloth });
      box(m, S, { w: 0.54, d: 0.36, wt: 0.3, dt: 0.26, y0: 0.36, y1: 0.6, z: -0.01 }, sides(R.sleeve, R.cloth, R.dark));
    } },
    { name: 'head', parent: 'torso', at: [0, 0.56, 0.02], build: (m) => {
      box(m, S, { w: 0.29, d: 0.31, wt: 0.22, dt: 0.27, y0: 0.0, y1: 0.36, z: -0.02 }, { front: R.mask, back: R.hoodB, left: R.hoodS, right: [...R.hoodS, true], top: R.hoodT, bottom: R.dark });
      box(m, S, { w: 0.14, d: 0.14, wt: 0.02, dt: 0.04, y0: 0.35, y1: 0.45, z: -0.1 }, Cl);
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.27, 0.5, 0], build: (m) => box(m, S, { w: 0.13, d: 0.14, wt: 0.15, dt: 0.15, y0: -0.34, y1: 0.04 }, sides(R.sleeve, R.cloth)) },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.34, 0], build: (m) => {
        box(m, S, { w: 0.21, d: 0.21, wt: 0.12, dt: 0.12, y0: -0.28, y1: 0.0 }, { ...sides(R.sleeve, R.cloth), bottom: R.dark });
        box(m, S, { w: 0.05, d: 0.06, y0: -0.38, y1: -0.24 }, H);
        [-0.022, 0, 0.022].forEach((cx) => box(m, S, { w: 0.012, d: 0.012, wt: 0.002, dt: 0.002, y0: -0.6, y1: -0.36, x: cx, z: 0.01 }, C));
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.08, -0.06, 0], build: (m) => box(m, S, { w: 0.02, d: 0.02, y0: -0.1, y1: 0 }, Cl) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.45, 0], build: (m) => box(m, S, { w: 0.02, d: 0.02, y0: -0.1, y1: 0 }, Cl) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.45, 0], build: (m) => box(m, S, { w: 0.02, d: 0.02, y0: 0, y1: 0.1 }, Cl) },
    ]),
  ];
  const r = rig(plan, tex, 1.1);
  r.hunch = (j) => {
    for (const n of ['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR']) j[n].rot = [0, 0, 0];
    j.hips.rot = [0, 0, 0]; j.hips.lift = 0;
    j.torso.rot[0] = 0.18; j.head.rot[0] = 0.12;
    j.armL.rot = [-1.15, 0, 0.35]; j.armR.rot = [-0.75, 0, -0.4]; j.foreL.rot[0] = -0.35; j.foreR.rot[0] = -0.5;
  };
  return r;
}

// --- People ------------------------------------------------------------------

const base = { leather: [70, 50, 34], trousers: [54, 48, 42], boots: [38, 30, 24], eyes: [60, 64, 54] };
const PEOPLE = {
  knight: { ...base, seed: 41, armor: true, hairStyle: 'short', beard: true, skin: [190, 150, 120], hair: [62, 48, 36], tabard: [40, 46, 72], sigil: [170, 150, 90], wool: [44, 42, 40] },
  hermit: { ...base, seed: 42, hood: true, cloak: true, jerkin: true, beard: true, hairStyle: 'short', skin: [176, 150, 126], hair: [140, 136, 128], tabard: [72, 62, 46], sigil: [100, 90, 70], wool: [74, 66, 54] },
  hunter: { ...base, seed: 43, cloak: true, jerkin: true, scar: true, hairStyle: 'long', skin: [196, 160, 132], hair: [36, 30, 28], tabard: [34, 30, 32], sigil: [120, 30, 30], wool: [28, 28, 34], leather: [56, 38, 28] },
  villager: { ...base, seed: 44, jerkin: true, hairStyle: 'short', skin: [204, 166, 136], hair: [120, 84, 50], tabard: [104, 92, 72], sigil: [104, 92, 72], wool: [60, 56, 50], leather: [96, 70, 46] },
  warden: { ...base, seed: 45, armor: true, cloak: true, hairStyle: 'bald', beard: true, scar: true, skin: [160, 118, 92], hair: [80, 74, 66], tabard: [70, 30, 28], sigil: [150, 140, 100], wool: [40, 38, 34] },
  soul: { ...base, seed: 46, hood: true, cloak: true, hairStyle: 'short', skin: [178, 186, 166], hair: [90, 94, 86], tabard: [74, 78, 68], sigil: [74, 78, 68], wool: [88, 92, 80], eyes: [140, 170, 140] },
};

// --- Scenes ------------------------------------------------------------------

function crypt() {
  const objects = [], add = world(objects);
  const wall = blocks([92, 84, 72], 3), floor = flags([84, 78, 68], 4), torch = glow([255, 170, 70]);
  const lights = [];
  add(floor, (m) => floorP(m, -1.6, -20, 1.6, 2, 0, 2.5));
  add(wall, (m) => { ceilP(m, -1.6, -20, 1.6, 2, 3.2, 3); wallPX(m, -1.6, -20, 2, 0, 3.2, 3); wallNX(m, 1.6, -20, 2, 0, 3.2, 3); wallPZ(m, -20, -1.6, 1.6, 0, 3.2, 3); wallNZ(m, 2, -1.6, 1.6, 0, 3.2, 3);
    for (let z = -2; z > -20; z -= 4) for (const sx of [-1, 1]) wbox(m, sx * 1.6 - 0.2, 0, z - 0.2, sx * 1.6 + 0.2, 3.2, z + 0.2, { texScale: 3 });
    wbox(m, -1.6, 0, -11.2, -0.75, 3.2, -10.8, { texScale: 3 }); wbox(m, 0.75, 0, -11.2, 1.6, 3.2, -10.8, { texScale: 3 }); wbox(m, -0.75, 2.4, -11.2, 0.75, 3.2, -10.8, { texScale: 3 });
    wbox(m, 0.6, 0, -15.5, 1.4, 0.8, -13.2, { texScale: 2 });             // a sarcophagus past the arch
  });
  for (const z of [-2, -10]) for (const sx of [-1, 1]) {
    const x = sx * 1.38;
    add(woodTex, (m) => wbox(m, x - 0.03, 1.7, z - 0.03, x + 0.03, 2.0, z + 0.03));
    add(torch, (m) => wbox(m, x - 0.05, 2.0, z - 0.05, x + 0.05, 2.16, z + 0.05, { skip: [] }), true);
    lights.push({ pos: [x, 2.1, z], color: [0.85, 0.45, 0.18], radius: 4.5 });
  }
  return { objects, lights, fog: { color: [6, 6, 8], near: 1.5, far: 12 }, ambient: 0.16, sun: [0, 0, 0] };
}

function street() {
  const objects = [], add = world(objects);
  const lights = [];
  add(cobble(5), (m) => floorP(m, -4, -40, 4, 4, 0, 1.5));
  add(blocks([70, 74, 84], 8), (m) => floorP(m, -9, -40, -4, 4, 0.12, 2));
  add(blocks([70, 74, 84], 8), (m) => floorP(m, 4, -40, 9, 4, 0.12, 2));
  let z = 4, i = 0;
  while (z > -40) {
    const len = 4.5 + hash(i, 0, 9) * 2, h = 6 + hash(i, 1, 9) * 4;
    for (const sx of [-1, 1]) {
      const lit = hash(i, sx + 2, 10) > 0.6;
      add(facade(i * 3 + sx, lit), (m) => (sx < 0 ? wbox(m, -12, 0, z - len, -5, h, z, { texScale: 3 }) : wbox(m, 5, 0, z - len, 12, h + 1 - hash(i, 3, 9) * 2, z, { texScale: 3 })));
      add(blocks([40, 38, 42], 11), (m) => (sx < 0 ? wbox(m, -12.3, h, z - len, -4.7, h + 0.4, z, { texScale: 3 }) : null));
    }
    z -= len + 0.15; i++;
  }
  add(blocks([82, 84, 92], 12), (m) => { wbox(m, -3, 0, -46, 3, 20, -42, { texScale: 3 }); wbox(m, -1.5, 20, -45, 1.5, 26, -43, { texScale: 3 }); });
  for (let lz = -2; lz > -36; lz -= 9) for (const sx of [-1, 1]) {
    const x = sx * 3.5, zz = lz - (sx > 0 ? 4.5 : 0);
    add(ironTex, (m) => cylinder(m, x, zz, 0.06, 0, 3.0, { sides: 6 }));
    add(glow([255, 200, 110]), (m) => wbox(m, x - 0.12, 3.0, zz - 0.12, x + 0.12, 3.35, zz + 0.12, { skip: [] }), true);
    lights.push({ pos: [x, 3.1, zz], color: [0.9, 0.65, 0.3], radius: 5.5 });
  }
  return { objects, lights, fog: { color: [26, 32, 48], near: 2, far: 24 }, ambient: 0.22, sun: [0.1, 0.25, 0.15] };
}

function tower() {
  const objects = [], add = world(objects);
  const wall = blocks([66, 74, 58], 21, [40, 64, 30]), floor = flags([62, 68, 54], 22);
  const lights = [];
  add(floor, (m) => floorP(m, -6, -14, 6, 4, 0, 2.5));
  add(wall, (m) => {
    wallPX(m, -6, -14, 4, 0, 9, 3); wallNX(m, 6, -14, 4, 0, 9, 3); wallPZ(m, -14, -6, 6, 0, 9, 3); wallNZ(m, 4, -6, 6, 0, 9, 3); ceilP(m, -6, -14, 6, 4, 9, 3);
    for (let s = 0; s < 10; s++) wbox(m, -2, 0, -7 - s * 0.6, 2, 0.3 * (s + 1), -6.4 - s * 0.6, { texScale: 2 }); // stairs up the back
  });
  add(blocks([74, 80, 66], 23), (m) => { for (const z of [-1, -6]) for (const sx of [-1, 1]) cylinder(m, sx * 3.4, z, 0.45, 0, 9, { sides: 8, texScale: 3 }); });
  add(glow([120, 150, 110]), (m) => { for (const x of [-3.5, 3.5]) wallPZ(m, -13.98, x - 0.2, x + 0.2, 4, 6.5, 2); }, true);
  lights.push({ pos: [0, 1.9, 1.5], color: [0.75, 0.85, 0.55], radius: 7 });
  lights.push({ pos: [0.4, 1.6, -4.2], color: [0.25, 0.55, 0.3], radius: 3.5 });
  return { objects, lights, fog: { color: [12, 17, 11], near: 0.8, far: 10 }, ambient: 0.2, sun: [0, 0, 0] };
}

// --- Directions and shots ----------------------------------------------------

export const MOODS = [
  { id: 1, name: 'Crypt crawl', note: 'First-person dungeon: near-black fog, torchlit stone, a knight and a hermit, and the restless dead.',
    scene: crypt, hero: 'knight', npc: 'hermit', creature: skeleton, creatureArmed: true,
    wide: { eye: [-0.3, 1.6, 0.5], yaw: 0.04, pitch: -0.04, at: [0.15, -4.6, 0.15] }, line: [-3.2, 0] },
  { id: 2, name: 'Gothic night streets', note: 'Fog-blue cobbled streets, gas lamps and lit windows, a hunter in black, frightened townsfolk, ghouls.',
    scene: street, hero: 'hunter', npc: 'villager', creature: ghoul,
    wide: { third: true, eye: [-1.0, 2.2, 2.6], at: [0.3, -4.5, -0.3] }, line: [-8, 0] },
  { id: 3, name: 'Haunted tower', note: 'Sickly green dark, you can barely see 8 metres. A grim warden, a lost soul, and things that drift.',
    scene: tower, hero: 'warden', npc: 'soul', creature: wraith, float: 0.12,
    wide: { eye: [0, 1.6, 1.8], yaw: 0, pitch: 0.02, at: [0.3, -4.2, 0.2] }, line: [-2.2, 0] },
];

function setup(canvas, sc) {
  const r = new Renderer(canvas);
  Object.assign(r.fog, sc.fog);
  r.ambient = sc.ambient;
  r.light = sc.sun;
  r.lights = sc.lights;
  return r;
}
const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const proj = (c, deg) => perspective((deg * Math.PI) / 180, c.width / c.height, 0.05, 100);
const shadow = (() => { const t = T(8, () => [10, 10, 10]); const m = new Mesh(t); const c = m.addVertex(0, 0.02, 0, 0.5, 0.5);
  for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283, b = (k + 1) / 8 * 6.283; m.addTri(c, m.addVertex(Math.cos(a) * 0.34, 0.02, -Math.sin(a) * 0.34, 0.5, 0.5), m.addVertex(Math.cos(b) * 0.34, 0.02, -Math.sin(b) * 0.34, 0.5, 0.5)); }
  return m.computeBounds(); })();

function person(key, armed) {
  const ch = new Character(PEOPLE[key]);
  if (armed) ch.hold(swordMesh());
  return ch;
}
function put(r, ch, x, z, heading, pose, y = 0) {
  r.drawMesh(shadow, translation(x, 0, z));
  ch.pose({ weapon: ch.joint.held ? 'sword' : 'none', time: 1.3, ...pose });
  if (ch.hunch) ch.hunch(ch.joint);
  ch.draw(r, x, z, heading, y);
}

// Wide shot: the scene with its creature coming at you (first person with a
// sword in hand, or over the hero's shoulder).
export function wideShot(canvas, mood) {
  const sc = mood.scene(), r = setup(canvas, sc), w = mood.wide;
  const eye = w.eye;
  const dir = [Math.sin(-w.yaw || 0) * Math.cos(w.pitch || 0), Math.sin(w.pitch || 0), -Math.cos(w.yaw || 0) * Math.cos(w.pitch || 0)];
  const target = w.third ? [0.3, 1.2, -3] : [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]];
  r.setCamera(lookAt(eye, target), proj(canvas, 62));
  r.clear();
  for (const o of sc.objects) r.drawMesh(o, IDENT);
  const cr = mood.creature();
  if (mood.creatureArmed) cr.hold(swordMesh());
  put(r, cr, w.at[0], w.at[1], w.at[2], { weapon: mood.creatureArmed ? 'sword' : 'none', walk: 0.6, phase: 0.8 }, mood.float || 0);
  if (mood.id === 1) {
    const c2 = mood.creature(); c2.hold(swordMesh());
    put(r, c2, -0.7, -8.5, -0.1, { weapon: 'sword', block: 1 });
  }
  if (w.third) {
    const hero = person(mood.hero, true);
    put(r, hero, 0, 0, Math.PI + 0.25, { block: 0.0, walk: 0.3, phase: 2 });
    const g2 = mood.creature(); put(r, g2, -2.2, -7.5, 0.4, {});
  } else {
    // Your own sword, held out in front of the camera.
    const yaw = w.yaw || 0;
    const cam = multiply(translation(...eye), multiply(rotationY(-yaw), rotationX(w.pitch || 0)));
    const local = multiply(translation(0.3, -0.42, -0.55), multiply(rotationZ(0.35), rotationX(-1.25)));
    r.drawMesh(swordMesh(), multiply(cam, local));
  }
  r.present();
}

// Lineup: hero, townsperson / NPC and creature in the scene's light.
export function lineShot(canvas, mood) {
  const sc = mood.scene(), r = setup(canvas, sc);
  const [cz] = mood.line;
  r.lights = [...sc.lights, { pos: [0.3, 2.4, cz + 1.8], color: mood.id === 3 ? [0.6, 0.72, 0.5] : [0.55, 0.45, 0.38], radius: 4.5 }];
  r.setCamera(lookAt([0, 1.15, cz + 3.4], [0, 1.0, cz]), proj(canvas, 50));
  r.clear();
  for (const o of sc.objects) r.drawMesh(o, IDENT);
  put(r, person(mood.hero, true), -0.95, cz, 0.35, { headYaw: -0.2 });
  put(r, person(mood.npc, false), 0.0, cz - 0.3, 0.05, {});
  const cr = mood.creature();
  if (mood.creatureArmed) cr.hold(swordMesh());
  put(r, cr, 1.0, cz + 0.1, -0.45, { weapon: mood.creatureArmed ? 'sword' : 'none' }, mood.float || 0);
  r.present();
}

// Close-up of a face: the creature's.
export function faceShot(canvas, mood) {
  const sc = mood.scene(), r = setup(canvas, sc);
  const [cz] = mood.line;
  const cr = mood.creature();
  const y = mood.id === 2 ? 1.25 : mood.id === 3 ? 2.0 : 1.62;
  r.lights = [...sc.lights, { pos: [0.4, y + 0.3, cz + 1.2], color: mood.id === 3 ? [0.5, 0.7, 0.45] : [0.45, 0.4, 0.35], radius: 3 }];
  r.setCamera(lookAt([0.15, y + 0.02, cz + 1.05], [0, y - 0.04, cz]), proj(canvas, 42));
  r.clear();
  for (const o of sc.objects) r.drawMesh(o, IDENT);
  put(r, cr, 0, cz, 0.2, {}, mood.float || 0);
  r.present();
}
export { street, ghoul, PEOPLE, rig, painter, box, sides, mul, mixc, grey, person, put, setup, proj, IDENT };
