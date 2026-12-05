// Monsters: the things that live out in the wild (and under it), and what
// they leave behind when they die.
//
// Each land has its own (see secrets.js): wolves on the heath and in the
// woods (by night on open meadow), giant spiders in the forest at night,
// ghouls in the marsh, skeletons risen in cursed ruins at night, and the
// watchers that come through a rift in a ring of stones.
//
// They're NPCs (npc.js) with another body: a Beast (beasts.js) or a
// Character painted as the dead (character.js), a weapon from
// MONSTER_WEAPONS (or a rusty sword), always hostile. Out in the world
// they appear round the players a little out of sight (Monsters, run by
// whoever runs the world) and join the same list as the townsfolk
// (society.js), so they go when everyone's far away. Each has a kind key
// ("wolf.123") so a guest's browser can make the same body for it.

import { NPC } from './npc.js';
import { Character } from './character.js';
import { Beast } from './beasts.js';
import { WEAPONS, MONSTER_WEAPONS, UNARMED } from './weapons.js';
import { makeRng } from './names.js';
import { isFree } from './collide.js';

const weapon = (id) => MONSTER_WEAPONS.find((w) => w.id === id) ?? WEAPONS.find((w) => w.id === id) ?? UNARMED;

export const KINDS = {
  wolf: { name: 'WOLF', health: 45, power: 0.8, weapon: () => 'bite', loot: [['pelt', 0.8]] },
  spider: { name: 'GIANT SPIDER', health: 80, power: 0.9, scale: 1.15, weapon: () => 'fangs', loot: [['silk', 1]] },
  watcher: { name: 'WATCHER', health: 90, power: 0.8, weapon: () => 'voidfire', loot: [['shard', 1]] },
  ghoul: { name: 'GHOUL', health: 70, power: 0.8, weapon: () => 'claws', loot: [['ghoul', 0.8]], coins: [0, 3] },
  skeleton: { name: 'SKELETON', health: 55, power: 0.7, weapon: (r) => (r < 0.45 ? 'sword' : r < 0.65 ? 'bow' : 'claws'), loot: [['bone', 0.6]], coins: [0, 4] },
  // The dead lord at the bottom of a dungeon.
  lord: { name: 'THE DEAD LORD', health: 320, power: 1.1, scale: 1.35, weapon: () => 'sword', loot: [['relic', 1]], coins: [20, 40] },
  // The ancient lords (ancients.js): what they leave is handed to everyone
  // inside the wall when they fall, not dropped.
  hollowking: { name: 'THE HOLLOW KING', health: 900, power: 1, scale: 1.9, weapon: () => 'greatblade', loot: [] },
  ashprophet: { name: 'THE ASH PROPHET', health: 750, power: 1, scale: 1.8, weapon: () => 'ashfire', loot: [] },
  webmother: { name: 'THE MOTHER OF WEBS', health: 1000, power: 1, scale: 2.7, weapon: () => 'webfangs', loot: [] },
};
export const LORD_KINDS = ['hollowking', 'ashprophet', 'webmother'];

// An ancient lord's look (the Mother of Webs is a beast, see makeBody).
function lordLook(kind, seed) {
  const king = kind === 'hollowking';
  return {
    seed, outfit: king ? 'soldier' : 'peasant', skin: king ? [200, 190, 165] : [138, 128, 120],
    hair: [30, 28, 28], eyes: [20, 20, 20], hairStyle: 'bald', beard: false, moustache: false, shaven: true, scar: !king, build: king ? 0.9 : 0.82,
    tunic: king ? [40, 30, 52] : [70, 46, 34], trousers: king ? [30, 24, 40] : [52, 36, 28], boots: [30, 26, 24], leather: [44, 36, 30],
    wool: king ? [52, 24, 70] : [96, 60, 30], rope: [120, 100, 60], tabard: king ? [60, 20, 90] : [0, 0, 0], sigil: [210, 180, 90],
    armor: king, dress: !king, hood: !king, cloak: true,
    undead: king ? 'skeleton' : 'ghoul', glow: king ? [200, 110, 255] : [255, 150, 40],
  };
}

// The look of one of the dead: a peasant's rags over bone or grey flesh.
function undeadLook(kind, seed) {
  const r = makeRng(seed);
  const rag = [[70, 62, 50], [58, 54, 48], [80, 66, 52], [52, 48, 56]][Math.floor(r() * 4)];
  const lord = kind === 'lord';
  return {
    seed, outfit: lord ? 'soldier' : 'peasant', skin: kind === 'ghoul' ? [118, 124, 104] : [190, 180, 150],
    hair: [60, 56, 50], eyes: [40, 40, 40], hairStyle: kind === 'ghoul' ? 'cropped' : 'bald',
    beard: false, moustache: false, shaven: true, scar: kind === 'ghoul', build: kind === 'ghoul' ? 0.86 : 0.8,
    tunic: rag, trousers: rag.map((c) => c * 0.8), boots: [50, 42, 34], leather: [62, 50, 40], wool: [48, 44, 40], rope: [96, 84, 60],
    tabard: lord ? [70, 20, 24] : [0, 0, 0], sigil: [150, 130, 70], armor: lord, dress: false,
    undead: kind === 'ghoul' ? 'ghoul' : 'skeleton', glow: lord ? [255, 60, 30] : kind === 'skeleton' ? [120, 200, 255] : null,
  };
}

