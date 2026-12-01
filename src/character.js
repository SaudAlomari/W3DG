// Low-poly humanoid characters built entirely from code, PS1 style.
//
// A character is a small tree of rigid body parts (a "bone hierarchy"):
//
//   hips ─┬─ torso ─┬─ head
//         │         ├─ upper arm L ── forearm L
//         │         └─ upper arm R ── forearm R
//         ├─ thigh L ── shin L ── foot L
//         └─ thigh R ── shin R ── foot R
//
// Each part is one mesh (a tapered box or two) modelled around its own joint,
// so rotating the joint swings the part and everything hanging off it. That's
// how most PS1 characters worked: no skinning, just segments that pivot.
//
// All of a character's skin, clothes and face live in one 64x64 texture
// atlas that is painted from code; each box face points at a region of it.
// The character faces +Z in its own space and stands on y = 0.

import { Mesh } from './mesh.js';
import { Texture, hash, fbm } from './texture.js';
import { multiply, translation, rotationX, rotationY, rotationZ } from './math.js';

const ATLAS = 64;

// Atlas regions in pixels: [x, y, width, height].
const R = {
  face: [0, 0, 16, 16],
  headSide: [16, 0, 16, 16],   // drawn for the character's left; mirrored for the right
  headBack: [32, 0, 16, 16],
  hairTop: [48, 0, 16, 16],
  torsoFront: [0, 16, 16, 24],
  torsoBack: [16, 16, 16, 24],
  torsoSide: [32, 16, 8, 24],
  shirt: [40, 16, 8, 8],
  skin: [40, 24, 8, 8],
  pants: [40, 32, 8, 8],
  forearm: [48, 16, 8, 16],
  shoe: [56, 16, 8, 8],
  pelvisFront: [0, 40, 16, 8],
  pelvisSide: [16, 40, 8, 8],
  thigh: [24, 40, 8, 16],
  shin: [32, 40, 8, 16],
  pack: [48, 32, 16, 16],       // only painted for looks with a backpack
  packSide: [48, 48, 8, 8],
};
const mirror = (r) => [...r, true];

// --- Texture -------------------------------------------------------------

