// The foggy courtyard with a few code-built characters wandering around in
// it, and you: seen from your own eyes, from just off your shoulder, or from
// a free chase camera (V cycles).
//
// Everyone (you and the NPCs) is a "body" that can be hit: melee swings,
// arrows and flame all go through combat.js. Each frame, after everyone has
// moved and pressed their buttons, this turns swings into hits, shots into
// arrows and fire into flames, for the player and the NPCs alike.

import { Renderer } from './renderer.js';
import { perspective, lookAt, multiply, identity, translation, rotationX, rotationY } from './math.js';
import { buildScene } from './scene.js';
import { Player } from './player.js';
import { NPC } from './npc.js';
import { LOOKS } from './character.js';
import { ViewCamera, VIEWS, VIEW_NAMES } from './camera.js';
import { Arrows, rayDistance, GRAVITY } from './arrows.js';
import { meleeStrike, arrowDamage, strike } from './combat.js';
import { WEAPONS } from './weapons.js';
import { Hud } from './hud.js';
import { Gamepad } from './gamepad.js';
import { Menu } from './menu.js';
import { Host, Guest } from './net.js';
import { Lobby } from './lobby.js';
import { account } from './account.js';
import { Puppet, playerPose, npcPose } from './puppet.js';
import { Character } from './character.js';
import { lookFor, cleanAppearance, sameAppearance } from './appearance.js';
import { blobShadow, translationXZ } from './npc.js';
import { getWorld, saveCharacter, saveOnExit } from './worlds.js';
import './fullscreen.js';
import { Touch } from './touch.js';

const canvas = document.getElementById('screen');
const renderer = new Renderer(canvas);
renderer.fog.near = 3;
renderer.fog.far = 20;

const scene = buildScene();
const player = new Player(canvas, scene.spawn);
const FOV = 65; // degrees; aiming narrows it a little (weapon.zoom)
const projFor = (deg) => perspective((deg * Math.PI) / 180, canvas.width / canvas.height, renderer.near, 100);
let fov = FOV;
const worldModel = identity();
const view = new ViewCamera();
const arrows = new Arrows();
const hud = new Hud();
const gamepad = new Gamepad();

// The cast: two of each temperament (see npc.js), each with a random weapon.
// A weak one and a defensive one wait near the spawn point so you meet them
// straight away; the hostile ones are further out.
const look = (i, seed) => ({ ...LOOKS[i], seed });
const npcs = [
  new NPC(look(0, 1), 2.2, 11.5, 0.3, 1.0, 'weak'),
  new NPC(look(1, 2), -4, 12, 2.2, 0.95, 'defensive'),
  new NPC(look(2, 3), 10, -1, -1.2, 1.04, 'hostile'),
  new NPC(look(1, 4), -11, -9, 0.8, 1.0, 'weak'),
  new NPC(look(2, 5), 12, 11, -2.4, 0.98, 'defensive'),
  new NPC(look(0, 6), -12, 3, 1.5, 1.02, 'hostile'),
];
const bodies = [player, ...npcs];
const playerCollider = { type: 'circle', x: 0, z: 0, r: 0.35 };

// Number keys toggle PS1 effects so the director can compare looks.
// (Letters are taken by WASD now.)
const toggles = { Digit1: 'jitter', Digit2: 'affine', Digit3: 'fog', Digit4: 'dither' };
const hudText = document.getElementById('hud');
let paused = false;      // a menu is up (or a test froze the world)
let testPause = false;

// --- Title menu, worlds and the pause menu (see menu.js, worlds.js) -------
//
// After logging in you pick a world (or add one, then make your character
// for it). Playing puts your character where they were last saved in that
// world. In game, P (or Start) brings up the pause menu. The game saves your
// character to the server, inside the world, every AUTOSAVE seconds, when
// the tab is hidden or closed, and on SAVE GAME / QUIT.

const AUTOSAVE = 20;
let mode = 'title';      // 'title' | 'game'
let current = null;      // { world: { id, name, owner }, char } being played
let sinceSave = 0;       // seconds played since the last save

