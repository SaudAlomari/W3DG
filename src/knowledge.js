// What your character knows of the world (each character their own, kept
// in their save): the land they've walked through, and the places they've
// seen or heard of. The map (mapview.js) only shows those.
//
//   explored   one bit for every CELL x CELL metres: walked within SIGHT
//              of it. Shown on the map; the rest is blank parchment.
//   places     place id -> SEEN (been there or close enough to see it) or
//              HEARD (from someone, a signpost, a map bought): shown on
//              the map with its name (heard-of ones with a "?").
//
// Learning: walking about; a signpost names the towns its roads go to;
// townsfolk give directions and pass on rumours (talk.js); a map bought
// from a trader shows a whole region (all its land and places).
//
// Everyone starts somewhere at random, knowing nothing but the village
// they wake up in, so friends have to ask round to find each other.

export const CELL = 32;          // metres per explored square
export const SEEN = 2, HEARD = 1;
const SIGHT = 56;                // metres round you that count as explored
const SEE_PLACE = 70;            // metres: close enough to see a place

export class Knowledge {
  constructor(map) {
    this.map = map;
    this.n = Math.ceil((2 * map.half) / CELL);
    this.bits = new Uint8Array(Math.ceil((this.n * this.n) / 8));
    this.places = new Map();
    this.tongues = new Set();    // the ancient ruins' writing you've learnt to read (0-2, see ancients.js)
    this.version = 0;            // bumps whenever something new is learnt (the map repaints)
    this.at = null;
    this.news = [];              // { text, time } newly learnt, for a line on screen
  }

  cellOf(x, z) {
    const i = Math.floor((x + this.map.half) / CELL), j = Math.floor((z + this.map.half) / CELL);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return -1;
    return j * this.n + i;
  }

  explored(x, z) {
    const k = this.cellOf(x, z);
    return k >= 0 && (this.bits[k >> 3] & (1 << (k & 7))) !== 0;
  }

  setBit(k) {
    if (k < 0 || (this.bits[k >> 3] & (1 << (k & 7)))) return false;
    this.bits[k >> 3] |= 1 << (k & 7);
    return true;
  }

  // Walk past: everything within SIGHT is explored; places close by are seen.
  visit(x, z) {
    if (this.at && Math.hypot(this.at[0] - x, this.at[1] - z) < 8) return;
    this.at = [x, z];
    let changed = false;
    const r = Math.ceil(SIGHT / CELL);
    const ci = Math.floor((x + this.map.half) / CELL), cj = Math.floor((z + this.map.half) / CELL);
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= this.n || j >= this.n) continue;
      const cx = -this.map.half + (i + 0.5) * CELL, cz = -this.map.half + (j + 0.5) * CELL;
      if (Math.hypot(cx - x, cz - z) < SIGHT + CELL * 0.5 && this.setBit(j * this.n + i)) changed = true;
    }
    for (const p of this.map.places) {
      if (this.places.get(p.id) === SEEN) continue;
      if (Math.hypot(p.x - x, p.z - z) < SEE_PLACE + p.r) { this.learn(p.id, SEEN); changed = true; }
    }
    if (changed) this.version++;
  }

  knows(id) { return this.places.get(id) ?? 0; }

  // The old tongues (a book of one, used from the BAG).
  knowsTongue(i) { return this.tongues.has(i); }
  learnTongue(i) { this.tongues.add(i); this.version++; }

  // Learn of a place (HEARD or SEEN; never forgets what it's seen).
  learn(id, how = HEARD, quiet = false) {
    const had = this.places.get(id) ?? 0;
    if (had >= how || !this.map.places[id]) return false;
    this.places.set(id, how);
    this.version++;
    if (!quiet && had === 0) this.news.push({ text: `${how === SEEN ? 'FOUND' : 'HEARD OF'} ${this.map.places[id].name}`, time: 4 });
    return true;
  }

  // A map of a region: all its land and places.
  learnRegion(r) {
    const m = this.map;
    for (let j = 0; j < this.n; j++) for (let i = 0; i < this.n; i++) {
      const x = -m.half + (i + 0.5) * CELL, z = -m.half + (j + 0.5) * CELL;
      if (m.toEdge(x, z) > m.edge && m.regionAt(x, z) === r) this.setBit(j * this.n + i);
    }
    for (const p of m.places) if (p.region === r) this.learn(p.id, HEARD, true);
    this.version++;
    this.news.push({ text: `MAP OF ${m.regions[r].name}`, time: 4 });
  }

  // The whole map (the admin's unlockMap()): every bit of land explored and
  // every place seen. How many places were new.
  unlockAll() {
    this.bits.fill(0xff);
    let n = 0;
    for (const p of this.map.places) {
      if (this.places.get(p.id) !== SEEN) n++;
      this.places.set(p.id, SEEN);
    }
    this.version++;
    return n;
  }

  // For the save: { e: explored bits (base64), p: [[id, how], ...] }.
  save() {
    let s = '';
    for (let i = 0; i < this.bits.length; i += 0x2000) s += String.fromCharCode(...this.bits.subarray(i, i + 0x2000));
    return { e: btoa(s), p: [...this.places], ...(this.tongues.size ? { t: [...this.tongues] } : {}) };
  }

  load(k) {
    if (!k || typeof k !== 'object') return;
    try {
      const s = atob(String(k.e ?? ''));
      for (let i = 0; i < Math.min(s.length, this.bits.length); i++) this.bits[i] = s.charCodeAt(i);
    } catch { /* a bad save: start again */ }
    if (Array.isArray(k.p)) {
      for (const e of k.p) {
        if (Array.isArray(e) && Number.isInteger(e[0]) && this.map.places[e[0]] && (e[1] === SEEN || e[1] === HEARD)) this.places.set(e[0], e[1]);
      }
    }
    if (Array.isArray(k.t)) for (const i of k.t) if (i === 0 || i === 1 || i === 2) this.tongues.add(i);
    this.version++;
  }
}

// Which way from (x, z) to (tx, tz), in words: "NORTH-EAST".
export function direction(x, z, tx, tz) {
  // -z is north on the map (up), +x east.
  const a = Math.atan2(tx - x, -(tz - z));
  const names = ['NORTH', 'NORTH-EAST', 'EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST'];
  return names[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
}

// How far, the way people say it.
export function howFar(m) {
  if (m < 120) return 'JUST OVER THERE';
  if (m < 450) return 'A SHORT WALK';
  const paces = Math.round(m / 1.5 / 100) * 100;
  return `${paces} PACES OR SO`;
}