const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// Paint the atlas for one character. `look` holds the palette and hair style.
export function characterTexture(look) {
  const tex = new Texture(ATLAS);
  const seed = look.seed;
  const { skin, hair, shirt, trim, pants, shoes, belt } = look;

  // Fill a region, calling fn(x, y, w, h) -> [r, g, b] for each local pixel.
  const paint = (rect, fn) => {
    const [rx, ry, rw, rh] = rect;
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const c = fn(x, y, rw, rh);
        tex.set(rx + x, ry + y, c[0], c[1], c[2]);
      }
    }
  };
  // Cloth: soft noise plus a faint weave so flat colour doesn't look plastic.
  const cloth = (c, x, y, s = 0) => mul(c, 0.86 + fbm(x / 16, y / 16, 2, seed + s) * 0.28 + ((x + y) & 1) * 0.04);
  const skinAt = (x, y) => mul(skin, 0.95 + (hash(x, y, seed + 3) - 0.5) * 0.06);
  // Hair: streaks running down, from a per-column tint.
  const hairAt = (x, y) => mul(hair, 0.72 + hash(x, 0, seed + 5) * 0.3 + (hash(x, y >> 2, seed + 6) - 0.5) * 0.12);
  const style = look.hairStyle;
  // Optional headband (NPC temperament: see npc.js), round the forehead.
  const bandAt = (x, y) => mul(look.band, (y === 4 ? 0.8 : 1) * (0.92 + hash(x, y, seed + 9) * 0.12));

  // Face, 16x16. Built up a feature at a time on a skin base.
  paint(R.face, (x, y) => {
    let c = skinAt(x, y);
    if (x <= 1 || x >= 14) c = mul(c, 0.85);   // sides turn away from the light
    if (y === 15) c = mul(c, 0.82);            // under the chin
    // Brows and eyes.
    if (y === 5 && ((x >= 3 && x <= 6) || (x >= 9 && x <= 12))) c = mul(hair, 0.55);
    if (y === 6 && ((x >= 4 && x <= 6) || (x >= 9 && x <= 11))) c = mul(c, 0.78);
    if (y === 7 && ((x >= 4 && x <= 6) || (x >= 9 && x <= 11))) {
      c = (x === 5 || x === 10) ? look.eyes : [205, 198, 182];
    }
    // Nose: a lit ridge and shadowed nostrils.
    if ((y === 8 || y === 9) && x === 8) c = mul(c, 1.08);
    if ((y === 8 || y === 9) && x === 7) c = mul(c, 0.9);
    if (y === 10 && (x === 7 || x === 8)) c = mul(c, 0.7);
    // Mouth.
    if (y === 12 && x >= 6 && x <= 9) c = [skin[0] * 0.72, skin[1] * 0.48, skin[2] * 0.46];
    if (y === 13 && x >= 6 && x <= 9) c = mul(c, 0.9);
    // Beard covers the jaw and chin but leaves the mouth.
    if (look.beard && ((y >= 11 && !(y === 12 && x >= 6 && x <= 9)) || ((x <= 2 || x >= 13) && y >= 7))) {
      c = hairAt(x, y);
    }
    // Hairline.
    if (style === 'short' && (y <= 2 || (y === 3 && (x <= 2 || x >= 13)))) c = hairAt(x, y);
    if (style === 'long' && (y <= 3 || x <= 1 || x >= 14)) c = hairAt(x, y);
    if (style === 'bald' && y === 0) c = mul(c, 0.9);
    if (look.band && (y === 3 || y === 4)) c = bandAt(x, y);
    return c;
  });

  // Head side, 16x16, with u = 0 at the front of the face.
  paint(R.headSide, (x, y) => {
    let c = skinAt(x, y);
    if (x <= 1) c = mul(c, 1.05);
    // Ear.
    if (x >= 7 && x <= 9 && y >= 6 && y <= 10) c = mul(c, (x === 7 || y === 10) ? 0.72 : 0.9);
    if (look.beard && y >= 8 && x <= 8) c = hairAt(x, y);
    if (style === 'short' && (y <= 4 || (x >= 11 && y <= 11) || (x >= 4 && x <= 5 && y <= 7))) c = hairAt(x, y);
    if (style === 'long' && (y <= 4 || x >= 3)) c = hairAt(x, y);
    if (style === 'bald' && x >= 10 && y >= 3 && y <= 7) c = hairAt(x, y); // a fringe round the back
    if (y === 15) c = mul(c, 0.8);
    if (look.band && (y === 3 || y === 4)) c = bandAt(x, y);
    return c;
  });

  paint(R.headBack, (x, y) => {
    let c = hairAt(x, y);
    if (style === 'short' && y >= 13) c = skinAt(x, y);
    if (style === 'bald' && (y < 3 || y > 7)) c = skinAt(x, y);
    if (y === 15) c = mul(c, 0.8);
    // Band round the back, with the knot's tails hanging down the middle.
    if (look.band && (y === 3 || y === 4 || (y > 4 && y < 9 && (x === 7 || x === 8)))) c = bandAt(x, y);
    return c;
  });

  paint(R.hairTop, (x, y) => (style === 'bald' ? mul(skinAt(x, y), 1.05) : hairAt(x, y)));

  // Torso front: tunic with a neckline, belt and buckle, and trimmed hem.
  const neck = (x, y) => (y === 0 && x >= 5 && x <= 10) || (y === 1 && x >= 6 && x <= 9) || (y === 2 && x >= 7 && x <= 8);
  const torso = (front) => (x, y, w) => {
    if (front && neck(x, y)) return mul(skinAt(x, y), 0.9);
    if (front && neck(x, y - 1)) return cloth(trim, x, y, 1);
    let c = cloth(shirt, x, y);
    if (y >= 20 && y <= 21) {
      c = cloth(belt, x, y, 2);
      if (front && x >= 7 && x <= 8) c = [176, 148, 72];   // buckle
    }
    if (y === 23) c = cloth(trim, x, y, 1);
    if (y > 12 && y < 20 && (x === 4 || x === w - 5)) c = mul(c, 0.85); // folds
    if (y === 0 && !front) c = mul(c, 0.9);
    // Backpack straps run over the shoulders and down the chest.
    if (look.pack && front && y < 20 && (x === 3 || x === 12)) c = cloth(look.strap, x, y, 6);
    return c;
  };
  paint(R.torsoFront, torso(true));
  paint(R.torsoBack, torso(false));
  paint(R.torsoSide, (x, y, w) => {
    let c = cloth(shirt, x, y);
    if (y >= 20 && y <= 21) c = cloth(belt, x, y, 2);
    if (y === 23) c = cloth(trim, x, y, 1);
    return c;
  });

  paint(R.shirt, (x, y) => cloth(shirt, x, y));
  paint(R.skin, (x, y) => skinAt(x, y));
  paint(R.pants, (x, y) => cloth(pants, x, y, 4));
  // Forearm: sleeve with a cuff, then the hand.
  paint(R.forearm, (x, y) => {
    if (y < 9) return cloth(shirt, x, y);
    if (y === 9) return cloth(trim, x, y, 1);
    const c = skinAt(x, y);
    return y === 15 ? mul(c, 0.8) : y === 10 ? mul(c, 0.88) : c;
  });
  paint(R.shoe, (x, y) => {
    const c = cloth(shoes, x, y, 5);
    return y === 7 ? mul(c, 0.55) : c;
  });
  // Pelvis: the bottom of the tunic over the trousers.
  const pelvis = (x, y) => (y < 3 ? cloth(shirt, x, y) : y === 3 ? cloth(trim, x, y, 1) : cloth(pants, x, y, 4));
  paint(R.pelvisFront, pelvis);
  paint(R.pelvisSide, pelvis);
  paint(R.thigh, (x, y) => {
    const c = cloth(pants, x, y, 4);
    return y === 15 ? mul(c, 0.85) : c;
  });
  // Shin: trousers tucked into boots.
  paint(R.shin, (x, y) => {
    if (y < 8) return cloth(pants, x, y, 4);
    const c = cloth(shoes, x, y, 5);
    return y === 8 ? mul(c, 1.2) : c;
  });

  if (look.pack) {
    // Leather pack: a flap with a stitched edge and a brass clasp, the body
    // below it, and a dark seam round the sides.
    const leather = look.strap;
    paint(R.pack, (x, y, w, h) => {
      let c = cloth(leather, x, y, 7);
      if (x === 0 || x === w - 1 || y === h - 1) c = mul(c, 0.7);
      if (y <= 6) c = mul(c, 1.12);                        // flap catches the light
      if (y === 7) c = mul(c, 0.6);                        // flap shadow
      if (y === 6 && x >= 2 && x <= w - 3 && (x & 1)) c = mul(c, 0.8); // stitching
      if (y >= 5 && y <= 8 && x >= 7 && x <= 8) c = [182, 152, 76];    // clasp
      if (y === 12 && x >= 3 && x <= 12) c = mul(c, 0.82); // pocket seam
      return c;
    });
    paint(R.packSide, (x, y, w) => {
      const c = cloth(leather, x, y, 7);
      return x === 0 || x === w - 1 ? mul(c, 0.75) : c;
    });
  }

  return tex;
}

