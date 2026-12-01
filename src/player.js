// The player: keyboard + mouse input, movement and collision, plus the
// visible body (a Character) that shows in third person.
//
// Controls
//   WASD          move / strafe
//   Mouse         look (click the screen to capture the mouse, Esc to release)
//   Arrow keys    fallback: up/down move, left/right turn
//   Shift         run
//   Left click    sword: swing. Bow: hold to draw and aim, release to shoot.
//                 (F does the same.)
//   Right click   hold to block. With the bow drawn, cancels the shot.
//   Q / wheel     switch between sword and bow

import { resolveCircle } from './collide.js';
import { Character, PLAYER_LOOK, SWING_HIT } from './character.js';
import { swordMesh } from './sword.js';
import { bowMesh, BOW_TIPS, arrowMesh, arrowMatrix, ribbon } from './bow.js';
import { transformPoint } from './character.js';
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
const DRAW_TIME = 0.75;     // seconds to pull the bow to full draw
const SHOT_HOLD = 0.35;     // seconds the bow stays up after a shot
const AIM_SPEED = 0.5, BLOCK_SPEED = 0.6; // walking speed while aiming / blocking
export const WEAPONS = ['sword', 'bow'];
// First person: the body is drawn this far behind the eye, so the camera
// sits where the face would be (in front of the chest) instead of inside
// the neck. Looking down pushes it a bit further so you see your chest and
// feet rather than the inside of your collar.
const FP_BACK = 0.02, FP_BACK_DOWN = 0.16;
const NO_HEAD = new Set(['head']);
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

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
    this.weapon = 'sword';
    this.character.hold(swordMesh(), 'R');
    this.attack = -1;       // swing progress 0..1, or -1 when not swinging
    this.queued = false;    // another swing asked for mid-swing
    this.struck = false;    // true on the frame the blade cuts
    // Blocking and the bow.
    this.primary = false;   // left mouse (or F) is held
    this.secondary = false; // right mouse is held
    this.blockAmt = 0;      // 0..1, eased in and out of the guard pose
    this.aiming = false;    // bow raised and drawing
    this.cancelled = false; // aim cancelled; wait for left mouse to come up
    this.drawAmt = 0;       // 0..1 how far the string is pulled
    this.loaded = false;    // an arrow is on the string
    this.aimAmt = 0;        // 0..1 how far the bow is raised
    this.afterShot = 0;     // seconds left holding the bow up after a shot
    this.shot = null;       // set on the frame an arrow is loosed: { power }
    this.nock = null;       // world position of the nocked arrow's end (from draw)
    this.heading = this.yaw + Math.PI;
    this.walk = 0;          // idle/walk blend
    this.run = 0;           // walk/run blend
    this.phase = 0;         // walk-cycle phase
    this.time = 0;
    this.headYaw = 0;
    this.view = 'first';    // set by main.js: 'first' | 'shoulder' | 'free'; changes how the body turns
    this.keys = new Set();
    this.lastWheel = 0;
    this.canvas = canvas;

    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'KeyF' && !e.repeat) this.primaryDown();
      if (e.code === 'KeyQ' && !e.repeat) this.switchWeapon(1);
      if (e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyF') this.primaryUp();
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.secondary = false;
      this.primaryUp(true);
    });

    canvas.addEventListener('click', () => {
      if (document.pointerLockElement !== canvas) canvas.requestPointerLock?.();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // Only act once the mouse is captured, so the click that captures it
    // doesn't also attack.
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) this.primaryDown();
      if (e.button === 2) this.secondaryDown();
    });
    // Releases are watched on the whole document, so letting go anywhere
    // (or after the mouse was freed) still counts.
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.primaryUp();
      if (e.button === 2) this.secondary = false;
    });
    canvas.addEventListener('wheel', (e) => {
      if (!this.locked) return;
      e.preventDefault();
      // Trackpads send a stream of small wheel events; one switch per flick.
      const now = performance.now();
      if (now - this.lastWheel > 250) this.switchWeapon(Math.sign(e.deltaY) || 1);
      this.lastWheel = now;
    }, { passive: false });
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      this.yaw -= e.movementX * MOUSE;
      this.pitch -= e.movementY * MOUSE;
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch));
    });
  }

  // Left mouse / F pressed: swing the sword, or start drawing the bow.
  primaryDown() {
    this.primary = true;
    this.cancelled = false;
    if (this.weapon === 'sword' && !this.secondary) this.swing();
  }

  // Left mouse / F released: with the bow drawn, loose the arrow. `quiet`
  // lets go without shooting (e.g. the window lost focus).
  primaryUp(quiet = false) {
    this.primary = false;
    this.cancelled = false;
    if (this.aiming) {
      this.aiming = false;
      if (quiet) return;
      this.shot = { power: this.drawAmt };
      this.loaded = false;
      // The string snaps forward (nothing is nocked now) but the drawing
      // hand stays back by the cheek for a moment, then both come down.
      this.afterShot = SHOT_HOLD;
    }
  }

  // Right mouse pressed: with the bow drawn, cancel the shot (the arrow is
  // let down, not loosed). Otherwise (and from then on while held) block.
  secondaryDown() {
    this.secondary = true;
    if (this.aiming) {
      this.aiming = false;
      this.cancelled = true;
    }
  }

  switchWeapon(step) {
    const i = (WEAPONS.indexOf(this.weapon) + step + WEAPONS.length) % WEAPONS.length;
    this.weapon = WEAPONS[i];
    this.character.hold(this.weapon === 'bow' ? bowMesh() : swordMesh(), this.weapon === 'bow' ? 'L' : 'R');
    this.attack = -1;
    this.queued = false;
    this.aiming = false;
    this.drawAmt = 0;
    this.aimAmt = 0;
    this.afterShot = 0;
    this.loaded = false;
    this.cancelled = this.primary; // don't start drawing on a held button
  }

  // Start a swing, or queue the next one if we're already late in this one.
  swing() {
    if (this.attack < 0) this.attack = 0;
    else if (this.attack > 0.5) this.queued = true;
  }

  // True while the camera should be in the shoulder view for aiming: drawing,
  // and for a moment after the shot so you can watch it go.
  get aimView() {
    return this.weapon === 'bow' && (this.aiming || this.afterShot > 0);
  }

  get blocking() {
    return this.secondary && !this.aiming;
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
    // Bow: holding left mouse raises and draws it (unless that press was
    // cancelled, or you're blocking). `shot` is set by primaryUp() and
    // picked up (and cleared) by main.js.
    if (this.weapon === 'bow' && this.primary && !this.cancelled && !this.secondary && !this.aiming && this.afterShot <= 0.15) {
      this.aiming = true;
      this.loaded = true;   // an arrow is nocked as the bow comes up
    }
    this.afterShot = Math.max(0, this.afterShot - dt);
    if (this.aiming) this.drawAmt = Math.min(1, this.drawAmt + dt / DRAW_TIME);
    else if (this.afterShot <= 0) this.drawAmt = approach(this.drawAmt, 0, 7, dt); // let down gently
    if (!this.aiming && this.aimAmt < 0.3) this.loaded = false;
    this.aimAmt = approach(this.aimAmt, this.aiming || this.afterShot > 0 ? 1 : 0, this.aiming ? 12 : 6, dt);
    this.blockAmt = approach(this.blockAmt, this.blocking ? 1 : 0, 14, dt);

    const ox = this.x, oz = this.z;
    const slowed = this.aiming ? AIM_SPEED : this.blocking ? BLOCK_SPEED : 1;
    const running = (k.has('ShiftLeft') || k.has('ShiftRight')) && slowed === 1;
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
      const speed = (running ? RUN : WALK) * slowed * dt / len;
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
  draw(renderer, firstPerson = 0, hideHead = false, eye = null) {
    renderer.drawMesh(blobShadow(), translationXZ(this.x, this.z));
    this.character.pose({
      walk: this.walk, run: this.run, phase: this.phase, time: this.time,
      headYaw: this.headYaw, headPitch: -this.pitch * 0.45, seed: PLAYER_LOOK.seed,
      attack: this.attack, weapon: this.weapon, block: this.blockAmt,
      aim: this.aimAmt, draw: this.drawAmt, aimPitch: this.pitch,
    });
    // First person: swing the bow arm a little further left, so the bow
    // sits beside the reticle instead of over it.
    if (this.weapon === 'bow') this.character.joint.armL.rot[1] += 0.22 * firstPerson * this.aimAmt * (1 - this.blockAmt);
    const down = Math.max(0, -this.pitch) / MAX_PITCH;
    // Walking and running lean the chest forward (see Character.pose), so
    // pull back by about that much to keep it out from under the camera.
    const lean = 0.5 * (0.06 + 0.16 * this.run) * this.walk;
    const back = firstPerson * (FP_BACK + FP_BACK_DOWN * down * down * down + lean);
    const bx = this.x - Math.sin(this.heading) * back, bz = this.z - Math.cos(this.heading) * back;
    this.character.draw(renderer, bx, bz, this.heading, 0, hideHead ? NO_HEAD : null);
    if (this.weapon === 'bow') this.drawString(renderer, eye ?? this.eye());
  }

  // The bowstring runs tip to nock to tip. While aiming the nock is in the
  // right hand, so the string follows it back as you draw; otherwise it
  // rests straight between the tips. A nocked arrow rides on it.
  drawString(renderer, eye) {
    const bow = this.character.joint.held.world;
    const top = transformPoint(bow, BOW_TIPS[0]), bottom = transformPoint(bow, BOW_TIPS[1]);
    const rest = transformPoint(bow, [0, 0, BOW_TIPS[0][2]]);
    const grip = transformPoint(bow, [0, 0.04, 0.01]);
    const nocked = this.loaded;
    let nock = rest;
    if (nocked) {
      const hand = this.character.handR();
      const t = Math.min(1, this.aimAmt * 1.3);
      nock = rest.map((v, i) => v + (hand[i] - v) * t);
    }
    this.nock = nock;
    renderer.drawMesh(ribbon([top, nock, bottom], eye), IDENTITY);
    if (nocked) {
      const dir = [grip[0] - nock[0], grip[1] - nock[1], grip[2] - nock[2]];
      renderer.drawMesh(arrowMesh(), arrowMatrix(nock, dir));
    }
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
