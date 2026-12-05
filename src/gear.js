// Arms and armour: the weapons and the suit of armour you own, each a thing
// of its own with its own wear.
//
// You start with a shortsword and a padded jacket (everyone does). Smiths
// sell swords and armour (a city smith has the best: the longsword and
// plate), traders in a city hall sell bows, flame gloves and leather.
//
// Wear (durability): every blow a weapon lands, every arrow, every second
// of fire takes a point off it; every hit you take takes points off your
// armour. A thing worn down to nothing still works, at WORN_STRENGTH (10%)
// of its full strength, until a smith mends it (talk.js: MEND). How worn
// a thing is shows in the BAG as a percentage.
//
// Armour takes a share (`cut`) off every blow that lands on you, after
// your guard (combat.js strike). It's drawn on you as you are: the same
// armour has a man's and a woman's cut (appearance.js lookFor).
//
// It's kept in your bag (items.js Bag.gear), so a dream-death puts it back
// just as it was when you last woke, wear and all.

import { weaponById } from './weapons.js';

export const WORN_STRENGTH = 0.1;
export const MAX_GEAR = 12; // things you can carry, weapons and armour together

//   kind   'w' weapon (its fighting numbers are in weapons.js under the
//          same id) or 'a' armour
//   price  what a shop asks (before the shopkeeper's mood: talk.js price)
//   max    wear points when new
//   cut    armour: share of each blow it takes away
export const ARMS = {
  shortsword: { kind: 'w', name: 'SHORTSWORD', price: 12, max: 150, about: 'SHORT, LIGHT AND WEAK. EVERYONE STARTS WITH ONE.' },
  sword: { kind: 'w', name: 'ARMING SWORD', price: 70, max: 260, about: 'A SOLDIER\'S SWORD. GOOD STEEL.' },
  longsword: { kind: 'w', name: 'LONGSWORD', price: 170, max: 340, about: 'LONG REACH, HEAVY BLOWS, SLOW TO SWING.' },
  bow: { kind: 'w', name: 'HUNTING BOW', price: 60, max: 200, about: 'HOLD TO DRAW, LET GO TO SHOOT.' },
  flameGlove: { kind: 'w', name: 'FLAME GLOVE', price: 240, max: 180, about: 'BREATHES FIRE. BURNS MANA.' },
  padded: { kind: 'a', name: 'PADDED JACKET', price: 15, max: 150, cut: 0.12, about: 'QUILTED LINEN. BETTER THAN NOTHING.' },
  leather: { kind: 'a', name: 'LEATHER JERKIN', price: 55, max: 220, cut: 0.22, about: 'BOILED LEATHER. LIGHT AND TOUGH.' },
  mail: { kind: 'a', name: 'MAIL HAUBERK', price: 140, max: 320, cut: 0.35, about: 'RINGS OF IRON UNDER A TABARD.' },
  plate: { kind: 'a', name: 'PLATE HARNESS', price: 320, max: 450, cut: 0.5, about: 'MAIL AND PLATE. THE BEST A SMITH CAN MAKE.' },
};

export const isArms = (id) => typeof id === 'string' && Object.hasOwn(ARMS, id);
export const START_GEAR = ['shortsword', 'padded'];

// Who sells what (talk.js): smiths arms and armour, a city smith the best
// too; traders bows, gloves and leather.
export function armsFor(job, city) {
  if (job === 'smith') return ['shortsword', 'sword', ...(city ? ['longsword'] : []), 'padded', 'leather', 'mail', ...(city ? ['plate'] : [])];
  if (job === 'trader') return ['bow', 'flameGlove', 'leather'];
  return [];
}

// 0..100, rounded up (so only nothing left at all says 0%).
export const condition = (t) => Math.ceil((t.d / ARMS[t.id].max) * 100);
// Full strength, or WORN_STRENGTH once worn out.
export const strength = (t) => (!t || t.d > 0 ? 1 : WORN_STRENGTH);
// What a smith asks to mend it as new, and what a shop gives for it.
export const mendCost = (t) => (t.d >= ARMS[t.id].max ? 0 : Math.max(1, Math.ceil(ARMS[t.id].price * 0.5 * (1 - t.d / ARMS[t.id].max))));
export const sellValue = (t) => Math.max(1, Math.round(ARMS[t.id].price * 0.3 * (0.25 + 0.75 * t.d / ARMS[t.id].max)));

export class Gear {
  constructor() { this.start(); }

  // The starting kit, in hand and worn.
  start() {
    this.items = START_GEAR.map((id) => ({ id, d: ARMS[id].max }));
    this.hand = 0;   // index of the weapon in hand, -1 bare hands
    this.worn = 1;   // index of the armour worn, -1 none
  }

  get held() { return this.items[this.hand] ?? null; }
  get armour() { return this.items[this.worn] ?? null; }
  get full() { return this.items.length >= MAX_GEAR; }
  weapons() { return this.items.map((t, i) => i).filter((i) => ARMS[this.items[i].id].kind === 'w'); }

  // A new one, as new. Returns its index, or -1 if you can't carry more.
  add(id) {
    if (!isArms(id) || this.full) return -1;
    this.items.push({ id, d: ARMS[id].max });
    return this.items.length - 1;
  }

  remove(i) {
    if (!this.items[i]) return;
    this.items.splice(i, 1);
    const fix = (k) => (k === i ? -1 : k > i ? k - 1 : k);
    this.hand = fix(this.hand);
    this.worn = fix(this.worn);
  }

  // Take it in hand / put it on, or (already so) put it away / take it off.
  use(i) {
    const t = this.items[i];
    if (!t) return;
    if (ARMS[t.id].kind === 'w') this.hand = this.hand === i ? -1 : i;
    else this.worn = this.worn === i ? -1 : i;
  }

  // Wear `t` down by `n`. True the moment it wears out.
  wear(t, n) {
    if (!t || t.d <= 0) return false;
    t.d = Math.max(0, t.d - n);
    return t.d <= 0;
  }

  // The weapon def for what's in hand (fists for nothing).
  weaponDef() { return (this.held && weaponById(this.held.id)) ?? weaponById('fists'); }

  save() { return { l: this.items.map((t) => [t.id, Math.round(t.d * 10) / 10]), h: this.hand, o: this.worn }; }

  // From a save; no gear in it (a character from before arms were sold):
  // the starting kit.
  load(g) {
    if (!g || typeof g !== 'object' || !Array.isArray(g.l)) { this.start(); return; }
    this.items = g.l.filter((x) => Array.isArray(x) && isArms(x[0]) && Number.isFinite(x[1])).slice(0, MAX_GEAR)
      .map(([id, d]) => ({ id, d: Math.max(0, Math.min(ARMS[id].max, d)) }));
    const idx = (k, kind) => (Number.isInteger(k) && this.items[k] && ARMS[this.items[k].id].kind === kind ? k : -1);
    this.hand = idx(g.h, 'w');
    this.worn = idx(g.o, 'a');
  }
}
