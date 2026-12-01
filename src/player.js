// First-person player: keyboard + mouse input, movement and collision.
//
// Controls
//   WASD          move / strafe
//   Mouse         look (click the screen to capture the mouse, Esc to release)
//   Arrow keys    fallback: up/down move, left/right turn
//   Shift         run

import { resolveCircle } from './collide.js';

const EYE_HEIGHT = 1.6;
const RADIUS = 0.35;        // how close the player's body can get to things
const WALK = 3.2, RUN = 6;  // metres per second
const TURN = 2.4;           // radians per second for arrow-key turning
const MOUSE = 0.0025;       // radians per pixel of mouse movement
const MAX_PITCH = 1.45;     // a bit under 90 degrees

export class Player {
  constructor(canvas, spawn) {
    this.x = spawn.x;
    this.z = spawn.z;
    this.yaw = spawn.yaw;   // 0 looks down -Z; positive turns left
    this.pitch = 0;
    this.bob = 0;           // head-bob phase
    this.keys = new Set();
    this.canvas = canvas;

    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('click', () => {
      if (document.pointerLockElement !== canvas) canvas.requestPointerLock?.();
    });
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      this.yaw -= e.movementX * MOUSE;
      this.pitch -= e.movementY * MOUSE;
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch));
    });
  }

  get locked() {
    return document.pointerLockElement === this.canvas;
  }

  update(dt, colliders) {
    const k = this.keys;
    if (k.has('ArrowLeft')) this.yaw += TURN * dt;
    if (k.has('ArrowRight')) this.yaw -= TURN * dt;

    let fwd = 0, side = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) fwd += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) fwd -= 1;
    if (k.has('KeyD')) side += 1;
    if (k.has('KeyA')) side -= 1;

    const moving = fwd !== 0 || side !== 0;
    if (moving) {
      const len = Math.hypot(fwd, side);
      const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? RUN : WALK) * dt / len;
      const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
      // Forward is (-sin yaw, -cos yaw); right is (cos yaw, -sin yaw).
      const dx = (-sy * fwd + cy * side) * speed;
      const dz = (-cy * fwd - sy * side) * speed;
      // Move in small steps so a fast frame can't tunnel through a thin wall.
      const steps = Math.ceil(Math.hypot(dx, dz) / (RADIUS * 0.5));
      for (let i = 0; i < steps; i++) {
        this.x += dx / steps;
        this.z += dz / steps;
        this.resolve(colliders);
      }
      this.bob += Math.hypot(dx, dz) * 2.8; // phase advances with distance walked
    } else {
      // Ease the bob back to rest.
      this.bob += (Math.round(this.bob / Math.PI) * Math.PI - this.bob) * Math.min(1, dt * 8);
    }
  }

  // Push the player out of anything it overlaps (see collide.js).
  resolve(colliders) {
    resolveCircle(this, RADIUS, colliders);
  }

  eye() {
    return [this.x, EYE_HEIGHT + Math.sin(this.bob) * 0.035, this.z];
  }

  forward() {
    const cp = Math.cos(this.pitch);
    return [-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp];
  }
}
