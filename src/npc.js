// NPCs: a Character plus a bit of behaviour, a weapon, and a temperament.
//
// Calm, each NPC alternates between standing idle and strolling to a random
// spot it can reach in a straight line. If the player comes close it stops,
// turns its head (and, if needed, its body) to watch them, then carries on
// once they leave. NPCs collide with the scenery, the player and each other.
//
// Temperament (shown by a headband, so you can tell at a glance):
//   weak       no band, no weapon. Never fights. Hit, it staggers, then
//              runs away from whoever hit it (FLEE_TIME, or until it's
//              FLEE_SAFE metres off), then calms down and wanders again.
//   defensive  gold band. Minds its own business until someone hits it,
//              then turns on whoever did and fights until one of them is
//              down (or they get far enough away).
//   hostile    red band. Attacks players and weak or defensive NPCs on
//              sight (close enough, roughly in front, nothing in the way),
//              and anyone who hits it. Never hurts another hostile.
//
// Who can hurt whom is combat.js canHurt: players and defensive NPCs can
// only hurt hostiles, so a defensive NPC also goes for any hostile it sees
// (and never the player). A weak NPC a hostile goes for runs away.
//
// Every other NPC carries a weapon picked at random from WEAPONS (bare
// hands included) and uses it with the same controller the player's weapon uses
// (weapons.js), by pressing its own virtual buttons (`primary`,
// `secondary`). So an NPC swordsman chains swings and pays stamina for
// them, an archer draws and looses, and a flame-gloved one double-taps and
// burns mana exactly as you do. main.js turns their shots and flames into
// arrows and fire, like it does for the player.
//
// Fighting, by weapon type:
//   melee   close in to within reach, swing when facing the foe and the
//           cooldown is up. Sometimes raises the guard when the foe swings.
//   single  keep at range (back off if crowded), draw for a moment, loose
//           at the foe's chest with some scatter.
//   rapid   get within flame range, aim, double-tap and burn in bursts.
// A chase that walks into a wall sidesteps for a moment to get round it.
//
// At 0 health an NPC topples over and lies there; after a while it sinks
// into the ground and, a little later, a new one of the same temperament
// (with a fresh random weapon) walks in at a spot away from the player.

import { groundY } from './terrain.js';
import { Character } from './character.js';
import { Mesh } from './mesh.js';
import { Texture } from './texture.js';
import { resolveCircle, isFree, isPathClear } from './collide.js';
import { NPC_WEAPONS, UNARMED, controlFor } from './weapons.js';
import { Stats, canHurt } from './combat.js';
import { Flames } from './flames.js';
import { drawBowString } from './bow.js';
import { GLOVE_TIP } from './glove.js';
import { transformPoint } from './character.js';

const RADIUS = 0.3;
const WALK_SPEED = 1.25;    // metres per second
const CHASE_SPEED = 2.4;    // closing in on a foe
const RUN_SPEED = 4.2;      // a far-off foe (the player runs at 6, so can get away)
const TURN_SPEED = 3.5;     // radians per second
const FIGHT_TURN = 5;       // turning to face a foe
const STRIDE = 0.62;        // metres per step (half a walk cycle)
const NOTICE = 3.2;         // metres: how close the player must be to be watched
const AREA = 18.5;          // wander inside this square (the courtyard)
const SIGHT = 12;           // metres a hostile NPC can spot the player from
const SIGHT_ARC = 1.2;      // radians either side of straight ahead it can see
const GIVE_UP = 22;         // metres: stop chasing a foe this far away
const LOST_TIME = 8;        // seconds out of sight before giving up
const POWER = 0.6;          // NPCs deal this share of a weapon's damage
const CORPSE = 12;          // seconds a body lies there
const SINK = 2.5;           // seconds to sink into the ground
const RESPAWN = 20;         // seconds from death until a replacement appears
const FLEE_TIME = 6;        // seconds a weak NPC runs from whoever hit it
const FLEE_SAFE = 14;       // metres: far enough away to stop running
const FLEE_SPEED = 4.4;
const SCAN = 0.25;          // seconds between looks round for someone to fight

export const TEMPERS = {
  weak: { health: 60, band: null, guard: 0 },
  defensive: { health: 100, band: [214, 172, 44], guard: 0.45 },
  hostile: { health: 100, band: [200, 36, 28], guard: 0.3 },
};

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

