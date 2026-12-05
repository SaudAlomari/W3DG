// Worlds, stored in the same R2 bucket as the accounts (ACCOUNTS).
//
// A world belongs to the account that made it (its owner; at most
// MAX_OWNED each). The owner invites other users into it by username. Every
// member, the owner included, has their own character in each world they
// play, and that character (and where they are) is kept inside the world:
// it belongs to the world on the owner's account, and is only reachable by
// that member, from that world.
//
// HTTP API (JSON; Authorization: Bearer <token>; errors are { error }):
//   GET  /worlds                    -> { worlds: [summary], maxOwned }
//   POST /worlds        { name }    -> { world: summary }   (make one; you own it)
//   GET  /worlds/<id>               -> { world: detail }     (members only)
//   POST /worlds/<id>/character { name, look }  your character in it (once)
//   POST /worlds/<id>/save { state, playTime }  your character's progress
//                         (the token may come in the body instead: the page
//                         saves this way as it closes, with sendBeacon)
//   POST /worlds/<id>/invite { username }  owner only
//   POST /worlds/<id>/remove { username }  owner only: takes them and their
//                                          character out of the world
//   POST /worlds/<id>/leave                a member leaves (character gone)
//   POST /worlds/<id>/delete               owner only: the world and every
//                                          character in it
//   GET  /worlds/<id>/changes       -> { changes }  what players changed in it
//   POST /worlds/<id>/changes { changes }  any member (whoever runs it saves)
// The server checks every one of these: only members can read a world or
// save into it, each member only writes their own character, and only the
// owner invites, removes or deletes.
//
// What's stored:
//   worlds/<id>            { id, name, owner, created, played, seed, members: { username: { since, by } } }
//                          (seed: the land's random seed, see src/terrain.js; worlds made
//                          before seeds have none and the game makes one from the id)
//   chars/<id>/<username>  { name, look, created, played, playTime, state }
//   uworlds/<username>     { ids: [...] }   the worlds a user owns or is a member of
//   wchanges/<id>          { d: { personId: day }, c: [placeId], l: ["dungeon:4"],
//                            t: { username: [x, z, angle] } (tents), w: the world's clock (seconds),
//                            k: { style: day } the ancient lords killed,
//                            s: clock shift over real time (old saves only) }
//                          what players changed in the world: the land itself comes
//                          from the seed, so this is all that needs keeping (see
//                          src/changes.js)
//
// A member who hasn't made a character in a world yet shows as INVITED.

import { USERNAME, getJSON, putJSON, reply, cors, sessionUser, tokenUser, statusOf } from './accounts.js';

