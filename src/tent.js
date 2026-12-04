// Tents: an item you buy (traders, merchants, innkeepers) and pitch
// wherever you stand (use it from the BAG). Pitched, it's yours: E at it to
// SLEEP IN IT (from sunset, like a bed, but safe: nothing finds you while
// you sleep in a tent) or PACK IT UP, which puts it back in your bag.
//
// Each player has at most one tent up at a time. Where it stands is a
// world change (changes.js: username -> [x, z, angle]), so it stays put
// between visits and everyone in the world sees it.
//
// An A-frame of oiled canvas on two poles, its flap open at the front
// (the tent's +Z).

import { Mesh, box } from './mesh.js';
import { Texture, hash, fbm } from './texture.js';
import { multiply, translation, rotationY } from './math.js';
import { groundY } from './terrain.js';

export const TENT = { w: 1.8, l: 2.2, h: 1.35 };   // metres across, long, high

function paint(size, fn) {
  const t = new Texture(size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, g, b] = fn(x, y);
    t.set(x, y, r, g, b);
  }
  return t;
}

let meshes = null;
function tentMeshes() {
  if (meshes) return meshes;
  // Canvas: tan, weathered, with darker seams every few rows.
  const canvasTex = paint(32, (x, y) => {
    const k = 0.78 + hash(x, y, 61) * 0.12 + (fbm(x / 32, y / 32, 3, 8) - 0.5) * 0.3 - (y % 11 === 0 ? 0.18 : 0);
    return [168 * k, 146 * k, 104 * k];
  });
  const darkTex = paint(8, (x, y) => [26 + hash(x, y, 2) * 10, 20, 16]);
  const woodTex = paint(16, (x, y) => [96, 66, 40].map((v) => v * (0.75 + hash(x >> 1, y, 4) * 0.3)));
  const { w, l, h } = TENT, hw = w / 2, hl = l / 2;
  const cloth = new Mesh(canvasTex);
  // Two-sided triangles (seen from inside the tent as well).
  const tri = (m, a, b, c, uv) => {
    const ia = m.addVertex(...a, ...uv[0]), ib = m.addVertex(...b, ...uv[1]), ic = m.addVertex(...c, ...uv[2]);
    m.addTri(ia, ib, ic); m.addTri(ia, ic, ib);
  };
  const quad = (m, a, b, c, d, u, v) => {
    tri(m, a, b, c, [[0, v], [u, v], [u, 0]]);
    tri(m, a, c, d, [[0, v], [u, 0], [0, 0]]);
  };
  const slope = Math.hypot(hw, h);
  quad(cloth, [-hw, 0, hl], [-hw, 0, -hl], [0, h, -hl], [0, h, hl], l, slope);   // left side
  quad(cloth, [hw, 0, -hl], [hw, 0, hl], [0, h, hl], [0, h, -hl], l, slope);     // right side
  tri(cloth, [-hw, 0, -hl], [hw, 0, -hl], [0, h, -hl], [[0, h], [w, h], [hw, 0]]); // back
  // The front: two flaps tied back either side of the doorway.
  tri(cloth, [-hw, 0, hl], [-0.42, 0, hl], [0, h, hl], [[0, h], [0.5, h], [hw, 0]]);
  tri(cloth, [0.42, 0, hl], [hw, 0, hl], [0, h, hl], [[0.5, h], [w, h], [hw, 0]]);
  const door = new Mesh(darkTex);
  tri(door, [-0.42, 0, hl - 0.02], [0.42, 0, hl - 0.02], [0, h - 0.04, hl - 0.02], [[0, 1], [1, 1], [0.5, 0]]);
  const poles = new Mesh(woodTex);
  for (const z of [hl + 0.04, -hl - 0.04]) box(poles, -0.035, 0, z - 0.035, 0.035, h + 0.12, z + 0.035, { local: true, texScale: 0.5 });
  box(poles, -0.03, h - 0.02, -hl - 0.06, 0.03, h + 0.04, hl + 0.06, { local: true, texScale: 0.5 });
  // Pegs and guy lines' ends at the corners.
  for (const [x, z] of [[-hw - 0.25, hl + 0.2], [hw + 0.25, hl + 0.2], [-hw - 0.25, -hl - 0.2], [hw + 0.25, -hl - 0.2]]) {
    box(poles, x - 0.03, 0, z - 0.03, x + 0.03, 0.18, z + 0.03, { local: true, texScale: 0.5 });
  }
  meshes = [cloth.computeBounds(), door.computeBounds(), poles.computeBounds()];
  return meshes;
}

// Draw a tent at t = [x, z, angle].
export function drawTent(renderer, t) {
  const m = multiply(translation(t[0], groundY(t[0], t[1]) - 0.02, t[1]), rotationY(t[2]));
  for (const mesh of tentMeshes()) renderer.drawMesh(mesh, m);
}

// What you bump into: a turned box the size of the tent.
export function tentCollider(t) {
  return { type: 'obox', x: t[0], z: t[1], hx: TENT.w / 2, hz: TENT.l / 2, c: Math.cos(t[2]), s: -Math.sin(t[2]), h: groundY(t[0], t[1]) + TENT.h, r: Math.hypot(TENT.w, TENT.l) / 2 };
}

// Just outside its doorway (where you come out when you wake).
export function tentDoor(t, d = TENT.l / 2 + 0.7) {
  return { x: t[0] + Math.sin(t[2]) * d, z: t[1] + Math.cos(t[2]) * d };
}
