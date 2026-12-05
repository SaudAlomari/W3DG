// The player: keyboard + mouse input, movement and collision, plus the
// visible body (a Character) that shows in third person.
//
// Controls
//   WASD          move / strafe
//   Mouse         look (click the screen to capture the mouse, Esc to release)
//   Arrow keys    fallback: up/down move, left/right turn
//   Shift         run (costs stamina)
//   Left click    use the weapon (F does the same). What that means depends
//                 on the weapon's type: see weapons.js.
//   Right click   hold to block. While aiming (or firing), cancels that.
//   Q / wheel     switch weapon: through the ones you own, and bare hands
//                 (main.js onSwitch, gear.js)
//   Gamepad       see gamepad.js (sticks, RT/LT for the mouse buttons)
//   Touch         see touch.js (on-screen stick and buttons, phones/tablets)
//
// The player has health, stamina and mana (see combat.js). Getting hit
// flashes the screen and staggers you; at 0 health you fall, and after
// RESPAWN seconds you get up again back at the spawn point.
//
// Sleeping (main.js decides where and when): you lie down on a bed or in
// your tent and stay there until you wake (at sunrise, or by getting up).
// A blow wakes you. Asleep in a tent, nothing can find you (`hidden`).
//
// Riding your horse (main.js mounts you: `mount` is the Horse): the same
// controls steer it. In the free view it turns towards the way you push;
// in first person, the shoulder view, or aiming a bow or glove, it faces
// where you look and strafes (see ride). At a trot, or a gallop with run,
// which costs the horse and not you. Only the bow and glove can be used up
// there (no melee). You sit
// up on its back (`seat`), going up and down with its stride.
//
// Ghost mode (the admin's ghost() command): nothing stops you and the NPCs
// can't see you. You fly: forward is wherever the camera looks, up or down
// included (Space / C also go straight up and down).

import { groundY } from './terrain.js';
import { resolveCircle } from './collide.js';
import { Character, PLAYER_LOOK } from './character.js';
import { drawBowString } from './bow.js';
import { GLOVE_TIP } from './glove.js';
import { WEAPONS, controlFor } from './weapons.js';
import { transformPoint } from './character.js';
import { blobShadow, translationXZ } from './npc.js';
import { Stats, RUN_COST } from './combat.js';
import { Flames } from './flames.js';

