// Things you carry (the BAG tab), what they do, and what they cost.
//
// A bag is { coins, items: { id: count } }, kept in your save. Maps are
// items too, one per region ('map:3' is a map of region 3): using one
// shows that whole region on your MAP.
//
// Food and drink put back health, stamina or mana. Holy water lifts a
// curse from a place (use it there). A torch lights the dark round you
// for a few minutes. A tent is pitched where you stand (use it), and
// packed up again from the tent itself (E). Pelts, charms, shards and such are worth money to
// traders and smiths.

export const ITEMS = {
  bread: { name: 'BREAD', price: 2, use: { health: 20 }, about: 'A HARD LOAF. HEALS A LITTLE.' },
  stew: { name: 'STEW', price: 5, use: { health: 45 }, about: 'HOT AND THICK. HEALS.' },
  ale: { name: 'ALE', price: 2, use: { stamina: 100, health: 4 }, about: 'PUTS BACK YOUR STAMINA.' },
  draught: { name: 'HEALING DRAUGHT', price: 18, use: { health: 100 }, about: 'A BITTER GREEN BREW. HEALS WELL.' },
  tonic: { name: 'MANA TONIC', price: 15, use: { mana: 100 }, about: 'TINGLES. PUTS BACK YOUR MANA.' },
  holywater: { name: 'HOLY WATER', price: 25, about: 'LIFTS A CURSE. USE IT IN A CURSED PLACE.' },
  torch: { name: 'TORCH', price: 4, about: 'LIGHT FOR DARK PLACES, A FEW MINUTES.' },
  tent: { name: 'TENT', price: 25, about: 'USE IT TO PITCH IT. SLEEP IN IT SAFELY ANYWHERE.' },
  pelt: { name: 'WOLF PELT', worth: 6, about: 'A TRADER WILL BUY IT.' },
  silk: { name: 'SPIDER SILK', worth: 9, about: 'STRONG AND STICKY. WORTH SOMETHING.' },
  bone: { name: 'BONE CHARM', worth: 5, about: 'TAKEN FROM THE RISEN DEAD.' },
  ring: { name: 'STOLEN RING', worth: 12, about: 'OFF AN OUTLAW. NO QUESTIONS ASKED.' },
  ghoul: { name: 'GHOUL TOOTH', worth: 7, about: 'YELLOW AND LONG.' },
  shard: { name: 'VOID SHARD', worth: 30, about: 'COLD. IT HUMS. FROM BEYOND THE RIFT.' },
  metal: { name: 'ODD METAL', worth: 45, about: 'SMOOTH, LIGHT, WARM. NOT OF THIS WORLD.' },
  gem: { name: 'GEMSTONE', worth: 25, about: 'FROM A DUNGEON HOARD.' },
  relic: { name: 'OLD RELIC', worth: 60, about: 'A CROWN OF RUSTED GOLD.' },
};

import { Gear } from './gear.js';

export const START_COINS = 15;
export const HORSE_PRICE = 120;   // horses aren't carried: they follow you (horse.js)

// The three ancient ruins' books and trophies (ancients.js), one of each per
// ruin: 'tome:0' teaches you to read the Obsidian Stair's letters, 'sigil:0'
// is what its lord leaves when it falls.
export const TONGUES = ['OBSIDIAN', 'SUN', 'ROOT'];
export const BOOK_PRICE = 120;
const SIGILS = ['CROWN OF THE HOLLOW KING', 'EYE OF THE ASH PROPHET', 'HEART OF THE MOTHER OF WEBS'];

export function itemName(id, map) {
  if (id.startsWith('map:')) return `MAP: ${map?.regions[+id.slice(4)]?.name ?? 'A REGION'}`;
  if (id.startsWith('tome:')) return `BOOK OF THE ${TONGUES[+id.slice(5)]} TONGUE`;
  if (id.startsWith('sigil:')) return SIGILS[+id.slice(6)];
  return ITEMS[id]?.name ?? id.toUpperCase();
}

