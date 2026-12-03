// Creatures that aren't built like people: wolves, giant spiders, and the
// floating watchers that come through rifts. Each is a small tree of boxy
// parts like a Character (character.js), with the same few things npc.js,
// arrows.js and puppet.js use: parts (each with a mesh and a world matrix
// once drawn), joint.held (where a "weapon" comes out), scale, hold(),
// pose(), draw(). Their texture is one small painting per kind.
//
//   wolf     on four legs, a long snout, a bushy tail. Lopes; lunges to bite.
//   spider   a body and a swollen abdomen on eight jointed legs, a cluster of
//            red eyes. Scuttles; rears up to strike.
//   watcher  a great eye with a ring of tentacles, hanging in the air. It
//            breathes violet fire.

import { Mesh, box } from './mesh.js';
import { Texture, hash, fbm } from './texture.js';
import { multiply, translation, rotationX, rotationY, rotationZ } from './math.js';

function paintTex(size, fn) {
  const t = new Texture(size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, g, b] = fn(x, y, size);
    t.set(x, y, r, g, b);
  }
  return t;
}

const TEX = {};
function texFor(kind) {
  if (TEX[kind]) return TEX[kind];
  if (kind === 'wolf') {
    // Grey-brown fur in streaks, darker along the back.
    TEX[kind] = paintTex(32, (x, y) => {
      const k = 0.6 + hash(x, y >> 1, 5) * 0.3 + (fbm(x / 32, y / 32, 3, 9) - 0.5) * 0.4;
      return [92 * k, 84 * k, 74 * k];
    });
    TEX.wolfEye = paintTex(8, (x, y) => (y >= 3 && y <= 4 && (x === 1 || x === 6) ? [230, 190, 60] : y > 5 && x > 2 && x < 5 ? [20, 16, 14] : [70, 62, 54]));
  } else if (kind === 'spider') {
    TEX[kind] = paintTex(32, (x, y) => {
      const k = 0.5 + hash(x, y, 7) * 0.3 + (fbm(x / 32, y / 32, 4, 3) - 0.5) * 0.4;
      const band = (y >> 2) % 3 === 0 ? 0.55 : 1;
      return [44 * k * band, 36 * k * band, 32 * k * band];
    });
    TEX.spiderEye = paintTex(8, (x, y) => ((x % 3 === 1 && y % 3 === 1) ? [230, 30, 24] : [30, 20, 20]));
  } else if (kind === 'watcher') {
    TEX[kind] = paintTex(32, (x, y) => {
      const k = 0.6 + hash(x, y, 11) * 0.3 + (fbm(x / 32, y / 32, 3, 2) - 0.5) * 0.5;
      return [80 * k, 44 * k, 96 * k];
    });
    // The eye: white, a violet ring, a black slit.
    TEX.watcherEye = paintTex(32, (x, y) => {
      const d = Math.hypot(x - 15.5, y - 15.5);
      if (d > 15) return [80, 44, 96];
      if (Math.abs(x - 15.5) < 1.6 && d < 9) return [10, 6, 10];
      if (d < 9) return [150 - d * 6, 40, 200 - d * 8];
      return [226 - (d - 9) * 12, 210 - (d - 9) * 14, 200 - (d - 9) * 10].map((v) => v * (0.85 + hash(x, y, 4) * 0.15));
    });
  }
  return TEX[kind];
}

// A part: a mesh built by `build(m)` around its own joint.
function part(name, parent, at, tex, build) {
  const m = new Mesh(tex);
  build(m);
  return { name, parent, at, mesh: m.computeBounds(), rot: [0, 0, 0], lift: 0, world: null };
}

const bx = (x0, y0, z0, x1, y1, z1) => (m) => box(m, x0, y0, z0, x1, y1, z1, { local: true, texScale: 0.5, skip: [] });