// --- Geometry ------------------------------------------------------------

// Add a box to `m`, tapered so the top can be a different size from the
// bottom. It spans y0..y1 around the part's joint, centred on x = 0 and
// z = zOff. `faces` maps front/back/left/right/top/bottom to atlas regions
// (left is the character's left, +X).
function partBox(m, { w, d, wt = w, dt = d, y0, y1, z = 0 }, faces) {
  // Corner from signs: sx, sz in {-1, 1}; sy picks bottom (-1) or top (+1).
  const P = (sx, sy, sz) => {
    const hw = (sy > 0 ? wt : w) / 2, hd = (sy > 0 ? dt : d) / 2;
    return [sx * hw, sy > 0 ? y1 : y0, z + sz * hd];
  };
  const quads = {
    front: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    back: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
    left: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
    right: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
    top: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
    bottom: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
  };
  // Corner order is bottom-left, bottom-right, top-right, top-left of the
  // texture region. Insetting a quarter texel keeps samples off the
  // neighbouring region when the interpolated UV lands on an edge.
  const st = [[0, 1], [1, 1], [1, 0], [0, 0]];
  for (const [name, rect] of Object.entries(faces)) {
    const [rx, ry, rw, rh, flip] = rect;
    const idx = quads[name].map((c, i) => {
      const p = P(...c);
      const s = flip ? 1 - st[i][0] : st[i][0];
      const u = (rx + 0.25 + s * (rw - 0.5)) / ATLAS;
      const v = (ry + 0.25 + st[i][1] * (rh - 0.5)) / ATLAS;
      return m.addVertex(p[0], p[1], p[2], u, v);
    });
    m.addQuad(idx[0], idx[1], idx[2], idx[3]);
  }
}

// Same region on all four sides, with separate top and bottom.
const sides = (side, top, bottom) => ({
  front: side, back: side, left: side, right: mirror(side), top, bottom,
});

