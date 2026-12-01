// A short hunting bow and its arrows, built and painted entirely from code.
//
// The bow is modelled with the middle of the grip at the origin (where the
// left hand closes round it), the limbs running up and down Y, and the
// string on the -Z side (towards the archer):
//
//        tip  .
//            /|
//      limb |  |  string
//           |  |
//       grip ##|
//           |  |
//            \ |
//        tip  '
//
// The string is not part of the bow mesh: it is drawn each frame as a thin
// ribbon from tip to nock to tip (see ribbon()), so it can follow the
// drawing hand back.
//
// Arrows are modelled along +Z, with the nock at the origin and the head at
// the far end, so pointing one is just "put its origin here, its +Z there".

import { Mesh } from './mesh.js';
import { Texture, hash } from './texture.js';

const T = 32;
const REG = {
  wood: [0, 0, 16, 32],      // bow limbs: u across the limb, v along it
  leather: [16, 0, 8, 16],   // grip wrap
  horn: [24, 0, 8, 8],       // tips
  shaft: [16, 16, 8, 16],    // arrow shaft
  steel: [24, 8, 8, 8],      // arrowhead
  feather: [24, 16, 8, 8],   // fletching
  string: [24, 24, 8, 8],
};

function bowTexture() {
  const tex = new Texture(T);
  const paint = ([rx, ry, rw, rh], fn) => {
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) tex.set(rx + x, ry + y, ...fn(x, y, rw, rh));
  };
  // Yew-ish wood: a pale sapwood back and darker heartwood, with grain
  // streaks running along the limb.
  paint(REG.wood, (x, y) => {
    const grain = Math.sin(x * 1.7 + hash(x, y >> 3, 3) * 2.5) * 0.08;
    const n = (hash(x, y, 4) - 0.5) * 0.1;
    const k = 0.9 + grain + n;
    return x < 5 ? [196 * k, 160 * k, 104 * k] : [150 * k, 92 * k, 52 * k];
  });
  paint(REG.leather, (x, y) => {
    const n = (hash(x, y, 7) - 0.5) * 12;
    const k = (y % 3) === 0 ? 0.6 : 1;
    return [70 * k + n, 46 * k + n, 30 * k + n];
  });
  paint(REG.horn, (x, y) => {
    const n = (hash(x, y, 8) - 0.5) * 14;
    return [222 + n, 210 + n, 176 + n];
  });
  paint(REG.shaft, (x, y) => {
    const n = (hash(x, y, 11) - 0.5) * 10;
    const k = 0.92 + Math.sin(y * 0.9 + x) * 0.05;
    return [176 * k + n, 140 * k + n, 92 * k + n];
  });
  paint(REG.steel, (x, y) => {
    const n = (hash(x, y, 12) - 0.5) * 16;
    const c = x < 4 ? 170 : 120;
    return [c + n, c + 4 + n, c + 12 + n];
  });
  // Fletching: grey goose feathers with a dark barred tip.
  paint(REG.feather, (x, y) => {
    const n = (hash(x, y, 13) - 0.5) * 18;
    const c = y < 2 ? 70 : (x + y) % 3 === 0 ? 150 : 196;
    return [c + n, c + n, c * 0.96 + n];
  });
  paint(REG.string, (x, y) => {
    const n = (hash(x, y, 14) - 0.5) * 10;
    return [218 + n, 208 + n, 182 + n];
  });
  return tex;
}

let texture = null;
const tex = () => texture || (texture = bowTexture());
const uv = ([rx, ry, rw, rh], s, t) => [(rx + 0.25 + s * (rw - 0.5)) / T, (ry + 0.25 + t * (rh - 0.5)) / T];

// Join two rings (same count, counter-clockwise seen from the `up` end)
// with quads, mapping `region` round the ring (u) and along it (v0..v1).
function loft(m, lower, upper, region, v0 = 1, v1 = 0) {
  const n = lower.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = m.addVertex(...lower[i], ...uv(region, i / n, v0));
    const b = m.addVertex(...lower[j], ...uv(region, (i + 1) / n, v0));
    const c = m.addVertex(...upper[j], ...uv(region, (i + 1) / n, v1));
    const d = m.addVertex(...upper[i], ...uv(region, i / n, v1));
    m.addQuad(a, b, c, d);
  }
}