// --- Playing together (see lobby.js, net.js, puppet.js) ---------------------
//
// Going into a world asks the server who's running it. Nobody: you run it
// (you're its host) and your browser runs the NPCs. Someone: you join them.
// Each player who joins the host appears as a puppet driven by the poses
// their browser sends, and ~15 times a second everyone gets everyone else's
// pose plus the NPCs'.
// When the host leaves, everyone in the world is dropped and goes straight
// back in, so one of them takes over running it (their NPCs carry on from
// where the old host's were).
// Everyone saves their own character to the server, whoever is hosting.
//
// Pausing: the world only stops when every player in it is in the pause
// menu. Until then it keeps going, and anyone sitting in the menu is still
// standing there, where the NPCs can find them and hit them.
//
// The NPCs (run by the host) see, chase and hit guests too: the host tells
// a guest's browser about each hit, and that browser works out the block
// and the damage. A guest's own hits don't count yet (they can't hurt the
// NPCs), and players can't hurt each other.

const NET_RATE = 1 / 15;            // seconds between pose updates
const REJOIN_TRIES = 4;             // goes at getting back in after the host leaves
let lobby = null;                   // made once logged in and going into a world
let host = null;                    // a Host, while running the world
let guest = null;                   // a Guest, while joining / joined
let tries = 0;
let netNote = '', netNoteUntil = 0; // a line under the game for a few seconds
let netTimer = 0;
const others = new Map();           // id -> Puppet: the other players
const npcPuppets = npcs.map((n) => new Puppet(n.character, n.seed));
const otherColliders = () => [...others.values()].filter((p) => p.visible && !p.pose.fa).map((p) => ({ type: 'circle', x: p.x, z: p.z, r: 0.35 }));
const isGuest = () => !!guest && guest.state === 'in';
let worldPaused = false;            // as a guest: the host says everyone is paused
const remotes = new Map();          // host: guest number -> RemoteBody

// Hosting: another player, as something the NPCs can see, chase and hit
// (see combat.js). It stands wherever their puppet is; a hit on it is sent
// to their browser instead of being worked out here.
class RemoteBody {
  constructor(num, puppet) { this.num = num; this.puppet = puppet; this.isPlayer = true; this.power = 1; }
  get x() { return this.puppet.x; }
  get z() { return this.puppet.z; }
  get heading() { return this.puppet.h; }
  get character() { return this.puppet.character; }
  get alive() { return this.puppet.visible && !(this.puppet.pose.fa > 0); }
  get attack() { return this.puppet.pose?.a ?? -1; }
  get weapon() { return WEAPONS.find((w) => w.id === this.puppet.pose?.wp) ?? WEAPONS[0]; }
  get blocking() { return false; }
  remote(hit) {
    if (hit.by === player) return 0; // players don't hurt each other
    host?.hit(this.num, hit);
    return hit.amount;
  }
  onHit() {}
}
// Everyone the NPCs can go after: you, and (hosting) the other players.
const remoteBodies = () => (host ? [...remotes.values()].filter((r) => r.alive) : []);
// The nearest living player to an NPC (the one it notices and, if hostile,
// goes for).
function nearestPlayer(npc, list) {
  let best = player, bd = player.alive ? Math.hypot(player.x - npc.x, player.z - npc.z) : Infinity;
  for (const r of list) {
    const d = Math.hypot(r.x - npc.x, r.z - npc.z);
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}
// Is everyone in the world in the pause menu (so the world stops)?
function everyonePaused() {
  if (!menu.active) return false;
  if (isGuest()) return worldPaused;
  return host ? host.allPaused : true;
}
// The world keeps going behind the pause menu while others are playing in it.
const online = () => isGuest() || (host?.players.length ?? 0) > 0;

// Another player's puppet, dressed as they made their character (`look`,
// their appearance; checked, since it came over the network).
const dress = (a) => { const l = lookFor(a); return new Character(l, l.size); };
function otherPlayer(id, name, look) {
  const a = cleanAppearance(look);
  let p = others.get(id);
  if (!p) {
    others.set(id, p = new Puppet(dress(a), 11 + id, name));
    p.appearance = a;
  } else if (!sameAppearance(p.appearance, a)) {
    p.setCharacter(dress(a));
    p.appearance = a;
  }
  return p;
}

function hostTick() {
  for (const g of host.players) {
    if (!g.pose) continue;
    const p = otherPlayer(g.num, g.name, g.look);
    p.set(g.pose);
    if (remotes.get(g.num)?.puppet !== p) remotes.set(g.num, new RemoteBody(g.num, p));
  }
  for (const id of others.keys()) if (!host.players.some((g) => g.num === id)) others.delete(id);
  for (const id of remotes.keys()) if (!others.has(id)) remotes.delete(id);
  if (host.players.length) host.broadcast(playerPose(player), npcs.map(npcPose), everyonePaused());
}

function guestWorld(m) {
  const seen = new Set();
  for (const pl of m.players ?? []) { seen.add(pl.id); otherPlayer(pl.id, pl.name, pl.k).set(pl.s); }
  for (const id of others.keys()) if (!seen.has(id)) others.delete(id);
  (m.npcs ?? []).forEach((pose, i) => npcPuppets[i]?.set(pose));
  worldPaused = !!m.wp;
}

// As a guest: something in the host's world hit us. Our own browser works
// out the block and the damage (and the death).
function guestHit(h) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const kind = ['melee', 'arrow', 'flame'].includes(h.kind) ? h.kind : 'melee';
  strike(player, { amount: Math.max(0, Math.min(200, n(h.amount))), dx: n(h.dx), dz: n(h.dz), by: null, kind });
}