// Body plan in metres for a character about 1.75 m tall. Each part has a
// parent, a joint position relative to the parent's joint, and its boxes.
function bodyPlan(look) {
  return [
    { name: 'hips', parent: null, at: [0, 0.9, 0], boxes: [
      [{ w: 0.32, d: 0.19, wt: 0.3, dt: 0.18, y0: -0.13, y1: 0.04 },
        { front: R.pelvisFront, back: R.pelvisFront, left: R.pelvisSide, right: mirror(R.pelvisSide), top: R.shirt, bottom: R.pants }],
    ] },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], boxes: [
      [{ w: 0.3, d: 0.18, wt: 0.4, dt: 0.21, y0: 0, y1: 0.5 },
        { front: R.torsoFront, back: R.torsoBack, left: R.torsoSide, right: mirror(R.torsoSide), top: R.shirt, bottom: R.shirt }],
      // Optional backpack strapped to the back.
      ...(look.pack
        ? [[{ w: 0.28, d: 0.13, wt: 0.25, dt: 0.11, y0: 0.1, y1: 0.45, z: -0.155 },
          { front: R.packSide, back: R.pack, left: R.packSide, right: R.packSide, top: R.packSide, bottom: R.packSide }]]
        : []),
    ] },
    { name: 'head', parent: 'torso', at: [0, 0.5, 0], boxes: [
      [{ w: 0.1, d: 0.1, y0: -0.01, y1: 0.06 }, sides(R.skin, R.skin, R.skin)],
      [{ w: 0.21, d: 0.23, wt: 0.22, dt: 0.24, y0: 0.05, y1: 0.31, z: 0.01 },
        { front: R.face, back: R.headBack, left: R.headSide, right: mirror(R.headSide), top: R.hairTop, bottom: R.skin }],
      // Long hair hangs down the back of the neck.
      ...(look.hairStyle === 'long'
        ? [[{ w: 0.2, d: 0.05, wt: 0.22, dt: 0.06, y0: -0.1, y1: 0.2, z: -0.12 }, sides(R.hairTop, R.hairTop, R.hairTop)]]
        : []),
    ] },
    ...['L', 'R'].flatMap((s) => {
      const x = s === 'L' ? 1 : -1;
      return [
        { name: 'arm' + s, parent: 'torso', at: [x * 0.255, 0.45, 0], boxes: [
          [{ w: 0.11, d: 0.12, wt: 0.12, dt: 0.13, y0: -0.3, y1: 0.05 }, sides(R.shirt, R.shirt, R.shirt)],
        ] },
        { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.29, 0], boxes: [
          [{ w: 0.085, d: 0.1, wt: 0.1, dt: 0.11, y0: -0.31, y1: 0.02 }, sides(R.forearm, R.shirt, R.skin)],
        ] },
        { name: 'thigh' + s, parent: 'hips', at: [x * 0.09, -0.06, 0], boxes: [
          [{ w: 0.12, d: 0.13, wt: 0.15, dt: 0.16, y0: -0.42, y1: 0.03 }, sides(R.thigh, R.pants, R.pants)],
        ] },
        { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.4, 0], boxes: [
          [{ w: 0.11, d: 0.12, wt: 0.12, dt: 0.13, y0: -0.4, y1: 0.03 }, sides(R.shin, R.pants, R.shoe)],
        ] },
        { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.4, 0], boxes: [
          [{ w: 0.12, d: 0.24, wt: 0.11, dt: 0.2, y0: -0.04, y1: 0.05, z: 0.05 }, sides(R.shoe, R.shoe, R.shoe)],
        ] },
      ];
    }),
  ];
}

// --- Character -----------------------------------------------------------

export class Character {
  // `look`: palette + hair style (see characterTexture); `scale` stretches the
  // whole body (1 = about 1.75 m).
  constructor(look, scale = 1) {
    this.texture = characterTexture(look);
    this.parts = [];
    const byName = {};
    for (const p of bodyPlan(look)) {
      const mesh = new Mesh(this.texture);
      for (const [spec, faces] of p.boxes) partBox(mesh, spec, faces);
      for (let i = 0; i < mesh.positions.length; i++) mesh.positions[i] *= scale;
      mesh.computeBounds();
      const part = {
        name: p.name,
        parent: p.parent ? byName[p.parent] : null,
        at: p.at.map((v) => v * scale),
        mesh,
        rot: [0, 0, 0],        // joint angles about X, Y, Z (radians)
        lift: 0,               // extra height (used for the hips bob)
        world: null,
      };
      byName[p.name] = part;
      this.parts.push(part); // parents always come before children
    }
    this.joint = byName;
    this.scale = scale;
  }

