// The three ancient ruins and their lords: the way the game ends (the
// Supreme Lord, who comes once all three are dead, is for later).
//
// Every world has three ancient ruins, one of each style (worldmap.js
// places them by the seed, ancientbuild.js builds them): the Obsidian
// Stair, the Sun Court and the Root Gate. Each has a carved stone and an
// altar, both lettered in its own old tongue.
//
//   reading    the carved stone is in letters nobody knows. Each ruin's
//              tongue is in one book (BOOK OF THE OBSIDIAN TONGUE...), kept
//              by the priest of one town (picked by the seed) who sells it.
//              Use the book from the BAG and you can read that tongue for
//              good (it's in what you know, knowledge.js; the book is used
//              up). Townsfolk pass on where the ruins are and who has the
//              books (rumours).
//   the recipe what the stone says: HERE SLEEPS <NAME>, <TITLE>, and what to
//              lay on the altar to wake it. Picked by the seed from things
//              that can always be had in that world (pelts from wolves,
//              silk and bone from dungeons, ghoul teeth only if there's
//              marsh, void shards only if there are standing stones, rings
//              only if outlaws camp in a ruin), plus one thing a shop sells.
//   summoning  with it all in your bag, at the altar: SUMMON THE ANCIENT
//              LORD. It's all taken, the lord rises in the middle of the
//              ring, and a wall of light stands up round the ring (ARENA).
//   the wall   anyone inside when it rises, or who walks in while it
//              stands, can't get out again until the fight is over. (You
//              can walk in to help; you can't walk out.)
//   the fight  the lord is a hostile boss, big and strong, and every so
//              often calls up its own kind to help (skeletons, watchers,
//              spiders). Its health shows across the bottom of the screen.
//   won        everyone inside the wall gets the lord's trophy (a sigil
//              item, for later) and coins. The kill is a world change
//              (changes.js `lords`), for everyone in the world, for good:
//              that lord is gone and its altar goes cold.
//   lost       nobody alive left inside (everyone died, so woke from the
//              dream far away, see main.js): after a few seconds the lord
//              sinks back into the stone and the wall falls. The offering is
//              gone (unless your dream gives it back: you wake as you were
//              at sunrise).
//
// Whoever runs the world runs the fight (the lord is one of its NPCs, so
// guests see it as a puppet and their hits are sent to the host, main.js);
// the fight's state goes to guests with the world (`af`). Only one fight at
// a time in a world. A fight isn't saved: if the host leaves, it's lost.

import { Mesh } from './mesh.js';
import { hash } from './texture.js';
import { wallTexture, GLOWS } from './ancienttex.js';
import { addGlyph, text, rgb } from './font.js';
import { makeRng } from './names.js';
import { itemName, TONGUES } from './items.js';
import { makeMonster, KINDS } from './monsters.js';
import { ARENA } from './ancientbuild.js';
import { direction } from './knowledge.js';
import { groundY } from './terrain.js';
import { multiply, translation, rotationY, scaling } from './math.js';

export { ARENA };

export const STYLES = [
  { lord: 'hollowking', minion: 'skeleton', he: 'HE' },
  { lord: 'ashprophet', minion: 'watcher', he: 'SHE' },
  { lord: 'webmother', minion: 'spider', he: 'SHE' },
];
const REWARD = 150;              // coins to each player inside the wall
const EMPTY_FOR = 6;             // seconds with nobody inside before a fight is lost
const MINION_EVERY = 22;         // seconds between calls for help
const MAX_MINIONS = 3;

// How a recipe names n of a thing.
const PLURAL = {
  pelt: 'WOLF PELTS', silk: 'SPIDER SILK', bone: 'BONE CHARMS', ghoul: 'GHOUL TEETH', shard: 'VOID SHARDS',
  ring: 'STOLEN RINGS', holywater: 'FLASKS OF HOLY WATER', tonic: 'MANA TONICS', draught: 'HEALING DRAUGHTS', torch: 'TORCHES',
};
const many = (id, n) => (n === 1 ? `1 ${itemName(id)}` : `${n} ${PLURAL[id] ?? itemName(id)}`);

// --- The letters ------------------------------------------------------------
//
// Each tongue has its own little alphabet (a letter for each of A-Z, drawn
// in the font's private corner): the stone's text is the English, letter for
// letter, so a patient player could even work it out.

