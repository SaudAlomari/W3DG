// What players have changed in a world: everything else is worked out from
// the world's seed each time, so this is all a world needs to remember
// (kept in R2 next to the world, see server/worlds.js).
//
//   dead      person id -> game day they died. They stay dead a few days
//             (RETURN_DAYS in society.js), then someone new moves in.
//   cleansed  place id -> 1: a cursed ruin lifted with holy water.
//   looted    "kind:id" -> 1: a hoard or chest emptied (dungeon:4, isle:1).
//
// Whoever runs the world keeps it and saves it now and then; a guest's
// changes go to them over the connection (main.js), and they pass the
// whole thing back round so everyone's world matches.

const MAX_DEAD = 600;

export class Changes {
  constructor() {
    this.dead = {};
    this.cleansed = {};
    this.looted = {};
    this.dirty = false;
    this.version = 0;
  }

  touch() { this.dirty = true; this.version++; }

  kill(id, day) {
    if (!Number.isInteger(id) || id >= 1e7) return;
    this.dead[id] = day;
    // Keep it small: forget the oldest deaths first.
    const ids = Object.keys(this.dead);
    if (ids.length > MAX_DEAD) {
      ids.sort((a, b) => this.dead[a] - this.dead[b]);
      for (const k of ids.slice(0, ids.length - MAX_DEAD)) delete this.dead[k];
    }
    this.touch();
  }

  cleanse(placeId) { if (!this.cleansed[placeId]) { this.cleansed[placeId] = 1; this.touch(); } }
  isCleansed(placeId) { return !!this.cleansed[placeId]; }
  loot(key) { if (!this.looted[key]) { this.looted[key] = 1; this.touch(); } }
  isLooted(key) { return !!this.looted[key]; }

  // Forget deaths long past (their places are filled again).
  prune(day, keep) {
    for (const k of Object.keys(this.dead)) if (day - this.dead[k] > keep) { delete this.dead[k]; this.dirty = true; }
  }

  save() { return { d: this.dead, c: Object.keys(this.cleansed).map(Number), l: Object.keys(this.looted) }; }

  // From a save or the network: checked, since it came from outside.
  load(o) {
    this.dead = {}; this.cleansed = {}; this.looted = {};
    if (!o || typeof o !== 'object') return;
    if (o.d && typeof o.d === 'object') {
      for (const [k, v] of Object.entries(o.d).slice(0, MAX_DEAD)) if (/^\d{1,7}$/.test(k) && Number.isInteger(v) && v >= 0) this.dead[k] = v;
    }
    if (Array.isArray(o.c)) for (const id of o.c.slice(0, 500)) if (Number.isInteger(id) && id >= 0) this.cleansed[id] = 1;
    if (Array.isArray(o.l)) for (const k of o.l.slice(0, 500)) if (typeof k === 'string' && /^[a-z]{1,10}:\d{1,6}$/.test(k)) this.looted[k] = 1;
    this.version++;
  }

  // One change from a guest: { t: 'kill'|'cleanse'|'loot', ... }.
  apply(c, day) {
    if (!c || typeof c !== 'object') return;
    if (c.t === 'cleanse' && Number.isInteger(c.id)) this.cleanse(c.id);
    else if (c.t === 'loot' && typeof c.key === 'string' && /^[a-z]{1,10}:\d{1,6}$/.test(c.key)) this.loot(c.key);
    else if (c.t === 'kill' && Number.isInteger(c.id)) this.kill(c.id, day);
  }
}