export class Beast {
  constructor(kind, scale = 1) {
    this.kind = kind;
    this.scale = scale;
    const T = texFor(kind), s = scale;
    const P = [];
    const by = {};
    const add = (p) => { p.parent = p.parent ? by[p.parent] : null; by[p.name] = p; P.push(p); return p; };
    if (kind === 'wolf') {
      add(part('body', null, [0, 0.62 * s, 0], T, bx(-0.17 * s, -0.16 * s, -0.5 * s, 0.17 * s, 0.17 * s, 0.45 * s)));
      add(part('head', 'body', [0, 0.1 * s, 0.45 * s], T, (m) => {
        box(m, -0.13 * s, -0.12 * s, -0.05 * s, 0.13 * s, 0.13 * s, 0.2 * s, { local: true, texScale: 0.5, skip: [] });
        box(m, -0.07 * s, -0.1 * s, 0.2 * s, 0.07 * s, 0.02 * s, 0.42 * s, { local: true, texScale: 0.5, skip: [] });
        box(m, -0.12 * s, 0.13 * s, 0.02 * s, -0.05 * s, 0.24 * s, 0.08 * s, { local: true, texScale: 0.5, skip: [] });
        box(m, 0.05 * s, 0.13 * s, 0.02 * s, 0.12 * s, 0.24 * s, 0.08 * s, { local: true, texScale: 0.5, skip: [] });
      }));
      add(part('eyes', 'head', [0, 0, 0], TEX.wolfEye, bx(-0.1 * s, 0.02 * s, 0.2 * s, 0.1 * s, 0.08 * s, 0.205 * s)));
      add(part('tail', 'body', [0, 0.1 * s, -0.5 * s], T, bx(-0.05 * s, -0.05 * s, -0.42 * s, 0.05 * s, 0.06 * s, 0)));
      for (const [n, x, z] of [['legFL', 0.11, 0.35], ['legFR', -0.11, 0.35], ['legBL', 0.11, -0.38], ['legBR', -0.11, -0.38]]) {
        add(part(n, 'body', [x * s, -0.1 * s, z * s], T, bx(-0.045 * s, -0.53 * s, -0.05 * s, 0.045 * s, 0.05 * s, 0.05 * s)));
      }
      this.held = by.head;
      this.hitR = 0.45 * s; this.hitH = 0.95 * s;
    } else if (kind === 'spider') {
      add(part('body', null, [0, 0.75 * s, 0], T, bx(-0.32 * s, -0.18 * s, -0.3 * s, 0.32 * s, 0.18 * s, 0.32 * s)));
      add(part('abdomen', 'body', [0, 0.1 * s, -0.3 * s], T, bx(-0.45 * s, -0.3 * s, -0.95 * s, 0.45 * s, 0.35 * s, 0)));
      add(part('eyes', 'body', [0, 0.05 * s, 0.32 * s], TEX.spiderEye, bx(-0.18 * s, -0.04 * s, 0, 0.18 * s, 0.12 * s, 0.03 * s)));
      add(part('fang', 'body', [0, -0.12 * s, 0.3 * s], T, bx(-0.1 * s, -0.18 * s, 0, 0.1 * s, 0, 0.12 * s)));
      for (let i = 0; i < 8; i++) {
        const side = i < 4 ? 1 : -1, k = i % 4;
        const z = (0.24 - k * 0.16) * s;
        const up = add(part(`up${i}`, 'body', [side * 0.3 * s, 0.05 * s, z], T, bx(side > 0 ? 0 : -0.75 * s, -0.04 * s, -0.04 * s, side > 0 ? 0.75 * s : 0, 0.04 * s, 0.04 * s)));
        up.side = side; up.k = k;
        add(part(`lo${i}`, `up${i}`, [side * 0.75 * s, 0, 0], T, bx(-0.035 * s, -0.95 * s, -0.035 * s, 0.035 * s, 0, 0.035 * s)));
      }
      this.held = by.fang;
      this.hitR = 0.7 * s; this.hitH = 1.1 * s;
    } else {
      // Watcher.
      add(part('body', null, [0, 1.7 * s, 0], T, bx(-0.42 * s, -0.42 * s, -0.42 * s, 0.42 * s, 0.42 * s, 0.38 * s)));
      add(part('eye', 'body', [0, 0, 0.38 * s], TEX.watcherEye, (m) => box(m, -0.36 * s, -0.36 * s, 0, 0.36 * s, 0.36 * s, 0.04 * s, { local: true, tile: 9, texScale: 0.72 * s, skip: [] })));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const t = add(part(`t${i}`, 'body', [Math.cos(a) * 0.28 * s, -0.4 * s, Math.sin(a) * 0.22 * s - 0.05 * s], T, bx(-0.05 * s, -0.5 * s, -0.05 * s, 0.05 * s, 0, 0.05 * s)));
        t.a = a;
        add(part(`tt${i}`, `t${i}`, [0, -0.5 * s, 0], T, bx(-0.03 * s, -0.45 * s, -0.03 * s, 0.03 * s, 0, 0.03 * s)));
      }
      this.held = by.eye;
      this.hitR = 0.5 * s; this.hitH = 2.2 * s;
    }
    this.parts = P;
    this.joint = { ...by, held: { world: null, part: this.held } };
    this.p = {};
  }

  hold() {}
  handR() { return this.held.world ? [this.held.world[12], this.held.world[13], this.held.world[14]] : [0, 0, 0]; }

  // Same options as Character.pose (most of them don't apply).
  pose(o) { this.p = o; }

  draw(renderer, x, z, heading, y = 0) {
    const { walk = 0, run = 0, phase = 0, time = 0, attack = -1, flinch = 0, fall = 0, aim = 0, fire = 0 } = this.p;
    const J = this.joint, s = Math.sin(phase);
    for (const q of this.parts) { q.rot = [0, 0, 0]; q.lift = 0; }
    const lunge = attack >= 0 ? Math.sin(Math.min(1, attack) * Math.PI) : 0;
    if (this.kind === 'wolf') {
      const sw = 0.6 + 0.3 * run;
      J.legFL.rot[0] = -s * sw * walk; J.legBR.rot[0] = -s * sw * walk;
      J.legFR.rot[0] = s * sw * walk; J.legBL.rot[0] = s * sw * walk;
      J.body.lift = Math.abs(Math.cos(phase)) * 0.04 * walk * this.scale;
      J.body.rot[0] = 0.25 * lunge - 0.15 * flinch;
      J.head.rot[0] = 0.4 * lunge + Math.sin(time * 1.3) * 0.05 - 0.3 * flinch;
      J.tail.rot[0] = 0.5 + Math.sin(time * 3) * 0.1 * (1 - walk) - 0.3 * walk;
      J.tail.rot[1] = Math.sin(phase * 0.5) * 0.3 * walk;
      if (fall > 0) { J.body.rot[2] = 1.5 * fall; J.body.lift -= 0.38 * fall * this.scale; }
    } else if (this.kind === 'spider') {
      for (let i = 0; i < 8; i++) {
        const up = J[`up${i}`], lo = J[`lo${i}`];
        const ph = phase + (i % 2 ? Math.PI : 0) + up.k * 0.8;
        up.rot[2] = up.side * (0.55 + Math.max(0, Math.sin(ph)) * 0.35 * walk);
        up.rot[1] = up.side * ((up.k - 1.5) * 0.35 + Math.cos(ph) * 0.3 * walk);
        lo.rot[2] = -up.side * 0.55;
        if (up.k === 0) up.rot[2] += up.side * 0.9 * lunge;
      }
      J.body.rot[0] = -0.35 * lunge + 0.2 * flinch;
      J.body.lift = Math.sin(phase * 2) * 0.02 * walk;
      J.abdomen.rot[0] = Math.sin(time * 2) * 0.05;
      if (fall > 0) {
        J.body.lift -= 0.5 * fall * this.scale;
        for (let i = 0; i < 8; i++) J[`up${i}`].rot[2] = J[`up${i}`].side * (0.55 - 1.4 * fall);
      }
    } else {
      J.body.lift = Math.sin(time * 1.6) * 0.12 * this.scale - (fall > 0 ? 1.4 * fall * this.scale : 0);
      J.body.rot[0] = -0.25 * lunge + Math.sin(time * 0.7) * 0.05 - 0.3 * flinch - aim * 0.1;
      for (let i = 0; i < 6; i++) {
        const t = J[`t${i}`];
        t.rot[0] = Math.sin(time * 2.2 + i) * 0.35 + (fire ? Math.sin(time * 20 + i) * 0.2 : 0);
        t.rot[2] = Math.cos(time * 1.7 + i * 2) * 0.3;
        J[`tt${i}`].rot[0] = Math.sin(time * 2.6 + i * 1.3) * 0.5;
      }
    }
    const root = multiply(translation(x, y, z), rotationY(heading));
    for (const q of this.parts) {
      const parent = q.parent ? q.parent.world : root;
      let local = translation(q.at[0], q.at[1] + q.lift, q.at[2]);
      if (q.rot[1]) local = multiply(local, rotationY(q.rot[1]));
      if (q.rot[0]) local = multiply(local, rotationX(q.rot[0]));
      if (q.rot[2]) local = multiply(local, rotationZ(q.rot[2]));
      q.world = multiply(parent, local);
      renderer.drawMesh(q.mesh, q.world);
    }
    this.joint.held.world = this.held.world;
  }
}