function freeze() {
  player.primaryUp(true);
  player.secondary = false;
  player.keys.clear();
  player.padMove = null;
  player.frozen = true;
}

function say(msg) { netNote = msg; netNoteUntil = performance.now() + 6000; }

// In the game now (as host or guest): close the ENTERING page.
function inGame() {
  tries = 0;
  if (mode !== 'game') {
    mode = 'game';
    menu.close();
    player.frozen = false;
    capture();
  }
}

// Ask the server who runs the world, then run it or join whoever does.
async function enter() {
  const session = current;
  if (!session) return;
  tries++;
  const r = await lobby.claim(session.world.id);
  if (current !== session) return; // gave up meanwhile
  if (r.error) return failed(r.error);
  if (r.you) runWorld();
  else joinWorld(r.host);
}

function failed(why) {
  freeze();
  guest?.leave(); guest = null;
  host?.closeAll(); host = null;
  menu.notice(mode === 'game' ? 'DISCONNECTED' : "COULDN'T GO IN", why);
}

// We run the world. Taking over from a host who left: the NPCs carry on
// from where we last saw them.
function runWorld() {
  const { world, char } = current;
  if (mode === 'game') {
    npcs.forEach((n, i) => {
      const p = npcPuppets[i];
      if (p.pose && !p.pose.dead) { n.x = p.x; n.z = p.z; n.heading = p.h; }
    });
    say('THE HOST LEFT: YOU ARE RUNNING THE WORLD NOW');
  }
  others.clear();
  remotes.clear();
  host = new Host(lobby, world.id, char.name, cleanAppearance(char.look), {
    // Only members of the world get in (the server's list, fresh each time).
    async member(u) {
      const r = await getWorld(world.id);
      return !!r.world?.members.some((m) => m.username === u && m.char);
    },
    change() {},
  });
  inGame();
}

function joinWorld(hostName) {
  const { world, char } = current;
  others.clear();
  guest = new Guest(lobby, world.id, char.name, cleanAppearance(char.look), {
    welcome() {
      if (mode === 'game') say(`${hostName} IS RUNNING THE WORLD NOW`);
      inGame();
    },
    end(why, hostLeft) {
      guest = null;
      others.clear();
      if (hostLeft && current && tries < REJOIN_TRIES) {
        // Back in, staggered a little so one of us wins and the rest join them.
        setTimeout(enter, 300 + Math.random() * 1200);
        return;
      }
      failed(why);
    },
    world: guestWorld,
    hit: guestHit,
  });
  worldPaused = false;
  guest.ask(hostName);
}