const GLYPH0 = 0xe000;
const glyphOf = (style, ch) => String.fromCharCode(GLYPH0 + style * 32 + (ch.charCodeAt(0) - 65));
(function makeLetters() {
  for (let st = 0; st < 3; st++) {
    for (let l = 0; l < 26; l++) {
      const rows = Array.from({ length: 7 }, () => ['.', '.', '.', '.', '.']);
      const on = (x, y) => { if (x >= 0 && x < 5 && y >= 0 && y < 7) rows[y][x] = 'X'; };
      const r = (k) => hash(l, k, 900 + st * 31);
      if (st === 0) {
        // Sharp: a stem and slashes.
        const sx = r(1) < 0.5 ? 1 : 3;
        for (let y = 0; y < 7; y++) on(sx, y);
        if (r(2) < 0.6) for (let i = 0; i < 4; i++) on(sx + 1 + i, r(3) < 0.5 ? i : 6 - i);
        if (r(4) < 0.5) for (let i = 0; i < 3; i++) on(sx - 1 - i, 2 + i);
        if (r(5) < 0.4) for (let x = 0; x < 5; x++) on(x, 0);
      } else if (st === 1) {
        // Round: rings and dots.
        const ring = [[1, 1], [2, 0], [3, 1], [4, 2], [4, 3], [3, 4], [2, 5], [1, 4], [0, 3], [0, 2]];
        const skip = Math.floor(r(1) * 10), gap = r(2) < 0.5 ? 2 : 0;
        ring.forEach(([x, y], i) => { if ((i - skip + 10) % 10 >= gap) on(x, y + (r(3) < 0.5 ? 0 : 1)); });
        if (r(4) < 0.6) on(2, 3);
        if (r(5) < 0.5) on(2, 6);
      } else {
        // Tangled: wandering strokes.
        let x = Math.floor(r(1) * 5), y = 0;
        for (let i = 0; i < 9; i++) {
          on(x, y);
          const k = r(10 + i);
          if (k < 0.45) y++; else if (k < 0.72) x++; else x--;
          x = Math.max(0, Math.min(4, x));
        }
        if (r(6) < 0.6) { on(0, 6); on(1, 5); on(4, 6); on(3, 5); }
      }
      addGlyph(glyphOf(st, String.fromCharCode(65 + l)), rows.map((row) => row.join('')));
    }
  }
})();

// English into a tongue's letters (spaces kept; a digit is written as the
// letter that many along from A, punctuation dropped).
export function inLetters(style, s) {
  return [...s].map((ch) => (ch >= 'A' && ch <= 'Z' ? glyphOf(style, ch) : ch >= '0' && ch <= '9' ? glyphOf(style, String.fromCharCode(65 + +ch)) : ch === ' ' ? ' ' : '')).join('');
}

// --- A lord's name ----------------------------------------------------------

const SYL = ['MOR', 'VA', 'THUL', 'KEL', 'ZA', 'RHO', 'AN', 'GOTH', 'SER', 'IX', 'UL', 'NAR', 'DRE', 'OSS', 'VEL', 'KHA', 'RIM', 'ETH'];
function lordName(rng) {
  const n = 2 + (rng() < 0.4 ? 1 : 0);
  let s = '';
  for (let i = 0; i < n; i++) s += SYL[Math.floor(rng() * SYL.length)];
  return s;
}

// --- The energy wall ----------------------------------------------------------

const WALL_H = 7;
let wallMeshes = null;
function wallMesh(style) {
  if (!wallMeshes) wallMeshes = [0, 1, 2].map((st) => {
    const m = new Mesh(wallTexture(st)), N = 48;
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
      const p = (a, y) => [Math.cos(a) * ARENA, y, Math.sin(a) * ARENA];
      for (let r = 0; r < 2; r++) {
        const y0 = r * WALL_H / 2 - 0.3, y1 = (r + 1) * WALL_H / 2 - 0.3;
        const v0 = r / 2, v1 = (r + 1) / 2;
        const A = m.addVertex(...p(a0, y0), i / 4, v0), B = m.addVertex(...p(a1, y0), (i + 1) / 4, v0);
        const C = m.addVertex(...p(a1, y1), (i + 1) / 4, v1), D = m.addVertex(...p(a0, y1), i / 4, v1);
        m.addQuad(A, B, C, D);
      }
    }
    m.computeBounds(); m.additive = true;
    return m;
  });
  return wallMeshes[style];
}

// ------------------------------------------------------------------------------

