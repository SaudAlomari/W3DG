// Character style sampler: the same engine (renderer, bone rig, poses) with
// six different ways of building and painting a character, so the director
// can pick a direction. Open tools/styles.html. Nothing in the game uses this.

import { Renderer } from '../src/renderer.js';
import { perspective, lookAt } from '../src/math.js';
import { Mesh } from '../src/mesh.js';
import { Texture, hash, fbm } from '../src/texture.js';
import { Character, LOOKS, PLAYER_LOOK } from '../src/character.js';
import { buildScene } from '../src/scene.js';
import { blobShadow, translationXZ } from '../src/npc.js';

// --- Helpers ---------------------------------------------------------------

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

// --- B. Chunky blocks --------------------------------------------------------

function chunky() {
  const S = 64, tex = new Texture(S), paint = painter(tex);
  const R = {
    face: [0, 0, 16, 16], hside: [16, 0, 16, 16], hback: [32, 0, 16, 16], htop: [48, 0, 16, 16],
    torF: [0, 16, 16, 16], torB: [16, 16, 16, 16], torS: [32, 16, 8, 16],
    shirt: [40, 16, 8, 8], skin: [48, 16, 8, 8], pants: [56, 16, 8, 8],
    fore: [40, 24, 8, 16], shoe: [48, 24, 8, 8], shin: [56, 24, 8, 16],
    pelF: [0, 32, 16, 8], pelS: [16, 32, 8, 8], thigh: [24, 32, 8, 16],
  };
  const C = { skin: [228, 172, 128], hair: [92, 56, 30], shirt: [190, 56, 44], trim: [240, 198, 80],
    pants: [56, 80, 150], shoe: [74, 48, 30], belt: [60, 38, 24], eye: [30, 30, 40], white: [240, 240, 236] };
  // Paint in 2x2 texel cells; every cell gets its own slight tint, and the
  // region's border cells are darker so the blocks read as blocks.
  const block = (fn) => (x, y, w, h) => {
    const cx = x >> 1, cy = y >> 1, cw = w >> 1, ch = h >> 1;
    let c = fn(cx, cy, cw, ch);
    c = mul(c, 0.9 + hash(cx, cy, w * 7 + h) * 0.16);
    if (cx === 0 || cy === 0 || cx === cw - 1 || cy === ch - 1) c = mul(c, 0.86);
    return c;
  };
  paint(R.face, block((x, y) => {
    if (y <= 0 || (y === 1 && (x <= 1 || x >= 6))) return C.hair;
    if (y === 3 && (x === 1 || x === 6)) return C.white;
    if (y === 3 && (x === 2 || x === 5)) return C.eye;
    if (y === 4 && (x === 3 || x === 4)) return mul(C.skin, 0.85);
    if (y === 6 && x >= 3 && x <= 4) return [120, 56, 48];
    return C.skin;
  }));
  paint(R.hside, block((x, y) => (y <= 1 || (x >= 4 && y <= 5) ? C.hair : x === 3 && (y === 3 || y === 4) ? mul(C.skin, 0.8) : C.skin)));
  paint(R.hback, block((x, y) => (y <= 6 ? C.hair : C.skin)));
  paint(R.htop, block(() => C.hair));
  const tor = (front) => block((x, y, w) => {
    if (front && y === 0 && (x === 3 || x === 4)) return C.skin;
    if (y === 6) return front && (x === 3 || x === 4) ? C.trim : C.belt;
    if (y === 7) return C.trim;
    if (front && x === 1 && y >= 1 && y <= 2) return C.trim; // a little badge
    return C.shirt;
  });
  paint(R.torF, tor(true)); paint(R.torB, tor(false));
  paint(R.torS, block((x, y) => (y === 6 ? C.belt : y === 7 ? C.trim : C.shirt)));
  paint(R.shirt, block(() => C.shirt)); paint(R.skin, block(() => C.skin)); paint(R.pants, block(() => C.pants));
  paint(R.fore, block((x, y) => (y <= 3 ? C.shirt : y === 4 ? C.trim : C.skin)));
  paint(R.shoe, block(() => C.shoe));
  paint(R.shin, block((x, y) => (y <= 3 ? C.pants : C.shoe)));
  paint(R.pelF, block((x, y) => (y === 0 ? C.trim : C.pants)));
  paint(R.pelS, block((x, y) => (y === 0 ? C.trim : C.pants)));
  paint(R.thigh, block(() => C.pants));

  const plan = [
    { name: 'hips', parent: null, at: [0, 0.7, 0], build: (m) => box(m, S, { w: 0.4, d: 0.24, y0: -0.12, y1: 0.04 },
      { front: R.pelF, back: R.pelF, left: R.pelS, right: R.pelS, top: R.pants, bottom: R.pants }) },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => box(m, S, { w: 0.44, d: 0.24, y0: 0, y1: 0.42 },
      { front: R.torF, back: R.torB, left: R.torS, right: [...R.torS, true], top: R.shirt, bottom: R.shirt }) },
    { name: 'head', parent: 'torso', at: [0, 0.42, 0], build: (m) => box(m, S, { w: 0.36, d: 0.34, y0: 0, y1: 0.36 },
      { front: R.face, back: R.hback, left: R.hside, right: [...R.hside, true], top: R.htop, bottom: R.skin }) },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.295, 0.38, 0], build: (m) => box(m, S, { w: 0.15, d: 0.15, y0: -0.26, y1: 0.04 }, sides(R.shirt, R.shirt)) },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.26, 0], build: (m) => box(m, S, { w: 0.14, d: 0.14, y0: -0.28, y1: 0 }, sides(R.fore, R.shirt, R.skin)) },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.105, -0.04, 0], build: (m) => box(m, S, { w: 0.18, d: 0.18, y0: -0.3, y1: 0.02 }, sides(R.thigh, R.pants)) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.3, 0], build: (m) => box(m, S, { w: 0.17, d: 0.17, y0: -0.28, y1: 0 }, sides(R.shin, R.pants, R.shoe)) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.28, 0], build: (m) => box(m, S, { w: 0.18, d: 0.28, y0: -0.08, y1: 0.03, z: 0.05 }, sides(R.shoe, R.shoe)) },
    ]),
  ];
  return rig(plan, tex, 0.85);
}