  // Put `mesh` in a hand ('R' or 'L'); calling it again swaps what's held.
  // The mesh is modelled with its handle at the origin and pointing up +Y
  // (see sword.js, bow.js); pose() aims it. `null`: empty hands.
  hold(mesh, hand = 'R') {
    let part = this.joint.held;
    if (!part) {
      part = { name: 'held', rot: [0, 0, 0], lift: 0, world: null };
      this.parts.push(part);
      this.joint.held = part;
    }
    part.mesh = mesh;
    part.hand = hand;
    part.parent = this.joint['fore' + hand];
    part.at = [0, -0.265 * this.scale, 0.01 * this.scale];
  }

  // Where the right hand grips, in world space, as of the last draw().
  handR() {
    return transformPoint(this.joint.foreR.world, [0, -0.265 * this.scale, 0.01 * this.scale]);
  }

  // Set joint angles for one frame.
  //   walk    0..1, how much of the walk cycle to blend in over the idle pose
  //   phase   walk-cycle phase in radians (one full stride every 2π)
  //   time    seconds, drives idle breathing and sway
  //   run     0..1, how much the walk turns into a run (bigger swings,
  //           bent elbows, more lean)
  //   headYaw / headPitch  where the head is looking, relative to the body
  //   attack  0..1 progress through a sword swing, or < 0 for none
  //   flinch  0..1, recoiling from being hit
  //   weapon  which arm poses: 'sword', 'bow' (left hand), 'glove', 'fists',
  //           or 'none' (empty hands, arms left to the walk and idle)
  //   block   0..1, how far into the guard pose
  //   aim     0..1, bow raised to aim; draw 0..1, string pulled back
  //   fire    0..1, the glove is breathing fire (adds a shudder)
  //   aimPitch  radians the aim is above the horizon
  //   side    bare hands: which fist is punching (0 right, 1 left)
  //   fall    0..1, dead: toppled over backwards onto the ground
  pose({ walk = 0, run = 0, phase = 0, time = 0, headYaw = 0, headPitch = 0, seed = 0, attack = -1, flinch = 0,
    weapon = 'sword', block = 0, aim = 0, draw = 0, fire = 0, aimPitch = 0, side = 0, fall = 0 }) {
    const j = this.joint, idle = 1 - walk;
    const r = run * walk;
    const s = Math.sin(phase), c = Math.cos(phase);
    const breathe = Math.sin(time * 1.7 + seed);
    const sway = Math.sin(time * 0.6 + seed * 3);

    // Legs: thighs swing opposite each other; the swinging leg bends its knee
    // on the way forward. Negative X rotation swings a limb forward.
    const legSwing = 0.5 + 0.25 * r, knee = 0.75 + 0.65 * r;
    j.thighL.rot = [-legSwing * s * walk - 0.12 * r, 0, 0.015 * idle];
    j.thighR.rot = [legSwing * s * walk - 0.12 * r, 0, -0.015 * idle];
    j.shinL.rot = [(0.08 + knee * Math.max(0, c)) * walk + 0.15 * r + 0.03 * idle, 0, 0];
    j.shinR.rot = [(0.08 + knee * Math.max(0, -c)) * walk + 0.15 * r + 0.03 * idle, 0, 0];
    // Feet stay roughly level: undo most of the thigh + knee angle.
    j.footL.rot = [-(j.thighL.rot[0] + j.shinL.rot[0]) * 0.6, 0, 0];
    j.footR.rot = [-(j.thighR.rot[0] + j.shinR.rot[0]) * 0.6, 0, 0];

    // Hips dip when the legs are spread and rise as they pass; they also roll
    // a little side to side. Idle: a slow weight shift.
    // Running adds a little airborne bounce at mid-stride.
    j.hips.lift = (-0.065 * Math.abs(s) * walk - 0.01 * idle * (1 + sway * 0.5)
      - 0.04 * r + 0.035 * r * Math.abs(c)) * this.scale;
    j.hips.rot = [0, 0.1 * s * walk, 0.03 * c * walk + 0.02 * sway * idle];

    // Torso leans into the walk, counter-twists against the hips, breathes.
    j.torso.rot = [0.06 * walk + 0.16 * r - 0.015 * breathe * idle, -0.16 * s * walk, -j.hips.rot[2] * 0.8];

    // Arms swing opposite the legs with a soft elbow; idle they hang loose.
    const armSwing = 0.45 + 0.35 * r;
    j.armL.rot = [armSwing * s * walk + 0.03 * breathe * idle, 0, 0.09 + 0.02 * breathe * idle];
    j.armR.rot = [-armSwing * s * walk + 0.03 * breathe * idle, 0, -0.09 - 0.02 * breathe * idle];
    j.foreL.rot = [-0.25 - 0.25 * walk * Math.max(0, s) - 0.9 * r, 0, 0];
    j.foreR.rot = [-0.25 - 0.25 * walk * Math.max(0, -s) - 0.9 * r, 0, 0];

    // Head: counter the torso twist so the gaze stays steady, then look.
    j.head.rot = [headPitch + 0.02 * breathe * idle - 0.04 * walk - 0.12 * r, headYaw - j.torso.rot[1] - j.hips.rot[1], 0];

    // Holding something: the arms come up into a stance for that weapon
    // (only a little of the walk swing left), and attacks, aiming and the
    // guard take over from there.
    if (j.held && weapon !== 'none') {
      const sw = 0.12 * s * walk;
      let k;
      if (weapon === 'bow') {
        // Bow: hanging at the side -> raised and aimed (drawn back by
        // `draw`) -> held up across the body as a guard.
        k = mix(mix(BOW_IDLE, mix(BOW_AIM, BOW_DRAWN, draw), aim), BOW_GUARD, block);
        // Both arms follow the aim up and down.
        const p = aimPitch * aim * (1 - block);
        k.armL[0] -= p; k.arm[0] -= p * 0.9;
      } else if (weapon === 'glove') {
        // Glove: arm at the side -> thrust straight out at the target, the
        // other fist braced by the chest -> forearm up as a guard. Firing
        // makes the arm shudder and pushes the body back a touch.
        k = mix(mix(GLOVE_IDLE, GLOVE_AIM, aim), GLOVE_GUARD, block);
        const p = aimPitch * aim * (1 - block);
        k.arm[0] -= p;
        k.arm[0] += fire * 0.035 * Math.sin(time * 47);
        k.arm[1] += fire * 0.025 * Math.sin(time * 31 + 1);
        k.lean -= fire * 0.05;
      } else if (weapon === 'fists') {
        // Bare hands: both fists up by the chin; a punch throws one straight
        // out (alternating hands) with the shoulders turning into it. Guard:
        // forearms up in front of the face.
        k = mix(FIST_READY, FIST_GUARD, block);
        if (attack >= 0) {
          const p = keyPose(PUNCH, attack);
          if (side === 0) { k.arm = p.arm; k.fore = p.fore; } else { k.armL = [p.arm[0], -p.arm[1], -p.arm[2]]; k.foreL = p.fore; }
          k.twist = side === 0 ? p.twist : -p.twist;
          k.lean = p.lean;
        }
        k.both = true;
      } else {
        k = attack >= 0 ? keyPose(SWING, attack) : mix(READY, GUARD, block);
      }
      j.armR.rot = [k.arm[0] - sw + 0.02 * breathe * idle, k.arm[1], k.arm[2]];
      j.foreR.rot = [k.fore - 0.15 * r, 0, 0];
      if (k.armL) {
        const a = k.both ? 1 : Math.max(aim, block);
        j.armL.rot = j.armL.rot.map((v, n) => v * (1 - a) + k.armL[n]);
        j.foreL.rot = [j.foreL.rot[0] * (1 - a) + k.foreL, 0, 0];
      }
      j.held.rot = k.held.slice();
      j.torso.rot[1] += k.twist;
      j.torso.rot[0] += k.lean;
      j.hips.rot[1] += k.twist * 0.4;
      j.head.rot[1] -= k.twist * 1.4; // keep looking where you're aiming
    }

    // Hit: snap back at the waist, head jerks, arms fly up a little.
    if (flinch > 0) {
      const f = flinch * flinch;
      j.torso.rot[0] -= 0.45 * f;
      j.head.rot[0] -= 0.35 * f;
      j.armL.rot[0] -= 0.7 * f; j.armL.rot[2] += 0.4 * f;
      j.armR.rot[0] -= 0.7 * f; j.armR.rot[2] -= 0.4 * f;
      j.hips.lift -= 0.04 * f * this.scale;
    }

    // Dead: topple over backwards about the hips and lie on the ground, arms
    // flung out, head lolling.
    if (fall > 0) {
      const e = fall * fall;
      j.hips.rot[0] -= 1.5 * e;
      j.hips.lift -= 0.74 * e * this.scale;
      j.torso.rot[0] *= 1 - e;
      j.armL.rot = [j.armL.rot[0] * (1 - e) - 0.4 * e, 0, j.armL.rot[2] * (1 - e) + 1.1 * e];
      j.armR.rot = [j.armR.rot[0] * (1 - e) - 0.2 * e, 0, j.armR.rot[2] * (1 - e) - 0.9 * e];
      j.foreL.rot[0] *= 1 - e * 0.6;
      j.foreR.rot[0] *= 1 - e * 0.6;
      j.head.rot = [j.head.rot[0] * (1 - e) - 0.25 * e, j.head.rot[1] * (1 - e) + 0.5 * e, 0];
      j.thighL.rot = [j.thighL.rot[0] * (1 - e) - 0.05 * e, 0, 0.12 * e];
      j.thighR.rot = [j.thighR.rot[0] * (1 - e) - 0.2 * e, 0, -0.1 * e];
      j.shinL.rot[0] *= 1 - e * 0.7;
      j.shinR.rot[0] = j.shinR.rot[0] * (1 - e) + 0.35 * e;
    }
  }