export class Ancients {
  // `ctx`: hooks into the game (main.js): player, bag, tell, isGuest,
  // players (everyone the fight counts: the player and the other players'
  // bodies), changed, sendSummon, openPanel, dropArrows, inPocket, and
  // getters world, changes, knowledge, society, monsters.
  constructor(world, people, ctx) {
    this.world = world;
    this.ctx = ctx;
    const map = world.map;
    this.sites = [null, null, null];
    for (const p of map.ancients ?? []) this.sites[p.style] = p;
    // What there is in this world to make an offering of.
    const cells = (b) => { let n = 0; for (const v of map.b) if (v === b) n++; return n; };
    const dungeons = map.places.some((p) => p.kind === 'dungeon');
    const creature = [['pelt', 6, 12]];
    if (dungeons || cells(1) > 300) creature.push(['silk', 3, 6]);
    if (dungeons || map.places.some((p) => p.kind === 'ruin')) creature.push(['bone', 4, 8]);
    if (cells(3) > 300) creature.push(['ghoul', 3, 6]);
    if (map.places.some((p) => p.kind === 'stones')) creature.push(['shard', 1, 3]);
    if (map.places.some((p) => p.kind === 'ruin' && people.of(p).folk.length)) creature.push(['ring', 2, 4]);
    const shop = [['holywater', 1, 3], ['tonic', 2, 4], ['draught', 2, 3], ['torch', 3, 6]];
    // Towns whose priest could keep a book.
    const towns = map.places.filter((p) => (p.kind === 'village' || p.kind === 'city') && people.of(p).folk.some((q) => q.job === 'priest'));
    const takenTowns = new Set();
    this.lords = [0, 1, 2].map((st) => {
      const rng = makeRng((map.seed ^ (0x5eed01 + st * 7919)) >>> 0);
      const name = lordName(rng);
      const pool = creature.slice(), recipe = [];
      for (let k = 0; k < 2 && pool.length; k++) {
        const [id, lo, hi] = pool.splice(Math.floor(rng() * pool.length), 1)[0];
        recipe.push([id, lo + Math.floor(rng() * (hi - lo + 1))]);
      }
      const [sid, lo, hi] = shop[Math.floor(rng() * shop.length)];
      recipe.push([sid, lo + Math.floor(rng() * (hi - lo + 1))]);
      let town = null;
      for (let t = 0; t < 20 && towns.length; t++) {
        const c = towns[Math.floor(rng() * towns.length)];
        if (!takenTowns.has(c.id) || t > 15) { town = c; break; }
      }
      if (town) takenTowns.add(town.id);
      const kind = STYLES[st].lord;
      return { style: st, name, title: KINDS[kind].name, full: `${name}, ${KINDS[kind].name}`, recipe, town };
    });
    this.fight = null;          // the host's fight: { i, id, lord, minions, empty, next, done, doneT }
    this.remote = null;         // a guest's view of it: { i, id, done, hl }
    this.trapped = null;        // the fight id we're walled in with
    this.rewarded = null;
    this.time = 0;
  }

  // --- What the stone says -------------------------------------------------------

  english(i) {
    const L = this.lords[i], list = L.recipe.map(([id, n]) => many(id, n));
    const offer = list.length > 1 ? `${list.slice(0, -1).join(', ')} AND ${list[list.length - 1]}` : list[0];
    return `HERE SLEEPS ${L.full}. LAY ON THIS ALTAR ${offer}, AND CALL, AND ${STYLES[i].he} WILL WAKE. THEN RUN, OR DIE.`;
  }

  read(i) {
    const site = this.sites[i], k = this.ctx.knowledge;
    if (k.knowsTongue(i)) {
      this.ctx.openPanel(`${site.name}: THE ${TONGUES[i]} TONGUE`, this.english(i), []);
    } else {
      this.ctx.openPanel(site.name, inLetters(i, this.english(i)), [
        { label: 'YOU CANNOT READ THESE LETTERS', dim: true, act: () => {} },
      ]);
    }
  }

  // The books a priest keeps (talk.js TRADE): not if you know it or carry it.
  booksAt(person) {
    if (person.job !== 'priest') return [];
    const out = [];
    for (const L of this.lords) {
      const id = `tome:${L.style}`;
      if (L.town?.id === person.place && !this.ctx.knowledge.knowsTongue(L.style) && !this.ctx.bag.count(id)) out.push(id);
    }
    return out;
  }