// A body for a kind key ("wolf.123").
export function makeBody(key) {
  const [kind, s] = String(key).split('.');
  const def = KINDS[kind];
  if (!def) return null;
  const seed = Number(s) | 0;
  if (kind === 'wolf' || kind === 'spider' || kind === 'watcher') return new Beast(kind, (def.scale ?? 1) * (0.9 + (seed % 7) * 0.03));
  if (kind === 'webmother') return new Beast('spider', def.scale);
  if (kind === 'hollowking' || kind === 'ashprophet') return new Character(lordLook(kind, seed), def.scale);
  const look = undeadLook(kind, seed);
  return new Character(look, def.scale ?? 1);
}

// Wandering round a home spot (what a monster does when it isn't after
// anyone). Stands in for a person's Life (life.js).
class Roam {
  constructor(x, z, radius, rng) {
    this.x = x; this.z = z; this.radius = radius; this.rng = rng;
    this.target = null; this.wait = rng() * 3;
    this.busy = false;
  }
  place() {}
  wake() {}
  steer(dt, npc, colliders) {
    npc.ghost = false;
    if (!this.target) {
      this.wait -= dt;
      if (this.wait > 0) return { desired: npc.heading, speed: 0 };
      // Hunting: wander on towards the nearest player, a few metres at a time.
      const prey = this.hunt?.(npc);
      this.fast = false;
      if (prey && Math.hypot(prey.x - this.x, prey.z - this.z) < 70) {
        const a = Math.atan2(prey.z - this.z, prey.x - this.x) + (this.rng() - 0.5) * 1.4;
        this.x += Math.cos(a) * 8; this.z += Math.sin(a) * 8;
        this.fast = true;
      }
      const a = this.rng() * Math.PI * 2, d = this.rng() * this.radius;
      const tx = this.x + Math.cos(a) * d, tz = this.z + Math.sin(a) * d;
      if (!isFree(tx, tz, 0.6, colliders)) { this.wait = 0.5; return { desired: npc.heading, speed: 0 }; }
      this.target = { x: tx, z: tz, t: 8 };
    }
    const dx = this.target.x - npc.x, dz = this.target.z - npc.z, d = Math.hypot(dx, dz);
    this.target.t -= dt;
    if (d < 0.6 || this.target.t <= 0) { this.target = null; this.wait = 1 + this.rng() * 4; return { desired: npc.heading, speed: 0 }; }
    const desired = Math.atan2(dx, dz);
    return { desired, speed: (this.fast ? 2.3 : 1.3) * Math.max(0, Math.cos(desired - npc.heading)) };
  }
}

let nextId = 1e7;

// Make a monster of `kind` at (x, z). `seed` picks its looks and weapon.
export function makeMonster(kind, x, z, seed, { body = null, roam = 8, id = null } = {}) {
  const def = KINDS[kind];
  const r = makeRng(seed);
  const key = `${kind}.${seed % 100000}`;
  const npc = new NPC({ seed, noBand: true }, x, z, r() * Math.PI * 2, def.scale ?? 1, 'hostile', weapon(def.weapon(r())), body ?? makeBody(key));
  npc.id = id ?? nextId++;
  npc.kindKey = key;
  npc.monster = kind;
  npc.name = def.name;
  npc.power = def.power;
  npc.stats.max.health = def.health; npc.stats.health = def.health;
  npc.life = new Roam(x, z, roam, r);
  return npc;
}

// What you get off something you killed: { items: [[id, n]], coins }.
export function lootOf(npc) {
  const rnd = Math.random;
  const out = { items: [], coins: 0 };
  if (npc.monster) {
    const def = KINDS[npc.monster];
    for (const [id, chance] of def.loot) if (rnd() < chance) out.items.push([id, 1]);
    if (def.coins) out.coins = def.coins[0] + Math.floor(rnd() * (def.coins[1] - def.coins[0] + 1));
  } else if (npc.person) {
    const p = npc.person;
    if (p.job === 'outlaw') {
      if (rnd() < 0.5) out.items.push(['ring', 1]);
      out.coins = 2 + Math.floor(rnd() * 9);
    } else if (p.stage === 'adult') {
      out.coins = p.wealth === 'rich' ? 8 + Math.floor(rnd() * 14) : p.wealth === 'poor' ? Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * 6);
    }
  }
  return out;
}