  // Draw at (x, z) on the ground, facing `heading` (0 = +Z). Parts named in
  // `hide` are still posed (their children need them) but not drawn.
  draw(renderer, x, z, heading, y = 0, hide = null) {
    const root = multiply(translation(x, y, z), rotationY(heading));
    for (const p of this.parts) {
      const parent = p.parent ? p.parent.world : root;
      const [rx, ry, rz] = p.rot;
      let local = translation(p.at[0], p.at[1] + p.lift, p.at[2]);
      if (ry) local = multiply(local, rotationY(ry));
      if (rx) local = multiply(local, rotationX(rx));
      if (rz) local = multiply(local, rotationZ(rz));
      p.world = multiply(parent, local);
      if (p.mesh && (!hide || !hide.has(p.name))) renderer.drawMesh(p.mesh, p.world);
    }
  }
}

// --- Sword swing -----------------------------------------------------------
//
// One diagonal slash, from high over the right shoulder down and across to
// the left. Each key gives the right upper arm's [pitch, yaw, roll], the
// elbow bend, the held item's angle in the hand, and how much the torso
// twists (+ = to the character's left) and leans. Times are 0..1 of the
// whole swing: a quick wind-up, a fast cut, and a slower recovery.

const READY = { arm: [-0.4, -0.04, -0.14], fore: -0.95, held: [2.2, 0, 0.35], twist: 0, lean: 0,
  armL: [0, 0, 0], foreL: 0 };