  // Rumours (secrets.js shape): where the ruins are, who has the books, and
  // which lords are dead.
  rumours() {
    const out = [], changes = () => this.ctx.changes;
    const dir = (here, p) => (Math.hypot(here.x - p.x, here.z - p.z) < 60 ? 'RIGHT HERE' : `${direction(here.x, here.z, p.x, p.z)} OF HERE`);
    for (const L of this.lords) {
      const site = this.sites[L.style];
      if (!site) continue;
      const tongue = TONGUES[L.style];
      const about = (here) => (changes()?.isLordDead(L.style)
        ? `SOMEONE KILLED ${L.title} AT ${site.name}, ${dir(here, site)}. THE ALTAR THERE HAS GONE COLD.`
        : `THERE IS A PLACE CALLED ${site.name}, ${dir(here, site)}. OLDER THAN ANY KINGDOM. THE WRITING ON IT IS IN NO TONGUE ANYONE SPEAKS.`);
      // Told near it, and (less often) anywhere.
      out.push({ place: site.id, x: site.x, z: site.z, text: about });
      out.push({ place: site.id, text: about });
      if (L.town) {
        const t = L.town;
        const book = (here) => `THE PRIEST AT ${t.name}, ${dir(here, t)}, KEEPS A BOOK OF THE ${tongue} TONGUE. THEY SAY IT IS THE KEY TO THE WRITING AT ${site.name}.`;
        out.push({ place: t.id, x: t.x, z: t.z, text: book });
        out.push({ place: t.id, text: book });
      }
    }
    return out;
  }

  // --- The fight --------------------------------------------------------------------

  // The fight as everyone sees it: { i, id, done (0 on, 1 won, 2 lost), hl }.
  state() {
    if (this.ctx.isGuest()) return this.remote;
    const f = this.fight;
    return f ? { i: f.i, id: f.id, done: f.done, hl: f.lord.stats.health / f.lord.stats.max.health } : null;
  }
  // For the world message to guests.
  info() { const s = this.state(); return s ? [s.i, s.id, s.done, Math.round(s.hl * 1000) / 1000] : null; }
  setInfo(a) {
    this.remote = Array.isArray(a) && [0, 1, 2].includes(a[0]) && Number.isInteger(a[1]) && [0, 1, 2].includes(a[2])
      ? { i: a[0], id: a[1], done: a[2], hl: Math.max(0, Math.min(1, +a[3] || 0)) } : null;
  }

  inFight() { const s = this.state(); return !!s && !s.done && this.trapped === s.id; }

  // Whoever runs the world: wake lord `i` (a player laid the offering).
  start(i) {
    const site = this.sites[i], ctx = this.ctx;
    if (!site || this.fight || ctx.changes.isLordDead(i)) return false;
    const at = this.world.layout(site).ancient;
    const id = 1 + Math.floor(Math.random() * 1e6);
    const lord = makeMonster(STYLES[i].lord, at.rise.x, at.rise.z, (site.seed + id) >>> 0, { roam: 3 });
    lord.name = this.lords[i].full;
    lord.heading = at.faces;
    lord.collider.x = lord.x; lord.collider.z = lord.z;
    lord.collider.r = 0.3 * KINDS[STYLES[i].lord].scale;
    lord.onDied = () => { ctx.society.died(lord); this.won(); };
    ctx.society.add(lord);
    this.fight = { i, id, lord, minions: [], empty: 0, next: MINION_EVERY * 0.6, done: 0, doneT: 0 };
    return true;
  }

  won() {
    const f = this.fight;
    if (!f || f.done) return;
    f.done = 1; f.doneT = 0;
    this.ctx.changed({ t: 'lord', i: f.i });
    for (const m of f.minions) if (m.alive) { m.stats.health = 0; m.die(); }
  }

  lost() {
    const f = this.fight;
    f.done = 2; f.doneT = 0;
    for (const n of [f.lord, ...f.minions]) { this.ctx.society.remove(n); this.ctx.dropArrows(n); }
  }

