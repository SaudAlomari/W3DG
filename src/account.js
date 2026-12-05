// The player's account: log in / register against the W3DG server (see
// server/accounts.js), and remember the login in this browser.
//
// The server lives next to the lobby (lobby.js LOBBY_URL, as https). For
// testing, ?server=http://localhost:8787 points it somewhere else.

import { LOBBY_URL } from './lobby.js';

const KEY = 'w3dg.session';

export const API = new URLSearchParams(location.search).get('server') || LOBBY_URL.replace(/^ws/, 'http');

export const account = { token: null, username: null, email: null, role: null };

// Same rules as the server (so mistakes show before sending).
export const USERNAME = /^[a-z0-9_-]{3,16}$/;
export const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
export const PASSWORD_MIN = 8, PASSWORD_MAX = 64;

async function call(path, { body, token } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    return { error: "CAN'T REACH THE SERVER - CHECK YOUR CONNECTION" };
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) return { error: data?.error ?? `SERVER ERROR (${res.status})`, status: res.status };
  return data ?? {};
}

function keep(r) {
  account.token = r.token;
  account.username = r.username;
  account.email = r.email;
  account.role = r.role ?? 'player';
  try { localStorage.setItem(KEY, r.token); } catch { /* only for this visit */ }
}

function forget() {
  account.token = account.username = account.email = account.role = null;
  try { localStorage.removeItem(KEY); } catch { /* fine */ }
}

// Each returns null when it worked, or an error line for the menu.
// register returns { pending: true } when the account now waits for an
// admin to approve it (every account but the very first).
export async function register(email, username, password) {
  const r = await call('/auth/register', { body: { email, username, password } });
  if (r.error) return r.error;
  if (r.pending) return { pending: true };
  keep(r);
  return null;
}

export async function login(name, password) {
  const r = await call('/auth/login', { body: { login: name, password } });
  if (r.error) return r.error;
  keep(r);
  return null;
}

export async function logout() {
  const token = account.token;
  forget();
  if (token) await call('/auth/logout', { body: {}, token });
}

// On start: is the login saved in this browser still good?
// Returns 'ok', 'none' (log in), or an error line (server unreachable).
export async function resume() {
  let token = null;
  try { token = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (!token) return 'none';
  const r = await call('/auth/me', { token });
  if (r.error) {
    if (r.status === 401) { forget(); return 'none'; }
    return r.error;
  }
  account.token = token;
  account.username = r.username;
  account.email = r.email;
  account.role = r.role ?? 'player';
  return 'ok';
}

// --- Admin (the server checks the caller is an admin) ------------------------

// status: 'pending' or 'registered'. Returns { users } or { error }.
export const adminUsers = (status) => call(`/admin/users?status=${status}`, { token: account.token });

// action: approve, reject, freeze, unfreeze, delete. Returns {...} or { error }.
export const adminAction = (action, username) => call(`/admin/${action}`, { body: { username }, token: account.token });

// Is `username` an admin? (Asked before obeying a command another player
// sent from their command block; remembered for the session.)
const roles = new Map();
export async function isAdmin(username) {
  if (!username) return false;
  if (username === account.username) return account.role === 'admin';
  if (!roles.has(username)) {
    const r = await call(`/auth/role?u=${encodeURIComponent(username)}`, { token: account.token });
    if (r.error) return false;
    roles.set(username, r.role);
  }
  return roles.get(username) === 'admin';
}