const SWING = [
  [0.0, READY],
  [0.3, { arm: [-2.45, -0.45, -0.3], fore: -0.95, held: [1.9, 0, 0.7], twist: -0.4, lean: -0.08 }],
  [0.42, { arm: [-2.0, 0.05, -0.1], fore: -0.35, held: [2.5, 0, 0.45], twist: 0, lean: 0.1 }],
  [0.56, { arm: [-1.5, 0.45, 0.1], fore: -0.1, held: [3.0, 0, 0.15], twist: 0.3, lean: 0.15 }],
  [1.0, READY],
];

// Guard: the blade held up and across in front of the face, edge out, tip
// up to the left; the free hand comes up behind it.
const GUARD = { arm: [-0.6, 0, 0.2], fore: -1.8, held: [-3.1, 0, -0.8], twist: 0.25, lean: -0.04,
  armL: [-0.35, 0, 0.12], foreL: -0.9 };

// Bare-hands poses. Both arms are posed (`both`), so the left fist doesn't
// swing with the walk.
const FIST_READY = { arm: [-0.55, 0.3, -0.05], fore: -1.95, held: [0, 0, 0], twist: 0, lean: 0.02,
  armL: [-0.5, -0.3, 0.05], foreL: -2.0 };
const FIST_GUARD = { arm: [-1.0, 0.45, 0.05], fore: -2.25, held: [0, 0, 0], twist: 0, lean: -0.04,
  armL: [-1.0, -0.45, -0.05], foreL: -2.25 };
// A straight punch with the right fist (the left is the mirror image).
const PUNCH = [
  [0.0, FIST_READY],
  [0.15, { arm: [-0.45, 0.2, -0.15], fore: -2.1, held: [0, 0, 0], twist: -0.18, lean: 0 }],
  [0.36, { arm: [-1.55, 0.2, 0], fore: -0.06, held: [0, 0, 0], twist: 0.42, lean: 0.12 }],
  [0.55, { arm: [-1.5, 0.2, 0], fore: -0.15, held: [0, 0, 0], twist: 0.38, lean: 0.1 }],
  [1.0, FIST_READY],
];