// --- C. Tall and realistic ---------------------------------------------------

function realistic() {
  const S = 128, tex = new Texture(S), paint = painter(tex);
  const R = {
    face: [0, 0, 32, 32], hside: [32, 0, 32, 32], hback: [64, 0, 32, 32], htop: [96, 0, 32, 32],
    torF: [0, 32, 32, 48], torB: [32, 32, 32, 48], torS: [64, 32, 16, 48],
    jacket: [80, 32, 16, 16], skin: [96, 32, 16, 16], pants: [112, 32, 16, 16],
    sleeve: [80, 48, 16, 32], fore: [96, 48, 16, 32], shoe: [112, 48, 16, 16], hand: [112, 64, 16, 16],
    pelF: [0, 80, 32, 16], pelS: [32, 80, 16, 16], thigh: [48, 80, 16, 32], shin: [64, 80, 16, 32],
    hair: [80, 80, 16, 16], collar: [96, 80, 16, 16],
  };
  const C = { skin: [204, 158, 126], hair: [44, 34, 28], jacket: [88, 86, 62], shirt: [150, 146, 136],
    pants: [54, 58, 68], boot: [50, 36, 26], belt: [34, 26, 20], eye: [64, 80, 66] };
  const seed = 21;
  const cloth = (c, x, y, s = 0) => mul(c, 0.84 + fbm(x / 24, y / 24, 3, seed + s) * 0.3 + ((x * 3 + y) % 5 === 0 ? -0.03 : 0));
  const skinAt = (x, y) => mul(C.skin, 0.96 + (hash(x, y, 4) - 0.5) * 0.05);
  const hairAt = (x, y) => mul(C.hair, 0.7 + hash(x, 0, 5) * 0.35 + (hash(x, y >> 2, 6) - 0.5) * 0.15);
  const stub = (c, x, y) => mixc(c, C.hair, 0.12 + hash(x, y, 8) * 0.2);

  paint(R.face, (x, y) => {
    let c = skinAt(x, y);
    if (x <= 2 || x >= 29) c = mul(c, 0.8);
    else if (x <= 5 || x >= 26) c = mul(c, 0.9);
    if (y >= 30) c = mul(c, 0.78);
    if (y >= 16 && y <= 24 && (x === 6 || x === 25)) c = mul(c, 0.92); // cheekbones
    if (y === 11 && ((x >= 6 && x <= 12) || (x >= 19 && x <= 25))) c = mul(C.hair, 0.8);
    if (y === 10 && ((x >= 7 && x <= 11) || (x >= 20 && x <= 24))) c = mul(C.hair, 0.9);
    if (y === 12 && ((x >= 6 && x <= 12) || (x >= 19 && x <= 25))) c = mul(c, 0.8);
    if (y === 13 && ((x >= 7 && x <= 11) || (x >= 20 && x <= 24))) c = mul(c, 0.55);
    if ((y === 14 || y === 15) && ((x >= 7 && x <= 11) || (x >= 20 && x <= 24))) {
      c = [208, 200, 186];
      if (x === 9 || x === 10 || x === 21 || x === 22) c = y === 14 ? mul(C.eye, 0.7) : C.eye;
    }
    if (y === 16 && ((x >= 7 && x <= 11) || (x >= 20 && x <= 24))) c = mul(c, 0.88);
    // Nose: lit ridge, shaded side, nostrils.
    if (y >= 13 && y <= 20 && x === 16) c = mul(c, 1.07);
    if (y >= 14 && y <= 20 && x === 14) c = mul(c, 0.86);
    if (y === 21 && (x === 14 || x === 17)) c = mul(c, 0.62);
    if (y === 22 && x >= 14 && x <= 17) c = mul(c, 0.88);
    // Stubble round the jaw and lip.
    if ((y >= 23 && x >= 5 && x <= 26) || (y >= 18 && (x <= 6 || x >= 25))) c = stub(c, x, y);
    if (y === 25 && x >= 12 && x <= 19) c = [C.skin[0] * 0.66, C.skin[1] * 0.44, C.skin[2] * 0.42];
    if (y === 26 && x >= 13 && x <= 18) c = [C.skin[0] * 0.8, C.skin[1] * 0.58, C.skin[2] * 0.54];
    if (y === 28 && x >= 13 && x <= 18) c = mul(c, 0.9);
    // Hairline with a parting.
    if (y <= 4 || (y <= 6 && (x <= 4 || x >= 27)) || (y === 5 && x >= 18 && x <= 25)) c = hairAt(x, y);
    return c;
  });
  paint(R.hside, (x, y) => {
    let c = skinAt(x, y);
    if (x <= 2) c = mul(c, 1.04);
    if (x >= 15 && x <= 19 && y >= 12 && y <= 21) c = mul(c, x === 15 || y === 21 ? 0.7 : x === 19 ? 0.82 : 0.92);
    if (y >= 18 && x <= 12) c = stub(c, x, y);
    if (y >= 29 && x <= 18) c = mul(c, 0.82);
    if (y <= 7 || (x >= 20 && y <= 25) || (x >= 11 && x <= 14 && y <= 16)) c = hairAt(x, y);
    return c;
  });
  paint(R.hback, (x, y) => (y <= 25 ? hairAt(x, y) : mul(skinAt(x, y), y === 26 ? 0.75 : 0.9)));
  paint(R.htop, (x, y) => (x === 20 ? mul(hairAt(x, y), 0.7) : hairAt(x, y)));
  paint(R.hair, (x, y) => hairAt(x, y));
  // Field jacket: open collar over a grey shirt, zip, four pockets, hem.
  const pocket = (x, y, x0, y0) => x >= x0 && x <= x0 + 7 && y >= y0 && y <= y0 + 7;
  const pocketEdge = (x, y, x0, y0) => x === x0 || x === x0 + 7 || y === y0 + 7 || y === y0 + 2;
  const tor = (front) => (x, y, w) => {
    let c = cloth(C.jacket, x, y);
    if (front) {
      const open = y < 9 && Math.abs(x - 15.5) < (9 - y) * 0.7 + 1;
      if (open) return y < 3 && Math.abs(x - 15.5) < 2.5 ? mul(skinAt(x, y), 0.85) : cloth(C.shirt, x, y, 3);
      if (y < 11 && Math.abs(x - 15.5) < (11 - y) * 0.7 + 2.5) c = mul(c, 1.12); // lapel
      if (x === 15 || x === 16) c = y > 9 ? mul(c, x === 15 ? 0.62 : 0.85) : c;
      for (const [x0, y0] of [[4, 13], [20, 13], [4, 31], [20, 31]]) {
        if (pocket(x, y, x0, y0) && pocketEdge(x, y, x0, y0)) c = mul(c, 0.75);
      }
    } else {
      if (y === 11) c = mul(c, 0.78);
      if (x === 15 && y > 11) c = mul(c, 0.85);
    }
    if (y >= 44) c = mul(c, y === 44 ? 0.7 : 0.9);
    if (x <= 1 || x >= w - 2) c = mul(c, 0.86);
    if ((x === 9 || x === 22) && y > 20 && y < 44) c = mul(c, 0.92); // folds
    return c;
  };
  paint(R.torF, tor(true)); paint(R.torB, tor(false));
  paint(R.torS, (x, y) => { const c = cloth(C.jacket, x, y); return y >= 44 ? mul(c, y === 44 ? 0.7 : 0.9) : x === 8 ? mul(c, 0.85) : c; });
  paint(R.jacket, (x, y) => cloth(C.jacket, x, y));
  paint(R.collar, (x, y) => mul(cloth(C.jacket, x, y), y === 0 ? 1.1 : 0.95));
  paint(R.skin, (x, y) => skinAt(x, y));
  paint(R.pants, (x, y) => cloth(C.pants, x, y, 4));
  paint(R.sleeve, (x, y) => { const c = cloth(C.jacket, x, y, 2); return x === 8 ? mul(c, 0.82) : y >= 28 ? mul(c, 0.92) : c; });
  paint(R.fore, (x, y) => { const c = cloth(C.jacket, x, y, 2); return y >= 26 ? mul(c, y === 26 ? 0.68 : 0.82) : x === 8 ? mul(c, 0.85) : c; });
  paint(R.hand, (x, y) => { let c = skinAt(x, y); if (y === 4 && x % 4 === 1) c = mul(c, 0.82); return y >= 14 ? mul(c, 0.8) : y <= 1 ? mul(c, 0.9) : c; });
  paint(R.shoe, (x, y) => { const c = cloth(C.boot, x, y, 5); return y >= 13 ? mul(c, 0.5) : y === 0 ? mul(c, 1.2) : c; });
  paint(R.pelF, (x, y) => {
    if (y < 5) return mul(cloth(C.jacket, x, y), y === 4 ? 0.7 : 0.9);
    if (y <= 6) return (x >= 14 && x <= 17) ? [150, 130, 80] : cloth(C.belt, x, y, 6);
    const c = cloth(C.pants, x, y, 4);
    return x === 15 && y > 7 ? mul(c, 0.8) : c;
  });
  paint(R.pelS, (x, y) => (y < 5 ? mul(cloth(C.jacket, x, y), y === 4 ? 0.7 : 0.9) : y <= 6 ? cloth(C.belt, x, y, 6) : cloth(C.pants, x, y, 4)));
  paint(R.thigh, (x, y) => { const c = cloth(C.pants, x, y, 4); return x === 0 || x === 15 ? mul(c, 0.85) : y === 31 ? mul(c, 0.9) : c; });
  paint(R.shin, (x, y) => {
    if (y < 18) { const c = cloth(C.pants, x, y, 4); return y === 17 ? mul(c, 0.75) : c; }
    let c = cloth(C.boot, x, y, 5);
    if (y === 18) c = mul(c, 1.25);
    if (y > 19 && y < 30 && y % 3 === 0 && x >= 6 && x <= 9) c = [120, 110, 90]; // laces
    return c;
  });

  const plan = [
    { name: 'hips', parent: null, at: [0, 0.98, 0], build: (m) => box(m, S, { w: 0.33, d: 0.2, wt: 0.32, dt: 0.19, y0: -0.14, y1: 0.04 },
      { front: R.pelF, back: R.pelF, left: R.pelS, right: [...R.pelS, true], top: R.pants, bottom: R.pants }) },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => {
      box(m, S, { w: 0.31, d: 0.19, wt: 0.42, dt: 0.23, y0: 0, y1: 0.52 },
        { front: R.torF, back: R.torB, left: R.torS, right: [...R.torS, true], top: R.jacket, bottom: R.jacket });
      box(m, S, { w: 0.22, d: 0.2, wt: 0.24, dt: 0.21, y0: 0.5, y1: 0.57, z: -0.015 }, { ...sides(R.collar, R.collar), front: null });
    } },
    { name: 'head', parent: 'torso', at: [0, 0.53, 0], build: (m) => {
      box(m, S, { w: 0.11, d: 0.11, y0: 0, y1: 0.09 }, sides(R.skin, R.skin));
      box(m, S, { w: 0.165, d: 0.2, wt: 0.2, dt: 0.23, y0: 0.07, y1: 0.31, z: 0.01 },
        { front: R.face, back: R.hback, left: R.hside, right: [...R.hside, true], top: R.htop, bottom: R.skin });
      box(m, S, { w: 0.035, d: 0.04, wt: 0.025, dt: 0.02, y0: 0.15, y1: 0.205, z: 0.13 }, sides(R.skin, R.skin));
      box(m, S, { w: 0.214, d: 0.244, wt: 0.2, dt: 0.23, y0: 0.27, y1: 0.335, z: 0.0 }, sides(R.hair, R.htop, R.hair));
      box(m, S, { w: 0.2, d: 0.04, wt: 0.21, dt: 0.05, y0: 0.1, y1: 0.3, z: -0.11 }, sides(R.hair, R.hair));
      for (const ex of [-1, 1]) box(m, S, { w: 0.02, d: 0.05, y0: 0.15, y1: 0.21, x: ex * 0.1, z: -0.005 }, sides(R.skin, R.skin));
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.235, 0.47, 0], build: (m) => {
        box(m, S, { w: 0.13, d: 0.14, wt: 0.14, dt: 0.15, y0: -0.12, y1: 0.06 }, sides(R.sleeve, R.jacket));
        box(m, S, { w: 0.1, d: 0.11, wt: 0.12, dt: 0.13, y0: -0.31, y1: -0.08 }, sides(R.sleeve, R.jacket));
      } },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.3, 0], build: (m) => {
        box(m, S, { w: 0.085, d: 0.09, wt: 0.1, dt: 0.11, y0: -0.26, y1: 0.02 }, sides(R.fore, R.jacket, R.skin));
        box(m, S, { w: 0.07, d: 0.1, wt: 0.085, dt: 0.1, y0: -0.37, y1: -0.25, z: 0.005 }, sides(R.hand, R.skin));
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.095, -0.06, 0], build: (m) => box(m, S, { w: 0.13, d: 0.14, wt: 0.16, dt: 0.17, y0: -0.45, y1: 0.03 }, sides(R.thigh, R.pants)) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.45, 0], build: (m) => box(m, S, { w: 0.11, d: 0.12, wt: 0.13, dt: 0.14, y0: -0.44, y1: 0.03 }, sides(R.shin, R.pants, R.shoe)) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.44, 0], build: (m) => box(m, S, { w: 0.12, d: 0.27, wt: 0.11, dt: 0.2, y0: -0.03, y1: 0.06, z: 0.05 }, sides(R.shoe, R.shoe)) },
    ]),
  ];
  return rig(plan, tex, 1.07);
}

