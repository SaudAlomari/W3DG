// Player accounts, stored in the R2 bucket bound as ACCOUNTS.
//
// HTTP API (JSON in, JSON out; errors are { error: 'TEXT FOR THE MENU' }):
//   POST /auth/register  { email, username, password }  -> { token, username, email }
//   POST /auth/login     { login, password }             -> { token, username, email }
//                        (login is the email or the username)
//   GET  /auth/me        Authorization: Bearer <token>   -> { username, email }
//   POST /auth/logout    Authorization: Bearer <token>   -> { ok: true }
//   GET  /auth/role?u=<username>  (logged in)  -> { username, role }: role is
//                        'admin', 'player', or null if there's no such user
//
// New accounts start pending: register answers { pending: true } and they
// can't log in until an admin approves them. Admin only (checked here, on
// the server; anyone else gets 403):
//   GET  /admin/users?status=pending|registered  -> { users: [{ username, email, role, status, created }] }
//   POST /admin/approve  { username }   pending -> active
//   POST /admin/reject   { username }   deletes a pending signup
//   POST /admin/freeze   { username }   active -> frozen (can't log in; logged out now)
//   POST /admin/unfreeze { username }   frozen -> active
//   POST /admin/delete   { username }   deletes the account (and the worlds it owns)
// Admins can't do any of these to an admin (themselves included).
//
// What's stored (one small JSON object per key):
//   users/<username>     { username, email, role, status, gen, salt, hash, iterations, created, fails, lockedUntil }
//   meta/first-admin     { username }   (set once: see ensureFirstAdmin)
//   emails/<email>       { username }   (so an email can only be used once)
//   sessions/<sha256>    { username, gen, expires }
// status is 'pending', 'active' or 'frozen' (accounts from before there
// was a status count as active). gen goes up when an account is frozen,
// which ends all its sessions.
//
// Passwords are never stored: only a PBKDF2-SHA256 hash with a random
// 16-byte salt per account. Session tokens are 32 random bytes; only their
// SHA-256 is stored, so a leak of the bucket doesn't leak live logins.
// Usernames and emails are kept in lower case.
//
// Roles: 'player' (everyone) or 'admin'. The very first account ever
// registered is made admin, once (ensureFirstAdmin); there's no way to
// ask for admin over the API.

import { purgeUser } from './worlds.js';

const ITERATIONS = 100000;           // the most Workers' WebCrypto allows
const SESSION_DAYS = 30;
const MAX_FAILS = 8;                 // wrong passwords in a row before a pause
const LOCK_SECONDS = 5 * 60;
const MAX_BODY = 2048;

export const USERNAME = /^[a-z0-9_-]{3,16}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

// Where the game is served from (anything else can't call the API from a
// browser). Localhost is for testing.
const ORIGINS = [/^https:\/\/saudalomari\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));

async function hashPassword(password, salt, iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

function sameBytes(a, b) {
  a = new Uint8Array(a); b = new Uint8Array(b);
  if (a.length !== b.length) return false;
  return crypto.subtle.timingSafeEqual ? crypto.subtle.timingSafeEqual(a, b) : a.every((v, i) => v === b[i]);
}

export function cors(request) {
  const origin = request.headers.get('Origin') ?? '';
  const h = { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
  if (ORIGINS.some((re) => re.test(origin))) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

export const reply = (request, status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(request) },
});

export async function getJSON(bucket, key) {
  const obj = await bucket.get(key);
  return obj ? obj.json() : null;
}

export const putJSON = (bucket, key, value, onlyIfNew = false) =>
  bucket.put(key, JSON.stringify(value), {
    httpMetadata: { contentType: 'application/json' },
    ...(onlyIfNew ? { onlyIf: { etagDoesNotMatch: '*' } } : {}),
  });

async function newSession(bucket, user) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await putJSON(bucket, `sessions/${await sha256(token)}`, { username: user.username, gen: user.gen ?? 0, expires: Date.now() + SESSION_DAYS * 864e5 });
  return { token, ...publicUser(user) };
}

export const statusOf = (user) => user.status ?? 'active';
const publicUser = (user) => ({ username: user.username, email: user.email, role: user.role ?? 'player' });
const adminView = (user) => ({ ...publicUser(user), status: statusOf(user), created: user.created });

// Once only: the earliest-registered account becomes admin. A marker key
// records that it's been done, so it never happens again (even if that
// account is later deleted).
let adminChecked = false;
async function ensureFirstAdmin(bucket) {
  if (adminChecked) return;
  if (await bucket.head('meta/first-admin')) { adminChecked = true; return; }
  let first = null, cursor;
  do {
    const page = await bucket.list({ prefix: 'users/', cursor });
    for (const obj of page.objects) {
      const u = await getJSON(bucket, obj.key);
      if (u && (!first || u.created < first.created)) first = u;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (!first) return; // nobody yet: the first to register will be it
  if (!await putJSON(bucket, 'meta/first-admin', { username: first.username, at: Date.now() }, true)) { adminChecked = true; return; }
  first.role = 'admin';
  first.status = 'active';
  await putJSON(bucket, `users/${first.username}`, first);
  adminChecked = true;
}

export async function sessionUser(bucket, request) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '');
  return m ? tokenUser(bucket, m[1]) : null;
}

