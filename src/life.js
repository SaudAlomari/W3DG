// A day in the life: where each townsperson should be at each hour, and
// how they walk there through their town.
//
//   asleep      in bed (lying down) through the night
//   morning     up and about at home
//   working     at their work (the forge, the bar, a field, a gate...),
//               pottering about there
//   evening     drinkers to the tavern, the pious to chapel, the rest home
//   children play round the well by day; the old sit out by their door
//   rain sends the idle and the children indoors
// Night watch guards keep the other hours. Outlaws loaf round their camp
// and sleep there.
//
// The way between two places in a town keeps to the streets: out of the
// door, onto the nearest street, along it to the square, along the other
// street, in at the other door. Near a player everyone bumps into walls
// like anyone else; far from all players (out of sight in the fog) they
// glide along the way without, which is cheap and never gets stuck.

import { isFree } from './collide.js';
import { JOBS } from './people.js';

const WALK = 1.25;          // metres per second
const ARRIVE = 0.45;        // metres: close enough to a waypoint
const NEAR = 26;            // metres: within this of a player, collide with things

// --- Where they should be -------------------------------------------------------

// Plan for `p` (a person, see people.js) in `town` at `hour` (0..24):
// { key, b (building they're in, or -1), spot {x, z, a}, lie, roam }.
export function plan(p, town, hour, wet) {
  const B = town?.buildings ?? [];
  const o = (p.seed % 60) / 60 - 0.5;            // their own hour, give or take
  const h = (hour - o + 24) % 24;
  const job = JOBS[p.job] ?? JOBS.labourer;
  const bed = p.bed ? { key: 'bed', b: p.home, spot: p.bed, lie: true } : null;
  const home = () => {
    const b = B[p.home];
    const seats = b?.spots?.seat;
    const spot = seats?.length ? seats[p.seed % seats.length] : b?.inside;
    return spot ? { key: 'home', b: p.home, spot: { a: 0, ...spot }, roam: 0 } : (bed ?? outside(p, town));
  };
  const work = () => {
    if (!p.work) return null;
    const spot = typeof p.work.spot === 'object' ? p.work.spot : B[p.work.b]?.spots?.work?.[p.work.spot];
    if (!spot) return null;
    const b = p.work.b >= 0 && B[p.work.b]?.door && B[p.work.b].kind !== 'smithy' ? p.work.b : -1;
    return { key: `work${p.work.b}`, b, spot, roam: job.roams || p.job === 'farmer' ? 3 : p.job === 'outlaw' ? 6 : 1.2 };
  };

  if (p.job === 'outlaw') {
    const camp = work();
    if (h < 6 || h > 23) return { ...camp, key: 'camp-sleep', lie: true, roam: 0 };
    return camp;
  }
  if (p.night) {
    // Night watch: on guard 21-7, asleep 9-17.
    if (h >= 21 || h < 7) return work() ?? home();
    if (h >= 9 && h < 17) return bed ?? home();
    return home();
  }
  const sleep = p.stage === 'child' ? 20.5 : p.stage === 'elder' ? 21 : job.late ? 23.5 : 22;
  if (h >= sleep || h < 6) return bed ?? home();
  if (h < 8) return home();
  const until = job.late ? 23 : p.job === 'priest' ? 19 : 18;
  if (h < until) {
    if (p.stage === 'child') return wet ? home() : { key: 'play', b: -1, spot: { ...(town.well ?? outside(p, town).spot), a: 0 }, roam: 7 };
    if (p.stage === 'elder') {
      const b = B[p.home];
      if (wet || !b?.door) return home();
      return { key: 'porch', b: -1, spot: { x: b.door.x, z: b.door.z, a: b.angle }, roam: 0.6 };
    }
    const w = work();
    if (w && !(wet && w.b < 0 && (p.job === 'farmer' || p.job === 'labourer'))) return w;
    if (job.roams && !wet) return { key: 'roam', b: -1, spot: { ...(town.well ?? outside(p, town).spot), a: 0 }, roam: town.plaza * 2.2 };
    return home();
  }
  // Evening.
  if (p.stage === 'adult') {
    const drinker = p.traits.includes('DRUNKARD') || p.seed % 5 < 2;
    const pious = p.traits.includes('PIOUS');
    const go = (kind) => {
      const i = B.findIndex((b) => b.kind === kind);
      const seats = B[i]?.spots?.seat;
      if (i < 0 || !seats?.length) return null;
      return { key: kind, b: i, spot: seats[p.seed % seats.length], roam: 0 };
    };
    if (pious && h < 20) return go('chapel') ?? home();
    if (drinker) return go('tavern') ?? home();
  }
  return home();
}

// Somewhere to stand outside when there's nowhere else.
function outside(p, town) {
  return { key: 'out', b: -1, spot: { x: town?.x ?? 0, z: town?.z ?? 0, a: 0 }, roam: 4 };
}

// --- The way there --------------------------------------------------------------

// The nearest point on a town's streets to (x, z): { x, z, i (street), t }.
function onStreet(town, x, z) {
  let best = null;
  town.streets.forEach((a, i) => {
    const ux = Math.cos(a), uz = Math.sin(a);
    const t = Math.max(0, (x - town.x) * ux + (z - town.z) * uz);
    const px = town.x + ux * t, pz = town.z + uz * t, d = (px - x) ** 2 + (pz - z) ** 2;
    if (!best || d < best.d) best = { x: px, z: pz, i, t, d };
  });
  return best;
}