// --- D. Chibi ----------------------------------------------------------------

function chibi() {
  const S = 128, tex = new Texture(S), paint = painter(tex);
  const R = {
    head: [0, 0, 128, 32], htop: [0, 32, 32, 32], dome: [32, 32, 64, 16], chin: [96, 32, 32, 32],
    tor: [0, 64, 64, 32], skin: [64, 64, 16, 16], pants: [80, 64, 16, 16], shoe: [96, 64, 16, 16], hair: [112, 64, 16, 16],
    sleeve: [64, 80, 16, 16], shin: [96, 80, 16, 32], pel: [0, 96, 64, 16], shirt: [112, 80, 16, 16],
  };
  const C = { skin: [252, 214, 184], hair: [214, 100, 56], shirt: [84, 152, 214], trim: [244, 240, 226],
    pants: [62, 72, 124], shoe: [206, 62, 58], eye: [58, 128, 96], blush: [246, 160, 150] };
  const soft = (c, x, y) => mul(c, 0.96 + hash(x, y, 31) * 0.06);
  const hairAt = (x, y) => mul(C.hair, 0.82 + hash(x >> 1, 0, 33) * 0.2 + (y % 6 === 0 ? -0.06 : 0));
  // Head wrap: front of the face at x = 64.
  paint(R.head, (x, y) => {
    let c = soft(C.skin, x, y);
    const f = Math.abs(x - 64);
    const bangs = 7 + ((x >> 2) & 1) * 3 - (f < 6 ? 2 : 0);
    if (y <= bangs) return hairAt(x, y);
    if (f > 28 && y <= 26) return hairAt(x, y);            // bob round the back
    if (f > 20 && y <= 18) return hairAt(x, y);            // over the ears
    // Big eyes, 7 wide, 9 tall.
    for (const ex of [49, 72]) {
      if (x >= ex && x <= ex + 6 && y >= 13 && y <= 21) {
        if (y === 13) return [40, 30, 30];
        const e = y <= 15 ? mul(C.eye, 0.6) : y >= 19 ? mixc(C.eye, [255, 255, 255], 0.25) : C.eye;
        if (x >= ex + 2 && x <= ex + 4 && y >= 15 && y <= 18) c = [24, 30, 30]; else c = e;
        if ((x === ex + 1 || x === ex + 2) && (y === 15 || y === 16)) c = [255, 255, 255];
        if (x === ex || x === ex + 6) c = mul(c, 0.7);
        return c;
      }
    }
    if (y >= 22 && y <= 23 && ((x >= 46 && x <= 50) || (x >= 77 && x <= 81))) c = mixc(c, C.blush, 0.6);
    if (y === 25 && x >= 62 && x <= 65) c = [170, 70, 70];
    if (y === 24 && (x === 61 || x === 66)) c = mul(c, 0.85);
    if (y >= 30) c = mul(c, 0.9);
    return c;
  });
  paint(R.htop, (x, y) => hairAt(x, y));
  paint(R.dome, (x, y) => hairAt(x, y));
  paint(R.hair, (x, y) => hairAt(x, y));
  paint(R.chin, (x, y) => mul(soft(C.skin, x, y), 0.9));
  paint(R.tor, (x, y) => {
    const f = Math.abs(x - 32);
    let c = soft(C.shirt, x, y);
    if (y <= 3 && f < 10) c = soft(C.trim, x, y);            // round collar
    if (y >= 27) c = soft(C.trim, x, y);
    if (f === 0 && (y === 9 || y === 15 || y === 21)) c = [250, 230, 120];
    if (f >= 14 && f <= 16 && y > 3 && y < 27) c = mul(c, 0.9);
    return c;
  });
  paint(R.shirt, (x, y) => soft(C.shirt, x, y));
  paint(R.skin, (x, y) => soft(C.skin, x, y));
  paint(R.pants, (x, y) => soft(C.pants, x, y));
  paint(R.pel, (x, y) => (y >= 14 ? mul(soft(C.pants, x, y), 0.85) : soft(C.pants, x, y)));
  paint(R.sleeve, (x, y) => (y >= 12 ? soft(C.trim, x, y) : soft(C.shirt, x, y)));
  paint(R.shin, (x, y) => (y < 12 ? soft(C.skin, x, y) : y < 14 ? soft([220, 60, 60], x, y) : soft(C.trim, x, y)));
  paint(R.shoe, (x, y) => (y >= 13 ? [250, 246, 236] : soft(C.shoe, x, y)));

  const plan = [
    { name: 'hips', parent: null, at: [0, 0.36, 0], build: (m) => prism(m, S, { rx: 0.12, rz: 0.1, y0: -0.08, y1: 0.03 }, { wrap: R.pel, top: R.pants, bottom: R.pants }) },
    { name: 'torso', parent: 'hips', at: [0, 0.03, 0], build: (m) => prism(m, S, { rx: 0.125, rz: 0.1, rxt: 0.11, rzt: 0.09, y0: 0, y1: 0.24 }, { wrap: R.tor, top: R.shirt, bottom: R.shirt }) },
    { name: 'head', parent: 'torso', at: [0, 0.24, 0], build: (m) => {
      prism(m, S, { n: 6, rx: 0.045, y0: -0.01, y1: 0.05 }, { wrap: R.skin });
      prism(m, S, { rx: 0.2, rz: 0.19, rxt: 0.26, rzt: 0.245, y0: 0.03, y1: 0.08 }, { wrap: R.chin, bottom: R.chin });
      prism(m, S, { rx: 0.26, rz: 0.245, y0: 0.08, y1: 0.37 }, { wrap: R.head });
      prism(m, S, { rx: 0.26, rz: 0.245, rxt: 0.16, rzt: 0.15, y0: 0.37, y1: 0.47 }, { wrap: R.dome, top: R.htop });
      prism(m, S, { n: 4, rx: 0.04, rxt: 0.0, y0: 0.45, y1: 0.56, x: 0.03, z: 0.02 }, { wrap: R.hair });
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.155, 0.2, 0], build: (m) => prism(m, S, { n: 6, rx: 0.045, y0: -0.13, y1: 0.03 }, { wrap: R.sleeve, top: R.shirt, bottom: R.skin }) },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.13, 0], build: (m) => {
        prism(m, S, { n: 6, rx: 0.036, y0: -0.09, y1: 0.0 }, { wrap: R.skin });
        prism(m, S, { n: 6, rx: 0.045, rxt: 0.05, y0: -0.16, y1: -0.08 }, { wrap: R.skin, bottom: R.skin });
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.06, -0.05, 0], build: (m) => prism(m, S, { n: 6, rx: 0.05, rxt: 0.056, y0: -0.13, y1: 0.02 }, { wrap: R.pants }) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.13, 0], build: (m) => prism(m, S, { n: 6, rx: 0.045, y0: -0.12, y1: 0.0 }, { wrap: R.shin }) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.12, 0], build: (m) => box(m, S, { w: 0.11, d: 0.17, wt: 0.1, dt: 0.13, y0: -0.06, y1: 0.04, z: 0.03 }, sides(R.shoe, R.shoe)) },
    ]),
  ];
  return rig(plan, tex, 0.45);
}