// The logged-in user a session token belongs to, or null. (The lobby's
// WebSocket can't send headers, so it passes the token in the address.)
export async function tokenUser(bucket, token) {
  if (!/^[0-9a-f]{64}$/.test(token ?? '')) return null;
  const key = `sessions/${await sha256(token)}`;
  const s = await getJSON(bucket, key);
  if (!s) return null;
  if (s.expires < Date.now()) { await bucket.delete(key); return null; }
  const user = await getJSON(bucket, `users/${s.username}`);
  if (!user || statusOf(user) !== 'active' || (s.gen ?? 0) !== (user.gen ?? 0)) { await bucket.delete(key); return null; }
  return { user, key };
}

async function register(bucket, body) {
  const email = String(body.email ?? '').trim().toLowerCase();
  const username = String(body.username ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  if (!EMAIL.test(email) || email.length > 100) return [400, { error: 'THAT EMAIL DOES NOT LOOK RIGHT' }];
  if (!USERNAME.test(username)) return [400, { error: 'USERNAME: 3-16 LETTERS, DIGITS, - OR _' }];
  if (password.length < 8 || password.length > 64) return [400, { error: 'PASSWORD: 8 TO 64 CHARACTERS' }];

  // Claim the email first, then the username; each put only succeeds if
  // the key doesn't exist yet, so two people can't grab the same one.
  if (!await putJSON(bucket, `emails/${email}`, { username }, true)) return [409, { error: 'THAT EMAIL ALREADY HAS AN ACCOUNT' }];
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const user = {
    username, email, salt: hex(salt), hash: hex(await hashPassword(password, salt)),
    role: 'player', status: 'pending', gen: 0, iterations: ITERATIONS, created: Date.now(), fails: 0, lockedUntil: 0,
  };
  if (!await putJSON(bucket, `users/${username}`, user, true)) {
    await bucket.delete(`emails/${email}`);
    return [409, { error: 'THAT USERNAME IS TAKEN' }];
  }
  await ensureFirstAdmin(bucket); // the very first account: admin, and active
  const now = await getJSON(bucket, `users/${username}`) ?? user;
  if (statusOf(now) !== 'active') return [200, { pending: true, username }];
  return [200, await newSession(bucket, now)];
}

async function login(bucket, body) {
  const name = String(body.login ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const wrong = [401, { error: 'WRONG USERNAME/EMAIL OR PASSWORD' }];
  if (!name || !password || password.length > 64) return wrong;
  let username = name;
  if (name.includes('@')) username = (await getJSON(bucket, `emails/${name}`))?.username;
  else if (!USERNAME.test(name)) return wrong;
  const user = username && await getJSON(bucket, `users/${username}`);
  if (!user) {
    await hashPassword(password, new Uint8Array(16)); // take as long as a real check
    return wrong;
  }
  if (user.lockedUntil > Date.now()) return [429, { error: 'TOO MANY TRIES: WAIT A FEW MINUTES' }];
  const ok = sameBytes(await hashPassword(password, unhex(user.salt), user.iterations), unhex(user.hash));
  if (!ok) {
    user.fails = (user.fails ?? 0) + 1;
    if (user.fails >= MAX_FAILS) { user.fails = 0; user.lockedUntil = Date.now() + LOCK_SECONDS * 1000; }
    await putJSON(bucket, `users/${username}`, user);
    return wrong;
  }
  if (user.fails) { user.fails = 0; await putJSON(bucket, `users/${username}`, user); }
  if (statusOf(user) === 'pending') return [403, { error: 'WAITING FOR AN ADMIN TO APPROVE YOUR ACCOUNT' }];
  if (statusOf(user) === 'frozen') return [403, { error: 'THIS ACCOUNT IS FROZEN' }];
  return [200, await newSession(bucket, user)];
}

async function listUsers(bucket) {
  const users = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix: 'users/', cursor });
    const got = await Promise.all(page.objects.map((o) => getJSON(bucket, o.key)));
    for (const u of got) if (u) users.push(u);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && users.length < 5000);
  return users;
}

