// Names for the places and lands of a world, made from its seed: old
// English-sounding bits stuck together (Ashford, Thornwick, Blackmere...).

const FIRST = [
  'Ash', 'Black', 'Bram', 'Brack', 'Cold', 'Crow', 'Dun', 'Elder', 'Fen', 'Grey', 'Gall', 'Hag', 'Harrow',
  'Holl', 'Iron', 'Kettle', 'Lang', 'Mire', 'Moss', 'Nether', 'Oak', 'Raven', 'Red', 'Rook', 'Rush',
  'Salt', 'Shep', 'Stan', 'Stone', 'Thorn', 'Wold', 'Wolf', 'Wych', 'Yew', 'Bitter', 'Gloam', 'Hollow',
  'Marl', 'Bleak', 'Sedge', 'Wither', 'Barrow', 'Cinder', 'Dread', 'Frost', 'Gore', 'Mourn', 'Pike',
];
const VILLAGE_END = ['ford', 'wick', 'by', 'ton', 'ley', 'stead', 'thorpe', 'hithe', 'combe', 'well', 'field', 'den', 'holt', 'worth', 'bury', 'moor'];
const CITY_END = ['burgh', 'chester', 'minster', 'gate', 'hold', 'haven', 'mouth', 'castle'];
const RUIN_START = ['The Old', 'The Fallen', 'The Broken', 'The Burnt', 'The Sunken', 'The Grey'];
const RUIN_END = ['Keep', 'Chapel', 'Tower', 'Hall', 'Abbey', 'Manor', 'Watch'];
const DUNGEON_END = ['Barrow', 'Crypt', 'Deeps', 'Pit', 'Vault', 'Hollow', 'Tomb', 'Warren'];
const STONES_END = ['Stones', 'Ring', 'Circle', 'Henge'];
const REGION_FORM = [(n) => `${n} Vale`, (n) => `The ${n} March`, (n) => `${n}shire`, (n) => `The ${n} Wold`, (n) => `${n} Reach`, (n) => `The ${n} Fells`, (n) => `${n}land`, (n) => `The ${n} Downs`];

// A small seeded random number source (mulberry32): rng() -> [0, 1).
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rng, list) => list[Math.floor(rng() * list.length)];

// Hands out names that aren't used twice in one world.
export class Namer {
  constructor(seed) {
    this.rng = makeRng(seed ^ 0x5bd1e995);
    this.used = new Set();
  }

  fresh(make) {
    for (let tries = 0; tries < 40; tries++) {
      const n = make();
      if (!this.used.has(n)) { this.used.add(n); return n; }
    }
    const n = `${make()} ${this.used.size}`;
    this.used.add(n);
    return n;
  }

  word(ends) {
    const r = this.rng;
    return pick(r, FIRST) + pick(r, ends);
  }

  place(kind) {
    const r = this.rng;
    switch (kind) {
      case 'city': return this.fresh(() => this.word(CITY_END));
      case 'village': return this.fresh(() => this.word(VILLAGE_END));
      case 'ruin': return this.fresh(() => `${pick(r, RUIN_START)} ${pick(r, RUIN_END)}`);
      case 'dungeon': return this.fresh(() => `${pick(r, FIRST)} ${pick(r, DUNGEON_END)}`);
      case 'stones': return this.fresh(() => `${pick(r, FIRST)} ${pick(r, STONES_END)}`);
      case 'lake': return this.fresh(() => `${pick(r, FIRST)}mere`);
      default: return this.fresh(() => pick(r, FIRST));
    }
  }

  region() {
    const r = this.rng;
    return this.fresh(() => pick(r, REGION_FORM)(pick(r, FIRST)));
  }
}