export const MAX_OWNED = 2;
const MAX_MEMBERS = 8;            // besides the owner
const WORLD_NAME_MAX = 16;
const CHAR_NAME_MAX = 12;
const MAX_BODY = 24576;          // a save carries the explored map (about 3 KB); changes up to ~12 KB
const NAME = /^[A-Z0-9][A-Z0-9 '\-]*$/;   // what the game's font can draw
const ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const WORLD_ID = /^[a-z0-9]{6}$/;
const VIEWS = ['first', 'shoulder', 'free'];

const worldKey = (id) => `worlds/${id}`;
const charKey = (id, u) => `chars/${id}/${u}`;
const indexKey = (u) => `uworlds/${u}`;
const changesKey = (id) => `wchanges/${id}`;

// The world's changes, checked (the same rules as src/changes.js load()).
function cleanChanges(o) {
  if (!o || typeof o !== 'object') return null;
  const out = { d: {}, c: [], l: [], t: {} };
  if (o.d && typeof o.d === 'object') {
    for (const [k, v] of Object.entries(o.d).slice(0, 600)) if (/^\d{1,7}$/.test(k) && Number.isInteger(v) && v >= 0 && v < 1e7) out.d[k] = v;
  }
  if (Array.isArray(o.c)) out.c = [...new Set(o.c.filter((id) => Number.isInteger(id) && id >= 0 && id < 1e5))].slice(0, 500);
  if (Array.isArray(o.l)) out.l = [...new Set(o.l.filter((k) => typeof k === 'string' && /^[a-z]{1,10}:\d{1,6}$/.test(k)))].slice(0, 500);
  // Players' tents: username -> [x, z, angle].
  if (o.t && typeof o.t === 'object') {
    for (const [u, t] of Object.entries(o.t).slice(0, 40)) {
      if (USERNAME.test(u) && Array.isArray(t) && t.length === 3 && t.every((v) => typeof v === 'number' && Number.isFinite(v)) && Math.abs(t[0]) < 2100 && Math.abs(t[1]) < 2100) out.t[u] = t;
    }
  }
  // The ancient lords killed (src/ancients.js): ruin style 0-2 -> game day.
  if (o.k && typeof o.k === 'object') {
    for (const [i, v] of Object.entries(o.k)) if (/^[0-2]$/.test(i) && Number.isInteger(v) && v >= 0 && v < 1e7) (out.k ??= {})[i] = v;
  }
  // The world's clock (seconds; it only runs while someone plays).
  if (Number.isFinite(o.w) && o.w >= 0 && o.w < 1e11) out.w = Math.round(o.w);
  // Old saves: seconds the clock was moved on over real time.
  else if (Number.isFinite(o.s) && Math.abs(o.s) <= 1e9) out.s = Math.round(o.s);
  return out;
}

// Read-change-write one JSON object, safely when two requests race: the
// write only lands if nobody changed it since it was read, else try again.
// `fn` changes the value in place (it gets null if there is none yet) and
// returns false to leave it alone.
async function update(bucket, key, fn) {
  for (let i = 0; i < 6; i++) {
    const obj = await bucket.get(key);
    const value = obj ? await obj.json() : null;
    const next = fn(value);
    if (next === false) return value;
    const v = next ?? value;
    const ok = await bucket.put(key, JSON.stringify(v), {
      httpMetadata: { contentType: 'application/json' },
      onlyIf: obj ? { etagMatches: obj.etag } : { etagDoesNotMatch: '*' },
    });
    if (ok) return v;
  }
  throw new Error(`busy: ${key}`);
}

const addToIndex = (bucket, u, id) => update(bucket, indexKey(u), (v) => {
  v ??= { ids: [] };
  if (v.ids.includes(id)) return false;
  v.ids.push(id);
  return v;
});
const dropFromIndex = (bucket, u, id) => update(bucket, indexKey(u), (v) => {
  if (!v || !v.ids.includes(id)) return false;
  v.ids = v.ids.filter((x) => x !== id);
  return v;
});

export const isMember = (world, u) => !!world && (world.owner === u || !!world.members?.[u]);

// "THE KEEP" from whatever was typed: capitals, the font's characters,
// single spaces.
function cleanName(s, max) {
  const v = String(s ?? '').toUpperCase().replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return NAME.test(v) ? v : null;
}

// An appearance (see src/appearance.js): small whole numbers, a seed and
// the outfit. Anything else is dropped; the game checks it again on use.
function cleanLook(a) {
  if (!a || typeof a !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(a).slice(0, 16)) {
    if (k === 'outfit') out.outfit = v === 'soldier' ? 'soldier' : 'peasant';
    else if (/^[a-zA-Z]{1,12}$/.test(k) && Number.isInteger(v) && v >= 0 && v < 1000) out[k] = v;
  }
  out.outfit ??= 'peasant';
  return out;
}

// Where a character is: see snapshot() in src/main.js. `inner`: their
// dream (the save they wake up as after dying, src/main.js takeDream),
// which is a state of its own, without a dream or map knowledge inside.
function cleanState(s, inner = false) {
  if (!s || typeof s !== 'object') return null;
  const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
  const out = {
    x: num(s.x, -2010, 2010), z: num(s.z, -2010, 2010), yaw: num(s.yaw, -100, 100), pitch: num(s.pitch, -2, 2),
    view: VIEWS.includes(s.view) ? s.view : 'first',
    weapon: /^[a-z0-9_-]{1,16}$/.test(s.weapon ?? '') ? s.weapon : 'sword',
    health: num(s.health, 0, 1000), stamina: num(s.stamina, 0, 1000), mana: num(s.mana, 0, 1000),
    // Where they wake up (their inn, or where they first woke up).
    home: s.home && typeof s.home === 'object'
      ? { x: num(s.home.x, -2010, 2010), z: num(s.home.z, -2010, 2010), yaw: num(s.home.yaw, -100, 100), place: Math.round(num(s.home.place, -1, 999)) }
      : null,
    bag: cleanBag(s.bag),
    know: cleanKnow(s.know),
    // Their horse (see src/horse.js): where it stands, its coat, waiting or not.
    horse: s.horse && typeof s.horse === 'object'
      ? { x: num(s.horse.x, -2100, 2100), z: num(s.horse.z, -2100, 2100), h: num(s.horse.h, -10, 10), c: Math.round(num(s.horse.c, 0, 9)), w: !!s.horse.w }
      : null,
  };
  const pair = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => typeof v === 'number' && Number.isFinite(v));
  if (inner) {
    delete out.know;
    // Their tent as it was (pitched [x, z, heading], or null: packed).
    if (s.tent === null) out.tent = null;
    else if (pair(s.tent, 3)) out.tent = s.tent.map((v) => num(v, -2100, 2100));
    return out;
  }
  // Their map waypoint, and their dream.
  if (pair(s.wp, 2)) out.wp = s.wp.map((v) => num(v, -2100, 2100));
  const dream = cleanState(s.dream, true);
  if (dream) out.dream = dream;
  return out;
}

