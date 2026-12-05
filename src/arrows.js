// Arrows in flight and arrows stuck in things.
//
// An arrow is a point (its nock) with a velocity; the head is ARROW_LEN
// ahead along the velocity. Each frame it falls a little under gravity and
// the head is swept along its path in short steps; the first thing it
// meets (the ground, scenery, or a person) stops it. In scenery it sticks
// where it hit and stays a while; in a person it sticks in whichever body
// part it struck, and moves with them as they flinch and walk away.
//
// "People" here are bodies: the player and the NPCs (see combat.js). An
// arrow never hits whoever shot it, and hurts whoever it hits by its
// `damage`. Arrows that hit the player don't stay stuck (they'd poke into
// the first-person camera).

import { arrowMesh, arrowMatrix, ARROW_LEN } from './bow.js';
import { multiply, translation, rotationY } from './math.js';
import { transformPoint } from './character.js';
import { strike, canHurt } from './combat.js';
import { groundY } from './terrain.js';
import { nearestOnBox } from './collide.js';
import { sfx } from './sound.js';

export const GRAVITY = 9.8;
const STEP = 0.08;          // metres between collision checks along the path
const FLY_TIME = 4;         // seconds before a miss is given up on
const STUCK_TIME = 25;      // seconds a stuck arrow stays
const MAX_STUCK = 40;
const BURY = 0.12;          // how deep the head sinks in
const NPC_R = 0.3, NPC_H = 1.78;