// --- E. Grim dark fantasy ----------------------------------------------------

function grim() {
  const S = 128, tex = new Texture(S), paint = painter(tex);
  const R = {
    hoodF: [0, 0, 32, 32], hoodS: [32, 0, 32, 32], hoodB: [64, 0, 32, 32], hoodT: [96, 0, 32, 32],
    torF: [0, 32, 32, 48], torB: [32, 32, 32, 48], torS: [64, 32, 16, 48],
    plate: [80, 32, 16, 16], mail: [96, 32, 16, 16], leather: [112, 32, 16, 16],
    gaunt: [80, 48, 16, 32], sleeve: [96, 48, 16, 32], boot: [112, 48, 16, 16], greave: [112, 64, 16, 32],
    pelF: [0, 80, 32, 16], pelS: [32, 80, 16, 16], thigh: [48, 80, 16, 32], cloak: [64, 80, 32, 48],
    pauldron: [96, 80, 16, 16], cloakS: [96, 96, 16, 32],
  };
  const C = { skin: [150, 132, 114], wool: [52, 50, 44], mail: [108, 106, 100], plate: [122, 118, 108],
    leather: [72, 52, 36], tabard: [86, 38, 32], rust: [110, 66, 40], boot: [40, 32, 26] };
  const seed = 51;
  const grime = (c, x, y, s = 0) => {
    let k = 0.72 + fbm(x / 32, y / 32, 3, seed + s) * 0.42;
    if (hash(x, y, seed + s) > 0.93) k *= 0.7;
    return grey(mul(c, k), 0.15);
  };
  const metal = (x, y, s = 0) => {
    let c = mul(C.plate, 0.8 + hash(x, y >> 3, seed + s) * 0.15 + (hash(x, y, s) - 0.5) * 0.1);
    const r = fbm(x / 16, y / 16, 2, seed + s + 9);
    if (r > 0.62) c = mixc(c, C.rust, (r - 0.62) * 2.5);
    return c;
  };
  const mail = (x, y, s = 0) => {
    const ring = ((x + (y >> 1)) & 1) === 0;
    let c = mul(C.mail, ring ? 1.0 : 0.55);
    if ((y & 1) === 1) c = mul(c, 0.82);
    const r = fbm(x / 16, y / 16, 2, seed + s + 3);
    if (r > 0.6) c = mixc(c, C.rust, (r - 0.6) * 2);
    return mul(c, 0.85 + hash(x, y, s + 2) * 0.2);
  };
  paint(R.hoodF, (x, y) => {
    // Hood rim, then a deep shadow with a gaunt face half lost in it.
    const rim = x <= 3 || x >= 28 || y <= 3;
    if (rim) return mul(grime(C.wool, x, y), x <= 1 || x >= 30 || y <= 1 ? 0.8 : 1.1);
    const light = Math.max(0, Math.min(1, (y - 6) / 14));
    let c = mul([20, 18, 16], 1);
    if (x >= 7 && x <= 24 && y >= 11) {
      c = mul(C.skin, 0.3 + light * 0.75);
      if (x <= 8 || x >= 23) c = mul(c, 0.7);
      if (y === 15 && ((x >= 9 && x <= 13) || (x >= 18 && x <= 22))) c = mul(c, 0.4);         // brow shadow
      if (y === 16 && ((x >= 10 && x <= 13) || (x >= 18 && x <= 21))) c = [12, 10, 10];         // eye sockets
      if (y === 16 && (x === 12 || x === 19)) c = [150, 140, 110];                              // a glint
      if (y >= 18 && y <= 22 && (x === 9 || x === 22)) c = mul(c, 0.7);                         // hollow cheeks
      if (y >= 17 && y <= 21 && x === 16) c = mul(c, 1.15);                                     // nose
      if (y === 22 && (x === 15 || x === 17)) c = mul(c, 0.6);
      if (x >= 19 && x <= 20 && y >= 17 && y <= 24 && (x + y) % 2) c = mixc(c, [120, 60, 50], 0.5); // scar
      if (y >= 23) c = mixc(c, [70, 66, 60], 0.35 + hash(x, y, 7) * 0.3);                       // grey stubble
      if (y === 25 && x >= 13 && x <= 19) c = [46, 30, 28];
    }
    return c;
  });
  paint(R.hoodS, (x, y) => { const c = grime(C.wool, x, y, 1); return (x + (y >> 2)) % 9 === 0 ? mul(c, 0.8) : c; });
  paint(R.hoodB, (x, y) => { const c = grime(C.wool, x, y, 2); return x === 15 ? mul(c, 0.75) : c; });
  paint(R.hoodT, (x, y) => grime(C.wool, x, y, 3));
  const tor = (front) => (x, y, w) => {
    let c = mail(x, y);
    const tab = x >= 8 && x <= 23 && y >= 6 + (front ? 0 : 0);
    if (tab) {
      c = grime(C.tabard, x, y, 4);
      if (x === 8 || x === 23) c = mul(c, 0.7);
      if (front && Math.abs(x - 15.5) + Math.abs(y - 20) < 5 && Math.abs(x - 15.5) + Math.abs(y - 20) > 3) c = grime([150, 140, 110], x, y, 5); // faded sigil
    }
    if (y >= 35 && y <= 38) { c = grime(C.leather, x, y, 6); if (front && x >= 14 && x <= 17) c = metal(x, y, 1); }
    // Baldric from the right shoulder down to the left hip.
    if (front && Math.abs((x - 4) - (y - 2) * 0.8) < 1.6 && y < 35) c = grime(C.leather, x, y, 7);
    if (x <= 1 || x >= w - 2) c = mul(c, 0.8);
    return c;
  };
  paint(R.torF, tor(true)); paint(R.torB, tor(false));
  paint(R.torS, (x, y) => (y >= 35 && y <= 38 ? grime(C.leather, x, y, 6) : mail(x, y, 1)));
  paint(R.plate, (x, y) => metal(x, y));
  paint(R.mail, (x, y) => mail(x, y, 2));
  paint(R.leather, (x, y) => grime(C.leather, x, y, 8));
  paint(R.pauldron, (x, y) => { let c = metal(x, y, 3); if (y === 0) c = mul(c, 1.3); if (y === 15 || x === 0 || x === 15) c = mul(c, 0.6); if ((x === 3 || x === 12) && y === 3) c = [170, 160, 140]; return c; });
  paint(R.sleeve, (x, y) => mail(x, y, 4));
  paint(R.gaunt, (x, y) => {
    if (y >= 22) return grime(C.leather, x, y, 9);                     // glove
    let c = metal(x, y, 5);
    if (y % 7 === 0) c = mul(c, 0.6);                                   // lames
    if (y % 7 === 1) c = mul(c, 1.2);
    return c;
  });
  paint(R.boot, (x, y) => { const c = grime(C.boot, x, y, 10); return y >= 13 ? mul(c, 0.6) : c; });
  paint(R.greave, (x, y) => {
    if (y >= 20) { const c = grime(C.boot, x, y, 10); return y === 20 ? mul(c, 1.3) : c; }
    let c = metal(x, y, 6);
    if (x === 7 || x === 8) c = mul(c, 1.2);
    if (y === 0 || y === 19) c = mul(c, 0.6);
    return c;
  });
  paint(R.pelF, (x, y) => {
    if (x >= 8 && x <= 23) { let c = grime(C.tabard, x, y, 4); if (y >= 14 && hash(x, 0, 11) > 0.5) c = mul(c, 0.4); return c; }
    return mail(x, y, 7);
  });
  paint(R.pelS, (x, y) => mail(x, y, 7));
  paint(R.thigh, (x, y) => grime([58, 48, 40], x, y, 12));
  // Cloak: heavy wool with folds, worn ragged at the hem.
  const cloak = (x, y, h, s) => {
    let c = grime(C.wool, x, y, s);
    if (x % 8 === 0) c = mul(c, 0.75);
    if (x % 8 === 4) c = mul(c, 1.1);
    const tear = h - 1 - Math.floor(hash(x, 0, s + 20) * 7);
    if (y > tear) return [14, 13, 12];
    if (y > tear - 3) c = mul(c, 0.7);
    return c;
  };
  paint(R.cloak, (x, y, w, h) => cloak(x, y, h, 13));
  paint(R.cloakS, (x, y, w, h) => cloak(x, y, h, 14));

  const hem = [-0.55, -0.64, -0.5, -0.68, -0.58];
  const plan = [
    { name: 'hips', parent: null, at: [0, 0.96, 0], build: (m) => box(m, S, { w: 0.36, d: 0.24, wt: 0.33, dt: 0.21, y0: -0.24, y1: 0.04 },
      { front: R.pelF, back: R.pelF, left: R.pelS, right: [...R.pelS, true], top: R.mail, bottom: R.leather }) },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => {
      box(m, S, { w: 0.34, d: 0.21, wt: 0.44, dt: 0.24, y0: 0, y1: 0.52 },
        { front: R.torF, back: R.torB, left: R.torS, right: [...R.torS, true], top: R.mail, bottom: R.mail });
      // Mantle round the shoulders, and a cloak in five ragged strips.
      box(m, S, { w: 0.5, d: 0.32, wt: 0.3, dt: 0.26, y0: 0.36, y1: 0.55, z: -0.01 }, sides(R.hoodS, R.hoodT, R.cloakS));
      hem.forEach((y0, i) => box(m, S, { w: 0.09, d: 0.03, y0, y1: 0.42, x: -0.18 + i * 0.09, z: -0.15 },
        { back: [R.cloak[0] + i * 6, R.cloak[1], 6, R.cloak[3]], front: R.cloakS, left: R.cloakS, right: R.cloakS }));
    } },
    { name: 'head', parent: 'torso', at: [0, 0.52, 0], build: (m) => {
      box(m, S, { w: 0.25, d: 0.28, wt: 0.21, dt: 0.25, y0: 0.02, y1: 0.33, z: -0.01 },
        { front: R.hoodF, back: R.hoodB, left: R.hoodS, right: [...R.hoodS, true], top: R.hoodT, bottom: R.hoodT });
      box(m, S, { w: 0.12, d: 0.12, wt: 0.02, dt: 0.04, y0: 0.32, y1: 0.39, z: -0.07 }, sides(R.hoodT, R.hoodT));
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.27, 0.46, 0], build: (m) => {
        box(m, S, { w: 0.19, d: 0.2, wt: 0.14, dt: 0.16, y0: -0.05, y1: 0.09, x: x * 0.015 }, sides(R.pauldron, R.plate, R.plate));
        box(m, S, { w: 0.17, d: 0.18, wt: 0.17, dt: 0.18, y0: -0.13, y1: -0.04, x: x * 0.015 }, sides(R.pauldron, R.plate, R.plate));
        box(m, S, { w: 0.11, d: 0.12, wt: 0.12, dt: 0.13, y0: -0.3, y1: 0.0 }, sides(R.sleeve, R.mail));
      } },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.29, 0], build: (m) => box(m, S, { w: 0.1, d: 0.11, wt: 0.125, dt: 0.13, y0: -0.31, y1: 0.02 }, sides(R.gaunt, R.plate, R.leather)) },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.1, -0.06, 0], build: (m) => box(m, S, { w: 0.14, d: 0.15, wt: 0.16, dt: 0.17, y0: -0.44, y1: 0.03 }, sides(R.thigh, R.leather)) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.44, 0], build: (m) => box(m, S, { w: 0.125, d: 0.14, wt: 0.14, dt: 0.155, y0: -0.42, y1: 0.03 }, sides(R.greave, R.plate, R.boot)) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.42, 0], build: (m) => box(m, S, { w: 0.13, d: 0.27, wt: 0.12, dt: 0.2, y0: -0.04, y1: 0.06, z: 0.05 }, sides(R.boot, R.boot)) },
    ]),
  ];
  return rig(plan, tex, 1.05);
}

