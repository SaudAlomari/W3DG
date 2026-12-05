// Horses: bought from a stablehand (or a trader or merchant), a horse
// follows its owner about at a walk, a trot when it falls behind, and
// catches up from anywhere if it gets left far behind. It doesn't go
// indoors: when its owner goes under a roof (or down a dungeon, or up to
// a sky island) it stands and waits outside, and comes on again when they
// come out. E on your horse: RIDE it, tell it to WAIT HERE, or FOLLOW ME
// again.
//
// Riding (only your own horse): you sit in the saddle and steer it with the
// same controls you walk with (WASD / the left stick / the touch stick):
// it turns towards the way you push, a trot, or a gallop with run (Shift,
// L3, RUN). It still won't go under a roof. E (A, the USE button) gets you
// off. Player.update moves you (and so the horse); carry() keeps the horse
// under you and its legs going. Others see you in the saddle (your pose
// says `rd`, see puppet.js).
//
// Each player's browser runs their own horse (it's kept in their save) and
// sends where it is with their pose, so everyone sees everyone's horses
// (main.js draws other players' as HorseModels).
//
// Built like the beasts (beasts.js): a little tree of boxy parts, coat
// painted in code, in one of a few colours.

import { Mesh, box } from './mesh.js';
import { Texture, hash, fbm } from './texture.js';
import { multiply, translation, rotationX, rotationY, rotationZ } from './math.js';
import { groundY } from './terrain.js';
import { resolveCircle, isFree } from './collide.js';
import { blobShadow } from './npc.js';

export const COATS = [
  { name: 'BAY', body: [118, 70, 40], mane: [34, 24, 18] },
  { name: 'CHESTNUT', body: [146, 82, 42], mane: [120, 66, 34] },
  { name: 'GREY', body: [150, 148, 140], mane: [70, 68, 66] },
  { name: 'BLACK', body: [44, 38, 36], mane: [22, 18, 18] },
  { name: 'DUN', body: [170, 140, 96], mane: [52, 40, 30] },
];

const RADIUS = 0.55;
const KEEP = 3.0;           // metres behind its owner it likes to be
const WALK = 1.7, TROT = 4.2, GALLOP = 7.2;
const TURN = 3.2;           // radians per second
const STRIDE = 1.1;         // metres per step
const LOST = 70;            // metres: further than this, it catches up at once

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const approach = (v, t, rate, dt) => v + (t - v) * Math.min(1, rate * dt);

function paint(size, fn) {
  const t = new Texture(size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, g, b] = fn(x, y);
    t.set(x, y, r, g, b);
  }
  return t;
}

const TEX = new Map();
function texFor(coat) {
  let t = TEX.get(coat);
  if (t) return t;
  const c = COATS[coat] ?? COATS[0];
  const shade = (rgb, k) => rgb.map((v) => v * k);
  t = {
    // Short glossy coat, a little dappled.
    coat: paint(32, (x, y) => shade(c.body, 0.78 + hash(x, y >> 1, 21 + coat) * 0.16 + (fbm(x / 32, y / 32, 3, 5 + coat) - 0.5) * 0.25)),
    // Mane and tail: dark streaks.
    mane: paint(16, (x, y) => shade(c.mane, 0.65 + hash(x, 0, 3) * 0.5 - (y % 4 === 0 ? 0.15 : 0))),
    // Lower legs: darker, hooves near black at the bottom.
    leg: paint(16, (x, y) => (y > 12 ? [30, 26, 24] : shade(c.body, 0.62 + hash(x, y, 9) * 0.12))),
    // Head: the coat, with dark eyes and nostrils painted on (the face
    // texture is mapped across the side of the head box).
    head: paint(16, (x, y) => ((y === 4 || y === 5) && (x === 4 || x === 11) ? [14, 10, 10] : shade(c.body, 0.8 + hash(x, y, 17) * 0.12))),
    // Saddle and blanket: worn leather over red wool.
    saddle: paint(16, (x, y) => (y < 4 || y > 11 ? [130, 34, 28].map((v) => v * (0.8 + hash(x, y, 5) * 0.2)) : [86, 52, 30].map((v) => v * (0.75 + hash(x, y, 6) * 0.3)))),
  };
  TEX.set(coat, t);
  return t;
}