// What they carry (see src/items.js): { c: coins, i: { item: count },
// g: arms and armour (src/gear.js) { l: [[id, wear], ...], h: in hand, o: worn } }.
function cleanBag(b) {
  if (!b || typeof b !== 'object') return null;
  const out = { c: Math.max(0, Math.min(99999, Math.floor(Number(b.c) || 0))), i: {} };
  if (b.g && typeof b.g === 'object' && Array.isArray(b.g.l)) {
    const idx = (k) => (Number.isInteger(k) && k >= -1 && k < 12 ? k : -1);
    out.g = {
      l: b.g.l.slice(0, 12).filter((x) => Array.isArray(x) && /^[a-zA-Z]{1,16}$/.test(x[0]) && typeof x[1] === 'number' && Number.isFinite(x[1]))
        .map(([id, d]) => [id, Math.round(Math.max(0, Math.min(1000, d)) * 10) / 10]),
      h: idx(b.g.h), o: idx(b.g.o),
    };
  }
  if (b.i && typeof b.i === 'object') {
    for (const [k, v] of Object.entries(b.i).slice(0, 60)) {
      if (/^[a-z]{1,12}(:[0-9]{1,2})?$/.test(k) && Number.isInteger(v) && v > 0) out.i[k] = Math.min(999, v);
    }
  }
  return out;
}

// What they know of the map (see src/knowledge.js): the explored squares
// as base64 bits, and [place id, 1 heard of | 2 seen] pairs.
function cleanKnow(k) {
  if (!k || typeof k !== 'object') return null;
  const e = typeof k.e === 'string' && k.e.length <= 3000 && /^[A-Za-z0-9+/=]*$/.test(k.e) ? k.e : '';
  const p = Array.isArray(k.p) ? k.p.slice(0, 400).filter((x) => Array.isArray(x) && Number.isInteger(x[0]) && x[0] >= 0 && x[0] < 1000 && (x[1] === 1 || x[1] === 2)).map((x) => [x[0], x[1]]) : [];
  // The ancient tongues they can read (src/ancients.js): 0-2.
  const t = Array.isArray(k.t) ? [...new Set(k.t.filter((i) => i === 0 || i === 1 || i === 2))] : [];
  return t.length ? { e, p, t } : { e, p };
}

const charView = (c) => c && { name: c.name, look: c.look, created: c.created, played: c.played, playTime: c.playTime ?? 0, state: c.state ?? null };

async function newWorldId(bucket) {
  for (let i = 0; i < 10; i++) {
    let id = '';
    for (const b of crypto.getRandomValues(new Uint8Array(6))) id += ID_CHARS[b % ID_CHARS.length];
    if (!await bucket.head(worldKey(id))) return id;
  }
  throw new Error('no free world id');
}

async function myWorlds(bucket, u) {
  const index = await getJSON(bucket, indexKey(u));
  const ids = index?.ids ?? [];
  const got = await Promise.all(ids.map(async (id) => {
    const w = await getJSON(bucket, worldKey(id));
    if (!isMember(w, u)) return null;
    const c = await getJSON(bucket, charKey(id, u));
    return {
      id, name: w.name, owner: w.owner, played: w.played ?? w.created, seed: w.seed ?? null,
      role: w.owner === u ? 'owner' : c ? 'member' : 'invited',
      by: w.owner === u ? null : w.members[u]?.by ?? w.owner,
      players: 1 + Object.keys(w.members ?? {}).length,
      char: c ? { name: c.name, played: c.played, playTime: c.playTime ?? 0, hasState: !!c.state } : null,
    };
  }));
  // Worlds that are gone (deleted, or they were removed) drop out of the index.
  const gone = ids.filter((id, i) => !got[i]);
  for (const id of gone) await dropFromIndex(bucket, u, id);
  return got.filter(Boolean).sort((a, b) => (b.char?.played ?? b.played) - (a.char?.played ?? a.played));
}

