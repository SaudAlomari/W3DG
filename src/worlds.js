// Worlds and the characters in them, kept on the W3DG server (see
// server/worlds.js), under the account of whoever made the world.
//
// Each account can make up to 2 worlds (it owns them) and be invited into
// other people's. In every world it plays, it has one character; that
// character and where they are live inside the world, so a character made
// in a friend's world is only there when you go back into that world.
//
// A world summary (the world list):
//   { id: 'k3x9q2', name: 'THE KEEP', owner: 'saud', role: 'owner' | 'member' | 'invited', seed,
//     by (who invited you), players, played (ms), char: { name, played, playTime, hasState } | null }
// A world's details (the world page):
//   { id, name, owner, created, seed, members: [{ username, owner, char }], me: character | null }
// `seed` grows the world's land (see terrain.js); null for worlds made before
// seeds, which get one from their id.
// A character:
//   { name, look (see appearance.js), created, played, playTime (s),
//     state: { x, z, yaw, pitch, view, weapon, health, stamina, mana } | null }

import { API, account } from './account.js';

export const MAX_OWNED = 2;
export const NAME_MAX = 12;        // a character's name
export const WORLD_NAME_MAX = 16;

// Characters used to be kept in the browser: those are gone for good
// (worlds replaced them), and so is the old random player id.
try { localStorage.removeItem('w3dg.saves'); localStorage.removeItem('w3dg.playerId'); } catch { /* fine */ }

async function call(path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), Authorization: `Bearer ${account.token}` },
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

// Each returns the server's answer, or { error } (and status).
export const listWorlds = () => call('/worlds');
export const createWorld = (name) => call('/worlds', { name });
export const getWorld = (id) => call(`/worlds/${id}`);
export const createCharacter = (id, name, look) => call(`/worlds/${id}/character`, { name, look });
export const saveCharacter = (id, state, playTime) => call(`/worlds/${id}/save`, { state, playTime });
export const invite = (id, username) => call(`/worlds/${id}/invite`, { username });
export const removeMember = (id, username) => call(`/worlds/${id}/remove`, { username });
export const leaveWorld = (id) => call(`/worlds/${id}/leave`, {});
export const deleteWorld = (id) => call(`/worlds/${id}/delete`, {});
export const getChanges = (id) => call(`/worlds/${id}/changes`);
export const saveChanges = (id, changes) => call(`/worlds/${id}/changes`, { changes });

// Saving as the page closes: a plain-text beacon the browser sends even
// after the page is gone (it can't carry a header, so the token rides in
// the body).
function beacon(path, o) {
  const body = JSON.stringify({ ...o, token: account.token });
  try {
    if (navigator.sendBeacon?.(API + path, new Blob([body], { type: 'text/plain' }))) return;
  } catch { /* fall through */ }
  fetch(API + path, { method: 'POST', body, keepalive: true }).catch(() => {});
}
export const saveOnExit = (id, state, playTime) => beacon(`/worlds/${id}/save`, { state, playTime });
// The world's changes (and its clock), by whoever runs it, as the page closes.
export const saveChangesOnExit = (id, changes) => beacon(`/worlds/${id}/changes`, { changes });

// "JUST NOW", "5 MIN AGO", "3 HOURS AGO", "2 DAYS AGO".
export function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'JUST NOW';
  if (s < 3600) return `${Math.floor(s / 60)} MIN AGO`;
  if (s < 86400) { const h = Math.floor(s / 3600); return `${h} HOUR${h > 1 ? 'S' : ''} AGO`; }
  const d = Math.floor(s / 86400);
  return `${d} DAY${d > 1 ? 'S' : ''} AGO`;
}

// "1H 05M" / "12M".
export function playTimeText(sec) {
  const m = Math.floor(sec / 60), h = Math.floor(m / 60);
  return h ? `${h}H ${String(m % 60).padStart(2, '0')}M` : `${m}M`;
}