function part(name, parent, at, tex, build) {
  const m = new Mesh(tex);
  build(m);
  return { name, parent, at, mesh: m.computeBounds(), rot: [0, 0, 0], lift: 0, world: null };
}
const bx = (x0, y0, z0, x1, y1, z1) => (m) => box(m, x0, y0, z0, x1, y1, z1, { local: true, texScale: 0.6, skip: [] });

// The horse to look at: parts, posed with pose() and drawn with draw().
export class HorseModel {
  constructor(coat = 0) {
    this.coat = coat;
    const T = texFor(coat);
    const by = {}, P = [];
    const add = (p) => { p.parent = p.parent ? by[p.parent] : null; by[p.name] = p; P.push(p); return p; };
    add(part('body', null, [0, 1.18, 0], T.coat, bx(-0.24, -0.26, -0.78, 0.24, 0.24, 0.72)));
    add(part('saddle', 'body', [0, 0.24, 0.02], T.saddle, bx(-0.27, -0.2, -0.26, 0.27, 0.07, 0.24)));
    add(part('neck', 'body', [0, 0.08, 0.6], T.coat, bx(-0.14, -0.12, -0.2, 0.14, 0.7, 0.18)));
    add(part('mane', 'neck', [0, 0, -0.2], T.mane, bx(-0.05, -0.02, -0.06, 0.05, 0.76, 0.02)));
    add(part('head', 'neck', [0, 0.66, 0.02], T.head, (m) => {
      box(m, -0.14, -0.16, -0.12, 0.14, 0.15, 0.28, { local: true, texScale: 0.5, skip: [] });
      box(m, -0.11, -0.19, 0.28, 0.11, 0.07, 0.66, { local: true, texScale: 0.5, skip: [] });
      box(m, -0.12, 0.15, -0.1, -0.05, 0.3, -0.03, { local: true, texScale: 0.5, skip: [] });
      box(m, 0.05, 0.15, -0.1, 0.12, 0.3, -0.03, { local: true, texScale: 0.5, skip: [] });
    }));
    add(part('tail', 'body', [0, 0.14, -0.78], T.mane, bx(-0.06, -0.72, -0.12, 0.06, 0.04, 0.02)));
    for (const [n, x, z] of [['legFL', 0.15, 0.56], ['legFR', -0.15, 0.56], ['legBL', 0.15, -0.6], ['legBR', -0.15, -0.6]]) {
      add(part(n, 'body', [x, -0.2, z], T.leg, (m) => box(m, -0.06, -0.96, -0.07, 0.06, 0.06, 0.07, { local: true, texScale: 1.05, skip: [] })));
    }
    this.parts = P;
    this.joint = by;
    this.scale = 1;
  }

  // walk 0..1, run 0..1 (trot / gallop), phase (the leg cycle), time,
  // graze 0..1 (head down to the grass).
  draw(renderer, x, z, heading, { walk = 0, run = 0, phase = 0, time = 0, graze = 0 } = {}) {
    renderer.drawMesh(blobShadow(), multiply(multiply(translation(x, groundY(x, z) + 0.03, z), rotationY(heading)), SHADOW));
    const J = this.joint, s = Math.sin(phase);
    for (const q of this.parts) { q.rot = [0, 0, 0]; q.lift = 0; }
    const sw = (0.42 + 0.3 * run) * walk;
    // Diagonal pairs together (a trot), front a little ahead.
    J.legFL.rot[0] = -s * sw; J.legBR.rot[0] = -s * sw;
    J.legFR.rot[0] = s * sw; J.legBL.rot[0] = s * sw;
    J.body.lift = Math.abs(Math.cos(phase)) * (0.03 + 0.06 * run) * walk;
    J.body.rot[0] = -0.04 * run * walk;
    J.neck.rot[0] = 0.42 + 1.5 * graze - 0.15 * run * walk + Math.sin(phase * 2) * 0.05 * walk;
    J.head.rot[0] = 0.75 + 0.3 * graze + Math.sin(time * 0.9) * 0.04 * (1 - walk);
    J.tail.rot[0] = 0.35 + Math.sin(time * 2.1) * 0.08 + 0.4 * run * walk;
    J.tail.rot[2] = Math.sin(time * 1.3) * 0.25 * (1 - walk) + Math.sin(phase) * 0.15 * walk;
    const root = multiply(translation(x, groundY(x, z), z), rotationY(heading));
    for (const q of this.parts) {
      const parent = q.parent ? q.parent.world : root;
      let local = translation(q.at[0], q.at[1] + q.lift, q.at[2]);
      if (q.rot[1]) local = multiply(local, rotationY(q.rot[1]));
      if (q.rot[0]) local = multiply(local, rotationX(q.rot[0]));
      if (q.rot[2]) local = multiply(local, rotationZ(q.rot[2]));
      q.world = multiply(parent, local);
      renderer.drawMesh(q.mesh, q.world);
    }
  }
}