async function detail(bucket, w, u) {
  const names = Object.keys(w.members ?? {});
  const chars = await Promise.all([w.owner, ...names].map((m) => getJSON(bucket, charKey(w.id, m))));
  const members = [w.owner, ...names].map((m, i) => ({ username: m, owner: m === w.owner, char: chars[i]?.name ?? null }));
  const mine = chars[[w.owner, ...names].indexOf(u)];
  return { id: w.id, name: w.name, owner: w.owner, created: w.created, seed: w.seed ?? null, members, me: charView(mine) };
}

// Deletes a world and every character in it.
async function deleteWorld(bucket, w) {
  const all = [w.owner, ...Object.keys(w.members ?? {})];
  await bucket.delete(worldKey(w.id));
  await bucket.delete(changesKey(w.id));
  await bucket.delete(all.map((m) => charKey(w.id, m)));
  for (const m of all) await dropFromIndex(bucket, m, w.id);
}

// An account is being deleted: its worlds go, and it leaves everyone
// else's (its characters there go with it).
export async function purgeUser(bucket, u) {
  const index = await getJSON(bucket, indexKey(u));
  for (const id of index?.ids ?? []) {
    const w = await getJSON(bucket, worldKey(id));
    if (!w) continue;
    if (w.owner === u) await deleteWorld(bucket, w);
    else {
      await update(bucket, worldKey(id), (v) => { if (!v?.members?.[u]) return false; delete v.members[u]; return v; });
      await bucket.delete(charKey(id, u));
    }
  }
  await bucket.delete(indexKey(u));
}