// --- F. Rounded cartoon ------------------------------------------------------

function toon() {
  const S = 128, tex = new Texture(S), paint = painter(tex);
  const R = {
    head: [0, 0, 64, 32], dome: [64, 0, 64, 16], htop: [64, 16, 32, 32], chin: [96, 16, 32, 16],
    tor: [0, 32, 64, 32], pel: [0, 64, 64, 16], sleeve: [96, 32, 32, 16], fore: [64, 48, 32, 16],
    skin: [96, 48, 16, 16], pants: [112, 48, 16, 16], shirt: [96, 64, 16, 16], shoe: [112, 64, 16, 16],
    shin: [0, 80, 32, 32], hair: [32, 80, 16, 16], shoeF: [48, 80, 16, 16],
  };
  const C = { skin: [246, 194, 150], hair: [58, 42, 36], shirt: [242, 138, 40], trim: [255, 228, 120],
    pants: [70, 84, 164], shoe: [238, 236, 226], red: [214, 54, 48], ink: [28, 22, 24] };
  // Flat colour with one cel band: a darker strip at the bottom of each part.
  const cel = (c, y, h) => (y >= h - Math.max(2, h >> 3) ? mul(c, 0.82) : c);
  paint(R.head, (x, y) => {
    let c = C.skin;
    const f = Math.abs(x - 32);
    if (y <= 7 || (y <= 9 && ((x >> 2) & 1)) || (f > 15 && y <= 22) || (f > 11 && y <= 13)) return C.hair;
    for (const ex of [26, 37]) {
      if (x >= ex && x <= ex + 1 && y >= 13 && y <= 17) return (y === 14 && x === ex) ? [255, 255, 255] : C.ink;
    }
    if (y === 11 && ((x >= 25 && x <= 28) || (x >= 36 && x <= 39))) return C.ink;
    if (y === 19 && (x === 31 || x === 32)) c = mul(c, 0.88);
    if ((y === 22 && (x === 28 || x === 35)) || (y === 23 && x >= 29 && x <= 34)) return [150, 52, 52];
    if (y >= 20 && y <= 21 && (f === 9 || f === 10)) c = mixc(c, [250, 150, 140], 0.5);
    return c;
  });
  paint(R.dome, () => C.hair);
  paint(R.htop, () => C.hair);
  paint(R.hair, () => C.hair);
  paint(R.chin, () => mul(C.skin, 0.9));
  paint(R.tor, (x, y, w, h) => {
    const f = Math.abs(x - 32);
    let c = C.shirt;
    if (y >= 26) c = C.trim;
    if (y >= 9 && y <= 13) c = [250, 250, 244];                 // chest stripe
    if (f <= 1 && y < 9) c = C.trim;                            // zip pull
    if (f >= 9 && f <= 13 && y >= 16 && y <= 24) c = mul(C.shirt, 0.85); // pouch pocket
    return cel(c, y, h);
  });
  paint(R.pel, (x, y, w, h) => cel(C.pants, y, h));
  paint(R.sleeve, (x, y, w, h) => cel(y >= 6 && y <= 8 ? [250, 250, 244] : C.shirt, y, h));
  paint(R.fore, (x, y, w, h) => (y >= 12 ? C.trim : cel(C.shirt, y, h)));
  paint(R.skin, () => C.skin);
  paint(R.pants, () => C.pants);
  paint(R.shirt, () => C.shirt);
  paint(R.shoe, (x, y) => (y >= 13 ? mul(C.shoe, 0.8) : y <= 3 ? C.red : C.shoe));
  paint(R.shoeF, (x, y) => (y >= 13 ? mul(C.shoe, 0.8) : C.shoe));
  paint(R.shin, (x, y, w, h) => (y >= 24 ? mul(C.pants, y === 24 ? 1.2 : 1.05) : cel(C.pants, y, 24)));

  const plan = [
    { name: 'hips', parent: null, at: [0, 0.84, 0], build: (m) => prism(m, S, { rx: 0.15, rz: 0.1, rxt: 0.14, y0: -0.12, y1: 0.04 }, { wrap: R.pel, top: R.pants, bottom: R.pants }) },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => {
      prism(m, S, { rx: 0.14, rz: 0.1, rxt: 0.19, rzt: 0.12, y0: 0, y1: 0.46 }, { wrap: R.tor, top: R.shirt, bottom: R.shirt });
      prism(m, S, { rx: 0.11, rz: 0.09, rxt: 0.12, y0: 0.44, y1: 0.5 }, { wrap: R.sleeve, top: R.shirt });
      box(m, S, { w: 0.24, d: 0.07, wt: 0.2, y0: 0.3, y1: 0.47, z: -0.12 }, sides(R.shirt, R.shirt));
    } },
    { name: 'head', parent: 'torso', at: [0, 0.46, 0], build: (m) => {
      prism(m, S, { n: 6, rx: 0.05, y0: -0.02, y1: 0.06 }, { wrap: R.skin });
      prism(m, S, { rx: 0.09, rz: 0.09, rxt: 0.14, y0: 0.0, y1: 0.06 }, { wrap: R.chin, bottom: R.chin });
      prism(m, S, { rx: 0.14, y0: 0.06, y1: 0.27 }, { wrap: R.head });
      prism(m, S, { rx: 0.14, rxt: 0.08, y0: 0.27, y1: 0.34 }, { wrap: R.dome, top: R.htop });
      for (const [sx, h] of [[-0.06, 0.4], [0, 0.43], [0.06, 0.39]]) prism(m, S, { n: 4, rx: 0.045, rxt: 0, y0: 0.3, y1: h, x: sx, z: -0.03 }, { wrap: R.hair });
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.225, 0.4, 0], build: (m) => prism(m, S, { n: 6, rx: 0.055, rxt: 0.068, y0: -0.27, y1: 0.05 }, { wrap: R.sleeve, top: R.shirt, bottom: R.shirt }) },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.27, 0], build: (m) => {
        prism(m, S, { n: 6, rx: 0.048, rxt: 0.055, y0: -0.22, y1: 0.02 }, { wrap: R.fore });
        prism(m, S, { n: 6, rx: 0.05, rxt: 0.045, y0: -0.32, y1: -0.21 }, { wrap: R.skin, bottom: R.skin });
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.08, -0.06, 0], build: (m) => prism(m, S, { n: 6, rx: 0.065, rxt: 0.075, y0: -0.38, y1: 0.03 }, { wrap: R.pants }) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.38, 0], build: (m) => prism(m, S, { n: 6, rx: 0.06, rxt: 0.065, y0: -0.36, y1: 0.02 }, { wrap: R.shin }) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.36, 0], build: (m) => box(m, S, { w: 0.13, d: 0.27, wt: 0.11, dt: 0.19, y0: -0.04, y1: 0.08, z: 0.05 },
        { front: R.shoeF, back: R.shoe, left: R.shoe, right: [...R.shoe, true], top: R.shoeF, bottom: R.shoe }) },
    ]),
  ];
  return rig(plan, tex, 0.95);
}