// The colliders tall enough to hide someone behind (cached per list).
const tallCache = new WeakMap();
function tallOnly(colliders) {
  let t = tallCache.get(colliders);
  if (!t) tallCache.set(colliders, t = colliders.filter((c) => (c.h ?? 99) > 1.3));
  return t;
}

export function randomWeapon() {
  return NPC_WEAPONS[Math.floor(Math.random() * NPC_WEAPONS.length)];
}

export class NPC {
  // `temper`: 'weak' | 'defensive' | 'hostile'. `weapon`: an entry of WEAPONS.
  // `character`: an already-built Character to use (society.js keeps them).
  constructor(look, x, z, heading = 0, scale = 1, temper = 'weak', weapon = randomWeapon(), character = null) {
    this.temper = temper;
    if (temper === 'weak') weapon = UNARMED;
    this.character = character ?? new Character({ ...look, band: look.noBand ? null : TEMPERS[temper].band }, scale);
    this.seed = look.seed;
    this.x = x;
    this.z = z;
    this.heading = heading;      // 0 faces +Z
    this.collider = { type: 'circle', x, z, r: RADIUS };
    this.stats = new Stats({ health: TEMPERS[temper].health, stamina: 80, mana: 100 });
    this.power = POWER;
    // What they wear takes a share off blows, like a player's armour
    // (gear.js): plate like a plate harness, mail like a hauberk, a
    // leather jerkin like leather. The dead keep what they were tuned to.
    this.armourCut = look.undead || !look.skin ? 0 : look.armor ? 0.5 : look.outfit === 'peasant' ? 0 : look.jerkin ? 0.22 : 0.35;
    this.rand = mulberry(look.seed * 7919 + Math.floor(Math.random() * 1e6));
    this.primary = false;        // virtual buttons for the weapon controller
    this.secondary = false;
    this.equip(weapon);
    this.reset();
  }

  // Back to calm and unhurt (start, and when a replacement walks in).
  reset() {
    this.stats.reset();
    this.state = 'idle';
    this.timer = 1 + (this.seed % 3);
    this.target = null;
    this.walk = 0;               // 0..1 blend between idle and walk poses
    this.run = 0;
    this.phase = 0;
    this.headYaw = 0;
    this.headPitch = 0;
    this.stuckTimer = 0;
    this.lastDist = 0;
    this.time = this.seed * 10;
    this.watching = false;
    this.flinch = 0;             // 0..1, recoil from a hit
    this.push = [0, 0];          // knockback velocity, metres per second
    this.blockAmt = 0;
    this.guardBroken = 0;
    this.foe = null;             // who we're fighting, or null when calm
    this.threat = null;          // weak: who we're running from
    this.fleeing = 0;            // seconds left to keep running
    this.lost = 0;               // seconds the foe has been out of sight
    this.ai = { cool: 1, hold: 0, guard: 0, judged: false, step: 'rest', detour: 0, side: 1, blocked: 0 };
    this.aimPitch = 0;
    this.aimTarget = null;       // world point we're shooting at
    this.dead = 0;               // seconds since dying (0 = alive)
    this.fall = 0;
    this.sink = 0;               // metres sunk into the ground after lying a while
    this.gone = false;           // sunk out of sight, waiting to be replaced
    this.vanished = false;       // set for one frame when it sinks away (main.js drops its arrows)
    this.barTimer = 0;           // seconds to keep the health bar showing
    this.collider.r = RADIUS;
    this.primary = this.secondary = false;
    this.equip(this.weapon);
  }

  equip(def) {
    this.weapon = def;
    this.control = controlFor(def);
    this.character.hold(def.mesh ? def.mesh() : null, def.hand);
    this.flames = def.beam ? (this.flames ?? new Flames()) : this.flames;
  }

  get alive() { return this.stats.alive; }
  get attack() { return this.control.attack; }
  get aiming() { return this.control.aiming; }
  get blocking() { return this.secondary && !this.aiming && this.guardBroken <= 0 && this.alive; }
  get fighting() { return !!this.foe; }

  press() { if (!this.primary) { this.primary = true; this.control.down(this); } }
  release() { if (this.primary) { this.primary = false; this.control.up(this); } }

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