// Waypoints from where `npc` is (in building `from`, or -1) to the plan.
export function route(town, npc, from, target) {
  const B = town?.buildings ?? [];
  const pts = [];
  if (!town) { pts.push(target.spot); return pts; }
  const a = B[from], b = B[target.b];
  if (from !== target.b) {
    let start = { x: npc.x, z: npc.z };
    if (from >= 0 && a?.door) { pts.push({ ...a.inside, inside: -1 }); pts.push({ ...a.door }); start = a.door; }
    const end = target.b >= 0 && b?.door ? b.door : target.spot;
    const s0 = onStreet(town, start.x, start.z), s1 = onStreet(town, end.x, end.z);
    if (s0 && s1) {
      pts.push({ x: s0.x, z: s0.z });
      if (s0.i !== s1.i) {
        const r = town.plaza * 0.55;
        const ua = town.streets[s0.i], ub = town.streets[s1.i];
        pts.push({ x: town.x + Math.cos(ua) * Math.min(r, s0.t), z: town.z + Math.sin(ua) * Math.min(r, s0.t) });
        pts.push({ x: town.x + Math.cos(ub) * Math.min(r, s1.t), z: town.z + Math.sin(ub) * Math.min(r, s1.t) });
      }
      pts.push({ x: s1.x, z: s1.z });
    }
    if (target.b >= 0 && b?.door) { pts.push({ ...b.door }); pts.push({ ...b.inside, inside: target.b }); }
  }
  pts.push({ ...target.spot, last: true });
  return pts;
}

// --- Living it ------------------------------------------------------------------

// The part of an NPC that goes about its day (npc.life): npc.js asks it
// which way to go when the NPC isn't fighting, fleeing or talking.
export class Life {
  constructor(person, town, society) {
    this.person = person;
    this.town = town;
    this.society = society;
    this.where = -1;         // the building they're in (-1: outdoors)
    this.plan = null;
    this.path = [];
    this.stuck = 0;
    this.best = Infinity;
    this.wait = 0;           // seconds standing before pottering on
    this.busy = false;       // on the way somewhere (doesn't stop to stare)
  }

  // Put them straight where their plan says (when they come into being).
  place(npc, pl) {
    this.plan = pl;
    this.where = pl.b;
    this.path = [];
    npc.x = pl.spot.x; npc.z = pl.spot.z;
    npc.heading = pl.spot.a ?? 0;
    npc.lying = pl.lie ? 1 : 0;
    npc.liftY = pl.key === 'bed' ? 0.55 : 0.05;
  }

  wake(npc) { this.path = []; this.plan = null; npc.lying = 0; }

  // Each frame (from npc.update): { desired, speed }.
  steer(dt, npc, colliders) {
    const pl = this.society.planFor(this.person);
    if (!this.plan || pl.key !== this.plan.key) {
      this.plan = pl;
      this.path = route(this.town, npc, this.where, pl);
      this.stuck = 0; this.best = Infinity;
      if (npc.lying) npc.lying = 0;
    }
    const near = this.society.nearPlayer(npc.x, npc.z, NEAR);
    npc.ghost = !near;
    if (!this.path.length) {
      this.busy = false;
      // There: lie down, or stand about, now and then wandering a little.
      if (this.plan.lie) {
        npc.lying = Math.min(1, (npc.lying ?? 0) + dt * 1.5);
        npc.liftY = this.plan.key === 'bed' ? 0.55 : 0.05;
        return { desired: this.plan.spot.a ?? npc.heading, speed: 0 };
      }
      this.wait -= dt;
      if (this.wait <= 0 && this.plan.roam > 0) {
        this.wait = 4 + npc.rand() * 8;
        const s = this.plan.spot;
        for (let k = 0; k < 6; k++) {
          const a = npc.rand() * Math.PI * 2, r = npc.rand() * this.plan.roam;
          const x = s.x + Math.cos(a) * r, z = s.z + Math.sin(a) * r;
          if (!near || isFree(x, z, 0.5, colliders)) { this.path = [{ x, z, idle: true }]; break; }
        }
      }
      return { desired: this.plan.roam ? npc.heading : this.plan.spot.a ?? npc.heading, speed: 0 };
    }
    const wp = this.path[0];
    const dx = wp.x - npc.x, dz = wp.z - npc.z, d = Math.hypot(dx, dz);
    if (d < ARRIVE) {
      if (wp.inside !== undefined) this.where = wp.inside;
      this.path.shift();
      this.stuck = 0; this.best = Infinity;
      if (!this.path.length && !wp.idle) {
        npc.x = wp.x; npc.z = wp.z;
        this.wait = 3 + npc.rand() * 6;
      }
      return { desired: npc.heading, speed: 0 };
    }
    this.busy = !wp.idle;
    // Not getting any closer: skip ahead (out of sight) or step past it.
    this.stuck += dt;
    if (d < this.best - 0.3) { this.best = d; this.stuck = 0; }
    if (this.stuck > 3) {
      this.stuck = 0; this.best = Infinity;
      if (!this.society.nearPlayer(npc.x, npc.z, 9)) { npc.x = wp.x; npc.z = wp.z; }
      if (wp.inside !== undefined) this.where = wp.inside;
      this.path.shift();
    }
    const desired = Math.atan2(dx, dz);
    const off = Math.atan2(Math.sin(desired - npc.heading), Math.cos(desired - npc.heading));
    return { desired, speed: WALK * Math.max(0, Math.cos(off)) * (npc.character.scale < 0.8 ? 1.15 : 1) };
  }
}