// --- The sampler -------------------------------------------------------------

export const STYLES = [
  { id: 'A', name: 'Current', note: 'What’s in the game now: lean low-poly, tapered boxes, softly painted cloth.',
    make: () => new Character(PLAYER_LOOK), alt: () => new Character({ ...LOOKS[2], seed: 3 }), headY: 1.6 },
  { id: 'B', name: 'Chunky blocks', note: 'Big square heads, straight boxes, coarse 2× pixels, bright flat colours.', make: chunky, headY: 1.33 },
  { id: 'C', name: 'Tall & realistic', note: 'Grown-up proportions, more parts (nose, ears, hands, hair volume), twice the texture detail.', make: realistic, headY: 1.72 },
  { id: 'D', name: 'Chibi', note: 'Huge round heads, tiny bodies, big shiny eyes. Cute and very readable.', make: chibi, headY: 0.83 },
  { id: 'E', name: 'Grim dark-fantasy', note: 'Hooded, chainmail and rusty plate, ragged cloak, grimy muted colours.', make: grim, headY: 1.7 },
  { id: 'F', name: 'Rounded cartoon', note: 'Every limb a rounded 6–8 sided tube, clean flat colours, simple toon face.', make: toon, headY: 1.52 },
];

const scene = buildScene();
const tris = (ch) => ch.parts.reduce((n, p) => n + (p.mesh ? p.mesh.indices.length / 3 : 0), 0);