  // Run the fight (whoever runs the world).
  hostUpdate(dt) {
    const f = this.fight, ctx = this.ctx;
    if (!f) return;
    if (f.done) {
      f.doneT += dt;
      if (f.doneT > 6) this.fight = null;
      return;
    }
    const site = this.sites[f.i];
    const inside = ctx.players().filter((b) => b.alive && !b.hidden && Math.hypot(b.x - site.x, b.z - site.z) < ARENA);
    if (!inside.length) {
      f.empty += dt;
      if (f.empty > EMPTY_FOR) this.lost();
      return;
    }
    f.empty = 0;
    // The lord and its helpers stay in the ring, and go for whoever's in it.
    f.minions = f.minions.filter((m) => m.alive || !m.gone);
    for (const n of [f.lord, ...f.minions]) {
      if (!n.alive) continue;
      const dx = n.x - site.x, dz = n.z - site.z, d = Math.hypot(dx, dz);
      if (d > ARENA - 1.4) { n.x = site.x + dx / d * (ARENA - 1.4); n.z = site.z + dz / d * (ARENA - 1.4); }
      const foeIn = n.foe && n.foe.alive && Math.hypot(n.foe.x - site.x, n.foe.z - site.z) < ARENA;
      if (!foeIn) {
        let best = null, bd = Infinity;
        for (const b of inside) { const e = Math.hypot(b.x - n.x, b.z - n.z); if (e < bd) { bd = e; best = b; } }
        if (best) n.engage(best);
      }
    }
    // Now and then it calls up its own.
    f.next -= dt;
    if (f.next <= 0) {
      f.next = MINION_EVERY;
      const alive = f.minions.filter((m) => m.alive).length;
      for (let k = 0; k < Math.min(2, MAX_MINIONS - alive); k++) {
        const a = Math.random() * Math.PI * 2, r = 4 + Math.random() * 6;
        const m = ctx.monsters.spawn(STYLES[f.i].minion, site.x + Math.cos(a) * r, site.z + Math.sin(a) * r, 0, Math.floor(Math.random() * 1e9), 3);
        f.minions.push(m);
      }
    }
  }

  // Every frame, in every browser: the wall holds you in, and the end.
  update(dt) {
    const ctx = this.ctx, player = ctx.player;
    this.time += dt;
    if (!ctx.isGuest()) this.hostUpdate(dt);
    const s = this.state();
    if (!player.alive || ctx.inPocket()) this.trapped = null;
    if (!s) { this.trapped = null; return; }
    const site = this.sites[s.i], L = this.lords[s.i];
    if (!site) return;
    const dx = player.x - site.x, dz = player.z - site.z, d = Math.hypot(dx, dz);
    if (!s.done) {
      if (this.trapped !== s.id && player.alive && !ctx.inPocket() && d < ARENA - 0.8) {
        this.trapped = s.id;
        ctx.tell(`A WALL OF LIGHT RISES ROUND ${site.name}. THE ONLY WAY OUT IS THROUGH ${L.title}.`, 6);
      }
      if (this.trapped === s.id && d > ARENA - 0.7) {
        player.x = site.x + dx / d * (ARENA - 0.7);
        player.z = site.z + dz / d * (ARENA - 0.7);
      }
    } else if (this.trapped === s.id) {
      this.trapped = null;
      if (s.done === 1 && this.rewarded !== s.id) {
        this.rewarded = s.id;
        const bag = ctx.bag, sigil = `sigil:${s.i}`;
        if (!bag.count(sigil)) bag.add(sigil);
        bag.coins += REWARD;
        const dead = ctx.changes.lordsDead + (ctx.changes.isLordDead(s.i) ? 0 : 1);
        ctx.tell(`${L.title} IS DEAD. YOU TAKE THE ${itemName(sigil)} AND ${REWARD} COINS. ${dead} OF 3 ANCIENT LORDS SLAIN.`, 8);
        if (dead >= 3) setTimeout(() => ctx.tell('FAR AWAY, THE GROUND TREMBLES. SOMETHING HAS NOTICED THE THREE ARE DEAD...', 8), 8500);
        ctx.saveSoon?.();
      } else if (s.done === 2) {
        ctx.tell(`${L.title} SINKS BACK INTO THE STONE. THE WALL OF LIGHT FALLS.`, 6);
      }
    }
  }

  // Lay the offering (from the altar).
  summon(i) {
    const ctx = this.ctx, bag = ctx.bag, L = this.lords[i];
    const s = this.state();
    if (s && !s.done) return ctx.tell('NOT NOW: AN ANCIENT LORD IS ALREADY AWAKE IN THIS WORLD.');
    if (ctx.changes.isLordDead(i)) return ctx.tell(`${L.title} IS DEAD. THE ALTAR IS COLD.`);
    const missing = L.recipe.filter(([id, n]) => bag.count(id) < n);
    if (missing.length) {
      if (!ctx.knowledge.knowsTongue(i)) return ctx.tell('NOTHING HAPPENS. THE WRITING ON THE STONE MUST SAY WHAT THE ALTAR WANTS.', 5);
      return ctx.tell(`NOTHING HAPPENS. STILL WANTED: ${missing.map(([id, n]) => `${many(id, n - bag.count(id))}`).join(', ')}.`, 6);
    }
    for (const [id, n] of L.recipe) bag.take(id, n);
    if (ctx.isGuest()) ctx.sendSummon(i); else this.start(i);
    ctx.tell(`YOU LAY THE OFFERING ON THE ALTAR AND CALL. THE GROUND SHAKES. ${L.full} WAKES.`, 6);
    ctx.saveSoon?.();
  }