const menu = new Menu(canvas, {
  // Go into `world` as `char` (their character in it).
  play(world, char) {
    current = { world, char };
    tries = 0;
    player.setLook(lookFor(char.look));
    applySave(char.state);
    if (!lobby) {
      lobby = new Lobby(account.username, account.token);
      // Our connection to the server dropped and came back: claim the
      // world again if we're running it (the server forgot), or join
      // whoever took it over meanwhile.
      lobby.transport.onReconnect = async () => {
        if (!host || !current) return;
        const r = await lobby.claim(current.world.id);
        if (r.error || r.you || !host) return;
        host.closeAll(); host = null;
        joinWorld(r.host);
      };
    }
    menu.open('waiting');
    enter();
  },
  cancelJoin() {
    current = null;
    guest?.leave(); guest = null;
    if (host) { host.closeAll(); host = null; lobby.release(); }
  },
  isGuest,
  worldPaused: () => everyonePaused(),
  world: () => current?.world ?? null,
  hostName: () => (host ? account.username : guest?.hostId ?? ''),
  players: () => [...others.values()].map((p) => p.name),
  touchShown: () => touch.wanted,
  resume() {
    menu.close();
    player.frozen = false;
    capture();
  },
  saveGame,
  toTitle() { leave(false); },
  async quit() {
    await Promise.race([saveGame(), new Promise((r) => setTimeout(r, 2500))]);
    leave(true);
  },
});

// Leave the world (others take over if we ran it) and go back to the title.
function leave() {
  guest?.leave();
  host?.closeAll();
  lobby?.release();
  current = null;
  location.reload();
}
window.addEventListener('pagehide', () => { host?.closeAll(); guest?.leave(); });
player.frozen = true;
menu.start(); // the login page first, unless still logged in

// Grab the mouse for looking (only works straight after a click or key).
function capture() {
  try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* fine */ }
}

function openPause() {
  if (mode !== 'game' || menu.active) return;
  freeze();
  menu.open('pause');
}

// Put the player where their character was saved (or at the spawn
// point, fresh: `st` is null for a new character).
function applySave(st) {
  player.respawn();
  if (!st) return;
  player.x = st.x; player.z = st.z;
  player.yaw = st.yaw; player.pitch = st.pitch ?? 0;
  player.heading = player.yaw + Math.PI;
  for (const k of ['health', 'stamina', 'mana']) if (st[k] > 0) player.stats[k] = Math.min(player.stats.max[k], st[k]);
  const w = WEAPONS.find((d) => d.id === st.weapon);
  if (w) player.equip(w);
  while (VIEWS.includes(st.view) && view.mode !== st.view) view.cycle();
  player.view = view.mode;
}

// The player's state for the save. Dead: you'd get up at the spawn point,
// fresh, so that's what's saved.
function snapshot() {
  const p = player, s = p.stats, dead = !p.alive;
  return {
    x: dead ? p.spawn.x : p.x, z: dead ? p.spawn.z : p.z,
    yaw: dead ? p.spawn.yaw : p.yaw, pitch: dead ? 0 : p.pitch,
    view: view.mode, weapon: p.weapon.id,
    health: dead ? s.max.health : s.health, stamina: dead ? s.max.stamina : s.stamina, mana: dead ? s.max.mana : s.mana,
  };
}

// Save the character into the world on the server. Resolves true if it
// worked. If the server says we're not in the world any more (the owner
// removed us, or deleted it), out we go.
async function saveGame(onExit = false) {
  if (mode !== 'game' || !current) return false;
  const { world, char } = current;
  char.state = snapshot();
  char.playTime = (char.playTime ?? 0) + sinceSave;
  sinceSave = 0;
  if (onExit) { saveOnExit(world.id, char.state, char.playTime); return true; }
  const r = await saveCharacter(world.id, char.state, char.playTime);
  if (r.status === 404 && current) {
    current = null;
    failed('YOU ARE NOT IN THIS WORLD ANY MORE');
  }
  return !r.error;
}

