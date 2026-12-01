// The flame glove: a scorched leather gauntlet with a brass knuckle plate
// and an ember stone set in the back of the hand. Built and painted
// entirely from code.
//
// Unlike the sword and bow it isn't gripped; it's worn. It's modelled in
// the hand's own space (the forearm's, with the origin at the middle of the
// hand, where held things sit), so it is held with no extra rotation and
// simply follows the forearm:
//
//        +---+   cuff (flared, over the end of the sleeve)
//        |   |
//        +===+   brass band
//        | * |   hand, ember stone on the back (+Z)
//        |   |
//        '---'   fingertips (-Y); the flame comes out just past them
//
// +Z is the back of the hand (it faces up when the arm is held out), -Z the
// palm, +X the thumb side for a right hand.

import { Mesh } from './mesh.js';
import { Texture, hash } from './texture.js';

const T = 32;
const REG = {
  leather: [0, 0, 16, 16],
  cuff: [16, 0, 16, 16],
  brass: [0, 16, 8, 8],
  soot: [8, 16, 8, 8],
  ember: [16, 16, 8, 8],
  dark: [24, 16, 8, 8],
};

function gloveTexture() {
  const tex = new Texture(T);
  const paint = ([rx, ry, rw, rh], fn) => {
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) tex.set(rx + x, ry + y, ...fn(x, y, rw, rh));
  };
  // Oxblood leather with creases and scuffs.
  paint(REG.leather, (x, y) => {
    const n = (hash(x, y, 21) - 0.5) * 16;
    const crease = (y === 5 || y === 10) && hash(x, y, 22) > 0.3 ? 0.7 : 1;
    return [112 * crease + n, 44 * crease + n * 0.6, 34 * crease + n * 0.5];
  });
  // Cuff: darker leather, a stitched seam near the top, scorched near the
  // hand end.
  paint(REG.cuff, (x, y) => {
    const n = (hash(x, y, 23) - 0.5) * 14;
    const stitch = y === 3 && x % 3 === 0;
    const scorch = Math.max(0, (y - 9) / 7) * (0.5 + hash(x, y, 24) * 0.5);
    if (stitch) return [190, 160, 110];
    const k = 1 - scorch * 0.6;
    return [80 * k + n, 34 * k + n * 0.5, 28 * k + n * 0.5];
  });
  paint(REG.brass, (x, y) => {
    const n = (hash(x, y, 25) - 0.5) * 20;
    const c = y < 3 ? 1.1 : 0.85;
    return [196 * c + n, 150 * c + n, 64 * c + n];
  });
  // Fingertips, blackened by the fire.
  paint(REG.soot, (x, y) => {
    const n = hash(x, y, 26) * 30;
    return [40 + n, 26 + n * 0.6, 22 + n * 0.5];
  });
  // The ember stone: hot yellow core fading to deep red at the rim.
  paint(REG.ember, (x, y) => {
    const d = Math.hypot(x - 3.5, y - 3.5) / 4;
    const n = (hash(x, y, 27) - 0.5) * 30;
    return [255, 210 - d * 170 + n, 90 - d * 90 + n * 0.5];
  });
  paint(REG.dark, (x, y) => {
    const n = (hash(x, y, 28) - 0.5) * 10;
    return [50 + n, 24 + n, 20 + n];
  });
  return tex;
}

let texture = null;
const tex = () => texture || (texture = gloveTexture());
const uv = ([rx, ry, rw, rh], s, t) => [(rx + 0.25 + s * (rw - 0.5)) / T, (ry + 0.25 + t * (rh - 0.5)) / T];

// A tapered box from y0 (size w x d) to y1 (size wt x dt), centred on
// (x, z). `faces` maps side / top / bottom to texture regions.
function box(m, { x = 0, z = 0, w, d, wt = w, dt = d, y0, y1 }, faces) {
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
  for (const [name, q] of Object.entries(quads)) {
    const region = faces[name] ?? faces.side;
    if (!region) continue;
    const idx = q.map((c, i) => m.addVertex(...P(...c), ...uv(region, st[i][0], st[i][1])));
    m.addQuad(idx[0], idx[1], idx[2], idx[3]);
  }
}

// Where the flame comes out, in the glove's space: just past the fingertips.
export const GLOVE_TIP = [0, -0.1, -0.005];

let cached = null;
export function gloveMesh() {
  if (cached) return cached;
  const m = new Mesh(tex());
  // Hand, tapering to the fingertips, with sooty tips.
  box(m, { z: -0.008, w: 0.094, d: 0.07, wt: 0.104, dt: 0.118, y0: -0.035, y1: 0.05 },
    { side: REG.leather, top: null, bottom: null });
  box(m, { z: -0.012, w: 0.086, d: 0.052, wt: 0.094, dt: 0.07, y0: -0.07, y1: -0.035 },
    { side: REG.soot, bottom: REG.soot, top: null });
  // Thumb, along the inner side.
  box(m, { x: 0.058, z: 0.005, w: 0.03, d: 0.034, wt: 0.034, dt: 0.04, y0: -0.035, y1: 0.03 },
    { side: REG.leather, bottom: REG.soot, top: null });
  // Brass knuckle plate on the back of the hand, and the ember stone set in it.
  box(m, { z: 0.056, w: 0.08, d: 0.012, wt: 0.086, dt: 0.012, y0: -0.03, y1: 0.03 },
    { side: REG.brass });
  const g = 0.022, gz = 0.062, gy = 0;
  const apex = m.addVertex(0, gy, gz + 0.022, ...uv(REG.ember, 0.5, 0.5));
  const ring = [[-g, gy - g], [g, gy - g], [g, gy + g], [-g, gy + g]]
    .map(([x, y], i) => m.addVertex(x, y, gz, ...uv(REG.ember, i === 1 || i === 2 ? 1 : 0, i < 2 ? 1 : 0)));
  for (let i = 0; i < 4; i++) m.addTri(ring[i], ring[(i + 1) % 4], apex);
  // Brass band at the wrist, then the flared cuff over the sleeve.
  box(m, { z: -0.008, w: 0.108, d: 0.122, y0: 0.045, y1: 0.065 }, { side: REG.brass, top: null, bottom: REG.dark });
  box(m, { z: -0.008, w: 0.11, d: 0.124, wt: 0.14, dt: 0.15, y0: 0.065, y1: 0.17 },
    { side: REG.cuff, top: REG.dark, bottom: null });
  m.computeBounds();
  return (cached = m);
}