// The round shadow, stretched under a long body.
const SHADOW = (() => {
  const m = new Float32Array(16);
  m[0] = 1.3; m[5] = 1; m[10] = 2.8; m[15] = 1;
  return m;
})();

// Your own horse: where it is and what it's doing.
export class Horse {
  constructor(coat = Math.floor(Math.random() * COATS.length), x = 0, z = 0, heading = 0) {
    this.coat = coat;
    this.model = new HorseModel(coat);
    this.x = x; this.z = z; this.heading = heading;
    this.walk = 0; this.run = 0; this.phase = 0; this.time = Math.random() * 10;
    this.graze = 0;
    this.waiting = false;   // told to WAIT HERE
    this.ridden = false;    // its owner is in the saddle (see carry)
    this.stuck = 0;
    this.best = Infinity;
    this.collider = { type: 'circle', x, z, r: RADIUS };
  }

  get name() { return `${COATS[this.coat]?.name ?? ''} HORSE`; }

  // Put it just behind `who` (bought, or catching up after being left far behind).
  bring(who, colliders) {
    for (let k = 0; k < 10; k++) {
      const a = who.yaw + (k % 2 ? 1 : -1) * k * 0.4;
      const x = who.x + Math.sin(a) * KEEP, z = who.z + Math.cos(a) * KEEP;
      if (isFree(x, z, RADIUS, colliders(x, z))) { this.x = x; this.z = z; break; }
      if (k === 9) { this.x = who.x; this.z = who.z; }
    }
    this.heading = Math.atan2(who.x - this.x, who.z - this.z);
    this.stuck = 0;
  }

  // Each frame. `owner`: the player. `stay`: they're indoors or away (a
  // dungeon, a sky island), so it waits. `colliders(x, z)`: what it can bump
  // into round (x, z).
  update(dt, owner, stay, colliders) {
    this.time += dt;
    const dx = owner.x - this.x, dz = owner.z - this.z, d = Math.hypot(dx, dz);
    let speed = 0, desired = this.heading;
    if (!stay && !this.waiting && owner.alive) {
      if (d > LOST) { this.bring(owner, colliders); return; }
      if (d > KEEP) {
        desired = Math.atan2(dx, dz);
        speed = d > 16 ? GALLOP : d > 7 ? TROT : WALK * Math.min(1, (d - KEEP) / 1.5 + 0.3);
        // Not getting any closer (a wall in the way): after a while, it
        // finds its own way round (out of sight, it just turns up).
        if (d < this.best - 0.3) { this.best = d; this.stuck = 0; } else this.stuck += dt;
        if (this.stuck > 4 && d > 8) { this.bring(owner, colliders); this.best = Infinity; return; }
      } else { this.best = Infinity; this.stuck = 0; }
    }
    const turn = wrap(desired - this.heading);
    this.heading = wrap(this.heading + Math.sign(turn) * Math.min(Math.abs(turn), TURN * dt));
    speed *= Math.max(0.2, Math.cos(turn));
    const ox = this.x, oz = this.z;
    if (speed > 0) {
      this.x += Math.sin(this.heading) * speed * dt;
      this.z += Math.cos(this.heading) * speed * dt;
      resolveCircle(this, RADIUS, colliders(this.x, this.z));
    }
    this.animate(dt, Math.hypot(this.x - ox, this.z - oz));
  }