  // Can we see `who`? Close enough, roughly in front, nothing tall in
  // between (crates, rubble and the like are seen over).
  sees(who, colliders) {
    // Asleep in bed: blind to the world. Hidden (a ghost, or asleep in a
    // tent): not there to see.
    if ((this.lying ?? 0) > 0.3 || who.hidden) return false;
    const dx = who.x - this.x, dz = who.z - this.z, d = Math.hypot(dx, dz);
    if (d > SIGHT) return false;
    if (d > 2.5 && Math.abs(wrap(Math.atan2(dx, dz) - this.heading)) > SIGHT_ARC) return false;
    return isPathClear(this.x, this.z, who.x, who.z, 0.05, tallOnly(colliders));
  }

  // Start fighting `who` (weak NPCs never do).
  engage(who) {
    if (this.temper === 'weak' || !who || who === this || !who.alive) return;
    if (this.foe !== who) {
      this.foe = who;
      // A weak NPC we go for runs for it.
      if (who.temper === 'weak' && !who.isPlayer && !who.foe) {
        who.threat = this;
        who.fleeing = FLEE_TIME;
        who.state = 'idle';
        who.target = null;
      }
      this.ai.cool = 0.3 + this.rand() * 0.4;
      this.ai.step = 'rest';
    }
    this.lost = 0;
    this.state = 'idle';
    this.target = null;
  }

  calm() {
    this.foe = null;
    this.release();
    this.secondary = false;
    this.ai.step = 'rest';
    this.stop(1 + this.rand() * 2);
  }

  // Someone in sight we should fight, nearest first: for a hostile, the
  // player or any NPC it can hurt; for a defensive one, a hostile NPC.
  spot(player, crowd, colliders) {
    let best = null, bd = Infinity;
    const look = (b) => {
      if (b === this || !b || !b.alive || b.dead || b.hidden || !canHurt(this, b)) return;
      const d = Math.hypot(b.x - this.x, b.z - this.z);
      if (d < bd && this.sees(b, colliders)) { best = b; bd = d; }
    };
    if (this.temper === 'hostile') look(player);
    for (const n of crowd) {
      if (Math.abs(n.x - this.x) > SIGHT || Math.abs(n.z - this.z) > SIGHT) continue;
      if (this.temper === 'defensive' && n.temper !== 'hostile') continue;
      look(n);
    }
    return best;
  }