function setup(canvas) {
  const r = new Renderer(canvas);
  r.fog.near = 3; r.fog.far = 20;
  return r;
}
function figure(r, ch, x, z, heading, pose) {
  r.drawMesh(blobShadow(), translationXZ(x, z));
  ch.pose({ weapon: 'none', time: 1.3, ...pose });
  ch.draw(r, x, z, heading);
}

// Full-body panel: one facing you, one walking away.
export function lineup(canvas, style) {
  const r = setup(canvas);
  const a = style.make(), b = style.alt ? style.alt() : style.make();
  const Z = 12.6, eye = [0, 1.0, Z + 2.75];
  r.setCamera(lookAt(eye, [0, 0.9, Z]), perspective((50 * Math.PI) / 180, canvas.width / canvas.height, r.near, 100));
  r.clear();
  for (const o of scene.objects) r.drawMesh(o, IDENT);
  figure(r, a, -0.6, Z, 0.45, { headYaw: -0.25 });
  figure(r, b, 0.65, Z - 0.2, Math.PI - 0.75, { walk: 1, phase: 1.2, time: 0.4 });
  r.present();
  return tris(a);
}

// Close-up of the head.
export function closeup(canvas, style) {
  const r = setup(canvas);
  const a = style.make();
  const Z = 12.6, y = style.headY;
  r.setCamera(lookAt([0.18, y + 0.05, Z + 0.95], [0, y, Z]), perspective((40 * Math.PI) / 180, canvas.width / canvas.height, r.near, 100));
  r.clear();
  for (const o of scene.objects) r.drawMesh(o, IDENT);
  figure(r, a, 0, Z, 0.35, { headYaw: -0.15 });
  r.present();
}

const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
