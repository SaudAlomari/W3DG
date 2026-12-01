// The player: keyboard + mouse input, movement and collision, plus the
// visible body (a Character) that shows in third person.
//
// Controls
//   WASD          move / strafe
//   Mouse         look (click the screen to capture the mouse, Esc to release)
//   Arrow keys    fallback: up/down move, left/right turn
//   Shift         run
//   Left click    swing the sword (F also works)

import { resolveCircle } from './collide.js';
import { Character, PLAYER_LOOK, SWING_HIT } from './character.js';
import { swordMesh } from './sword.js';
import { blobShadow, translationXZ } from './npc.js';

const EYE_HEIGHT = 1.6;
const RADIUS = 0.35;        // how close the player's body can get to things
const WALK = 3.2, RUN = 6;  // metres per second
const TURN = 2.4;           // radians per second for arrow-key turning
const MOUSE = 0.0025;       // radians per pixel of mouse movement
const MAX_PITCH = 1.45;     // a bit under 90 degrees
const BODY_TURN = 11;       // radians per second the body turns to face where it's going
const STRIDE_WALK = 0.62, STRIDE_RUN = 1.05; // metres per step
const SWING_TIME = 0.6;     // seconds for one sword swing
// First person: the body is drawn this far behind the eye, so the camera
// sits where the face would be (in front of the chest) instead of inside
// the neck. Looking down pushes it a bit further so you see your chest and
// feet rather than the inside of your collar.
const FP_BACK = 0.02, FP_BACK_DOWN = 0.16;
const NO_HEAD = new Set(['head']);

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
    this.character.hold(swordMesh());
    this.attack = -1;       // swing progress 0..1, or -1 when not swinging
    this.queued = false;    // another swing asked for mid-swing
    this.struck = false;    // true on the frame the blade cuts
    this.heading = this.yaw + Math.PI;
    this.walk = 0;          // idle/walk blend
    this.run = 0;           // walk/run blend
    this.phase = 0;         // walk-cycle phase
    this.time = 0;
    this.headYaw = 0;
    this.view = 'first';    // set by main.js: 'first' | 'shoulder' | 'free'; changes how the body turns
    this.keys = new Set();
    this.canvas = canvas;

    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'KeyF' && !e.repeat) this.swing();
      if (e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('click', () => {
      if (document.pointerLockElement !== canvas) canvas.requestPointerLock?.();
    });
    // Only swing once the mouse is captured, so the click that captures it
    // doesn't also attack.
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0 && this.locked) this.swing();
    });
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      this.yaw -= e.movementX * MOUSE;
      this.pitch -= e.movementY * MOUSE;
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch));
    });
  }

  // Start a swing, or queue the next one if we're already late in this one.
  swing() {
    if (this.attack < 0) this.attack = 0;
    else if (this.attack > 0.5) this.queued = true;
  }

  get locked() {
    return document.pointerLockElement === this.canvas;
  }

  update(dt, colliders) {
    const k = this.keys;
    this.time += dt;
    this.struck = false;
    if (this.attack >= 0) {
      const before = this.attack;
      this.attack += dt / SWING_TIME;
      if (before < SWING_HIT && this.attack >= SWING_HIT) this.struck = true;
      if (this.attack >= 1) {
        this.attack = this.queued ? 0 : -1;
        this.queued = false;
      }
    }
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
      // Free third person: the body turns to face the way it's moving.
      if (this.view === 'free') this.turnBody(Math.atan2(dx, dz), dt);
    } else {
      // Ease the bob back to rest.
      this.bob += (Math.round(this.bob / Math.PI) * Math.PI - this.bob) * Math.min(1, dt * 8);
    }
    // First person: the body always faces where you look. Shoulder view:
    // same, but turned quickly rather than snapped, so switching in from the
    // free view swings the body round instead of popping. Free view: the body
    // keeps whatever way it faces, swings included (they go where you face,
    // not where the camera points).
    if (this.view === 'first') this.heading = wrap(this.yaw + Math.PI);
    else if (this.view === 'shoulder') this.turnBody(this.yaw + Math.PI, dt * 3);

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

  // Draw the body and its shadow. `firstPerson` (0..1) slides the body back
  // behind the eye (see FP_BACK); `hideHead` leaves the head out when the
  // camera is inside it.
  draw(renderer, firstPerson = 0, hideHead = false) {
    renderer.drawMesh(blobShadow(), translationXZ(this.x, this.z));
    this.character.pose({
      walk: this.walk, run: this.run, phase: this.phase, time: this.time,
      headYaw: this.headYaw, headPitch: -this.pitch * 0.45, seed: PLAYER_LOOK.seed,
      attack: this.attack,
    });
    const down = Math.max(0, -this.pitch) / MAX_PITCH;
    // Walking and running lean the chest forward (see Character.pose), so
    // pull back by about that much to keep it out from under the camera.
    const lean = 0.5 * (0.06 + 0.16 * this.run) * this.walk;
    const back = firstPerson * (FP_BACK + FP_BACK_DOWN * down * down * down + lean);
    const bx = this.x - Math.sin(this.heading) * back, bz = this.z - Math.cos(this.heading) * back;
    this.character.draw(renderer, bx, bz, this.heading, 0, hideHead ? NO_HEAD : null);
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
