// The player: keyboard + mouse input, movement and collision, plus the
// visible body (a Character) that shows in third person.
//
// Controls
//   WASD          move / strafe
//   Mouse         look (click the screen to capture the mouse, Esc to release)
//   Arrow keys    fallback: up/down move, left/right turn
//   Shift         run

import { resolveCircle } from './collide.js';
import { Character, PLAYER_LOOK } from './character.js';
import { blobShadow, translationXZ } from './npc.js';

const EYE_HEIGHT = 1.6;
const RADIUS = 0.35;        // how close the player's body can get to things
const WALK = 3.2, RUN = 6;  // metres per second
const TURN = 2.4;           // radians per second for arrow-key turning
const MOUSE = 0.0025;       // radians per pixel of mouse movement
const MAX_PITCH = 1.45;     // a bit under 90 degrees
const BODY_TURN = 11;       // radians per second the body turns to face where it's going
const STRIDE_WALK = 0.62, STRIDE_RUN = 1.05; // metres per step

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const approach = (v, target, rate, dt) => v + (target - v) * Math.min(1, rate * dt);

export class Player {
  constructor(canvas, spawn) {
    this.x = spawn.x;
    this.z = spawn.z;
    this.yaw = spawn.yaw;   // 0 looks down -Z; positive turns left
    this.pitch = 0;
    this.bob = 0;           // head-bob phase
    // Body (seen in third person). heading 0 faces +Z, like the NPCs.
    this.character = new Character(PLAYER_LOOK);
    this.heading = this.yaw + Math.PI;
    this.walk = 0;          // idle/walk blend
    this.run = 0;           // walk/run blend
    this.phase = 0;         // walk-cycle phase
    this.time = 0;
    this.headYaw = 0;
    this.thirdPerson = false; // set by main.js; changes how the body turns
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
    this.time += dt;
    const ox = this.x, oz = this.z;
    const running = k.has('ShiftLeft') || k.has('ShiftRight');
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
      const speed = (running ? RUN : WALK) * dt / len;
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
      // Third person: the body turns to face the way it's moving.
      if (this.thirdPerson) this.turnBody(Math.atan2(dx, dz), dt);
    } else {
      // Ease the bob back to rest.
      this.bob += (Math.round(this.bob / Math.PI) * Math.PI - this.bob) * Math.min(1, dt * 8);
    }
    // First person: the body always faces where you look.
    if (!this.thirdPerson) this.heading = wrap(this.yaw + Math.PI);

    // Animation, driven by distance actually covered so feet don't slide
    // along walls.
    const moved = Math.hypot(this.x - ox, this.z - oz);
    this.walk = approach(this.walk, moved > 0.3 * dt ? 1 : 0, 7, dt);
    this.run = approach(this.run, running && moved > 0.3 * dt ? 1 : 0, 5, dt);
    const stride = STRIDE_WALK + (STRIDE_RUN - STRIDE_WALK) * this.run;
    this.phase += (moved / stride) * Math.PI;
    if (this.walk < 0.02) this.phase = approach(this.phase, Math.round(this.phase / Math.PI) * Math.PI, 4, dt);

    // Head follows the camera's aim, unless that's somewhere behind us.
    const aim = wrap(this.yaw + Math.PI - this.heading);
    this.headYaw = approach(this.headYaw, Math.abs(aim) < 1.9 ? Math.max(-0.9, Math.min(0.9, aim)) : 0, 6, dt);
  }

  turnBody(target, dt) {
    const turn = wrap(target - this.heading);
    this.heading = wrap(this.heading + Math.sign(turn) * Math.min(Math.abs(turn), BODY_TURN * dt));
  }

  // Draw the body and its shadow.
  draw(renderer) {
    renderer.drawMesh(blobShadow(), translationXZ(this.x, this.z));
    this.character.pose({
      walk: this.walk, run: this.run, phase: this.phase, time: this.time,
      headYaw: this.headYaw, headPitch: -this.pitch * 0.45, seed: PLAYER_LOOK.seed,
    });
    this.character.draw(renderer, this.x, this.z, this.heading);
  }

  // Push the player out of anything it overlaps (see collide.js).
  resolve(colliders) {
    resolveCircle(this, RADIUS, colliders);
  }

  // Head position. `thirdBlend` (0..1) fades out the head bob, which only
  // makes sense when looking out of your own eyes.
  eye(thirdBlend = 0) {
    return [this.x, EYE_HEIGHT + Math.sin(this.bob) * 0.035 * (1 - thirdBlend), this.z];
  }

  forward() {
    const cp = Math.cos(this.pitch);
    return [-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp];
  }
}