export function itemAbout(id) {
  if (id.startsWith('map:')) return 'SHOWS THE WHOLE REGION ON YOUR MAP.';
  if (id.startsWith('tome:')) return `USE IT TO LEARN THE ${TONGUES[+id.slice(5)]} TONGUE, THE OLD WRITING ON ONE OF THE ANCIENT RUINS.`;
  if (id.startsWith('sigil:')) return 'TAKEN FROM AN ANCIENT LORD AS IT FELL. IT IS STILL WARM.';
  return ITEMS[id]?.about ?? '';
}

// What it costs in a shop.
export const itemPrice = (id) => (id.startsWith('map:') ? 30 : id.startsWith('tome:') ? BOOK_PRICE : ITEMS[id]?.price ?? 0);

export const isItem = (id) => typeof id === 'string' && (id in ITEMS || /^(map:\d{1,2}|tome:[0-2]|sigil:[0-2])$/.test(id));

export class Bag {
  // `gear`: your arms and armour, each with its own wear (gear.js).
  constructor() { this.coins = START_COINS; this.items = {}; this.gear = new Gear(); }

  count(id) { return this.items[id] ?? 0; }
  add(id, n = 1) { if (isItem(id)) this.items[id] = Math.min(999, this.count(id) + n); }
  take(id, n = 1) {
    if (this.count(id) < n) return false;
    this.items[id] -= n;
    if (!this.items[id]) delete this.items[id];
    return true;
  }

  // What's in it, in a steady order: maps, then food, then the rest.
  list() {
    const order = Object.keys(ITEMS);
    return Object.keys(this.items).sort((a, b) => (a.startsWith('map') ? -1 : order.indexOf(a)) - (b.startsWith('map') ? -1 : order.indexOf(b)) || a.localeCompare(b));
  }

  save() { return { c: this.coins, i: { ...this.items }, g: this.gear.save() }; }
  load(b) {
    this.coins = START_COINS; this.items = {};
    this.gear.load(b?.g);
    if (!b || typeof b !== 'object') return;
    if (Number.isFinite(b.c)) this.coins = Math.max(0, Math.min(99999, Math.floor(b.c)));
    if (b.i && typeof b.i === 'object') for (const [k, v] of Object.entries(b.i)) if (isItem(k) && Number.isInteger(v) && v > 0) this.items[k] = Math.min(999, v);
  }
}

// Use an item: what happened, as a line of text (or null if it can't be
// used here). `ctx` has the player, knowledge, and hooks for holy water
// and torches.
export function useItem(bag, id, ctx) {
  if (!bag.count(id)) return null;
  if (id.startsWith('map:')) {
    bag.take(id);
    ctx.knowledge.learnRegion(+id.slice(4));
    return `YOU STUDY THE MAP OF ${ctx.map.regions[+id.slice(4)].name}`;
  }
  if (id.startsWith('tome:')) {
    const i = +id.slice(5);
    if (ctx.knowledge.knowsTongue(i)) return `YOU CAN ALREADY READ THE ${TONGUES[i]} TONGUE.`;
    bag.take(id);
    ctx.knowledge.learnTongue(i);
    return `YOU STUDY THE BOOK FOR HOURS. NOW YOU CAN READ THE ${TONGUES[i]} TONGUE.`;
  }
  const def = ITEMS[id];
  if (!def) return null;
  if (def.use) {
    const s = ctx.player.stats;
    if (!ctx.player.alive) return null;
    for (const [k, v] of Object.entries(def.use)) s[k] = Math.min(s.max[k], s[k] + v);
    bag.take(id);
    return `${def.name}: ${Object.keys(def.use).map((k) => k.toUpperCase()).join(' AND ')} BACK`;
  }
  if (id === 'torch') {
    bag.take(id);
    ctx.lightTorch();
    return 'YOU LIGHT A TORCH';
  }
  if (id === 'tent') {
    const r = ctx.pitchTent();
    if (r.ok) bag.take(id);
    return r.said;
  }
  if (id === 'holywater') {
    const r = ctx.cleanse();
    if (!r) return 'NOTHING HERE IS CURSED';
    bag.take(id);
    return r;
  }
  return `${def.name}: ${def.about}`;
}
