// The world's secrets and dangers, worked out from its seed like the rest:
//
//   dungeons   every sealed door on the map opens onto halls underground
//              (dungeon.js), different in each, with the dead in them and
//              a hoard at the bottom
//   outlaws    some ruins have a band of outlaws camped in them (people.js)
//   cursed     some of the other ruins are cursed: the air goes thick and
//              red, the dead rise there at night, and it saps you while you
//              stay. Holy water (a priest sells it) lifts the curse for good.
//   rifts      on some nights a tear opens in a ring of standing stones,
//              and things from somewhere else come through
//   islands    rarely, land floats in the sky. A glowing stone on the
//              ground below takes you up (at night).
//   the sky    out in the open at night, far from towns, people sometimes
//              vanish, and wake up miles away with something strange on
//              them
//   monsters   each land has its own: wolves in the woods and on the
//              heath, giant spiders in the forest at night, ghouls in the
//              marsh (see monsters.js)
//
// Rumours of all of it (and of plainer things) are what townsfolk tell
// you (talk.js): where the danger is, what's been seen.

import { makeRng } from './names.js';
import { h2 } from './noise.js';
import { direction } from './knowledge.js';

export const RIFT_CHANCE = 0.3;    // share of nights a ring of stones has a rift open

export class Secrets {
  constructor(world, people) {
    const map = world.map;
    this.map = map;
    this.world = world;
    const rng = makeRng(map.seed ^ 0x51ed270b);
    // Cursed ruins: the ones the outlaws keep away from, two in three.
    this.cursed = new Set(map.places.filter((p) => p.kind === 'ruin' && !people.of(p).folk.length && rng() < 0.67).map((p) => p.id));
    // Floating islands: none, one or two, over the wilder land.
    this.islands = [];
    const count = rng() < 0.25 ? 0 : rng() < 0.7 ? 1 : 2;
    for (let tries = 0; this.islands.length < count && tries < 200; tries++) {
      const x = (rng() * 2 - 1) * (map.half - 400), z = (rng() * 2 - 1) * (map.half - 400);
      if (map.places.some((p) => Math.hypot(p.x - x, p.z - z) < 260)) continue;
      if (world.landHeight(x, z) < 1 || map.riverAt(x, z)?.d < 20) continue;
      this.islands.push({ id: this.islands.length, x, z, seed: Math.floor(rng() * 1e9), region: map.regionAt(x, z), height: 70 + rng() * 40 });
    }
  }

  // Is this ruin cursed (and not yet cleansed)? `changes` is set by main.js.
  isCursed(id) { return this.cursed.has(id) && !this.changes?.isCleansed(id); }

  // The cursed place you're in, if any.
  cursedAt(x, z) {
    for (const id of this.cursed) {
      const p = this.map.places[id];
      if (Math.hypot(p.x - x, p.z - z) < p.r + 14 && this.isCursed(id)) return p;
    }
    return null;
  }

  // Is there a rift open at stones `place` on night `day`?
  riftOpen(place, day) { return h2(place.id, day, this.map.seed + 77) < RIFT_CHANCE; }

  // Rumours to tell: { place (id, or undefined), x, z, text(here) }.
  rumours() {
    const map = this.map, out = [];
    const at = (p, text) => out.push({ place: p.id, x: p.x, z: p.z, text: (here) => text(dir(here, p)) });
    const dir = (here, p) => (Math.hypot(here.x - p.x, here.z - p.z) < 60 ? 'RIGHT HERE' : `${direction(here.x, here.z, p.x, p.z)} OF HERE`);
    for (const p of map.places) {
      const n = p.name;
      if (p.kind === 'dungeon') {
        at(p, (d) => `THERE IS A DOOR IN THE GROUND AT ${n}, ${d}. IRON, AND OLD. SOME WHO OPENED IT CAME BACK RICH. MOST DID NOT COME BACK.`);
      } else if (p.kind === 'ruin' && this.cursed.has(p.id)) {
        at(p, (d) => (this.isCursed(p.id)
          ? `${n}, ${d}, IS CURSED. THE AIR GOES RED THERE AND THE DEAD GET UP AT NIGHT. ONLY HOLY WATER WILL CLEANSE IT.`
          : `SOMEONE LIFTED THE CURSE ON ${n}, ${d}. THE DEAD LIE STILL THERE NOW.`));
      } else if (p.kind === 'ruin' && !this.cursed.has(p.id)) {
        at(p, (d) => `OUTLAWS HAVE BEEN SEEN ROUND ${n}, ${d}. KEEP OFF THAT ROAD.`);
      } else if (p.kind === 'stones') {
        at(p, (d) => `ON SOME NIGHTS THERE ARE LIGHTS AT ${n}, ${d}. A TEAR IN THE AIR, AND THINGS COMING OUT OF IT. I WOULDN'T GO.`);
      } else if (p.kind === 'city') {
        at(p, (d) => `${n}, ${d}, IS THE PLACE TO BE FOR TRADE. MAPS, CURES, ANYTHING, IF YOU'VE THE COIN.`);
      }
    }
    for (const isl of this.islands) {
      out.push({ x: isl.x, z: isl.z, text: (here) => `A SHEPHERD SWEARS HE SAW LAND FLOATING IN THE SKY, ${direction(here.x, here.z, isl.x, isl.z)} OF HERE, OVER ${map.regions[isl.region].name}. AND A STONE THAT GLOWS BENEATH IT.` });
    }
    out.push({ text: () => 'FOLK GO MISSING OUT IN THE OPEN FIELDS AT NIGHT. A LIGHT IN THE SKY, THEN NOTHING. ONE TURNED UP A WEEK LATER, MILES AWAY, RAVING.' });
    out.push({ text: () => 'THE WOLVES ARE BOLD THIS YEAR. STAY ON THE ROADS AFTER DARK.' });
    out.push({ text: () => 'THERE ARE SPIDERS IN THE DEEP WOODS AS BIG AS A CART. AT NIGHT THEY HUNT.' });
    out.push({ text: () => 'SOMETHING LIVES IN THE MARSHES. GREY, AND IT WALKS LIKE A MAN.' });
    return out;
  }
}