document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); });
window.addEventListener('pagehide', () => saveGame(true));

function updateHud(fps) {
  if (mode === 'title') {
    hudText.innerHTML = '<span class="dim">mouse, keyboard, gamepad or touch · worlds and saves are kept on the server</span>';
    return;
  }
  const s = renderer.settings;
  const flag = (code, name) => `<span class="${s[name] ? 'on' : 'off'}">[${code.slice(-1)}] ${name}</span>`;
  const look = player.locked ? 'Esc frees mouse' : 'click to look';
  const st = player.stats;
  const pools = `HP ${Math.ceil(st.health)} · ST ${Math.round(st.stamina)}${st.out.stamina ? ' (winded)' : ''} · MP ${Math.round(st.mana)}`;
  const fighting = npcs.filter((n) => n.foe === player).length;
  if (performance.now() > netNoteUntil) netNote = '';
  hudText.innerHTML =
    (netNote ? `<span style="color:#f97">${netNote}</span><br>` : '') +
    Object.entries(toggles).map(([c, n]) => flag(c, n)).join(' ') +
    ` <span class="dim">[V] view ${VIEWS.indexOf(view.mode) + 1}: ${VIEW_NAMES[view.mode]} · [Q] ${player.weapon.name} · [P] ${paused ? 'resume' : 'pause'} · ${fps} fps · ${renderer.stats.triangles} tris</span>` +
    (touch.wanted ? `<br><span class="dim">touch: left thumb move · ❚❚ pause · drag right side to look · ATTACK ${player.weapon.type === 'melee' ? 'swing' : 'hold + drag to aim, let go to ' + (player.weapon.type === 'rapid' ? 'lower (let go and tap again quickly to breathe fire)' : 'shoot') + ', drop on ✕ to cancel'}</span>` : '') +
    (gamepad.connected ? `<br><span class="dim">pad: L-stick move (L3 run) · R-stick look · RT ${player.weapon.type === 'melee' ? 'attack' : 'aim / fire'} · LT block · D-pad ◄► weapon · R3 view · Start pause</span>` : '') +
    (touch.wanted ? '' : `<br><span class="dim">WASD move · Shift run · mouse look (${look}) · ${player.weapon.hint} · Q / wheel switch weapon</span>`) +
    `<br><span class="dim">${pools} · headbands: none = weak, <span style="color:#d6ac2c">gold</span> = defensive, <span style="color:#d0281c">red</span> = hostile${fighting ? ` · <span style="color:#f77">${fighting} after you</span>` : ''}</span>`;
}

window.addEventListener('keydown', (e) => {
  if (toggles[e.code]) renderer.settings[toggles[e.code]] = !renderer.settings[toggles[e.code]];
  else if (e.code === 'KeyP' && !e.repeat) { if (menu.page === 'pause') menu.hooks.resume(); else openPause(); }
  else if (e.code === 'KeyV' && !e.repeat && !menu.active) cycleView();
});

function cycleView() {
  view.cycle();
  player.view = view.mode;
}
const padActions = { view: cycleView, pause: openPause };
const touch = new Touch(document.getElementById('stage'), player, padActions);

// Loose an arrow from `from` so it comes down on `target`: aimed straight
// at it with a little loft added so gravity brings it down right there.
// `f` is the aim direction, used if the target is right in your face.
function loose(shooter, power, from, target, f) {
  let d = [target[0] - from[0], target[1] - from[1], target[2] - from[2]];
  let len = Math.hypot(...d);
  // Something right in your face: just shoot straight along the aim.
  if (len < 1 || d[0] * f[0] + d[1] * f[1] + d[2] * f[2] < 0) { d = f; len = 1; }
  const speed = 16 + 36 * power;
  const t = len / speed;
  arrows.fire(from, [d[0] / len * speed, d[1] / len * speed + GRAVITY * t / 2, d[2] / len * speed],
    shooter, arrowDamage(shooter.weapon, power) * shooter.power);
}

