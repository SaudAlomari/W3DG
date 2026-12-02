// Saved characters, kept in the browser (localStorage), so they belong to
// this browser on this device.
//
// A save is one character and where they are in the world:
//
//   {
//     v: 1,                    format version (bump if the shape changes)
//     id: 'k3x9q2',            random, never shown
//     name: 'ALDRIC',
//     created: 1733150000000,  ms timestamps
//     played: 1733160000000,   last time it was saved
//     playTime: 1234,          seconds played in total
//     look: { skin, hair, ... } what they look like (see appearance.js);
//                              saves from before customization have none
//                              and keep the old soldier's kit
//     state: {                 null until first saved from the game
//       x, z, yaw, pitch,      where you stand and look
//       view: 'first',         'first' | 'shoulder' | 'free'
//       weapon: 'sword',       id of the weapon in hand (see weapons.js)
//       health, stamina, mana,
//     },
//   }
//
// The NPCs and the courtyard aren't saved yet: they start fresh each time.

const KEY = 'w3dg.saves';
export const MAX_SAVES = 8;
export const NAME_MAX = 12;

function readAll() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => s && s.v === 1 && s.id && s.name) : [];
  } catch {
    return [];
  }
}

function writeAll(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // private browsing, storage full or blocked
  }
}

// All saves, most recently played first.
export function listSaves() {
  return readAll().sort((a, b) => b.played - a.played);
}

export function getSave(id) {
  return readAll().find((s) => s.id === id) ?? null;
}

export function createSave(name, look) {
  const now = Date.now();
  const save = {
    v: 1,
    id: Math.random().toString(36).slice(2, 10),
    name: name.trim().slice(0, NAME_MAX),
    created: now,
    played: now,
    playTime: 0,
    look,
    state: null,
  };
  const list = readAll();
  list.push(save);
  writeAll(list);
  return save;
}

// Write `save` back (matched by id), stamping when it was played.
export function storeSave(save) {
  save.played = Date.now();
  const list = readAll();
  const i = list.findIndex((s) => s.id === save.id);
  if (i >= 0) list[i] = save; else list.push(save);
  return writeAll(list);
}

export function deleteSave(id) {
  writeAll(readAll().filter((s) => s.id !== id));
}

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
