// Bringing the people of the world to life, but only round the players.
//
// Everyone in the world exists (people.js), but only those near a player
// are NPCs that walk, talk and fight: when a player comes within ACTIVE
// metres of where someone should be at this hour (see life.js), they
// appear there; when every player is far away again, they go back to
// being a line in a list. At most MAX of them at once (phones), nearest
// first. Making a body is the slow part (painting its clothes), so only
// one is made a frame and the last few dozen are kept for reuse.
//
// Whoever runs the world runs this (round all the players in it); the
// others see the NPCs as puppets (main.js). Other things that live near
// players (monsters, see monsters.js) join the same list through add().
//
// Hurting townsfolk is a crime: the town's guards come for you then, and
// spot you on sight for a day. The dead stay dead (world changes, see
// changes.js) until someone new moves in, RETURN days later.

import { People } from './people.js';
import { NPC } from './npc.js';
import { Character } from './character.js';
import { WEAPONS, UNARMED } from './weapons.js';
import { Life, plan } from './life.js';
import { makeBody } from './monsters.js';

const ACTIVE = 52;          // metres from a player: someone out and about appears
const INDOORS = 16;         // ...or indoors, or asleep (hidden behind walls anyway)
const KEEP = 72;            // metres: gone again past this
const MAX = 22;             // NPCs at once
const KEEP_BODIES = 40;     // characters kept for reuse
const WANTED_HOURS = 24;    // game hours a town's guards remember a crime
export const RETURN_DAYS = 3;

export class Society {
  constructor(world, clock) {
    this.world = world;
    this.clock = clock;           // () => { hour, day, wet }
    this.people = new People(world);
    this.npcs = [];               // active NPCs (townsfolk and anything added)
    this.byId = new Map();        // id -> npc
    this.bodies = new Map();      // person id -> Character (most recent last)
    this.focus = [];              // players: [{ x, z }]
    this.player = null;           // the local player (for crimes)
    this.timer = 0;
    this.want = [];               // people waiting to be made, nearest first
    this.changes = null;          // world changes (dead people, see changes.js)
    this.wanted = new Map();      // place id -> game hour the crime was seen (local player)
    this.onRemove = () => {};
    this.hour = 12; this.day = 0; this.wet = false;
  }

  // Is anyone (a player) within r metres of (x, z)?
  nearPlayer(x, z, r) {
    for (const f of this.focus) if ((f.x - x) ** 2 + (f.z - z) ** 2 < r * r) return true;
    return false;
  }

  distance(x, z) {
    let d = Infinity;
    for (const f of this.focus) d = Math.min(d, (f.x - x) ** 2 + (f.z - z) ** 2);
    return Math.sqrt(d);
  }

  townOf(p) { return this.people.of(this.world.map.places[p.place]).town; }

  // (Rain sends people indoors: the rain where their town is.)
  planFor(p) {
    const place = this.world.map.places[p.place];
    const wet = place && this.wetAt ? this.wetAt(place.x, place.z) : this.wet;
    return plan(p, this.townOf(p), this.hour, wet);
  }

  isDead(id) {
    const d = this.changes?.dead?.[id];
    return d !== undefined && this.day - d < RETURN_DAYS;
  }

  // Something else that lives near players (a monster): kept in the list
  // until it's removed.
  add(npc) {
    this.npcs.push(npc);
    this.byId.set(npc.id, npc);
  }

  remove(npc) {
    const i = this.npcs.indexOf(npc);
    if (i >= 0) this.npcs.splice(i, 1);
    this.byId.delete(npc.id);
    this.onRemove(npc);
  }

  update(dt) {
    const c = this.clock();
    this.hour = c.hour; this.day = c.day; this.wet = c.wet; this.wetAt = c.wetAt;
    this.timer -= dt;
    if (this.timer <= 0) { this.timer = 0.5; this.refresh(); }
    // Make one new body a frame.
    const next = this.want.shift();
    if (next && !this.byId.has(next.id) && this.npcs.length < MAX) this.spawn(next);
    // Guards spot whoever they're after.
    if (this.player?.alive) {
      for (const n of this.npcs) {
        if (!n.person || !n.alive || n.foe || !n.guard) continue;
        const w = this.wanted.get(n.person.place);
        if (w !== undefined && this.clock().hours - w < WANTED_HOURS && n.sees(this.player, this.world.collidersAt(n.x, n.z))) n.engage(this.player);
      }
    }
  }