const EYE_HEIGHT = 1.6;
const RADIUS = 0.35;        // how close the player's body can get to things
const WALK = 3.2, RUN = 6;  // metres per second
const TURN = 2.4;           // radians per second for arrow-key turning
const MOUSE = 0.0025;       // radians per pixel of mouse movement
const MAX_PITCH = 1.45;     // a bit under 90 degrees
const BODY_TURN = 11;       // radians per second the body turns to face where it's going
const STRIDE_WALK = 0.62, STRIDE_RUN = 1.05; // metres per step
const BLOCK_SPEED = 0.6;    // walking speed while blocking
// First person: the body is drawn this far behind the eye, so the camera
// sits where the face would be (in front of the chest) instead of inside
// the neck. Looking down pushes it a bit further so you see your chest and
// feet rather than the inside of your collar.
const FP_BACK = 0.02, FP_BACK_DOWN = 0.16;
const NO_HEAD = new Set(['head']);
const RESPAWN = 5;          // seconds from death to getting up again
// Riding: metres per second at a trot and a gallop, backing up; how fast
// it turns (radians per second); how wide it is to bump into things.
const TROT = 4.6, GALLOP = 11, RIDE_TURN = 2.6, HORSE_RADIUS = 0.55;
// Strafing on horseback (views 1 and 2, or aiming): how fast it swings
// round to face where you look, and its pace sideways and backwards as a
// share of its pace ahead.
const STRAFE_TURN = 5, STRAFE_SIDE = 0.6, STRAFE_BACK = 0.35;
const clampTurn = (t, max) => Math.sign(t) * Math.min(Math.abs(t), max);
// Saddle height (horse.js: the top of the saddle), and how far below the
// hips joint you sit (the seat of the pelvis).
const SADDLE = 1.49, SEAT = 0.15, HIPS = 0.92;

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
    this.look = PLAYER_LOOK;
    this.size = 1;          // height scale (see appearance.js)
    this.character = new Character(PLAYER_LOOK);
    // The weapon in hand (an entry of WEAPONS) and its controller, which
    // holds the button logic for that weapon's type (see weapons.js).
    this.primary = false;   // left mouse (or F) is held
    this.secondary = false; // right mouse is held
    this.blockAmt = 0;      // 0..1, eased in and out of the guard pose
    this.nock = null;       // world position of the nocked arrow's end (from draw)
    this.muzzle = null;     // world position fire comes out of (from draw)
    this.isPlayer = true;
    this.spawn = spawn;
    this.stats = new Stats({ health: 100, stamina: 100, mana: 100 });
    this.power = 1;         // damage multiplier (NPCs hit softer)
    this.flames = new Flames();
    this.guardBroken = 0;   // seconds the guard can't come up (see combat.js)
    this.hurt = 0;          // 0..1 red flash from the last hit
    this.flinch = 0;        // 0..1 stagger from the last hit
    this.push = [0, 0];     // knockback, metres per second
    this.dead = 0;          // seconds since dying (0 while alive)
    this.fall = 0;          // 0..1 toppling over
    this.sleep = null;      // asleep: { x, z, a, lift, tent, out: { x, z } } (see liedown)
    this.lie = 0;           // 0..1 lying down to sleep
    this.ghost = false;     // ghost mode: fly through anything, unseen
    this.alt = 0;           // metres above the ground (flying as a ghost)
    this.mount = null;      // the Horse you're riding (main.js mounts and dismounts you)
    this.seat = 0;          // metres your feet are lifted, riding
    this.equip(WEAPONS[0]);
    this.heading = this.yaw + Math.PI;
    this.walk = 0;          // idle/walk blend
    this.run = 0;           // walk/run blend
    this.phase = 0;         // walk-cycle phase
    this.time = 0;
    this.headYaw = 0;
    this.view = 'first';    // set by main.js: 'first' | 'shoulder' | 'free'; changes how the body turns
    this.keys = new Set();
    this.padMove = null;    // gamepad left stick, { fwd, side } (set by gamepad.js)
    this.padRun = false;    // gamepad sprint (L3)
    this.touchMove = null;  // on-screen stick, { fwd, side } (set by touch.js)
    this.touchRun = false;  // on-screen RUN button
    this.lastWheel = 0;
    this.canvas = canvas;
    this.frozen = false;    // a menu is showing: no mouse capture, no weapon keys

    window.addEventListener('keydown', (e) => {
      if (this.frozen) return;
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
      if (this.frozen) return;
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
      if (document.pointerLockElement !== canvas || this.dead) return;
      this.yaw -= e.movementX * MOUSE;
      this.pitch -= e.movementY * MOUSE;
      this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch));
    });
  }

  // Left mouse / F pressed / released, right mouse pressed: passed to the
  // weapon's controller. `quiet` lets go without firing (e.g. the window
  // lost focus). Right click cancels any aim, then blocks while held.
  primaryDown() {
    if (!this.alive || this.sleep) return;
    // No swinging a sword or fists from the saddle: only the bow and glove.
    if (this.mount && this.weapon.type === 'melee') { this.onNote?.('NO MELEE ON HORSEBACK: BOW OR GLOVE ONLY'); return; }
    this.primary = true;
    this.control.down(this);
  }

  primaryUp(quiet = false) {
    this.primary = false;
    this.control.up(this, quiet);
  }

  secondaryDown() {
    if (!this.alive || this.sleep) return;
    this.secondary = true;
    this.control.cancel(this);
  }

  switchWeapon(step) {
    // Your own arms (main.js: what you own, from your bag).
    if (this.onSwitch) { this.onSwitch(step); return; }
    const i = (WEAPONS.indexOf(this.weapon) + step + WEAPONS.length) % WEAPONS.length;
    this.equip(WEAPONS[i]);
  }

  // Dress the body in `look` (from appearance.js lookFor), keeping what's
  // in hand.
  setLook(look) {
    this.look = look;
    this.size = look.size ?? 1;
    this.character = new Character(look, this.size);
    this.character.hold(this.weapon.mesh ? this.weapon.mesh() : null, this.weapon.hand);
  }

  equip(def) {
    this.weapon = def;
    this.control = controlFor(def);
    this.control.cancelled = this.primary; // don't start aiming on a held button
    this.character.hold(def.mesh ? def.mesh() : null, def.hand);
  }

  get alive() { return this.stats.alive; }

  // Lie down to sleep at `spot`: { x, z, a (way the body lies), lift (bed
  // height), tent, out (where to stand when you get up) }.
  liedown(spot) {
    this.primaryUp(true);
    this.secondary = false;
    this.equip(this.weapon);
    this.sleep = { ...spot };
    this.x = spot.x; this.z = spot.z;
    this.heading = spot.a;
  }

  // Get up (woken, or by choice): step out beside the bed / tent.
  wake() {
    if (!this.sleep) return;
    const out = this.sleep.out;
    this.sleep = null;
    if (out) { this.x = out.x; this.z = out.z; }
  }

  // Unseen: a ghost, or asleep in a tent.
  get hidden() { return this.ghost || (!!this.sleep?.tent && this.lie > 0.5); }

  // A blow landed (see combat.js strike): flash, stagger, get knocked back.
  onHit(hit) {
    if (this.sleep) this.wake();
    const k = hit.blocked ? 0.3 : 1;
    this.hurt = Math.max(this.hurt, hit.amount > 0 ? 0.35 + Math.min(0.5, hit.amount / 40) : 0.15);
    this.flinch = Math.max(this.flinch, (hit.kind === 'flame' ? 0.5 : 0.9) * k);
    this.push = [hit.dx * 2.6 * k, hit.dz * 2.6 * k];
    if (!this.alive) this.die();
  }

  die() {
    this.dead = 0.001;
    this.primaryUp(true);
    this.secondary = false;
    this.equip(this.weapon); // drop any swing or aim in progress
  }

  respawn() {
    this.stats.reset();
    this.dead = 0;
    this.fall = 0;
    this.flinch = 0;
    this.hurt = 0;
    this.push = [0, 0];
    this.x = this.spawn.x;
    this.z = this.spawn.z;
    this.yaw = this.spawn.yaw;
    this.pitch = 0;
    this.heading = this.yaw + Math.PI;
    this.onRespawn?.();
  }

  // Read-outs of the weapon's state, for main.js and the HUD.
  get attack() { return this.control.attack; }
  get aiming() { return this.control.aiming; }
  get aimAmt() { return this.control.aimAmt; }
  get drawAmt() { return this.control.charge; }
  // True while the camera should be in the shoulder view for aiming
  // (including a moment after a shot or after letting go).
  get aimView() { return this.control.aimView; }

  get blocking() {
    return this.secondary && !this.aiming && this.guardBroken <= 0 && this.alive;
  }

  get locked() {
    return document.pointerLockElement === this.canvas;
  }

  update(dt, colliders) {
    const k = this.alive ? this.keys : new Set();
    this.time += dt;
    this.stats.update(dt);
    this.guardBroken = Math.max(0, this.guardBroken - dt);
    this.hurt = Math.max(0, this.hurt - dt * 1.6);
    this.control.update(dt, this);
    this.blockAmt = approach(this.blockAmt, this.blocking ? 1 : 0, 14, dt);
    // Asleep: lie still where you lay down.
    this.lie = approach(this.lie, this.sleep ? 1 : 0, this.sleep ? 2 : 4, dt);
    if (this.sleep) {
      this.x = this.sleep.x; this.z = this.sleep.z; this.heading = this.sleep.a;
      this.walk = approach(this.walk, 0, 7, dt);
      return;
    }
    if (this.dead) {
      this.dead += dt;
      this.fall = Math.min(1, this.fall + dt * 1.6);
      if (this.view === 'first') this.pitch = approach(this.pitch, 1.1, 2.5, dt);
      if (this.dead > RESPAWN) this.respawn();
    }

    const ox = this.x, oz = this.z;
    // Knocked back by a hit.
    if (this.flinch > 0) {
      this.x += this.push[0] * dt;
      this.z += this.push[1] * dt;
      this.push[0] = approach(this.push[0], 0, 7, dt);
      this.push[1] = approach(this.push[1], 0, 7, dt);
      this.flinch = Math.max(0, this.flinch - dt * 2.5);
      this.resolve(colliders);
    }
    const slowed = this.aiming ? this.control.speed : this.blocking ? BLOCK_SPEED : 1;
    const pad = this.alive ? this.padMove ?? this.touchMove : null;
    const padRun = this.padMove ? this.padRun : this.touchRun;
    const runKey = k.has('ShiftLeft') || k.has('ShiftRight') || (pad && padRun);
    const running = runKey && slowed === 1 && this.stats.can('stamina') && !this.mount;
    if (k.has('ArrowLeft')) this.yaw += TURN * dt;
    if (k.has('ArrowRight')) this.yaw -= TURN * dt;

    let fwd = 0, side = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) fwd += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) fwd -= 1;
    if (k.has('KeyD')) side += 1;
    if (k.has('KeyA')) side -= 1;
    // Gamepad (or on-screen) stick, if the keys aren't moving you: analogue, so a half
    // push walks at half speed.
    if (!fwd && !side && pad) { fwd = pad.fwd; side = pad.side; }

    const moving = fwd !== 0 || side !== 0;
    this.seat = this.mount ? SADDLE + SEAT - HIPS * this.size + this.mount.bounce : 0;
    if (this.mount) {
      this.ride(dt, fwd, side, moving, runKey, slowed, colliders);
    } else if (this.ghost) {
      // Flying: along the camera's aim (up and down too), through anything.
      let up = (k.has('Space') ? 1 : 0) - (k.has('KeyC') || k.has('ControlLeft') ? 1 : 0);
      if (moving || up) {
        const speed = (running ? RUN * 2.5 : WALK * 2.5) * dt;
        const f = this.forward(), sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
        const len = Math.max(1, Math.hypot(fwd, side));
        const dx = (f[0] * fwd + cy * side) / len * speed, dz = (f[2] * fwd - sy * side) / len * speed;
        const dy = (f[1] * fwd) / len * speed + up * speed * 0.7;
        const y = groundY(this.x, this.z) + this.alt + dy;
        this.x += dx; this.z += dz;
        this.alt = Math.max(0, Math.min(400, y - groundY(this.x, this.z)));
        if (this.view === 'free') this.turnBody(Math.atan2(dx, dz), dt);
      }
      this.bob = 0;
    } else if (moving) {
      const len = Math.hypot(fwd, side);
      const speed = (running ? RUN : WALK) * slowed * dt * Math.min(1, len) / len;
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
      if (running) this.stats.drain('stamina', RUN_COST * dt);
      // Free third person: the body turns to face the way it's moving.
      if (this.view === 'free') this.turnBody(Math.atan2(dx, dz), dt);
    } else {
      if (this.alt > 0) this.alt = Math.max(0, this.alt - dt * 12); // out of ghost mode: down you come
      // Ease the bob back to rest.
      this.bob += (Math.round(this.bob / Math.PI) * Math.PI - this.bob) * Math.min(1, dt * 8);
    }
    // First person: the body always faces where you look. Shoulder view:
    // same, but turned quickly rather than snapped, so switching in from the
    // free view swings the body round instead of popping. Free view: the body
    // keeps whatever way it faces, swings included (they go where you face,
    // not where the camera points).
    if (this.dead || this.mount) { /* lie where you fell; in the saddle, face the way the horse does */ }
    else if (this.view === 'first') this.heading = wrap(this.yaw + Math.PI);
    else if (this.view === 'shoulder') this.turnBody(this.yaw + Math.PI, dt * 3);

    // Animation, driven by distance actually covered so feet don't slide
    // along walls.
    const moved = Math.hypot(this.x - ox, this.z - oz);
    // (In the saddle your legs don't walk; `run` leans you into a gallop.)
    this.walk = approach(this.walk, moved > 0.3 * dt && !this.ghost && !this.mount ? 1 : 0, 7, dt);
    this.run = approach(this.run, this.mount ? (moved > 8 * dt ? 1 : 0) : running && moved > 0.3 * dt ? 1 : 0, 5, dt);
    const stride = STRIDE_WALK + (STRIDE_RUN - STRIDE_WALK) * this.run;
    this.phase += (moved / stride) * Math.PI;
    if (this.walk < 0.02) this.phase = approach(this.phase, Math.round(this.phase / Math.PI) * Math.PI, 4, dt);

    // Head follows the camera's aim, unless that's somewhere behind us.
    const aim = wrap(this.yaw + Math.PI - this.heading);
    this.headYaw = approach(this.headYaw, Math.abs(aim) < 1.9 ? Math.max(-0.9, Math.min(0.9, aim)) : 0, 6, dt);
  }

  // Steer the horse you're on. Free view (3): it turns towards the way you
  // push the stick / keys (relative to the camera, like walking), and goes
  // the way it faces, slower while it's still turning. First person (1),
  // the shoulder view (2), or aiming a bow or glove in any view: it faces
  // where the camera looks and strafes, like walking does (sideways and
  // back slower than ahead).
  ride(dt, fwd, side, moving, galloping, slowed, colliders) {
    this.bob = 0;
    if (!this.alive) return;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const len = Math.hypot(fwd, side);
    const strafe = this.view !== 'free' || (this.aiming && this.weapon.type !== 'melee');
    if (strafe) this.heading = wrap(this.heading + clampTurn(wrap(this.yaw + Math.PI - this.heading), STRAFE_TURN * dt));
    if (!moving) return;
    const dx = -sy * fwd + cy * side, dz = -cy * fwd - sy * side;
    let speed, dir;
    if (strafe) {
      // Ahead: full pace; sideways a bit over half; straight back a walk.
      const ahead = fwd / len;
      const k = ahead >= 0 ? STRAFE_SIDE + (1 - STRAFE_SIDE) * ahead : STRAFE_SIDE + (STRAFE_BACK - STRAFE_SIDE) * -ahead;
      speed = (galloping ? GALLOP : TROT) * slowed * Math.min(1, len) * k;
      dir = Math.atan2(dx, dz);
    } else {
      const want = Math.atan2(dx, dz);
      const turn = wrap(want - this.heading);
      this.heading = wrap(this.heading + clampTurn(turn, RIDE_TURN * dt));
      speed = (galloping ? GALLOP : TROT) * slowed * Math.min(1, len) * Math.max(0.15, Math.cos(turn));
      dir = this.heading;
    }
    const mx = Math.sin(dir) * speed * dt, mz = Math.cos(dir) * speed * dt;
    const steps = Math.ceil(Math.hypot(mx, mz) / (HORSE_RADIUS * 0.5));
    for (let i = 0; i < steps; i++) {
      this.x += mx / steps;
      this.z += mz / steps;
      resolveCircle(this, HORSE_RADIUS, colliders);
    }
  }

  turnBody(target, dt) {
    const turn = wrap(target - this.heading);
    this.heading = wrap(this.heading + Math.sign(turn) * Math.min(Math.abs(turn), BODY_TURN * dt));
  }

  // Draw the body and its shadow. `firstPerson` (0..1) slides the body back
  // behind the eye (see FP_BACK); `hideHead` leaves the head out when the
  // camera is inside it.
  draw(renderer, firstPerson = 0, hideHead = false, eye = null) {
    if (this.alt < 0.3 && this.lie < 0.5 && !this.mount) renderer.drawMesh(blobShadow(), translationXZ(this.x, this.z));
    this.character.pose({
      walk: this.walk, run: this.run, phase: this.phase, time: this.time,
      headYaw: this.headYaw, headPitch: -this.pitch * 0.45, seed: this.look.seed,
      attack: this.attack, weapon: this.weapon.pose, block: this.blockAmt,
      aim: this.aimAmt, draw: this.drawAmt, fire: this.control.heat, aimPitch: this.pitch,
      side: this.control.side, flinch: this.flinch * 0.7, fall: Math.max(this.fall, this.lie), ride: this.mount ? 1 : 0,
    });
    // First person: swing the bow arm a little further left, so the bow
    // sits beside the reticle instead of over it.
    if (this.weapon.pose === 'bow') this.character.joint.armL.rot[1] += 0.22 * firstPerson * this.aimAmt * (1 - this.blockAmt);
    // Same for the glove: hold it out lower and to the right, so it doesn't
    // fill the middle of the screen and the fire crosses into view.
    if (this.weapon.pose === 'glove') {
      const k = firstPerson * this.aimAmt * (1 - this.blockAmt);
      this.character.joint.armR.rot[1] -= 0.3 * k;
      this.character.joint.armR.rot[0] += 0.14 * k;
    }
    const down = Math.max(0, -this.pitch) / MAX_PITCH;
    // Walking and running lean the chest forward (see Character.pose), so
    // pull back by about that much to keep it out from under the camera.
    const lean = 0.5 * (0.06 + 0.16 * this.run) * this.walk;
    const back = firstPerson * (FP_BACK + FP_BACK_DOWN * down * down * down + lean);
    const bx = this.x - Math.sin(this.heading) * back, bz = this.z - Math.cos(this.heading) * back;
    this.character.draw(renderer, bx, bz, this.heading, this.footY, hideHead ? NO_HEAD : null);
    if (this.weapon.strung) this.nock = drawBowString(renderer, this.character, this.control, eye ?? this.eye());
    this.muzzle = this.weapon.beam ? transformPoint(this.character.joint.held.world, GLOVE_TIP) : null;
  }

  // Push the player out of anything it overlaps (see collide.js).
  resolve(colliders) {
    if (!this.ghost) resolveCircle(this, RADIUS, colliders);
  }

  // Head position. `thirdBlend` (0..1) fades out the head bob, which only
  // makes sense when looking out of your own eyes.
  // Dead: the head goes down and back with the body as you topple (in
  // first person you end up on your back, looking up into the fog).
  // Where your feet are: the ground, a bed under you, or the air (ghost).
  // (Riding: up in the saddle.)
  get footY() { return groundY(this.x, this.z) + this.alt + this.seat + this.lie * (this.sleep?.lift ?? 0); }

  eye(thirdBlend = 0) {
    const fall = Math.max(this.fall, this.lie);
    const e = fall * fall * (1 - thirdBlend);
    const back = 0.75 * e;
    return [
      this.x - Math.sin(this.heading) * back,
      this.footY + EYE_HEIGHT * this.size - (EYE_HEIGHT * this.size - 0.25) * e + Math.sin(this.bob) * 0.035 * (1 - thirdBlend),
      this.z - Math.cos(this.heading) * back,
    ];
  }

  forward() {
    const cp = Math.cos(this.pitch);
    return [-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp];
  }
}