  // Ridden: wherever its rider is, facing the way they face (Player.update
  // does the moving), legs going at the pace they're moving.
  carry(dt, rider) {
    this.time += dt;
    const ox = this.x, oz = this.z;
    this.x = rider.x; this.z = rider.z; this.heading = rider.heading;
    this.stuck = 0; this.best = Infinity;
    this.animate(dt, Math.hypot(this.x - ox, this.z - oz));
  }

  // How high its back bobs (the rider goes up and down with it).
  get bounce() { return Math.abs(Math.cos(this.phase)) * (0.03 + 0.06 * this.run) * this.walk; }

  // Legs, head and tail for having moved `moved` metres this frame.
  animate(dt, moved) {
    this.collider.x = this.x; this.collider.z = this.z;
    this.walk = approach(this.walk, moved > 0.2 * dt ? 1 : 0, 6, dt);
    // A trot at about 4 m/s, flat out from about 7.
    this.run = approach(this.run, Math.max(0, Math.min(1, (moved / Math.max(dt, 1e-4) - 2.8) / 4.2)), 4, dt);
    this.phase += (moved / (STRIDE * (1 + this.run * 0.5))) * Math.PI;
    if (this.walk < 0.02) this.phase = approach(this.phase, Math.round(this.phase / Math.PI) * Math.PI, 4, dt);
    // Standing about a while: head down to graze, now and then.
    const idle = this.walk < 0.1;
    this.graze = approach(this.graze, idle && Math.sin(this.time * 0.25 + this.coat) > 0.2 ? 1 : 0, 1.2, dt);
  }

  draw(renderer) {
    this.model.draw(renderer, this.x, this.z, this.heading, this);
  }

  // For the network (in the owner's pose) and the save.
  pose() {
    const r = (v) => Math.round(v * 100) / 100;
    return [r(this.x), r(this.z), r(this.heading), r(this.walk), r(this.run), r(this.phase), this.coat, r(this.graze)];
  }
  save() { return { x: Math.round(this.x * 100) / 100, z: Math.round(this.z * 100) / 100, h: Math.round(this.heading * 100) / 100, c: this.coat, w: this.waiting }; }
  static load(o) {
    if (!o || typeof o !== 'object' || !Number.isFinite(o.x) || !Number.isFinite(o.z)) return null;
    const coat = Number.isInteger(o.c) && o.c >= 0 && o.c < COATS.length ? o.c : 0;
    const h = new Horse(coat, Math.max(-2100, Math.min(2100, o.x)), Math.max(-2100, Math.min(2100, o.z)), Number.isFinite(o.h) ? o.h : 0);
    h.waiting = !!o.w;
    return h;
  }
}

// Another player's horse, from their pose (`hs`, see Horse.pose): glides
// towards each update like a puppet.
export class HorsePuppet {
  constructor(coat) { this.model = new HorseModel(coat); this.coat = coat; this.p = null; this.x = 0; this.z = 0; this.h = 0; this.time = 0; }
  set(hs) {
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const p = { x: n(hs[0]), z: n(hs[1]), h: n(hs[2]), walk: n(hs[3]), run: n(hs[4]), phase: n(hs[5]), graze: n(hs[7]) };
    if (!this.p || Math.hypot(p.x - this.x, p.z - this.z) > 6) { this.x = p.x; this.z = p.z; this.h = p.h; }
    this.p = p;
  }
  update(dt) {
    if (!this.p) return;
    this.time += dt;
    const k = Math.min(1, dt * 12);
    this.x += (this.p.x - this.x) * k;
    this.z += (this.p.z - this.z) * k;
    this.h = wrap(this.h + wrap(this.p.h - this.h) * k);
  }
  draw(renderer) {
    if (!this.p) return;
    this.model.draw(renderer, this.x, this.z, this.h, { ...this.p, time: this.time });
  }
}