async function admin(bucket, request, pathname) {
  const s = await sessionUser(bucket, request);
  if (!s) return [401, { error: 'PLEASE LOG IN AGAIN' }];
  if (s.user.role !== 'admin') return [403, { error: 'ADMINS ONLY' }];
  const action = pathname.slice('/admin/'.length);

  if (action === 'users' && request.method === 'GET') {
    const want = new URL(request.url).searchParams.get('status');
    let users = await listUsers(bucket);
    if (want === 'pending') users = users.filter((u) => statusOf(u) === 'pending');
    else if (want === 'registered') users = users.filter((u) => statusOf(u) !== 'pending');
    users.sort((a, b) => (want === 'pending' ? a.created - b.created : a.username.localeCompare(b.username)));
    return [200, { users: users.map(adminView) }];
  }
  if (request.method !== 'POST') return [405, { error: 'NOT ALLOWED' }];
  const raw = await request.text();
  if (raw.length > MAX_BODY) return [413, { error: 'TOO LONG' }];
  let body;
  try { body = JSON.parse(raw); } catch { return [400, { error: 'BAD REQUEST' }]; }
  const username = String(body?.username ?? '').toLowerCase();
  if (!USERNAME.test(username)) return [400, { error: 'BAD USERNAME' }];
  const key = `users/${username}`;
  const user = await getJSON(bucket, key);
  if (!user) return [404, { error: 'NO SUCH USER' }];
  if (user.username === s.user.username) return [403, { error: "YOU CAN'T DO THAT TO YOURSELF" }];
  if (user.role === 'admin') return [403, { error: "YOU CAN'T DO THAT TO AN ADMIN" }];
  const st = statusOf(user);
  const save = async () => { await putJSON(bucket, key, user); return [200, { user: adminView(user) }]; };
  const remove = async () => {
    await purgeUser(bucket, user.username); // their worlds, and their place in others'
    await bucket.delete(key);
    const e = await getJSON(bucket, `emails/${user.email}`);
    if (e?.username === user.username) await bucket.delete(`emails/${user.email}`);
    return [200, { deleted: user.username }];
  };
  switch (action) {
    case 'approve':
      if (st !== 'pending') return [409, { error: 'NOT WAITING FOR APPROVAL' }];
      user.status = 'active';
      return save();
    case 'reject':
      if (st !== 'pending') return [409, { error: 'NOT WAITING FOR APPROVAL' }];
      return remove();
    case 'freeze':
      if (st !== 'active') return [409, { error: 'ONLY ACTIVE ACCOUNTS CAN BE FROZEN' }];
      user.status = 'frozen';
      user.gen = (user.gen ?? 0) + 1; // ends every session it has
      return save();
    case 'unfreeze':
      if (st !== 'frozen') return [409, { error: 'NOT FROZEN' }];
      user.status = 'active';
      return save();
    case 'delete':
      return remove();
  }
  return [404, { error: 'NOT FOUND' }];
}

// Handles /auth/* and /admin/* requests; returns null for anything else.
export async function handleAuth(request, env) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/auth/') && !pathname.startsWith('/admin/')) return null;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) });
  const bucket = env.ACCOUNTS;
  if (!bucket) return reply(request, 503, { error: 'ACCOUNTS ARE NOT SET UP ON THE SERVER' });
  try {
    await ensureFirstAdmin(bucket);
    if (pathname.startsWith('/admin/')) {
      const [status, out] = await admin(bucket, request, pathname);
      return reply(request, status, out);
    }
    if (pathname === '/auth/me' && request.method === 'GET') {
      const s = await sessionUser(bucket, request);
      return s ? reply(request, 200, publicUser(s.user)) : reply(request, 401, { error: 'PLEASE LOG IN AGAIN' });
    }
    // Is someone an admin? (Logged in only. Players' browsers ask before
    // obeying a command another player's admin console sent them.)
    if (pathname === '/auth/role' && request.method === 'GET') {
      const s = await sessionUser(bucket, request);
      if (!s) return reply(request, 401, { error: 'PLEASE LOG IN AGAIN' });
      const u = new URL(request.url).searchParams.get('u') ?? '';
      if (!USERNAME.test(u)) return reply(request, 400, { error: 'BAD USERNAME' });
      const user = await getJSON(bucket, `users/${u}`);
      return reply(request, 200, { username: u, role: user?.role ?? null });
    }
    if (request.method !== 'POST') return reply(request, 405, { error: 'NOT ALLOWED' });
    if (pathname === '/auth/logout') {
      const s = await sessionUser(bucket, request);
      if (s) await bucket.delete(s.key);
      return reply(request, 200, { ok: true });
    }
    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply(request, 413, { error: 'TOO LONG' });
    let body;
    try { body = JSON.parse(raw); } catch { return reply(request, 400, { error: 'BAD REQUEST' }); }
    if (!body || typeof body !== 'object') return reply(request, 400, { error: 'BAD REQUEST' });
    let out;
    if (pathname === '/auth/register') out = await register(bucket, body);
    else if (pathname === '/auth/login') out = await login(bucket, body);
    else return reply(request, 404, { error: 'NOT FOUND' });
    return reply(request, out[0], out[1]);
  } catch (e) {
    console.error(e);
    return reply(request, 500, { error: 'SERVER ERROR, TRY AGAIN' });
  }
}
