// View camera. Three views, cycled with V:
//
//   1  First person: out of your own eyes.
//   2  Shoulder (locked third person): a close camera just off the right
//      shoulder. The body always faces where the camera looks, so moving
//      works exactly like first person (A/D strafe, mouse turns you).
//   3  Free third person: a wider chase camera; the body turns to face the
//      way it's walking, independent of the camera.
//
// In both third-person views the camera sits behind the player and to the
// right, looking the same way the mouse aims. A path is marched from the
// player's head out to where the camera wants to be; if it hits a wall (or
// the ground, or the hut's roof from inside) the camera is pulled in to just
// before the hit, so it never ends up inside scenery. Pulling in is instant,
// easing back out is gradual, so it doesn't pump in and out.
//
// Switching views slides the camera along that same ray rather than
// cutting, so you see yourself step out of (or into) your own head.

import { groundY } from './terrain.js';
import { nearestOnBox } from './collide.js';

// Is (x, z) under a ceiling ({ x0, z0, x1, z1 } or turned: { x, z, hx, hz, c, s })?
export function underCeiling(c, x, z) {
  if (c.hx === undefined) return x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1;
  const dx = x - c.x, dz = z - c.z;
  return Math.abs(dx * c.c + dz * c.s) < c.hx && Math.abs(-dx * c.s + dz * c.c) < c.hz;
}

// Camera offsets from the head, per third-person view (metres).
const FREE = { back: 2.7, side: 0.55, up: 0.3 };
const SHOULDER = { back: 1.75, side: 0.5, up: 0.2 };
export const VIEWS = ['first', 'shoulder', 'free'];
export const VIEW_NAMES = { first: 'first person', shoulder: 'shoulder', free: 'free third person' };
const RADIUS = 0.15;  // how close the camera may get to a surface (just over the near plane)
const STEP = 0.05;    // ray-march step, metres
const MIN_BODY = 0.3;  // closer than this and the head is hidden (the camera would be inside it)

const approach = (v, target, rate, dt) => v + (target - v) * Math.min(1, rate * dt);
const smooth = (t) => t * t * (3 - 2 * t);

export class ViewCamera {
  constructor() {
    this.mode = 'first';
    this.blend = 0;     // 0 = first person, 1 = third person (animated)
    this.tight = 0;     // 0 = free camera offsets, 1 = shoulder offsets (animated)
    this.reachSide = 1; // unobstructed fraction of the sideways leg (smoothed)
    this.reach = 1;     // unobstructed fraction of the backward leg (smoothed)
    this.distance = 0;  // current head-to-camera distance
    this.aiming = false;
    this.ride = 0;      // 0..1: on a horse, the third-person camera sits further back and higher
  }

  // The view actually in use. Aiming the bow from the free view borrows the
  // shoulder view (main.js sets `aiming`); the chosen mode comes back after.
  get active() {
    return this.aiming && this.mode === 'free' ? 'shoulder' : this.mode;
  }

  get third() {
    return this.mode !== 'first';
  }

  // Next view in the cycle: first -> shoulder -> free -> first.
  cycle() {
    this.mode = VIEWS[(VIEWS.indexOf(this.mode) + 1) % VIEWS.length];
  }

  // Returns { eye, forward, firstPerson, hideHead }. The body is always
  // drawn; in first person it's shifted back behind the eye and the head is
  // left out.
  update(dt, player, scene) {
    this.blend = approach(this.blend, this.third ? 1 : 0, 7, dt);
    if (Math.abs(this.blend - (this.third ? 1 : 0)) < 0.002) this.blend = this.third ? 1 : 0;
    // Shoulder <-> free slides between the two offsets. Coming out of first
    // person, jump straight to the target view's offsets (the blend above
    // already animates that) so it doesn't swing through the other one.
    const mode = this.active;
    const tightTarget = mode === 'shoulder' ? 1 : mode === 'free' ? 0 : this.tight;
    this.tight = this.blend === 0 ? tightTarget : approach(this.tight, tightTarget, 6, dt);
    if (Math.abs(this.tight - tightTarget) < 0.002) this.tight = tightTarget;

    this.ride = approach(this.ride, player.mount ? 1 : 0, 3, dt);
    const head = player.eye(this.blend);
    const f = player.forward();
    if (this.blend === 0) {
      this.distance = 0;
      return { eye: head, forward: f, firstPerson: 1, hideHead: true };
    }

    // Where the camera would like to be: first out to the side and up (over
    // the shoulder), then straight back along the aim. Marching the two legs
    // separately means that with your back to a wall the camera still sits
    // beside your head instead of filling the screen with the back of it.
    const t = smooth(this.tight);
    const BACK = FREE.back + (SHOULDER.back - FREE.back) * t + (1.5 - 0.6 * t) * this.ride;
    const SIDE = FREE.side + (SHOULDER.side - FREE.side) * t;
    const UP = FREE.up + (SHOULDER.up - FREE.up) * t + 0.35 * this.ride;
    const sy = Math.sin(player.yaw), cy = Math.cos(player.yaw);
    const side = [cy * SIDE, UP, -sy * SIDE];
    const back = [-f[0] * BACK, -f[1] * BACK, -f[2] * BACK];

    const k = smooth(this.blend);
    const fs = march(head, side, head[1], scene);
    this.reachSide = fs < this.reachSide ? fs : approach(this.reachSide, fs, 3, dt);
    const shoulder = add(head, side, Math.min(k, this.reachSide));
    const fb = march(shoulder, back, head[1], scene);
    this.reach = fb < this.reach ? fb : approach(this.reach, fb, 3, dt);
    const eye = add(shoulder, back, Math.min(k, this.reach));
    this.distance = Math.hypot(eye[0] - head[0], eye[1] - head[1], eye[2] - head[2]);
    return { eye, forward: f, firstPerson: 1 - k, hideHead: this.distance < MIN_BODY };
  }
}

const add = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];

// March from `from` along `dir`; returns the fraction of `dir` that is free.
function march(from, dir, headY, scene) {
  const n = Math.max(1, Math.ceil(Math.hypot(dir[0], dir[1], dir[2]) / STEP));
  for (let i = 1; i <= n; i++) {
    const p = add(from, dir, i / n);
    if (blocked(p[0], p[1], p[2], headY, scene)) return Math.max(0, (i - 1) / n - 0.02);
  }
  return 1;
}

// Is a camera at (x, y, z) too close to anything? `fromY` is the head height
// (used so a ceiling only counts when the player is under it).
function blocked(x, y, z, fromY, scene) {
  if (y < groundY(x, z) + RADIUS + 0.05) return true; // ground
  for (const c of scene.colliders) {
    if (y - RADIUS > (c.h ?? Infinity)) continue; // passing over it
    if (c.type === 'circle') {
      const min = c.r + RADIUS;
      if ((x - c.x) ** 2 + (z - c.z) ** 2 < min * min) return true;
    } else {
      const [cx, cz, inside] = nearestOnBox(c, x, z);
      if (inside || (x - cx) ** 2 + (z - cz) ** 2 < RADIUS * RADIUS) return true;
    }
  }
  for (const c of scene.ceilings) {
    if (fromY < c.y && y + RADIUS > c.y && underCeiling(c, x, z)) return true;
  }
  return false;
}

