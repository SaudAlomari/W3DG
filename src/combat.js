// Health, stamina and mana, and what happens when something hits someone.
//
// Everyone who can fight (the player and every NPC) has a Stats object and
// answers to the same few names, so a blow works the same whoever lands it
// on whoever:
//
//   x, z, heading     where they stand and which way they face (0 = +Z)
//   alive             false once health reaches 0
//   blocking          guard is up right now
//   stats             a Stats (below)
//   weapon, control   what they hold and its controller (see weapons.js)
//   onHit(hit)        told after a hit lands: flinch, get angry, die...
//
// The three pools:
//   health   lost to hits. Comes back slowly once you've gone a while
//            without being hurt.
//   stamina  spent on running, melee swings and soaking blows with your
//            guard. Run it dry and you're "winded": no running, no swings,
//            until it has refilled to OUT_UNTIL.
//   mana     burnt by the flame glove while it fires. Run it dry and the
//            flame cuts out until it has refilled to OUT_UNTIL.
// Stamina and mana start refilling a moment (DELAY) after you last used them.

import { sfx } from './sound.js';

export const POOLS = ['health', 'stamina', 'mana'];
const REGEN = { health: 1.5, stamina: 24, mana: 9 };    // points per second
const DELAY = { health: 8, stamina: 0.8, mana: 1.2 };    // seconds idle before regen starts
const OUT_UNTIL = { health: 0, stamina: 25, mana: 20 };  // refill needed after running dry

// Blocking: a blow counts as blocked if it comes from within BLOCK_ARC of
// straight ahead. The guard soaks this share of the damage, and every point
// soaked costs BLOCK_COST stamina. Not enough stamina and the guard breaks:
// the whole blow gets through and the guard can't come up for GUARD_BREAK s.
const BLOCK_ARC = 1.2; // radians either side (about 70 degrees)
const BLOCK_SOAK = { melee: 0.85, arrow: 1, flame: 0.6 };
const BLOCK_COST = 0.9;
export const GUARD_BREAK = 1.2;

export const RUN_COST = 11;  // stamina per second of running

export class Stats {
  constructor({ health = 100, stamina = 100, mana = 100 } = {}) {
    this.max = { health, stamina, mana };
    this.reset();
  }

  reset() {
    for (const k of POOLS) this[k] = this.max[k];
    this.idle = { health: 99, stamina: 99, mana: 99 }; // seconds since last used
    this.out = { health: false, stamina: false, mana: false };
  }

  get alive() { return this.health > 0; }

  // Not run dry (or refilled enough since).
  can(kind) { return !this.out[kind]; }

  // Pay `n` for an action. Refused if that pool has run dry; otherwise it's
  // paid even if that empties it (the last swing always comes out).
  spend(kind, n) {
    if (this.out[kind]) return false;
    this.drain(kind, n);
    return true;
  }

  // Take `n` away. Returns false once the pool is dry.
  drain(kind, n) {
    this[kind] = Math.max(0, this[kind] - n);
    this.idle[kind] = 0;
    if (this[kind] <= 0 && kind !== 'health') this.out[kind] = true;
    return !this.out[kind];
  }

  update(dt) {
    if (!this.alive) return;
    for (const k of POOLS) {
      this.idle[k] += dt;
      if (this.idle[k] > DELAY[k]) this[k] = Math.min(this.max[k], this[k] + REGEN[k] * dt);
      if (this.out[k] && this[k] >= OUT_UNTIL[k]) this.out[k] = false;
    }
  }
}

// Who can hurt whom (Saud's rule). Everyone is on one of these sides:
// 'player' (you and the other players), or an NPC's temper 'weak',
// 'defensive' or 'hostile' (monsters are hostile too).
//   hostile    hurt players, weak and defensive NPCs; never each other.
//   player     hurt hostile NPCs only.
//   defensive  hurt hostile NPCs only (so they and players never hurt
//              each other).
//   weak       never fight; if one ever did, hostiles only.
// Players against players is left to the RemoteBody (PvP is off there).
// A blow nobody owns (`by` null, e.g. one the host already worked out)
// always lands. Blows, arrows and flames all go through this; arrows and
// fire pass straight through someone their owner can't hurt.
export function sideOf(body) {
  return body.isPlayer ? 'player' : body.temper ?? 'hostile';
}
export function canHurt(by, target) {
  if (!by || !target || by === target) return true;
  const a = sideOf(by), b = sideOf(target);
  if (a === 'hostile') return b !== 'hostile';
  if (a === 'player' && b === 'player') return true;
  return b === 'hostile';
}

// A blow lands on `target`. `hit`: { amount, dx, dz, by, kind } where
// (dx, dz) is the unit direction the blow travels (from attacker towards
// target), `by` who struck it, `kind` 'melee' | 'arrow' | 'flame'.
// Returns the damage actually taken.
export function strike(target, hit) {
  if (!target.alive || !canHurt(hit.by, target)) return 0;
  // Another player, in a world we run (see RemoteBody in main.js): their
  // own browser works out the block and the damage.
  if (target.remote) { sfx.hit(target, hit); return target.remote(hit); }
  const s = target.stats;
  let amount = hit.amount, blocked = false, broke = false;
  if (target.blocking) {
    // Facing into the blow? (the blow travels against the way we face)
    const fx = Math.sin(target.heading), fz = Math.cos(target.heading);
    if (-(fx * hit.dx + fz * hit.dz) > Math.cos(BLOCK_ARC)) {
      const soak = amount * BLOCK_SOAK[hit.kind];
      const cost = soak * BLOCK_COST;
      if (s.stamina >= cost) {
        s.drain('stamina', cost);
        amount -= soak;
        blocked = true;
      } else {
        s.drain('stamina', s.stamina);
        target.guardBroken = GUARD_BREAK;
        broke = true;
      }
    }
  }
  // Armour takes its share off what gets through (gear.js; NPCs' from
  // what they wear, npc.js). Every hit wears it a little.
  const cut = target.armourCut ?? 0;
  if (cut > 0 && amount > 0) {
    target.onArmourHit?.(amount);
    amount *= 1 - cut;
  }
  s.health = Math.max(0, s.health - amount);
  s.idle.health = 0;
  target.onHit({ ...hit, amount, blocked, broke });
  sfx.hit(target, { ...hit, amount, blocked });
  return amount;
}

// The frame a melee swing (or punch) connects: everyone else in a wedge in
// front of the attacker, within reach, gets hit. Returns how many it hit.
export function meleeStrike(attacker, bodies) {
  const { reach, arc, damage } = attacker.weapon;
  let hits = 0;
  for (const b of bodies) {
    if (b === attacker || !b.alive || !canHurt(attacker, b)) continue;
    const dx = b.x - attacker.x, dz = b.z - attacker.z, d = Math.hypot(dx, dz);
    if (d >= reach || d < 1e-6) continue;
    const off = Math.atan2(dx, dz) - attacker.heading;
    if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) >= arc) continue;
    strike(b, { amount: damage * attacker.power, dx: dx / d, dz: dz / d, by: attacker, kind: 'melee' });
    hits++;
  }
  return hits;
}

// Arrow damage grows with how far the bow was drawn (power 0..1).
export function arrowDamage(def, power) {
  return def.damage + (def.fullDamage - def.damage) * power;
}