  // Who should be about, who should go.
  refresh() {
    const map = this.world.map;
    const cand = [];
    for (const place of map.places) {
      if (place.kind !== 'village' && place.kind !== 'city' && place.kind !== 'ruin') continue;
      if (this.distance(place.x, place.z) > place.r + ACTIVE + 20) continue;
      const { folk } = this.people.of(place);
      for (const p of folk) {
        if (this.byId.has(p.id) || this.isDead(p.id)) continue;
        const pl = this.planFor(p);
        const d = this.distance(pl.spot.x, pl.spot.z);
        if (d < (pl.b >= 0 || pl.lie ? INDOORS : ACTIVE)) cand.push([d, p, pl]);
      }
    }
    // Gone: far from everyone (not while fighting someone close).
    for (const n of [...this.npcs]) {
      const d = this.distance(n.x, n.z);
      if (d > KEEP && (!n.foe || d > KEEP + 30)) this.remove(n);
      else if (n.gone) this.remove(n);
    }
    cand.sort((a, b) => a[0] - b[0]);
    this.want = cand.slice(0, Math.max(0, MAX - this.npcs.length)).map(([, p, pl]) => ({ id: p.id, p, pl }));
  }

  body(p) {
    let c = this.bodies.get(p.id);
    if (c) { this.bodies.delete(p.id); this.bodies.set(p.id, c); return c; }
    c = new Character({ ...p.look, band: p.job === 'outlaw' ? [200, 36, 28] : null }, p.size);
    this.bodies.set(p.id, c);
    if (this.bodies.size > KEEP_BODIES) {
      for (const id of this.bodies.keys()) {
        if (!this.byId.has(id)) { this.bodies.delete(id); break; }
      }
    }
    return c;
  }

  // A body for an NPC the host told us about (we're a guest): a person by
  // their id, or something else by its kind (`key`, see monsters.js).
  bodyFor(id, key) {
    if (key) return makeBody(key);
    const p = this.people.person(id);
    return p ? this.body(p) : null;
  }

  spawn({ p, pl }) {
    const weapon = WEAPONS.find((w) => w.id === p.weapon) ?? UNARMED;
    const npc = new NPC({ ...p.look, noBand: true }, pl.spot.x, pl.spot.z, pl.spot.a ?? 0, p.size, p.temper, weapon, this.body(p));
    npc.id = p.id;
    npc.person = p;
    npc.guard = !!(p.job === 'guard' || p.job === 'watchman');
    npc.life = new Life(p, this.townOf(p), this);
    npc.life.place(npc, pl);
    npc.collider.x = npc.x; npc.collider.z = npc.z;
    if (p.stage === 'child') { npc.stats.max.health = 40; npc.stats.health = 40; }
    npc.onAttacked = (hit) => this.attacked(npc, hit);
    npc.onDied = () => this.died(npc);
    this.add(npc);
    return npc;
  }

  // A townsperson was hit. By a player: a crime the town's guards see to.
  attacked(npc, hit) {
    const by = hit.by;
    if (!by || !by.isPlayer || npc.person.job === 'outlaw') return;
    if (by === this.player) this.wanted.set(npc.person.place, this.clock().hours);
    for (const n of this.npcs) {
      if (n === npc || !n.guard || !n.alive || n.foe || n.person.place !== npc.person.place) continue;
      if (Math.hypot(n.x - npc.x, n.z - npc.z) < 30) n.engage(by);
    }
  }

  // Is the local player wanted in this place?
  isWanted(placeId) {
    const w = this.wanted.get(placeId);
    return w !== undefined && this.clock().hours - w < WANTED_HOURS;
  }

  // Someone died: remember it (world change).
  died(npc) {
    if (npc.person && this.changes) this.changes.kill(npc.person.id, this.day);
    this.onDeath?.(npc);
  }

  clear() {
    for (const n of [...this.npcs]) this.remove(n);
    this.want = [];
  }
}