// The player's arrow flies towards whatever is under the middle of the
// screen (so the reticle is honest at any range).
function playerLoose(power, eye, f) {
  const dist = rayDistance(eye, f, scene, isGuest() ? [] : npcs, view.distance + 0.3);
  loose(player, power, player.nock ?? player.eye(), [eye[0] + f[0] * dist, eye[1] + f[1] * dist, eye[2] + f[2] * dist], f);
}

// An NPC's arrow goes at its foe's chest, scattered more the further off
// the foe is.
function npcLoose(npc, power) {
  const from = npc.nock ?? [npc.x, 1.4, npc.z];
  const t = npc.aimTarget;
  const spread = 0.12 + 0.03 * Math.hypot(t[0] - npc.x, t[2] - npc.z);
  const target = [t[0] + (Math.random() - 0.5) * 2 * spread, t[1] + (Math.random() - 0.5) * 1.4 * spread, t[2] + (Math.random() - 0.5) * 2 * spread];
  const d = [target[0] - from[0], target[1] - from[1], target[2] - from[2]], l = Math.hypot(...d);
  loose(npc, power, from, target, [d[0] / l, d[1] / l, d[2] / l]);
}

// Where the middle of the screen is pointing, up to `reach` metres past the
// camera: the thing under the reticle, or that far along the aim.
function aimPoint(eye, f, reach) {
  const start = view.distance + 0.3;
  const dist = rayDistance(eye, f, scene, isGuest() ? [] : npcs, start, start + reach);
  return [eye[0] + f[0] * dist, eye[1] + f[1] * dist, eye[2] + f[2] * dist];
}

// Breathe fire this frame: from the glove towards what the reticle is over.
function breathe(dt, eye, f, targets) {
  const w = player.weapon;
  const from = player.muzzle ?? player.eye();
  const target = aimPoint(eye, f, w.range);
  let d = [target[0] - from[0], target[1] - from[1], target[2] - from[2]];
  const len = Math.hypot(...d);
  d = [d[0] / len, d[1] / len, d[2] / len];
  // Something right in your face: just go straight along the aim.
  if (len < 0.5 || d[0] * f[0] + d[1] * f[1] + d[2] * f[2] < 0.3) d = f;
  player.flames.fire(from, d, w.range, dt, scene, targets, player, w.damage * player.power);
}

// An NPC breathes fire at its foe.
function npcBreathe(dt, npc) {
  const w = npc.weapon;
  const from = npc.muzzle ?? [npc.x, 1.4, npc.z];
  const t = npc.aimTarget;
  const d = [t[0] - from[0], t[1] - from[1], t[2] - from[2]], l = Math.hypot(...d) || 1;
  npc.flames.fire(from, [d[0] / l, d[1] / l, d[2] / l], w.range, dt, scene, bodies.concat(remoteBodies()), npc, w.damage * npc.power);
}

// Aim reticle: four short ticks round the centre that close in as the
// weapon is readied (`close` 0..1), a centre dot when `full`, and orange
// while firing (`hot`).
function reticle({ close, full, hot }) {
  const W = renderer.width, cx = W >> 1, cy = renderer.height >> 1;
  const gap = Math.round(3 + 7 * (1 - close));
  const light = hot ? (time * 20 & 1 ? 0xff40a0ff : 0xff70d0ff) : full ? 0xffb0f0ff : 0xffe8f0f0, dark = 0xff202020;
  const put = (x, y, c) => { renderer.color[y * W + x] = c; };
  for (let i = 0; i < 4; i++) {
    put(cx - gap - i, cy, light); put(cx + gap + i, cy, light);
    put(cx, cy - gap - i, light); put(cx, cy + gap + i, light);
    put(cx - gap - i, cy + 1, dark); put(cx + gap + i, cy + 1, dark);
    put(cx + 1, cy - gap - i, dark); put(cx + 1, cy + gap + i, dark);
  }
  if (full) { put(cx, cy, light); put(cx + 1, cy + 1, dark); }
}