// What, if anything, is at world point p? Returns { body } for a living
// person (other than `ignore`), { world: true } for scenery or the ground,
// or null.
export function pointHit(p, scene, bodies, ignore = null) {
  const [x, y, z] = p;
  if (y <= groundY(x, z)) return { world: true };
  for (const b of bodies) {
    // Someone the shooter can't hurt: the arrow (or fire) passes through.
    if (b === ignore || !b.alive || (ignore && !canHurt(ignore, b))) continue;
    const s = b.character.scale, r = b.character.hitR ?? NPC_R * s;
    if ((x - b.x) ** 2 + (z - b.z) ** 2 < r * r && y < groundY(b.x, b.z) + (b.character.hitH ?? NPC_H * s)) return { body: b };
  }
  for (const c of (scene.collidersAt ? scene.collidersAt(x, z) : scene.colliders)) {
    if (y > (c.h ?? Infinity)) continue;
    if (c.type === 'circle') {
      if ((x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r) return { world: true };
    } else if (nearestOnBox(c, x, z)[2]) {
      return { world: true };
    }
  }
  return null;
}

// March a ray from `from` along unit `dir`; returns the distance to the
// first hit, or `max`. Used to find what the reticle is over.
export function rayDistance(from, dir, scene, bodies, start = 0, max = 60, ignore = null) {
  for (let t = start; t < max; t += 0.1) {
    if (pointHit([from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t], scene, bodies, ignore)) return t;
  }
  return max;
}

// Inverse of a rotation + translation matrix.
function invertRigid(m) {
  const r = new Float32Array(16);
  r[0] = m[0]; r[1] = m[4]; r[2] = m[8];
  r[4] = m[1]; r[5] = m[5]; r[6] = m[9];
  r[8] = m[2]; r[9] = m[6]; r[10] = m[10];
  r[12] = -(m[0] * m[12] + m[1] * m[13] + m[2] * m[14]);
  r[13] = -(m[4] * m[12] + m[5] * m[13] + m[6] * m[14]);
  r[14] = -(m[8] * m[12] + m[9] * m[13] + m[10] * m[14]);
  r[15] = 1;
  return r;
}

const NOBODY = [];

export class Arrows {
  constructor() {
    this.flying = [];  // { p, v, age, owner, damage }
    this.stuck = [];   // { matrix } or { part, local }, plus age
  }

  // Loose an arrow with its nock at `pos` and velocity `vel`, shot by
  // `owner`, doing `damage` to whoever it hits.
  fire(pos, vel, owner = null, damage = 0) {
    this.flying.push({ p: pos.slice(), v: vel.slice(), age: 0, owner, damage });
    sfx.at('twang', pos[0], pos[1], pos[2]);
  }

  // An arrow someone else's browser loosed (main.js), just to see it fly:
  // it hits nobody, only sticks where it lands.
  show(pos, vel) {
    this.flying.push({ p: pos.slice(), v: vel.slice(), age: 0, owner: null, damage: 0, ghost: true });
    sfx.at('twang', pos[0], pos[1], pos[2]);
  }

  // Forget arrows stuck in this character (it's gone).
  drop(character) {
    this.stuck = this.stuck.filter((s) => !s.part || !character.parts.includes(s.part));
  }

  update(dt, scene, bodies) {
    for (const s of this.stuck) s.age += dt;
    this.stuck = this.stuck.filter((s) => s.age < STUCK_TIME).slice(-MAX_STUCK);

    this.flying = this.flying.filter((a) => {
      a.age += dt;
      if (a.age > FLY_TIME) return false;
      const v = a.v;
      const old = this.head(a);
      a.p = [a.p[0] + v[0] * dt, a.p[1] + v[1] * dt - 0.5 * GRAVITY * dt * dt, a.p[2] + v[2] * dt];
      v[1] -= GRAVITY * dt;
      const now = this.head(a);
      const d = [now[0] - old[0], now[1] - old[1], now[2] - old[2]];
      const n = Math.max(1, Math.ceil(Math.hypot(...d) / STEP));
      for (let i = 1; i <= n; i++) {
        const q = [old[0] + d[0] * i / n, old[1] + d[1] * i / n, old[2] + d[2] * i / n];
        const hit = pointHit(q, scene, a.ghost ? NOBODY : bodies, a.owner);
        if (hit) {
          this.stick(a, q, hit);
          return false;
        }
      }
      return true;
    });
  }

  head(a) {
    const s = ARROW_LEN / Math.hypot(...a.v);
    return [a.p[0] + a.v[0] * s, a.p[1] + a.v[1] * s, a.p[2] + a.v[2] * s];
  }

  // The head reached `q` and struck something: sink it in a little and
  // leave it there.
  stick(a, q, hit) {
    const len = Math.hypot(...a.v);
    const u = [a.v[0] / len, a.v[1] / len, a.v[2] / len];
    const nock = [q[0] - u[0] * (ARROW_LEN - BURY), q[1] - u[1] * (ARROW_LEN - BURY), q[2] - u[2] * (ARROW_LEN - BURY)];
    const matrix = arrowMatrix(nock, u);
    if (!hit.body) sfx.at('thunk', q[0], q[1], q[2]);
    if (hit.body) {
      const npc = hit.body;
      const h = Math.hypot(u[0], u[2]) || 1;
      const before = npc.heading;
      strike(npc, { amount: a.damage, dx: u[0] / h, dz: u[2] / h, by: a.owner, kind: 'arrow' });
      if (npc.isPlayer) return;
      // Stick it in the nearest body part, so it rides along with them. The
      // hit turns them to face the shot straight away, so the part's last
      // drawn position is turned the same way before attaching.
      let best = null, bestD = Infinity;
      for (const part of npc.character.parts) {
        if (!part.world || part.name === 'held') continue;
        const o = transformPoint(part.world, part.mesh.center);
        const dd = (o[0] - q[0]) ** 2 + (o[1] - q[1]) ** 2 + (o[2] - q[2]) ** 2;
        if (dd < bestD) { bestD = dd; best = part; }
      }
      if (best) {
        const turn = multiply(translation(npc.x, 0, npc.z),
          multiply(rotationY(npc.heading - before), translation(-npc.x, 0, -npc.z)));
        const world = multiply(turn, best.world);
        this.stuck.push({ part: best, local: multiply(invertRigid(world), matrix), age: 0 });
        return;
      }
    }
    this.stuck.push({ matrix, age: 0 });
  }

  draw(renderer) {
    const mesh = arrowMesh();
    for (const a of this.flying) renderer.drawMesh(mesh, arrowMatrix(a.p, a.v));
    for (const s of this.stuck) {
      renderer.drawMesh(mesh, s.part ? multiply(s.part.world, s.local) : s.matrix);
    }
  }
}

