// A one-handed arming sword, built and painted entirely from code.
//
// The sword is modelled in its own space with the middle of the grip at the
// origin (where the hand closes round it) and the blade running up +Y:
//
//        ^   tip
//       / \
//      |   |  blade: diamond cross-section with a raised ridge down the
//      |   |         middle, so the light catches one half of each face
//      |   |
//   ===+===+===  crossguard
//       |#|      grip (leather wrap)
//       (o)      pommel
//
// Everything shares one small 32x32 texture with four regions: steel,
// brass (guard and pommel), leather (grip) and a darker steel for edges.

import { Mesh } from './mesh.js';
import { Texture, hash } from './texture.js';

const T = 32;
const REG = {
  steel: [0, 0, 16, 32],
  brass: [16, 0, 16, 8],
  leather: [16, 8, 8, 24],
  dark: [24, 8, 8, 8],
};

function swordTexture() {
  const tex = new Texture(T);
  const paint = ([rx, ry, rw, rh], fn) => {
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) tex.set(rx + x, ry + y, ...fn(x, y, rw, rh));
  };
  // Blade steel: u runs from the cutting edge (x = 0) to the ridge (x = 15).
  // The bevel near the edge is brighter, with a dark fuller groove near the
  // ridge and a little speckle so it isn't a flat colour.
  paint(REG.steel, (x, y) => {
    const n = (hash(x, y, 5) - 0.5) * 14;
    let c = 150 + x * 3;
    if (x <= 2) c = 205 - x * 12;     // honed edge
    if (x >= 10 && x <= 12) c = 110;  // fuller
    if (x === 13) c = 190;            // fuller lip catching light
    return [c + n, c + 6 + n, c + 16 + n];
  });
  paint(REG.brass, (x, y, w, h) => {
    const n = (hash(x, y, 9) - 0.5) * 18;
    const k = y === 0 || y === h - 1 ? 0.7 : y === 2 ? 1.2 : 1;
    return [176 * k + n, 138 * k + n, 62 * k + n * 0.5];
  });
  // Grip: dark leather with diagonal cord wraps.
  paint(REG.leather, (x, y) => {
    const n = (hash(x, y, 13) - 0.5) * 10;
    const band = (x + y) % 5;
    const k = band === 0 ? 0.55 : band === 1 ? 1.15 : 1;
    return [86 * k + n, 54 * k + n, 34 * k + n];
  });
  paint(REG.dark, (x, y) => {
    const n = (hash(x, y, 17) - 0.5) * 10;
    return [92 + n, 96 + n, 104 + n];
  });
  return tex;
}

const uv = ([rx, ry, rw, rh], s, t) => [(rx + 0.25 + s * (rw - 0.5)) / T, (ry + 0.25 + t * (rh - 0.5)) / T];

// Join two rings of points (same count, counter-clockwise seen from +Y)
// with quads, mapping `region` across the ring (u) and along it (v).
function loft(m, lower, upper, region, uAcross = null) {
  const n = lower.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const s0 = uAcross ? uAcross[i][0] : i / n, s1 = uAcross ? uAcross[i][1] : (i + 1) / n;
    const a = m.addVertex(...lower[i], ...uv(region, s0, 1));
    const b = m.addVertex(...lower[j], ...uv(region, s1, 1));
    const c = m.addVertex(...upper[j], ...uv(region, s1, 0));
    const d = m.addVertex(...upper[i], ...uv(region, s0, 0));
    m.addQuad(a, b, c, d);
  }
}

// Close a ring with a fan to a single point (a tip or a cap centre).
function fan(m, ring, apex, region, up) {
  const n = ring.length;
  const c = m.addVertex(...apex, ...uv(region, 0.5, 0.5));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = m.addVertex(...ring[i], ...uv(region, i / n, 1));
    const b = m.addVertex(...ring[j], ...uv(region, (i + 1) / n, 1));
    if (up) m.addTri(a, b, c);
    else m.addTri(b, a, c);
  }
}

// An axis-aligned box ring (4 corners, CCW from above) at height y.
const rect = (hx, hz, y) => [[-hx, y, -hz], [-hx, y, hz], [hx, y, hz], [hx, y, -hz]];
// Blade cross-section: edges at ±x, ridge at ±z.
const diamond = (hw, ht, y) => [[-hw, y, 0], [0, y, ht], [hw, y, 0], [0, y, -ht]];

let cached = null;

// The sword mesh (shared; it's the same sword whoever holds it). `len`
// stretches the blade alone: 1 is the arming sword, less a shortsword,
// more a longsword.
const byLen = new Map();
export function swordMesh(len = 1) {
  if (len !== 1) {
    let m = byLen.get(len);
    if (!m) {
      m = new Mesh(swordMesh().texture);
      const base = swordMesh();
      m.positions = base.positions.slice();
      m.uvs = base.uvs.slice();
      m.indices = base.indices.slice();
      for (let i = 1; i < m.positions.length; i += 3) if (m.positions[i] > 0.115) m.positions[i] = 0.115 + (m.positions[i] - 0.115) * len;
      m.computeBounds();
      byLen.set(len, m);
    }
    return m;
  }
  if (cached) return cached;
  const m = new Mesh(swordTexture());

  // Blade: 0.78 m from the guard to the tip, gently tapering, with a
  // diamond section. Each face goes edge (u = 0) to ridge (u = 1).
  const B0 = 0.115, B1 = 0.8, TIP = 0.9;
  const edgeToRidge = [[0, 1], [1, 0], [0, 1], [1, 0]];
  loft(m, diamond(0.03, 0.008, B0), diamond(0.026, 0.007, 0.45), REG.steel, edgeToRidge);
  loft(m, diamond(0.026, 0.007, 0.45), diamond(0.02, 0.006, B1), REG.steel, edgeToRidge);
  fan(m, diamond(0.02, 0.006, B1), [0, TIP, 0], REG.steel, true);
  fan(m, diamond(0.03, 0.008, B0), [0, B0 - 0.005, 0], REG.dark, false);

  // Crossguard: a flat bar across the blade, flared slightly at the ends.
  const G0 = 0.085, G1 = 0.115;
  loft(m, rect(0.11, 0.018, G0), rect(0.12, 0.02, G1), REG.brass);
  fan(m, rect(0.12, 0.02, G1), [0, G1, 0], REG.brass, true);
  fan(m, rect(0.11, 0.018, G0), [0, G0, 0], REG.brass, false);

  // Grip: an octagonal-ish (4-sided, rotated) leather handle.
  const grip = (r, y) => [[0, y, -r], [-r, y, 0], [0, y, r], [r, y, 0]];
  loft(m, grip(0.02, -0.075), grip(0.018, G0), REG.leather);

  // Pommel: a squat brass knob.
  const P0 = -0.115, P1 = -0.075;
  loft(m, rect(0.022, 0.022, P0 + 0.012), rect(0.026, 0.026, P1 - 0.01), REG.brass);
  fan(m, rect(0.026, 0.026, P1 - 0.01), [0, P1, 0], REG.brass, true);
  fan(m, rect(0.022, 0.022, P0 + 0.012), [0, P0, 0], REG.brass, false);

  cached = m.computeBounds();
  return m;
}