let time = 0, last = performance.now(), frames = 0, fpsTimer = 0, fps = 0;

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  menu.update(dt);
  paused = menu.active || testPause;
  // The menu reads the pad itself while it's up.
  if (!menu.active) gamepad.update(dt, player, padActions, paused);
  else player.padMove = null;
  touch.update(mode === 'game' && !menu.active, mode === 'game' && menu.page === 'settings');
  if (mode === 'title') { titleFrame(dt); return; }
  // With others in the world it doesn't stop for a menu (you just stand
  // there, open to attack) until everyone is in the menu.
  paused = testPause || everyonePaused();
  const asGuest = isGuest();
  // A guest's hits land on nothing for now (see above). Hosting, the NPCs'
  // hits can land on the other players too.
  const targets = asGuest ? [player] : bodies;
  const remoteList = remoteBodies();
  const npcTargets = remoteList.length ? bodies.concat(remoteList) : bodies;
  if (!paused) {
    sinceSave += dt;
    if (sinceSave >= AUTOSAVE && player.alive) saveGame();
    time += dt;
    for (const p of others.values()) p.update(dt);
    if (asGuest) for (const p of npcPuppets) p.update(dt);
    const otherCol = otherColliders();
    const npcCol = asGuest ? npcPuppets.filter((p) => p.visible && !p.pose.dead).map((p) => ({ type: 'circle', x: p.x, z: p.z, r: 0.3 })) : npcs.map((n) => n.collider);
    player.update(dt, scene.colliders.concat(npcCol, otherCol));
    playerCollider.x = player.x;
    playerCollider.z = player.z;
    playerCollider.r = player.alive ? 0.35 : 0;
    const dynamic = [playerCollider, ...npcs.map((n) => n.collider), ...otherCol];
    if (!asGuest) for (const npc of npcs) npc.update(dt, scene.colliders, dynamic, nearestPlayer(npc, remoteList));
    // Swings that connect this frame (anyone in a wedge in front, in reach).
    for (const b of targets) if (b.alive && b.control.struck) meleeStrike(b, b === player ? targets : npcTargets);
    // NPC arrows and fire.
    if (!asGuest) for (const npc of npcs) {
      const c = npc.control;
      if (c.shot && npc.alive && npc.aimTarget) npcLoose(npc, c.shot.power);
      c.shot = null;
      if (!npc.flames) continue;
      const firing = npc.alive && c.firing && c.aimAmt > 0.6 && !!npc.aimTarget;
      if (firing) npcBreathe(dt, npc);
      npc.flames.update(dt, scene, npcTargets, firing);
    }
    for (const npc of npcs) if (npc.vanished) { arrows.drop(npc.character); npc.vanished = false; }
    arrows.update(dt, scene, asGuest ? targets : npcTargets);
    hud.update(dt, player);
  }
  // Send poses (also while paused, so others see you standing there).
  netTimer += dt;
  if (netTimer >= NET_RATE) {
    netTimer = 0;
    if (host) hostTick();
    if (asGuest) guest.sendPose({ ...playerPose(player), pz: menu.active ? 1 : 0 });
  }

  // Aiming the bow from the free view borrows the shoulder view.
  view.aiming = player.aimView;
  player.view = view.active;
  const cam = view.update(paused ? 0 : dt, player, scene);
  const eye = cam.eye, f = cam.forward;
  const control = player.control;
  if (control.shot && !paused) playerLoose(control.shot.power, eye, f);
  control.shot = null;
  // Fire only once the arm is up, so it doesn't come out of a lowered hand.
  const firing = !paused && control.firing && control.aimAmt > 0.6;
  if (firing) breathe(dt, eye, f, targets);
  if (!paused) player.flames.update(dt, scene, targets, firing);
  renderer.lights.length = 0;
  player.flames.lights(renderer.lights);
  for (const npc of npcs) npc.flames?.lights(renderer.lights);
  fov += (FOV - control.zoom - fov) * Math.min(1, dt * 10);
  renderer.setCamera(lookAt(eye, [eye[0] + f[0], eye[1] + f[1], eye[2] + f[2]]), projFor(fov));

  renderer.clear();
  for (const obj of scene.objects) renderer.drawMesh(obj, worldModel);
  const spin = multiply(rotationY(time * 0.9), rotationX(time * 0.6));
  if (asGuest) for (const p of npcPuppets) p.draw(renderer, eye);
  else for (const npc of npcs) npc.draw(renderer, eye);
  for (const p of others.values()) p.draw(renderer, eye);
  player.draw(renderer, cam.firstPerson, cam.hideHead, eye);
  arrows.draw(renderer);
  renderer.drawMesh(scene.floater, multiply(translation(0, 1.9 + Math.sin(time * 1.5) * 0.12, 0), spin));
  // Fire last: it's added on top of everything else.
  for (const npc of npcs) npc.flames?.draw(renderer);
  player.flames.draw(renderer);
  for (const p of others.values()) p.label(renderer);
  if (!menu.active) hud.draw(renderer, player, asGuest ? [] : npcs);
  if (control.reticle && player.alive && !paused) reticle(control.reticle);
  menu.draw(renderer);
  finish(dt);
}