  // Things to use: the carved stone, the altar.
  uses() {
    const ctx = this.ctx, player = ctx.player;
    if (ctx.inPocket()) return [];
    const out = [], s = this.state();
    for (const site of this.sites) {
      if (!site || Math.abs(site.x - player.x) > 30 || Math.abs(site.z - player.z) > 30) continue;
      const at = this.world.layout(site).ancient, i = site.style;
      out.push({ label: 'READ THE INSCRIPTION', x: at.stele.x, z: at.stele.z, reach: 2.6, cone: 1.2, act: () => this.read(i) });
      if (s && !s.done && s.i === i) continue;
      if (ctx.changes.isLordDead(i)) out.push({ label: 'THE COLD ALTAR', x: at.altar.x, z: at.altar.z, reach: 2.6, cone: 1.2, act: () => ctx.tell(`${this.lords[i].title} IS DEAD. THE ALTAR IS COLD.`) });
      else out.push({ label: 'SUMMON THE ANCIENT LORD', x: at.altar.x, z: at.altar.z, reach: 2.6, cone: 1.2, act: () => this.summon(i) });
    }
    return out;
  }

  lights(list) {
    const { player } = this.ctx;
    if (this.ctx.inPocket()) return;
    const s = this.state();
    for (const site of this.sites) {
      if (!site || Math.hypot(site.x - player.x, site.z - player.z) > 60) continue;
      const g = GLOWS[site.style].map((c) => c / 255), at = this.world.layout(site).ancient;
      const on = s && !s.done && s.i === site.style;
      if (!this.ctx.changes.isLordDead(site.style)) list.push({ pos: [at.altar.x, groundY(at.altar.x, at.altar.z) + 1.6, at.altar.z], color: g.map((c) => c * (on ? 1.4 : 0.8)), radius: on ? 9 : 4.5 + Math.sin(this.time * 2) * 0.4 });
      if (on) list.push({ pos: [site.x, groundY(site.x, site.z) + 3, site.z], color: g.map((c) => c * 0.9), radius: 22 + Math.sin(this.time * 5) * 1.5 });
    }
  }

  draw(renderer) {
    if (this.ctx.inPocket()) return;
    const s = this.state();
    if (!s) return;
    const site = this.sites[s.i];
    const { player } = this.ctx;
    if (!site || Math.hypot(site.x - player.x, site.z - player.z) > ARENA + 70) return;
    // Falling away once it's over.
    if (!s.done) this.endAt = null; else this.endAt ??= this.time;
    const f = s.done ? Math.max(0, 1 - (this.time - this.endAt) / 1.5) : 1;
    if (f <= 0) return;
    const k = (1 + Math.sin(this.time * 3) * 0.03) * f;
    renderer.drawMesh(wallMesh(s.i), multiply(translation(site.x, site.h, site.z), multiply(rotationY(this.time * 0.25), scaling(1, k, 1))));
  }

  // The lord's name and health across the bottom of the screen (while
  // you're in the fight, or close by).
  hud(renderer) {
    const s = this.state(), { player } = this.ctx;
    if (!s || s.done) return;
    const site = this.sites[s.i];
    if (!site || Math.hypot(site.x - player.x, site.z - player.z) > ARENA + 25) return;
    const W = renderer.width, c = renderer.color, w = 180, x0 = (W - w) >> 1, y0 = 204;
    text(renderer, this.lords[s.i].full, W / 2, 194, 1, rgb(...GLOWS[s.i]), { align: 'center' });
    for (let y = y0 - 1; y < y0 + 5; y++) for (let x = x0 - 1; x < x0 + w + 1; x++) {
      const edge = y === y0 - 1 || y === y0 + 4 || x === x0 - 1 || x === x0 + w;
      c[y * W + x] = edge ? rgb(20, 14, 18) : (x - x0) < s.hl * w ? rgb(190, 36, 30) : rgb(60, 18, 18);
    }
  }
}