// Bow poses (left hand holds the bow, right hand works the string). The
// torso turns side-on, left shoulder towards the target, like an archer.
const BOW_IDLE = { arm: [0.02, 0, -0.1], fore: -0.3, held: [0.45, -0.5, -0.15], twist: 0, lean: 0,
  armL: [0, 0.5, 0], foreL: -0.3 };
const BOW_AIM = { arm: [-1.4, 1.15, 0], fore: -0.8, held: [2, -1.3, -1.35], twist: -0.55, lean: 0,
  armL: [-1.7, 0.35, 0], foreL: 0 };
const BOW_DRAWN = { arm: [-1, 1.2, 0], fore: -1.7, held: [2.05, -1.3, -1.35], twist: -0.65, lean: 0,
  armL: [-1.7, 0.55, 0], foreL: 0 };
// Bow guard: held crosswise in front of the chest, the right hand near it.
const BOW_GUARD = { arm: [0, 0.3, -0.2], fore: -1.5, held: [1.85, -1.1, -2.3], twist: 0.1, lean: -0.04,
  armL: [-0.8, -0.1, -0.4], foreL: -0.9 };

// Flame glove poses (worn on the right hand; it never turns in the hand).
const GLOVE_IDLE = { arm: [0.02, 0, -0.1], fore: -0.35, held: [0, 0, 0], twist: 0, lean: 0,
  armL: [0, 0, 0], foreL: 0 };
const GLOVE_AIM = { arm: [-1.52, 0.05, 0], fore: -0.1, held: [0, 0, 0], twist: 0.2, lean: 0.03,
  armL: [-0.45, 0, 0.2], foreL: -1.3 };
const GLOVE_GUARD = { arm: [-0.6, 0, 0.2], fore: -1.8, held: [0, 0, 0], twist: 0.25, lean: -0.04,
  armL: [-0.35, 0, 0.12], foreL: -0.9 };

const lerp = (a, b, t) => a + (b - a) * t;
// Blend two poses (any mix of numbers and arrays of numbers).
function mix(a, b, t) {
  const out = {};
  for (const key in a) {
    const x = a[key], y = b[key] ?? x;
    out[key] = Array.isArray(x) ? x.map((v, n) => lerp(v, y[n], t)) : lerp(x, y, t);
  }
  return out;
}

export function transformPoint(m, [x, y, z]) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

// Pose at time t (0..1) through a keyframed move (SWING, PUNCH).
function keyPose(keys, t) {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
  const [t0, a] = keys[i], [t1, b] = keys[i + 1];
  let u = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
  u = u * u * (3 - 2 * u);
  return {
    arm: a.arm.map((v, n) => lerp(v, b.arm[n], u)),
    fore: lerp(a.fore, b.fore, u),
    held: a.held.map((v, n) => lerp(v, b.held[n], u)),
    twist: lerp(a.twist, b.twist, u),
    lean: lerp(a.lean, b.lean, u),
  };
}

// A few neutral looks, so the cast doesn't all match. Colours are muted,
// dyed-cloth tones that sit well in the grey-green fog.
export const LOOKS = [
  { seed: 1, hairStyle: 'short', beard: false, eyes: [52, 40, 30],
    skin: [196, 150, 118], hair: [58, 40, 28], shirt: [128, 54, 44], trim: [184, 160, 104],
    pants: [74, 64, 52], shoes: [62, 44, 30], belt: [48, 34, 24] },
  { seed: 2, hairStyle: 'long', beard: false, eyes: [44, 70, 76],
    skin: [222, 182, 150], hair: [170, 132, 70], shirt: [76, 98, 70], trim: [150, 140, 100],
    pants: [92, 84, 70], shoes: [70, 50, 34], belt: [60, 42, 28] },
  { seed: 3, hairStyle: 'bald', beard: true, eyes: [40, 32, 26],
    skin: [150, 102, 74], hair: [120, 118, 112], shirt: [70, 80, 112], trim: [120, 112, 96],
    pants: [60, 56, 52], shoes: [50, 38, 28], belt: [80, 56, 34] },
];

// The player: a traveller in a deep teal tunic with mustard trim and a
// leather backpack, so you can tell yourself apart from the locals at a
// glance (and the pack gives a clear shape from behind in third person).
export const PLAYER_LOOK = {
  seed: 7, hairStyle: 'short', beard: false, eyes: [38, 60, 70], pack: true,
  skin: [208, 164, 128], hair: [34, 28, 26], shirt: [42, 96, 104], trim: [204, 160, 62],
  pants: [66, 60, 56], shoes: [48, 36, 28], belt: [56, 38, 26], strap: [118, 78, 46],
};