function finish(dt) {
  renderer.present();
  frames++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) { fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0; }
  updateHud(fps);
  requestAnimationFrame(frame);
}

// Behind the title menu: the camera drifts slowly round the courtyard. The
// world stands still (nobody walks, nobody fights) until you pick someone.
function titleFrame(dt) {
  time += dt;
  if (menu.page === 'look' && menu.look) { previewFrame(dt); return; }
  const a = time * 0.06 + 0.6, r = 9.5;
  const eye = [Math.sin(a) * r, 3.4, Math.cos(a) * r];
  renderer.lights.length = 0;
  renderer.setCamera(lookAt(eye, [0, 1.3, 0]), projFor(FOV));
  renderer.clear();
  for (const obj of scene.objects) renderer.drawMesh(obj, worldModel);
  for (const npc of npcs) npc.draw(renderer, eye);
  const spin = multiply(rotationY(time * 0.9), rotationX(time * 0.6));
  renderer.drawMesh(scene.floater, multiply(translation(0, 1.9 + Math.sin(time * 1.5) * 0.12, 0), spin));
  menu.draw(renderer);
  finish(dt);
}

// NEW CHARACTER's look page: the character being made stands in the
// courtyard by the spawn point, turning slowly from side to side, on the right of the screen
// (the options are on the left). Rebuilt whenever an option changes.
const PREVIEW = { x: 0, z: 12.6 };
let preview = null;      // { appearance, character }
let previewTurn = 0;
function previewFrame(dt) {
  if (!preview || !sameAppearance(preview.appearance, menu.look)) {
    const a = cleanAppearance(menu.look);
    preview = { appearance: a, character: dress(a) };
  }
  previewTurn += dt * 0.4;
  const c = preview.character, s = c.scale;
  const eye = [PREVIEW.x - 0.85, 1.2 * s + 0.05, PREVIEW.z + 2.3];
  renderer.lights.length = 0;
  renderer.setCamera(lookAt(eye, [PREVIEW.x - 0.85, 1.0 * s, PREVIEW.z]), projFor(FOV));
  renderer.clear();
  for (const obj of scene.objects) renderer.drawMesh(obj, worldModel);
  renderer.drawMesh(blobShadow(), translationXZ(PREVIEW.x, PREVIEW.z));
  c.pose({ walk: 0, run: 0, phase: 0, time, headYaw: Math.sin(time * 0.7) * 0.25, headPitch: 0, seed: preview.appearance.seed, attack: -1 });
  c.draw(renderer, PREVIEW.x, PREVIEW.z, Math.sin(previewTurn) * 2.1, 0);
  menu.draw(renderer);
  finish(dt);
}

requestAnimationFrame(frame);

// Small hook for automated checks: lets a test place the camera directly.
window.__w3dg = { player, renderer, scene, npcs, view, arrows, hud, WEAPONS, menu, others, net: () => ({ host, guest, current, remotes, paused }), setPaused: (p) => { testPause = p; } };
