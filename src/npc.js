// Wandering NPCs: a Character plus a tiny bit of behaviour.
//
// Each NPC alternates between standing idle and strolling to a random spot
// it can reach in a straight line. If the player comes close it stops,
// turns its head (and, if needed, its body) to watch them, then carries on
// once they leave. NPCs collide with the scenery, the player and each other.

import { Character } from './character.js';
import { Mesh } from './mesh.js';
import { Texture } from './texture.js';
import { resolveCircle, isFree, isPathClear } from './collide.js';

const RADIUS = 0.3;
const WALK_SPEED = 1.25;    // metres per second
const TURN_SPEED = 3.5;     // radians per second
const STRIDE = 0.62;        // metres per step (half a walk cycle)
const NOTICE = 3.2;         // metres: how close the player must be to be watched
const AREA = 18.5;          // wander inside this square (the courtyard)

// Wrap an angle to -π..π.
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const approach = (v, target, rate, dt) => v + (target - v) * Math.min(1, rate * dt);

// A dark disc under each character so they look planted on the ground.
let shadowMesh = null;
export function blobShadow() {
  if (shadowMesh) return shadowMesh;
  const tex = new Texture(8);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) tex.set(x, y, 34, 38, 32);
  const m = new Mesh(tex);
  const n = 8, r = 0.36, c = m.addVertex(0, 0.015, 0, 0.5, 0.5);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, b = ((k + 1) / n) * Math.PI * 2;
    // Counter-clockwise seen from above.
    m.addTri(c,
      m.addVertex(Math.cos(a) * r, 0.015, -Math.sin(a) * r, 0.5, 0.5),
      m.addVertex(Math.cos(b) * r, 0.015, -Math.sin(b) * r, 0.5, 0.5));
  }
  shadowMesh = m.computeBounds();
  return m;
}

export class NPC {
  constructor(look, x, z, heading = 0, scale = 1) {
    this.character = new Character(look, scale);
    this.seed = look.seed;
    this.x = x;
    this.z = z;
    this.heading = heading;      // 0 faces +Z
    this.collider = { type: 'circle', x, z, r: RADIUS };
    this.state = 'idle';
    this.timer = 1 + (look.seed % 3);
    this.target = null;
    this.walk = 0;               // 0..1 blend between idle and walk poses
    this.phase = 0;
    this.headYaw = 0;
    this.headPitch = 0;
    this.stuckTimer = 0;
    this.lastDist = 0;
    this.time = look.seed * 10;
    this.watching = false;
    this.flinch = 0;             // 0..1, recoil from a sword hit
    this.push = [0, 0];          // knockback velocity, metres per second
    this.rand = mulberry(look.seed * 7919);
  }

  // Pick a reachable spot a few metres away, or null if none turned up.
  pickTarget(colliders) {
    for (let i = 0; i < 24; i++) {
      const tx = (this.rand() * 2 - 1) * AREA, tz = (this.rand() * 2 - 1) * AREA;
      const d = Math.hypot(tx - this.x, tz - this.z);
      if (d < 3 || d > 13) continue;
      if (!isFree(tx, tz, RADIUS + 0.4, colliders)) continue;
      if (!isPathClear(this.x, this.z, tx, tz, RADIUS + 0.15, colliders)) continue;
      return { x: tx, z: tz };
    }
    return null;
  }