async function route(bucket, request, parts, body, me) {
  const u = me.username;
  const method = request.method;

  // /worlds
  if (parts.length === 0) {
    if (method === 'GET') return [200, { worlds: await myWorlds(bucket, u), maxOwned: MAX_OWNED }];
    if (method !== 'POST') return [405, { error: 'NOT ALLOWED' }];
    const name = cleanName(body.name, WORLD_NAME_MAX);
    if (!name) return [400, { error: 'TYPE A NAME FOR THE WORLD' }];
    const mine = await myWorlds(bucket, u);
    if (mine.filter((w) => w.role === 'owner').length >= MAX_OWNED) return [409, { error: `YOU CAN OWN ${MAX_OWNED} WORLDS AT MOST` }];
    const id = await newWorldId(bucket);
    const seed = crypto.getRandomValues(new Uint32Array(1))[0] >>> 1; // 0 .. 2^31-1
    const w = { id, name, owner: u, created: Date.now(), played: Date.now(), seed, members: {} };
    if (!await putJSON(bucket, worldKey(id), w, true)) return [409, { error: 'TRY AGAIN' }];
    await addToIndex(bucket, u, id);
    return [200, { world: { id, name, owner: u, role: 'owner', players: 1, played: w.played, seed, char: null } }];
  }

  const id = parts[0];
  if (!WORLD_ID.test(id)) return [404, { error: 'NO SUCH WORLD' }];
  const w = await getJSON(bucket, worldKey(id));
  // Not a member: as far as they can tell, it doesn't exist.
  if (!isMember(w, u)) return [404, { error: 'NO SUCH WORLD (OR YOU ARE NOT IN IT)' }];
  const owner = w.owner === u;
  const action = parts[1] ?? '';

  if (!action) {
    if (method !== 'GET') return [405, { error: 'NOT ALLOWED' }];
    return [200, { world: await detail(bucket, w, u) }];
  }
  if (action === 'changes' && method === 'GET') return [200, { changes: await getJSON(bucket, changesKey(id)) }];
  if (method !== 'POST') return [405, { error: 'NOT ALLOWED' }];

  switch (action) {
    case 'character': {
      const name = cleanName(body.name, CHAR_NAME_MAX);
      if (!name) return [400, { error: 'TYPE A NAME FIRST' }];
      const look = cleanLook(body.look);
      if (!look) return [400, { error: 'BAD LOOK' }];
      const now = Date.now();
      const c = { name, look, created: now, played: now, playTime: 0, state: null };
      if (!await putJSON(bucket, charKey(id, u), c, true)) return [409, { error: 'YOU ALREADY HAVE A CHARACTER HERE' }];
      return [200, { char: charView(c) }];
    }
    case 'save': {
      const state = cleanState(body.state);
      if (!state) return [400, { error: 'BAD SAVE' }];
      const playTime = Math.max(0, Math.min(1e8, Number(body.playTime) || 0));
      const now = Date.now();
      const c = await update(bucket, charKey(id, u), (v) => {
        if (!v) return false;
        v.state = state; v.playTime = playTime; v.played = now;
        return v;
      });
      if (!c) return [409, { error: 'MAKE A CHARACTER FIRST' }];
      // When the world was last played (not on every save: once a minute).
      if (now - (w.played ?? 0) > 60000) await update(bucket, worldKey(id), (v) => { if (!v) return false; v.played = now; return v; });
      return [200, { ok: true }];
    }
    case 'changes': {
      const ch = cleanChanges(body.changes);
      if (!ch) return [400, { error: 'BAD CHANGES' }];
      await putJSON(bucket, changesKey(id), ch);
      return [200, { ok: true }];
    }
    case 'invite': {
      if (!owner) return [403, { error: 'ONLY THE OWNER CAN INVITE' }];
      const who = String(body.username ?? '').trim().toLowerCase();
      if (!USERNAME.test(who)) return [400, { error: 'TYPE THEIR USERNAME' }];
      if (who === u) return [400, { error: "THAT'S YOU" }];
      const user = await getJSON(bucket, `users/${who}`);
      if (!user || statusOf(user) !== 'active') return [404, { error: 'NO USER WITH THAT NAME' }];
      let full = false, already = false;
      await update(bucket, worldKey(id), (v) => {
        if (!v) return false;
        if (v.members[who]) { already = true; return false; }
        if (Object.keys(v.members).length >= MAX_MEMBERS) { full = true; return false; }
        v.members[who] = { since: Date.now(), by: u };
        return v;
      });
      if (already) return [409, { error: `${who} IS ALREADY IN THIS WORLD` }];
      if (full) return [409, { error: `${MAX_MEMBERS + 1} PLAYERS MAX IN A WORLD` }];
      await addToIndex(bucket, who, id);
      return [200, { invited: who }];
    }
    case 'remove': {
      if (!owner) return [403, { error: 'ONLY THE OWNER CAN DO THAT' }];
      const who = String(body.username ?? '').toLowerCase();
      if (!w.members[who]) return [404, { error: 'NOT IN THIS WORLD' }];
      await update(bucket, worldKey(id), (v) => { if (!v?.members?.[who]) return false; delete v.members[who]; return v; });
      await bucket.delete(charKey(id, who));
      await dropFromIndex(bucket, who, id);
      return [200, { removed: who }];
    }
    case 'leave': {
      if (owner) return [400, { error: 'THE OWNER CAN ONLY DELETE THE WORLD' }];
      await update(bucket, worldKey(id), (v) => { if (!v?.members?.[u]) return false; delete v.members[u]; return v; });
      await bucket.delete(charKey(id, u));
      await dropFromIndex(bucket, u, id);
      return [200, { left: id }];
    }
    case 'delete': {
      if (!owner) return [403, { error: 'ONLY THE OWNER CAN DELETE A WORLD' }];
      await deleteWorld(bucket, w);
      return [200, { deleted: id }];
    }
  }
  return [404, { error: 'NOT FOUND' }];
}

// Handles /worlds and /worlds/*; returns null for anything else.
export async function handleWorlds(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname !== '/worlds' && !pathname.startsWith('/worlds/')) return null;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) });
  const bucket = env.ACCOUNTS;
  if (!bucket) return reply(request, 503, { error: 'ACCOUNTS ARE NOT SET UP ON THE SERVER' });
  try {
    let body = {};
    if (request.method === 'POST') {
      const raw = await request.text();
      if (raw.length > MAX_BODY) return reply(request, 413, { error: 'TOO LONG' });
      try { body = raw ? JSON.parse(raw) : {}; } catch { return reply(request, 400, { error: 'BAD REQUEST' }); }
      if (!body || typeof body !== 'object') return reply(request, 400, { error: 'BAD REQUEST' });
    }
    const s = await sessionUser(bucket, request) ?? (body.token ? await tokenUser(bucket, String(body.token)) : null);
    if (!s) return reply(request, 401, { error: 'PLEASE LOG IN AGAIN' });
    const parts = pathname.split('/').filter(Boolean).slice(1);
    const [status, out] = await route(bucket, request, parts, body, s.user);
    return reply(request, status, out);
  } catch (e) {
    console.error(e);
    return reply(request, 500, { error: 'SERVER ERROR, TRY AGAIN' });
  }
}