function cap(m, ring, apex, region, flip) {
  const n = ring.length;
  const c = m.addVertex(...apex, ...uv(region, 0.5, 0.5));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = m.addVertex(...ring[i], ...uv(region, i / n, 1));
    const b = m.addVertex(...ring[j], ...uv(region, (i + 1) / n, 1));
    if (flip) m.addTri(b, a, c); else m.addTri(a, b, c);
  }
}

// --- Bow ---------------------------------------------------------------------

export const BOW_HALF = 0.62;   // grip to tip, metres
const BRACE = 0.15;             // how far the tips sit back towards the string

// Where along the limb (s = -1 bottom tip .. 1 top tip) the bow's centre
// line is. The limbs curve back towards the string, more near the tips.
const limbZ = (s) => -BRACE * Math.abs(s) ** 1.8;

// A limb ring at s: a flat rectangle, wider than it is thick, tapering to
// the tips. Corners counter-clockwise seen from +Y.
function limbRing(s) {
  const a = Math.abs(s);
  const hw = 0.02 - 0.011 * a, ht = 0.014 - 0.007 * a;
  const y = s * BOW_HALF, z = limbZ(s);
  return [[-hw, y, z - ht], [-hw, y, z + ht], [hw, y, z + ht], [hw, y, z - ht]];
}

let bowCached = null;
export function bowMesh() {
  if (bowCached) return bowCached;
  const m = new Mesh(tex());
  const S = [-1, -0.75, -0.5, -0.28, -0.1, 0.1, 0.28, 0.5, 0.75, 1];
  for (let i = 0; i < S.length - 1; i++) {
    const grip = S[i] === -0.1;
    loft(m, limbRing(S[i]), limbRing(S[i + 1]), grip ? REG.leather : REG.wood,
      grip ? 1 : (S[i] + 1) / 2, grip ? 0 : (S[i + 1] + 1) / 2);
  }
  // Horn nocks on the tips.
  const tipCap = (s) => {
    const r = limbRing(s), y = s * BOW_HALF, z = limbZ(s);
    const end = [0, y + Math.sign(s) * 0.03, z - 0.01];
    cap(m, r, end, REG.horn, s < 0);
  };
  tipCap(1);
  tipCap(-1);
  bowCached = m.computeBounds();
  return m;
}

// The two string ends in the bow's own space.
export const BOW_TIPS = [[0, BOW_HALF, limbZ(1)], [0, -BOW_HALF, limbZ(-1)]];

// --- Arrow -------------------------------------------------------------------

export const ARROW_LEN = 0.78;

let arrowCached = null;
export function arrowMesh() {
  if (arrowCached) return arrowCached;
  const m = new Mesh(tex());
  const L = ARROW_LEN, H = L - 0.07, r = 0.0065;
  // Rings round the Z axis, counter-clockwise seen from +Z (the head end).
  const ring = (rad, z) => [[rad, 0, z], [0, rad, z], [-rad, 0, z], [0, -rad, z]];
  // Rings are in the XY plane here, so swap the loft's idea of "along".
  loft(m, ring(r, 0.01), ring(r, H), REG.shaft);
  cap(m, ring(r, 0.01), [0, 0, 0], REG.shaft, true);
  // Head: a flat-ish diamond blade.
  const head = [[0.017, 0, H], [0, 0.006, H], [-0.017, 0, H], [0, -0.006, H]];
  cap(m, head, [0, 0, L], REG.steel, false);
  cap(m, head, [0, 0, H - 0.012], REG.steel, true);
  // Fletching: three... well, two crossed vanes, drawn from both sides.
  const vane = (ax, ay) => {
    const p = [[0, 0, 0.03], [0, 0, 0.17], [ax * 0.028, ay * 0.028, 0.13], [ax * 0.03, ay * 0.03, 0.04]];
    const uvs = [[0, 1], [1, 1], [1, 0], [0, 0]];
    const idx = p.map((q, i) => m.addVertex(...q, ...uv(REG.feather, ...uvs[i])));
    m.addQuad(idx[0], idx[1], idx[2], idx[3]);
    m.addQuad(idx[3], idx[2], idx[1], idx[0]);
  };
  vane(1, 0); vane(-1, 0); vane(0, 1); vane(0, -1);
  arrowCached = m.computeBounds();
  return m;
}