  // `staticColliders`: the scenery. `others`: dynamic colliders (player and
  // other NPCs). `player`: used for noticing.
  update(dt, staticColliders, others, player) {
    this.time += dt;
    const px = player.x - this.x, pz = player.z - this.z;
    const playerDist = Math.hypot(px, pz);
    const toPlayer = wrap(Math.atan2(px, pz) - this.heading);
    this.watching = playerDist < (this.watching ? NOTICE + 0.8 : NOTICE);

    let desired = this.heading, speed = 0;
    if (this.watching) {
      // Stop and look. Turn the body only if the head can't reach.
      if (this.state === 'walk') { this.state = 'idle'; this.timer = 1.5; }
      if (Math.abs(toPlayer) > 0.9) desired = this.heading + toPlayer;
    } else if (this.state === 'idle') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.target = this.pickTarget(staticColliders);
        if (this.target) {
          this.state = 'walk';
          this.stuckTimer = 0;
          this.lastDist = Infinity;
        } else {
          this.timer = 1;
        }
      }
    }
    if (this.state === 'walk' && this.target) {
      const tx = this.target.x - this.x, tz = this.target.z - this.z;
      const dist = Math.hypot(tx, tz);
      desired = Math.atan2(tx, tz);
      // Slow down while turning so it doesn't moonwalk sideways.
      speed = WALK_SPEED * Math.max(0, Math.cos(wrap(desired - this.heading)));
      // Give up if we stop making progress (blocked by the player, say).
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.5) {
        if (this.lastDist - dist < 0.3) this.stop(1 + this.rand() * 2);
        this.lastDist = dist;
        this.stuckTimer = 0;
      }
      if (dist < 0.4) this.stop(2 + this.rand() * 4);
    }

    // Turn toward the desired heading at a steady rate.
    const turn = wrap(desired - this.heading);
    this.heading = wrap(this.heading + Math.sign(turn) * Math.min(Math.abs(turn), TURN_SPEED * dt));

    // Move and collide.
    const ox = this.x, oz = this.z;
    if (this.flinch > 0) {
      speed = 0;
      this.x += this.push[0] * dt;
      this.z += this.push[1] * dt;
      this.push[0] = approach(this.push[0], 0, 7, dt);
      this.push[1] = approach(this.push[1], 0, 7, dt);
      this.flinch = Math.max(0, this.flinch - dt * 2.2);
    }
    if (speed > 0) {
      this.x += Math.sin(this.heading) * speed * dt;
      this.z += Math.cos(this.heading) * speed * dt;
    }
    resolveCircle(this, RADIUS, staticColliders);
    resolveCircle(this, RADIUS, others, this.collider);
    this.collider.x = this.x;
    this.collider.z = this.z;
    const moved = Math.hypot(this.x - ox, this.z - oz);

    // Animation: the walk cycle advances with distance actually covered, so
    // feet don't slide. Turning on the spot shuffles the feet a little.
    const stepping = moved > 0.2 * dt || Math.abs(turn) > 0.3;
    this.walk = approach(this.walk, stepping ? 1 : 0, 6, dt);
    this.phase += (moved / STRIDE) * Math.PI + (speed === 0 && Math.abs(turn) > 0.3 ? dt * 6 : 0);
    if (this.walk < 0.02) this.phase = approach(this.phase, Math.round(this.phase / Math.PI) * Math.PI, 4, dt);

    // Head: watch the player, otherwise glance around now and then.
    let lookYaw = 0, lookPitch = 0;
    if (this.watching) {
      lookYaw = Math.max(-1, Math.min(1, toPlayer));
      lookPitch = -Math.atan2(player.eye()[1] - 1.65, playerDist) * 0.6;
    } else if (this.state === 'idle') {
      lookYaw = Math.sin(this.time * 0.45) * Math.sin(this.time * 0.17 + this.seed) * 0.9;
      lookPitch = 0.05 * Math.sin(this.time * 0.3);
    }
    this.headYaw = approach(this.headYaw, lookYaw, 5, dt);
    this.headPitch = approach(this.headPitch, lookPitch, 5, dt);
  }

  // Struck by the player's sword, coming from direction (dx, dz) (unit
  // vector from the player to us). Stagger back and turn to face them.
  hit(dx, dz) {
    this.flinch = 1;
    this.push = [dx * 3.2, dz * 3.2];
    this.heading = Math.atan2(-dx, -dz);
    this.stop(1.2);
  }

  stop(seconds) {
    this.state = 'idle';
    this.timer = seconds;
    this.target = null;
  }

  draw(renderer) {
    renderer.drawMesh(blobShadow(), translationXZ(this.x, this.z));
    this.character.pose({
      walk: this.walk, phase: this.phase, time: this.time,
      headYaw: this.headYaw, headPitch: this.headPitch, seed: this.seed,
      flinch: this.flinch,
    });
    this.character.draw(renderer, this.x, this.z, this.heading);
  }
}

export function translationXZ(x, z) {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  m[12] = x; m[14] = z;
  return m;
}

// Small seeded random number generator, so each NPC wanders its own way.
function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