const NIGHT = (h) => h >= 20 || h < 5;
const MAX_WILD = 4;          // wild monsters round one player at once
const TICK = 3;              // seconds between looks round

// Out in the world: who turns up round the players. Run by whoever runs
// the world, alongside the townsfolk (society.js).
export class Monsters {
  constructor(world, society, secrets) {
    this.world = world;
    this.society = society;
    this.secrets = secrets;
    this.timer = 1;
    this.raised = new Set();   // "place:night" for the cursed and the rifts, once a night
  }

  // Which night it is: the evening's day (so a night after midnight is the
  // same night as before).
  static night(hours) { return Math.floor((hours + 12) / 24); }

  update(dt) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = TICK;
    const s = this.society, map = this.world.map, c = s.clock();
    const night = NIGHT(c.hour), nightId = Monsters.night(c.hours);
    const wild = s.npcs.filter((n) => n.monster && n.alive);
    for (const f of s.focus) {
      if (!f.alive || Math.abs(f.x) > map.half || Math.abs(f.z) > map.half) continue;
      // The cursed and the rifts.
      for (const p of map.places) {
        const d = Math.hypot(p.x - f.x, p.z - f.z);
        if (d > p.r + 45) continue;
        const key = `${p.id}:${nightId}`;
        if (this.raised.has(key) || !night) continue;
        if (p.kind === 'ruin' && this.secrets.isCursed(p.id)) {
          this.raised.add(key);
          const n = 3 + (nightId % 3);
          for (let i = 0; i < n; i++) this.spawn('skeleton', p.x, p.z, 3 + i * 1.3, (p.seed + nightId * 31 + i * 7) >>> 0, 7);
        } else if (p.kind === 'stones' && this.secrets.riftOpen(p, nightId)) {
          this.raised.add(key);
          const n = 1 + (nightId % 2);
          for (let i = 0; i < n; i++) this.spawn('watcher', p.x, p.z, 2 + i * 2, (p.seed + nightId * 17 + i) >>> 0, 9);
        }
      }
      // The wild: away from towns.
      const near = map.nearest(f.x, f.z, ['village', 'city']);
      if (near && Math.hypot(near.x - f.x, near.z - f.z) < near.r + 50) continue;
      if (wild.filter((n) => Math.hypot(n.x - f.x, n.z - f.z) < 70).length >= MAX_WILD) continue;
      const biome = this.world.biomeAt(f.x, f.z);
      let kind = null, pack = 1;
      const roll = Math.random();
      if (biome === 0) { if (night && roll < 0.22) { kind = 'wolf'; pack = 2 + (roll < 0.08 ? 1 : 0); } }
      else if (biome === 1) {
        if (night && roll < 0.2) kind = 'spider';
        else if (roll < (night ? 0.32 : 0.06)) { kind = 'wolf'; pack = 2; }
      } else if (biome === 2) { if (roll < (night ? 0.25 : 0.07)) { kind = 'wolf'; pack = 2 + (roll < 0.05 ? 1 : 0); } }
      else if (roll < (night ? 0.3 : 0.06)) { kind = 'ghoul'; pack = roll < 0.1 ? 2 : 1; }
      if (!kind) continue;
      // Somewhere out of sight round them, on dry land.
      for (let t = 0; t < 8; t++) {
        const a = Math.random() * Math.PI * 2, d = 30 + Math.random() * 12;
        const x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
        if (this.world.landHeight(x, z) < this.world.waterAt(x, z) + (kind === 'ghoul' ? -0.5 : 0.15) || map.siteAt(x, z)) continue;
        for (let i = 0; i < pack; i++) this.spawn(kind, x, z, i * 1.5, Math.floor(Math.random() * 1e9), 4);
        break;
      }
    }
  }

  spawn(kind, x, z, spread, seed, roam) {
    const a = (seed % 628) / 100;
    const m = makeMonster(kind, x + Math.cos(a) * spread, z + Math.sin(a) * spread, seed, { roam });
    m.collider.x = m.x; m.collider.z = m.z;
    m.onDied = () => this.society.died(m);
    // Out in the wild they come looking (the cursed and the rifts' keep near home).
    if (kind === 'wolf' || kind === 'spider' || kind === 'ghoul') {
      m.life.hunt = () => {
        let best = null, bd = Infinity;
        for (const f of this.society.focus) { const d = Math.hypot(f.x - m.x, f.z - m.z); if (f.alive && d < bd) { bd = d; best = f; } }
        return best;
      };
    }
    this.society.add(m);
    return m;
  }
}