// A model matrix that puts an arrow's nock at `pos` with its head pointing
// along `dir` (any length).
export function arrowMatrix(pos, dir) {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const z = [dir[0] / len, dir[1] / len, dir[2] / len];
  // Any up that isn't parallel to the shaft will do.
  const up = Math.abs(z[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  let x = cross(up, z);
  const xl = Math.hypot(...x);
  x = [x[0] / xl, x[1] / xl, x[2] / xl];
  const y = cross(z, x);
  const m = new Float32Array(16);
  m[0] = x[0]; m[1] = x[1]; m[2] = x[2];
  m[4] = y[0]; m[5] = y[1]; m[6] = y[2];
  m[8] = z[0]; m[9] = z[1]; m[10] = z[2];
  m[12] = pos[0]; m[13] = pos[1]; m[14] = pos[2]; m[15] = 1;
  return m;
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// A thin flat strip through world-space `points`, turned to face `eye` and
// drawn from both sides: the bowstring. Rebuilt each frame (it's a handful
// of vertices).
export function ribbon(points, eye, halfWidth = 0.0025) {
  const m = new Mesh(tex());
  const [s0, t0] = uv(REG.string, 0.5, 0.5);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const mid = [(a[0] + b[0]) / 2 - eye[0], (a[1] + b[1]) / 2 - eye[1], (a[2] + b[2]) / 2 - eye[2]];
    let s = cross(d, mid);
    const sl = Math.hypot(...s) || 1;
    // Never thinner than about a pixel at this distance, so it doesn't
    // vanish; that's what a real PS1 string would have looked like.
    const w = Math.max(halfWidth, Math.hypot(...mid) * 0.0035);
    s = [s[0] / sl * w, s[1] / sl * w, s[2] / sl * w];
    const v = [
      m.addVertex(a[0] - s[0], a[1] - s[1], a[2] - s[2], s0, t0),
      m.addVertex(a[0] + s[0], a[1] + s[1], a[2] + s[2], s0, t0),
      m.addVertex(b[0] + s[0], b[1] + s[1], b[2] + s[2], s0, t0),
      m.addVertex(b[0] - s[0], b[1] - s[1], b[2] - s[2], s0, t0),
    ];
    m.addQuad(v[0], v[1], v[2], v[3]);
    m.addQuad(v[3], v[2], v[1], v[0]);
  }
  return m;
}

// Draw the string of a bow held by `character` (and the arrow on it, if
// `control.loaded`), turned to face `eye`. The string runs tip to nock to
// tip: while aiming the nock is in the right hand, so the string follows it
// back as the bow is drawn; otherwise it rests straight between the tips.
// Returns the nock's world position (where an arrow is loosed from).
export function drawBowString(renderer, character, control, eye) {
  const bow = character.joint.held.world;
  const top = transformPoint(bow, BOW_TIPS[0]), bottom = transformPoint(bow, BOW_TIPS[1]);
  const rest = transformPoint(bow, [0, 0, BOW_TIPS[0][2]]);
  const grip = transformPoint(bow, [0, 0.04, 0.01]);
  let nock = rest;
  if (control.loaded) {
    const hand = character.handR();
    const t = Math.min(1, control.aimAmt * 1.3);
    nock = rest.map((v, i) => v + (hand[i] - v) * t);
  }
  renderer.drawMesh(ribbon([top, nock, bottom], eye), IDENTITY);
  if (control.loaded) {
    const dir = [grip[0] - nock[0], grip[1] - nock[1], grip[2] - nock[2]];
    renderer.drawMesh(arrowMesh(), arrowMatrix(nock, dir));
  }
  return nock;
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const transformPoint = (m, [x, y, z]) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];