  // `staticColliders`: the scenery. `others`: dynamic colliders (player and
  // other NPCs). `player`: used for noticing. `crowd`: the NPCs round about
  // (for picking fights; see spot).
  update(dt, staticColliders, others, player, crowd = []) {
    this.time += dt;
    this.stats.update(dt);
    this.guardBroken = Math.max(0, this.guardBroken - dt);
    this.barTimer = Math.max(0, this.barTimer - dt);
    if (this.dead) return this.updateDead(dt, staticColliders, player);

    // Who are we fighting?
    if (this.foe) {
      const d = Math.hypot(this.foe.x - this.x, this.foe.z - this.z);
      this.lost = this.sees(this.foe, staticColliders) || d < 3 ? 0 : this.lost + dt;
      if (!this.foe.alive || this.foe.hidden || d > GIVE_UP || this.lost > LOST_TIME) this.calm();
    }
    // Asleep (lying in bed): no looking round, no turning to whoever walks
    // by, no talking. Only a blow wakes them (onHit).
    const asleep = (this.lying ?? 0) > 0 && !this.foe && !this.threat;
    if (this.temper !== 'weak' && !this.foe && !this.threat && !asleep) {
      this.scan = (this.scan ?? this.rand() * SCAN) - dt;
      if (this.scan <= 0) {
        this.scan = SCAN;
        const who = this.spot(player, crowd, staticColliders);
        if (who) this.engage(who);
      }
    }

    const px = player.x - this.x, pz = player.z - this.z;
    const playerDist = Math.hypot(px, pz);
    const toPlayer = wrap(Math.atan2(px, pz) - this.heading);
    this.watching = !asleep && !this.foe && player.alive && !player.hidden && playerDist < (this.watching ? NOTICE + 0.8 : NOTICE);

    let desired = this.heading, speed = 0, turnRate = TURN_SPEED, running = false;
    // Running away (weak): straight away from the threat, sidestepping
    // whatever gets in the way, until far enough or the scare wears off.
    if (this.fleeing > 0 && this.threat) {
      this.fleeing -= dt;
      const d = Math.hypot(this.threat.x - this.x, this.threat.z - this.z);
      if (d > FLEE_SAFE || !this.threat.alive) this.fleeing = 0;
      if (this.fleeing <= 0) { this.threat = null; this.stop(1 + this.rand() * 2); }
    }
    if (this.threat) {
      this.watching = false;
      desired = Math.atan2(this.x - this.threat.x, this.z - this.threat.z);
      speed = FLEE_SPEED * Math.max(0.3, Math.cos(wrap(desired - this.heading)));
      running = true;
      turnRate = FIGHT_TURN;
    } else if (this.foe) {
      ({ desired, speed, running } = this.fight(dt, staticColliders));
      turnRate = FIGHT_TURN;
    } else if (this.talking && !asleep) {
      // Someone's talking to us: stand and face them.
      desired = Math.atan2(this.talking.x - this.x, this.talking.z - this.z);
      this.watching = false;
    } else if (this.watching && !this.life?.busy) {
      // Stop and look. Turn the body only if the head can't reach.
      if (this.state === 'walk') { this.state = 'idle'; this.timer = 1.5; }
      if (Math.abs(toPlayer) > 0.9) desired = this.heading + toPlayer;
    } else if (this.life) {
      // Going about their day (see life.js).
      ({ desired, speed } = this.life.steer(dt, this, staticColliders));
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
    if (!this.life && !this.foe && !this.threat && this.state === 'walk' && this.target) {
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
    if (this.aiming) speed *= this.control.speed;
    if (this.blocking) speed *= 0.6;

    // Turn toward the desired heading at a steady rate.
    const turn = wrap(desired - this.heading);
    this.heading = wrap(this.heading + Math.sign(turn) * Math.min(Math.abs(turn), turnRate * dt));

    // Move and collide. A detour (stepping round something in a chase) goes
    // sideways instead of straight ahead.
    const ox = this.x, oz = this.z;
    if (this.flinch > 0) {
      speed *= 0.3;
      this.x += this.push[0] * dt;
      this.z += this.push[1] * dt;
      this.push[0] = approach(this.push[0], 0, 7, dt);
      this.push[1] = approach(this.push[1], 0, 7, dt);
      this.flinch = Math.max(0, this.flinch - dt * 2.2);
    }
    let dir = this.heading;
    if (this.ai.detour > 0) dir += this.ai.side * 1.2;
    if (speed !== 0) {
      this.x += Math.sin(dir) * speed * dt;
      this.z += Math.cos(dir) * speed * dt;
    }
    if (!this.lying && !this.ghost) {
      resolveCircle(this, RADIUS, staticColliders);
      resolveCircle(this, RADIUS, others, this.collider);
    }
    this.collider.x = this.x;
    this.collider.z = this.z;
    const moved = Math.hypot(this.x - ox, this.z - oz);
    // Chasing but hardly moving: something's in the way, so sidestep.
    if ((this.foe || this.threat) && Math.abs(speed) > 1 && moved < Math.abs(speed) * dt * 0.3) {
      this.ai.blocked += dt;
      if (this.ai.blocked > 0.35 && this.ai.detour <= 0) {
        this.ai.detour = 0.9;
        this.ai.side = this.rand() < 0.5 ? -1 : 1;
      }
    } else {
      this.ai.blocked = 0;
    }
    this.ai.detour -= dt;

    // Weapon: buttons were pressed in fight(); let the controller run.
    this.control.update(dt, this);
    this.blockAmt = approach(this.blockAmt, this.blocking ? 1 : 0, 14, dt);

    // Animation: the walk cycle advances with distance actually covered, so
    // feet don't slide (and runs backwards when backing off). Turning on the
    // spot shuffles the feet a little.
    const stepping = moved > 0.2 * dt || Math.abs(turn) > 0.3;
    this.walk = approach(this.walk, stepping ? 1 : 0, 6, dt);
    this.run = approach(this.run, running && moved > 2.5 * dt ? 1 : 0, 5, dt);
    const stride = STRIDE + (1.05 - STRIDE) * this.run;
    this.phase += (speed < 0 ? -1 : 1) * (moved / stride) * Math.PI + (speed === 0 && Math.abs(turn) > 0.3 ? dt * 6 : 0);
    if (this.walk < 0.02) this.phase = approach(this.phase, Math.round(this.phase / Math.PI) * Math.PI, 4, dt);

    // Head: on the foe, watching the player, or glancing around now and then.
    let lookYaw = 0, lookPitch = 0;
    if (this.foe) {
      lookYaw = Math.max(-1, Math.min(1, wrap(Math.atan2(this.foe.x - this.x, this.foe.z - this.z) - this.heading)));
      lookPitch = -this.aimPitch * 0.5;
    } else if (this.watching) {
      lookYaw = Math.max(-1, Math.min(1, toPlayer));
      lookPitch = -Math.atan2(player.eye()[1] - groundY(this.x, this.z) - 1.65, playerDist) * 0.6;
    } else if (this.state === 'idle' && !this.lying) {
      lookYaw = Math.sin(this.time * 0.45) * Math.sin(this.time * 0.17 + this.seed) * 0.9;
      lookPitch = 0.05 * Math.sin(this.time * 0.3);
    }
    this.headYaw = approach(this.headYaw, lookYaw, 5, dt);
    this.headPitch = approach(this.headPitch, lookPitch, 5, dt);
  }

  // One frame of fighting `this.foe`: where to face, how fast to move, and
  // which buttons to press. Returns { desired, speed, running }.
  fight(dt, colliders) {
    const foe = this.foe, ai = this.ai, w = this.weapon, c = this.control;
    const s = this.character.scale, fs = foe.character.scale;
    const dx = foe.x - this.x, dz = foe.z - this.z, dist = Math.hypot(dx, dz);
    const desired = Math.atan2(dx, dz);
    const off = Math.abs(wrap(desired - this.heading));
    this.aimTarget = [foe.x, groundY(foe.x, foe.z) + 1.2 * fs, foe.z];
    this.aimPitch = Math.atan2(1.2 * fs - 1.4 * s, dist);
    ai.cool -= dt;
    let speed = 0, running = false;
    const close = (want) => {
      if (dist > want + 4) { speed = RUN_SPEED; running = true; }
      else if (dist > want) speed = CHASE_SPEED;
    };

    // Guard: when the foe winds up a swing within reach, sometimes put the
    // guard up for a moment (decided once per swing).
    const foeSwinging = foe.attack >= 0 && foe.attack < (foe.weapon.hitAt ?? 0) &&
      dist < (foe.weapon.reach ?? 0) + 0.8;
    if (foeSwinging && !ai.judged) {
      ai.judged = true;
      if (!this.aiming && this.attack < 0 && this.rand() < TEMPERS[this.temper].guard) ai.guard = 0.55 + this.rand() * 0.3;
    }
    if (!foeSwinging) ai.judged = false;
    ai.guard -= dt;
    const guarding = ai.guard > 0 && this.attack < 0 && !this.aiming;
    if (guarding && !this.secondary) { this.release(); this.control.cancel(this); }
    this.secondary = guarding;

    if (w.type === 'melee') {
      close(w.reach * 0.7);
      if (dist < w.reach * 0.35) speed = -1;
      if (!guarding && this.attack < 0 && ai.cool <= 0 && dist < w.reach * 0.95 && off < 0.35) {
        this.press(); this.release();
        ai.cool = w.swingTime + 0.25 + this.rand() * 0.9;
      }
    } else if (w.type === 'single') {
      // Keep 5-13 m away; draw, hold a moment, loose.
      if (dist > 13) close(13);
      else if (dist < 4.5) speed = -WALK_SPEED;
      if (!guarding && !this.aiming && ai.cool <= 0 && off < 0.5 && dist < 18) {
        this.press();
        ai.hold = 0.55 + this.rand() * 0.45;
      }
      if (this.aiming) {
        ai.hold -= dt;
        if (ai.hold <= 0 && off < 0.12) {
          this.release();
          ai.cool = 1.3 + this.rand() * 1.4;
        }
      }
    } else if (w.type === 'rapid') {
      // Get within flame range, then: aim (hold) -> let go -> press again
      // straight away (that starts the fire) -> burn a while -> let go.
      if (dist > w.range * 0.7) close(w.range * 0.7);
      else if (dist < 2.2) speed = -WALK_SPEED;
      if (guarding) ai.step = 'rest';
      if (ai.step === 'rest' && !guarding && ai.cool <= 0 && off < 0.4 && dist < w.range * 0.85 && this.stats.can('mana')) {
        this.press();
        ai.step = 'aim'; ai.hold = 0.3;
      } else if (ai.step === 'aim' && (ai.hold -= dt) <= 0) {
        this.release(); this.press();
        ai.step = 'burn'; ai.hold = 0.9 + this.rand() * 1.2;
      } else if (ai.step === 'burn' && ((ai.hold -= dt) <= 0 || !c.firing || dist > w.range)) {
        this.release();
        ai.step = 'rest'; ai.cool = 1 + this.rand() * 1.5;
      }
    }
    return { desired, speed, running };
  }

  // A blow landed (see combat.js strike).
  onHit(hit) {
    this.barTimer = 6;
    this.talking = null;
    if (hit.by && hit.by !== this) this.lastBy = hit.by;
    if (this.lying) { this.lying = 0; this.life?.wake(this); }
    this.onAttacked?.(hit);
    const k = hit.blocked ? 0.35 : 1;
    this.flinch = Math.max(this.flinch, k);
    this.push = [hit.dx * 3.2 * k, hit.dz * 3.2 * k];
    if (!this.alive) return this.die();
    if (!hit.by || hit.by === this) return;
    // Weak: run from whoever hit them. Others turn on them.
    if (this.temper === 'weak') {
      this.threat = hit.by;
      this.fleeing = FLEE_TIME;
      this.state = 'idle';
      this.target = null;
    } else {
      this.heading = Math.atan2(-hit.dx, -hit.dz);
      this.engage(hit.by);
    }
  }

  die() {
    this.onDied?.();
    this.dead = 0.001;
    this.foe = null;
    this.primary = this.secondary = false;
    this.equip(this.weapon); // drop any swing or aim in progress
    this.collider.r = 0;      // others can step over the body
    this.barTimer = 0;
  }

  updateDead(dt, colliders, player) {
    this.dead += dt;
    this.fall = Math.min(1, this.fall + dt * 1.6);
    this.flinch = Math.max(0, this.flinch - dt * 2.2);
    if (this.dead > CORPSE) this.sink = Math.min(1.2, (this.dead - CORPSE) / SINK * 1.2);
    if (this.sink >= 1.2 && !this.gone) { this.gone = true; this.vanished = true; }
    if (this.dead > RESPAWN && !this.life) this.respawn(colliders, player);
  }

  // A replacement walks in: same temperament, fresh random weapon, at a free
  // spot well away from the player.
  respawn(colliders, player) {
    let x = this.x, z = this.z;
    for (let i = 0; i < 40; i++) {
      const tx = (this.rand() * 2 - 1) * AREA, tz = (this.rand() * 2 - 1) * AREA;
      if (Math.hypot(tx - player.x, tz - player.z) < 10) continue;
      if (!isFree(tx, tz, RADIUS + 0.4, colliders)) continue;
      x = tx; z = tz;
      break;
    }
    this.x = x; this.z = z;
    this.collider.x = x; this.collider.z = z;
    this.heading = this.rand() * Math.PI * 2;
    this.weapon = this.temper === 'weak' ? UNARMED : randomWeapon();
    this.reset();
  }

  stop(seconds) {
    this.state = 'idle';
    this.timer = seconds;
    this.target = null;
  }

  // `eye`: the camera position (the bowstring turns to face it).
  draw(renderer, eye) {
    if (this.gone) return;
    const lie = this.lying ?? 0;
    if (!this.dead && lie < 0.5) renderer.drawMesh(blobShadow(), translationXZ(this.x, this.z));
    this.character.pose({
      walk: this.dead ? 0 : this.walk * (1 - lie), run: this.run, phase: this.phase, time: this.time,
      headYaw: this.headYaw, headPitch: this.headPitch, seed: this.seed,
      flinch: this.flinch, attack: this.attack, weapon: this.weapon.pose, block: this.blockAmt,
      aim: this.control.aimAmt, draw: this.control.charge, fire: this.control.heat,
      aimPitch: this.aimPitch, side: this.control.side, fall: Math.max(this.fall, lie),
    });
    this.character.draw(renderer, this.x, this.z, this.heading, groundY(this.x, this.z) - this.sink + lie * (this.liftY ?? 0));
    this.nock = this.weapon.strung ? drawBowString(renderer, this.character, this.control, eye) : null;
    this.muzzle = this.weapon.beam ? transformPoint(this.character.joint.held.world, GLOVE_TIP) : null;
  }
}

export function translationXZ(x, z) {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  m[12] = x; m[13] = groundY(x, z) + 0.03; m[14] = z;
  return m;
}

// Small seeded random number generator, so each NPC acts its own way.
function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
