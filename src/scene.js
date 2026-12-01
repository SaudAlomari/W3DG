// Step 2 test scene: a small walled courtyard of old stone, lost in fog.
// Everything here is built from code. The layout is deliberately neutral
// (no genre yet): a hut you can walk into, a ring of pillars, an arch,
// a well, some crates and a broken wall, all inside a perimeter wall.
//
// Each object is its own mesh in world coordinates so the renderer can skip
// whole objects that are behind the camera or deep in the fog. Colliders are
// 2D footprints on the ground (boxes and circles) that the player can't enter.

import { Mesh, box, cylinder, ring, panel, quadGrid, cube } from './mesh.js';
import {
  brickTexture, groundTexture, woodTexture, crateTexture, roofTexture, plasterTexture,
} from './texture.js';

export function buildScene() {
  const tex = {
    brick: brickTexture(64),
    stone: brickTexture(64, 5),
    ground: groundTexture(64),
    wood: woodTexture(64),
    crate: crateTexture(64),
    roof: roofTexture(64),
    plaster: plasterTexture(64),
  };

  const objects = [];
  const colliders = [];
  const solid = (texture, build) => {
    const m = new Mesh(texture);
    build(m);
    objects.push(m.computeBounds());
    return m;
  };
  // `h` is how tall the thing is. Bodies ignore it (everything blocks
  // walking), but the third-person camera can pass over low objects.
  const ceilings = [];
  const blockBox = (x0, z0, x1, z1, h = 99) => colliders.push({ type: 'box', x0, z0, x1, z1, h });
  const blockCircle = (x, z, r, h = 99) => colliders.push({ type: 'circle', x, z, r, h });

  // --- Ground, in 6 m chunks so far-off pieces can be skipped -------------
  const HALF = 21, CHUNK = 6;
  for (let z = -HALF; z < HALF; z += CHUNK) {
    for (let x = -HALF; x < HALF; x += CHUNK) {
      const w = Math.min(CHUNK, HALF - x), d = Math.min(CHUNK, HALF - z);
      solid(tex.ground, (m) => panel(m, [x, 0, z + d], [1, 0, 0], [0, 0, -1], w, d, 2, 2));
    }
  }

  // --- Perimeter wall, 3 m high, in 8 m segments --------------------------
  const WALL = 20, WH = 3, SEG = 8;
  const wallOpts = (skip) => ({ tile: 1.5, texScale: 2, skip: ['bottom', 'top', ...skip] });
  for (let a = -WALL - 1; a < WALL + 1; a += SEG) {
    const b = Math.min(a + SEG, WALL + 1);
    solid(tex.brick, (m) => box(m, a, 0, -WALL - 1, b, WH, -WALL, wallOpts(['-z']))); // north
    solid(tex.brick, (m) => box(m, a, 0, WALL, b, WH, WALL + 1, wallOpts(['+z'])));   // south
  }
  for (let a = -WALL; a < WALL; a += SEG) {
    const b = Math.min(a + SEG, WALL);
    solid(tex.brick, (m) => box(m, -WALL - 1, 0, a, -WALL, WH, b, wallOpts(['-x']))); // west
    solid(tex.brick, (m) => box(m, WALL, 0, a, WALL + 1, WH, b, wallOpts(['+x'])));   // east
  }
  blockBox(-WALL - 1, -WALL - 1, WALL + 1, -WALL);
  blockBox(-WALL - 1, WALL, WALL + 1, WALL + 1);
  blockBox(-WALL - 1, -WALL, -WALL, WALL);
  blockBox(WALL, -WALL, WALL + 1, WALL);

  // --- Hut with a doorway you can walk through ----------------------------
  {
    const x0 = -13, x1 = -7, z0 = -11, z1 = -6, t = 0.3, h = 2.6;
    const doorL = -10.6, doorR = -9.4, doorH = 2.1;
    const o = { tile: 1, texScale: 2 };
    solid(tex.plaster, (m) => {
      box(m, x0, 0, z0, x1, h, z0 + t, o);           // back wall
      box(m, x0, 0, z0 + t, x0 + t, h, z1 - t, o);   // left wall
      box(m, x1 - t, 0, z0 + t, x1, h, z1 - t, o);   // right wall
      box(m, x0, 0, z1 - t, doorL, h, z1, o);        // front, left of door
      box(m, doorR, 0, z1 - t, x1, h, z1, o);        // front, right of door
      box(m, doorL, doorH, z1 - t, doorR, h, z1, { ...o, skip: [] }); // lintel
      // Gable triangles under the roof, visible from both sides.
      const ridgeY = 4, midZ = (z0 + z1) / 2;
      for (const gx of [x0, x1]) {
        const a = m.addVertex(gx, h, z0, z0 / 2, -h / 2);
        const b = m.addVertex(gx, h, z1, z1 / 2, -h / 2);
        const c = m.addVertex(gx, ridgeY, midZ, midZ / 2, -ridgeY / 2);
        m.addTri(a, b, c);
        m.addTri(a, c, b);
      }
    });
    // Door frame in wood.
    solid(tex.wood, (m) => {
      box(m, doorL - 0.12, 0, z1 - 0.02, doorL, doorH + 0.12, z1 + 0.06, { skip: ['bottom'] });
      box(m, doorR, 0, z1 - 0.02, doorR + 0.12, doorH + 0.12, z1 + 0.06, { skip: ['bottom'] });
      box(m, doorL, doorH, z1 - 0.02, doorR, doorH + 0.12, z1 + 0.06, { skip: [] });
    });
    // Pitched roof: slate on top, bare boards underneath.
    const ex0 = x0 - 0.4, ex1 = x1 + 0.4, ez0 = z0 - 0.5, ez1 = z1 + 0.5, eaveY = 2.45, ridgeY = 4.05, midZ = (z0 + z1) / 2;
    const front = [[ex0, eaveY, ez1], [ex1, eaveY, ez1], [ex1, ridgeY, midZ], [ex0, ridgeY, midZ]];
    const back = [[ex1, eaveY, ez0], [ex0, eaveY, ez0], [ex0, ridgeY, midZ], [ex1, ridgeY, midZ]];
    // Keep the camera under the roof while you're inside.
    ceilings.push({ x0: x0 + t, z0: z0 + t, x1: x1 - t, z1: z1 - t, y: eaveY });
    const nu = 7, nv = 4, ur = (ex1 - ex0) / 2, vr = 2;
    solid(tex.roof, (m) => {
      quadGrid(m, ...front, nu, nv, ur, vr);
      quadGrid(m, ...back, nu, nv, ur, vr);
    });
    solid(tex.wood, (m) => {
      // Same surfaces with reversed corner order so they face down/inward.
      quadGrid(m, front[1], front[0], front[3], front[2], nu, nv, ur, vr);
      quadGrid(m, back[1], back[0], back[3], back[2], nu, nv, ur, vr);
    });
    blockBox(x0, z0, x1, z0 + t);
    blockBox(x0, z0, x0 + t, z1);
    blockBox(x1 - t, z0, x1, z1);
    blockBox(x0, z1 - t, doorL, z1);
    blockBox(doorR, z1 - t, x1, z1);
    // A crate tucked in the corner inside.
    crate(-12.6, -10.6, 0.9);
  }

  // --- Ring of pillars around a pedestal ----------------------------------
  const RING = 7;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const px = Math.cos(a) * RING, pz = Math.sin(a) * RING;
    const broken = i === 1;
    const top = broken ? 1.5 : 3.2;
    solid(tex.stone, (m) => {
      box(m, px - 0.65, 0, pz - 0.65, px + 0.65, 0.3, pz + 0.65, { tile: 1.3 }); // base
      cylinder(m, px, pz, 0.42, 0.3, top, { sides: 8, tile: 1, texScale: 1.5 });
      if (!broken) box(m, px - 0.6, top, pz - 0.6, px + 0.6, top + 0.3, pz + 0.6, { skip: [] }); // capital
    });
    blockCircle(px, pz, 0.6, top + 0.3);
    if (broken) {
      // The missing drum lies on the ground nearby.
      const rx = px + 1.4, rz = pz + 0.9;
      solid(tex.stone, (m) => box(m, rx - 0.4, 0, rz - 0.75, rx + 0.4, 0.7, rz + 0.75, { tile: 1 }));
      blockBox(rx - 0.4, rz - 0.75, rx + 0.4, rz + 0.75, 0.7);
    }
  }
  // Pedestal in the middle; the floating cube from step 1 sits above it.
  solid(tex.stone, (m) => box(m, -0.7, 0, -0.7, 0.7, 0.9, 0.7, { tile: 1.4 }));
  blockBox(-0.7, -0.7, 0.7, 0.7, 0.9);

  // --- Stone arch to walk under -------------------------------------------
  {
    const cz = -10, ax = 11;
    solid(tex.stone, (m) => {
      box(m, ax - 1.8, 0, cz - 0.45, ax - 1.0, 3, cz + 0.45, { tile: 1 });
      box(m, ax + 1.0, 0, cz - 0.45, ax + 1.8, 3, cz + 0.45, { tile: 1 });
      box(m, ax - 2.0, 3, cz - 0.55, ax + 2.0, 3.6, cz + 0.55, { tile: 1, skip: [] });
    });
    blockBox(ax - 1.8, cz - 0.45, ax - 1.0, cz + 0.45);
    blockBox(ax + 1.0, cz - 0.45, ax + 1.8, cz + 0.45);
  }

  // --- Well with a wooden crossbeam ---------------------------------------
  {
    const wx = -9, wz = 9;
    solid(tex.stone, (m) => ring(m, wx, wz, 0.85, 1.2, 0, 0.9, { sides: 10, tile: 1, texScale: 1.5 }));
    solid(tex.wood, (m) => {
      box(m, wx - 1.4, 0, wz - 0.1, wx - 1.2, 2.2, wz + 0.1, { tile: 1, texScale: 1 });
      box(m, wx + 1.2, 0, wz - 0.1, wx + 1.4, 2.2, wz + 0.1, { tile: 1, texScale: 1 });
      box(m, wx - 1.5, 2.2, wz - 0.12, wx + 1.5, 2.4, wz + 0.12, { tile: 1, texScale: 1, skip: [] });
    });
    blockCircle(wx, wz, 1.2, 0.9);
    blockBox(wx - 1.4, wz - 0.1, wx - 1.2, wz + 0.1, 2.4);
    blockBox(wx + 1.2, wz - 0.1, wx + 1.4, wz + 0.1, 2.4);
  }

  // --- Crates -------------------------------------------------------------
  // `h` overrides the collider height (for crates with another stacked on top).
  function crate(x, z, s, y = 0, h = s) {
    solid(tex.crate, (m) => box(m, x, y, z, x + s, y + s, z + s, { tile: s, texScale: s, local: true }));
    if (y === 0) blockBox(x, z, x + s, z + s, h);
  }
  crate(11.5, 7.5, 1.0, 0, 1.9);
  crate(12.6, 7.7, 1.0, 0, 1.9);
  crate(11.9, 7.7, 0.9, 1.0);
  crate(10.4, 8.9, 0.7);

  // --- Broken low wall ----------------------------------------------------
  for (const [a, b, h] of [[4, 5.5, 1.4], [5.5, 7, 1.0], [7, 8, 0.6], [8.8, 10, 1.2]]) {
    solid(tex.stone, (m) => box(m, a, 0, 2.75, b, h, 3.25, { tile: 1 }));
    blockBox(a, 2.75, b, 3.25, h);
  }

  // --- Standing stones in the far corners ---------------------------------
  for (const [x, z, h] of [[-16, -16, 2.6], [16.5, 15.5, 2.2], [15.5, -16, 1.8], [-16, 15, 2.0]]) {
    solid(tex.stone, (m) => box(m, x - 0.35, 0, z - 0.25, x + 0.35, h, z + 0.25, { tile: 1, texScale: 1.5 }));
    blockBox(x - 0.35, z - 0.25, x + 0.35, z + 0.25, h);
  }

  // The floating cube (animated, drawn with its own model matrix).
  const floater = cube(tex.brick, 0.8).computeBounds();

  return {
    objects,
    colliders,
    ceilings,
    floater,
    spawn: { x: 0, z: 16, yaw: 0 },
  };
}
