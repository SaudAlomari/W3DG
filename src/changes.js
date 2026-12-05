// What players have changed in a world: everything else is worked out from
// the world's seed each time, so this is all a world needs to remember
// (kept in R2 next to the world, see server/worlds.js).
//
//   dead      person id -> game day they died. They stay dead a few days
//             (RETURN_DAYS in society.js), then someone new moves in.
//   cleansed  place id -> 1: a cursed ruin lifted with holy water.
//   looted    "kind:id" -> 1: a hoard or chest emptied (dungeon:4, isle:1).
//   tents     username -> [x, z, angle]: a player's tent, pitched there
//             (one each; packed up again, it's gone from here).
//   lords     ruin style (0-2) -> game day its ancient lord was killed
//             (ancients.js). Shared by everyone in the world, for good:
//             once all three are dead, the Supreme Lord comes (later).
//   clock     the world's clock in seconds (sky.js): it only runs while
//             someone is in the world, so it's kept here and carries on
//             from where it was left. Saves from before this kept `s`, a
//             shift over real time, instead (see main.js).
//
// Whoever runs the world keeps it and saves it now and then; a guest's
// changes go to them over the connection (main.js), and they pass the
// whole thing back round so everyone's world matches.

const MAX_DEAD = 600;
const MAX_TENTS = 40;
const USER = /^[a-z0-9_-]{3,16}$/;
const LIMIT = 2100;          // metres from the middle: anywhere in the world
const okTent = (t) => Array.isArray(t) && t.length === 3 && t.every((v) => typeof v === 'number' && Number.isFinite(v)) && Math.abs(t[0]) < LIMIT && Math.abs(t[1]) < LIMIT;

export class Changes {
  constructor() {
    this.dead = {};
    this.cleansed = {};
    this.looted = {};
    this.tents = {};
    this.lords = {};
    this.clock = null;      // null: not known (a world never saved, or an old save)
    this.oldShift = null;   // an old save's shift over real time
    this.loaded = false;    // main.js: the saved changes have arrived (until then nothing is saved)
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

  killLord(i, day) { if ([0, 1, 2].includes(i) && this.lords[i] === undefined) { this.lords[i] = Math.max(0, day | 0); this.touch(); } }
  isLordDead(i) { return this.lords[i] !== undefined; }
  get lordsDead() { return Object.keys(this.lords).length; }

  cleanse(placeId) { if (!this.cleansed[placeId]) { this.cleansed[placeId] = 1; this.touch(); } }
  isCleansed(placeId) { return !!this.cleansed[placeId]; }
  loot(key) { if (!this.looted[key]) { this.looted[key] = 1; this.touch(); } }
  isLooted(key) { return !!this.looted[key]; }

  // A player's tent, pitched at (x, z) facing `a`, or packed up (null).
  tent(user, at) {
    if (!USER.test(user ?? '')) return;
    if (at) {
      const t = [Math.round(at[0] * 100) / 100, Math.round(at[1] * 100) / 100, Math.round(at[2] * 1000) / 1000];
      if (!okTent(t) || (!this.tents[user] && Object.keys(this.tents).length >= MAX_TENTS)) return;
      this.tents[user] = t;
    } else if (this.tents[user]) delete this.tents[user];
    else return;
    this.touch();
  }

  // The clock moves every frame, so this doesn't count as a change by
  // itself (main.js saves it now and then anyway).
  setClock(t) { if (Number.isFinite(t) && t >= 0 && t < 1e11) this.clock = t; }

  // Forget deaths long past (their places are filled again).
  prune(day, keep) {
    for (const k of Object.keys(this.dead)) if (day - this.dead[k] > keep) { delete this.dead[k]; this.dirty = true; }
  }

  save() { return { d: this.dead, c: Object.keys(this.cleansed).map(Number), l: Object.keys(this.looted), t: this.tents, ...(Object.keys(this.lords).length ? { k: { ...this.lords } } : {}), ...(this.clock !== null ? { w: Math.round(this.clock) } : {}) }; }

  // From a save or the network: checked, since it came from outside.
  load(o) {
    this.dead = {}; this.cleansed = {}; this.looted = {}; this.tents = {}; this.lords = {}; this.clock = null; this.oldShift = null;
    if (!o || typeof o !== 'object') { this.version++; return; }
    if (o.d && typeof o.d === 'object') {
      for (const [k, v] of Object.entries(o.d).slice(0, MAX_DEAD)) if (/^\d{1,7}$/.test(k) && Number.isInteger(v) && v >= 0) this.dead[k] = v;
    }
    if (Array.isArray(o.c)) for (const id of o.c.slice(0, 500)) if (Number.isInteger(id) && id >= 0) this.cleansed[id] = 1;
    if (Array.isArray(o.l)) for (const k of o.l.slice(0, 500)) if (typeof k === 'string' && /^[a-z]{1,10}:\d{1,6}$/.test(k)) this.looted[k] = 1;
    if (o.t && typeof o.t === 'object') {
      for (const [u, t] of Object.entries(o.t).slice(0, MAX_TENTS)) if (USER.test(u) && okTent(t)) this.tents[u] = t;
    }
    if (o.k && typeof o.k === 'object') for (const [i, v] of Object.entries(o.k)) if (/^[0-2]$/.test(i) && Number.isInteger(v) && v >= 0 && v < 1e7) this.lords[i] = v;
    if (Number.isFinite(o.w) && o.w >= 0 && o.w < 1e11) this.clock = o.w;
    else this.oldShift = Number.isFinite(o.s) && Math.abs(o.s) <= 1e9 ? o.s : 0;
    this.version++;
  }

  // One change from a guest: { t: 'kill'|'cleanse'|'loot'|'tent'|'lord', ... }.
  // A tent change carries `u`, who it belongs to: the host fills that in
  // from who sent it (see main.js), so nobody can move someone else's.
  apply(c, day) {
    if (!c || typeof c !== 'object') return;
    if (c.t === 'cleanse' && Number.isInteger(c.id)) this.cleanse(c.id);
    else if (c.t === 'loot' && typeof c.key === 'string' && /^[a-z]{1,10}:\d{1,6}$/.test(c.key)) this.loot(c.key);
    else if (c.t === 'kill' && Number.isInteger(c.id)) this.kill(c.id, day);
    else if (c.t === 'lord' && Number.isInteger(c.i)) this.killLord(c.i, day);
    else if (c.t === 'tent') this.tent(c.u, c.at ? [c.at[0], c.at[1], c.at[2]] : null);
  }
}
