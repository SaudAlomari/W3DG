// A world grown from its seed (see terrain.js), under a sky that turns from
// day to night and rains and storms (see sky.js), and you in it: seen from
// your own eyes, from just off your shoulder, or from a free chase camera
// (V cycles). No NPCs for now (the world itself comes first), but
// everything below still handles them.
//
// Everyone (you and the NPCs) is a "body" that can be hit: melee swings,
// arrows and flame all go through combat.js. Each frame, after everyone has
// moved and pressed their buttons, this turns swings into hits, shots into
// arrows and fire into flames, for the player and the NPCs alike.

import './cursor.js'; // hides the pointer while a gamepad is used
import { Renderer } from './renderer.js';
import { perspective, lookAt, identity } from './math.js';
import { World, setWorld, groundY, seedFromId, WORLD_HALF, BIOMES } from './terrain.js';
import { Sky, WEATHERS, DAY } from './sky.js';
import { isFree } from './collide.js';
import { Player } from './player.js';
import { ViewCamera, VIEWS, VIEW_NAMES, underCeiling } from './camera.js';
import { Arrows, rayDistance, GRAVITY } from './arrows.js';
import { meleeStrike, arrowDamage, strike } from './combat.js';
import { WEAPONS, weaponById } from './weapons.js';
import { ARMS, condition, strength, isArms, START_GEAR } from './gear.js';
import { Hud } from './hud.js';
import { Gamepad } from './gamepad.js';
import { Menu } from './menu.js';
import { Host, Guest } from './net.js';
import { Lobby } from './lobby.js';
import { account, isAdmin } from './account.js';
import { Puppet, playerPose, npcPose } from './puppet.js';
import { Character } from './character.js';
import { lookFor, cleanAppearance, sameAppearance } from './appearance.js';
import { blobShadow, translationXZ } from './npc.js';
import { getWorld, saveCharacter, saveOnExit, saveChangesOnExit, getChanges, saveChanges } from './worlds.js';
import './fullscreen.js';
import { Touch } from './touch.js';
import { MapView } from './mapview.js';
import { GameMenu } from './gamemenu.js';
import { Society } from './society.js';
import { Knowledge, SEEN } from './knowledge.js';
import { Bag, useItem, itemName, itemAbout, isItem } from './items.js';
import { Talk } from './talk.js';
import { Secrets } from './secrets.js';
import { Changes } from './changes.js';
import { Monsters, lootOf } from './monsters.js';
import { makeDungeon, makeIsland } from './pocket.js';
import { Wonders } from './wonders.js';
import { Ancients } from './ancients.js';
import { Flames } from './flames.js';
import { text as drawText, rgb } from './font.js';
import { Horse, HorsePuppet } from './horse.js';
import { drawTent, tentCollider, tentDoor } from './tent.js';
import { drawCompass } from './compass.js';
import { sfx, listen } from './sound.js';
import { Ambience } from './ambience.js';

const canvas = document.getElementById('screen');
const renderer = new Renderer(canvas);
renderer.fog.near = 3;
renderer.fog.far = 20;

// The title screen's world, until you go into one of yours.
const TITLE_SEED = 20261202;
let scene = new World(TITLE_SEED);
setWorld(scene);
const sky = new Sky();
sky.setSeed(TITLE_SEED);
const player = new Player(canvas, scene.spawn);
const FOV = 65; // degrees; aiming narrows it a little (weapon.zoom)
const projFor = (deg) => perspective((deg * Math.PI) / 180, canvas.width / canvas.height, renderer.near, 100);
let fov = FOV;
const worldModel = identity();
const view = new ViewCamera();
const arrows = new Arrows();
const hud = new Hud();
const gamepad = new Gamepad();
const mapView = new MapView();
// Tab / Start / ☰: the game menu (tabs; only MAP for now). The world keeps
// going behind it.
const gameMenu = new GameMenu(canvas, mapView);
gameMenu.onClose = () => closeGameMenu();

// The cast: the people of the world near the players (society.js), and
// whatever else lives near them. Whoever runs the world runs them.
const clock = () => {
  const t = sky.clock();
  return { hour: sky.tod * 24, day: Math.floor(t / DAY), hours: t / 60, wet: sky.rain > 0.35 };
};
let society = new Society(scene, clock);
society.player = player;
society.onRemove = (n) => arrows.drop(n.character);
let npcs = society.npcs;
let bodies = [player];
// What this character knows of the world and carries (kept in their save).
let knowledge = new Knowledge(scene.map);
const bag = new Bag();
let secrets = null;      // the world's secrets (made when going into it)
let rumours = [];
let ancients = null;     // the three ancient ruins and their lords (ancients.js)
// What players changed in the world (changes.js): kept by whoever runs it.
let changes = new Changes();
let changesSent = -1, changesSaved = 0;
let clockSaved = 0;          // the world's clock when its changes were last saved
society.changes = changes;
let monsters = null;     // who turns up in the wild (monsters.js; whoever runs the world)
// Down a dungeon or up on a sky island (pocket.js): `land` is what you walk
// on and bump into, the World or the pocket.
let land = scene;
let pocket = null, pocketBack = null;
const pockets = new Map();
const talk = new Talk(canvas);
let torch = 0;           // seconds of torchlight left
const NO_COLLIDERS = [];
let horse = null;        // your horse, if you've bought one (horse.js; kept in your save)
let dream = null;        // your respawn save: you as you last woke up (see Dying, below)
const horsePuppets = new Map(); // other players' horses, by their id
let sleepTime = 0;       // seconds asleep so far
// Your username (tents are kept by it). Offline tests have none.
const me = () => account.username ?? 'tester';
const playerCollider = { type: 'circle', x: 0, z: 0, r: 0.35 };

// Number keys toggle PS1 effects so the director can compare looks.
// (Letters are taken by WASD now.)
const toggles = { Digit1: 'jitter', Digit2: 'affine', Digit3: 'fog', Digit4: 'dither' };
const hudText = document.getElementById('hud');
let paused = false;      // a menu is up (or a test froze the world)
let testPause = false;
let testCam = null;     // { eye, at }: a test's camera, overriding the view

// --- Title menu, worlds and the pause menu (see menu.js, worlds.js) -------
//
// After logging in you pick a world (or add one, then make your character
// for it). Playing puts your character where they were last saved in that
// world. In game, P (or gamepad Select) brings up the pause menu, and Tab
// (or Start) the game menu (gamemenu.js). The game saves your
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
// and the damage. A guest's own blows, arrows and fire on the host's
// (hostile) NPCs are sent to the host, whose browser works them out, and
// what a guest kills is theirs (a gift back). Players can't hurt each other.
//
// Going in never just waits: every step has its own time limit (net.js,
// lobby.js), and on top of that the GOING IN page gives up after ENTER_WAIT
// seconds, with the reason and a RETRY. A host that vanished without
// leaving properly is noticed (no answer, no pings) and someone else takes
// the world over.

const NET_RATE = 1 / 15;            // seconds between pose updates
const REJOIN_TRIES = 4;             // goes at getting back in after the host leaves
const ENTER_WAIT = 50;              // seconds on the GOING IN page before giving up
let enterStatus = '';               // what going in is doing now (for the GOING IN page)
let enterStarted = 0;
let lobby = null;                   // made once logged in and going into a world
let host = null;                    // a Host, while running the world
let guest = null;                   // a Guest, while joining / joined
let tries = 0;
let netNote = '', netNoteUntil = 0; // a line under the game for a few seconds
let netTimer = 0;
const others = new Map();           // id -> Puppet: the other players
const npcPuppets = new Map();       // as a guest: NPC id -> Puppet
const otherColliders = () => [...others.values()].filter((p) => p.visible && !p.pose.fa && !p.pose.hd).map((p) => ({ type: 'circle', x: p.x, z: p.z, r: 0.35 }));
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
  get alive() { const p = this.puppet.pose; return this.puppet.visible && ('dd' in p ? !p.dd : !(p.fa > 0)); }
  get hidden() { return !!this.puppet.pose?.hd; }
  get attack() { return this.puppet.pose?.a ?? -1; }
  get weapon() { return weaponById(this.puppet.pose?.wp) ?? WEAPONS[0]; }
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
  let best = player, bd = player.alive && !player.hidden ? Math.hypot(player.x - npc.x, player.z - npc.z) : Infinity;
  for (const r of list) {
    if (r.hidden) continue;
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
// `armour`: what they wear (from their pose, `ar`), drawn in the cut for
// their body (appearance.js lookFor).
const dress = (a, armour = null) => { const l = lookFor(a, armour); return new Character(l, l.size); };
const armourId = (id) => (isArms(id) && ARMS[id].kind === 'a' ? id : null);
function otherPlayer(id, name, look, armour) {
  const a = cleanAppearance(look), ar = armourId(armour);
  let p = others.get(id);
  if (!p) {
    others.set(id, p = new Puppet(dress(a, ar), 11 + id, name));
    p.appearance = a; p.armour = ar;
  } else if (!sameAppearance(p.appearance, a) || p.armour !== ar) {
    p.setCharacter(dress(a, ar));
    p.appearance = a; p.armour = ar;
  }
  return p;
}

function hostTick() {
  for (const g of host.players) {
    if (!g.pose) continue;
    const p = otherPlayer(g.num, g.name, g.look, g.pose.ar);
    p.username = g.id;
    p.set(g.pose);
    if (remotes.get(g.num)?.puppet !== p) remotes.set(g.num, new RemoteBody(g.num, p));
  }
  for (const id of others.keys()) if (!host.players.some((g) => g.num === id)) others.delete(id);
  for (const id of remotes.keys()) if (!others.has(id)) remotes.delete(id);
  // A guest who walked off (or left) mid-talk lets the NPC go.
  for (const n of npcs) if (n.talking instanceof RemoteBody && (!remotes.has(n.talking.num) || Math.hypot(n.talking.x - n.x, n.talking.z - n.z) > 5)) n.talking = null;
  if (host.players.length && changesSent !== changes.version) {
    changesSent = changes.version;
    host.sendChanges(changes.save());
  }
  if (host.players.length) {
    // Each guest gets the NPCs near them.
    // (And the dead in any dungeon or sky island someone's in.)
    const all = [...npcs];
    for (const P of pockets.values()) all.push(...P.npcs);
    const poses = all.map((n) => [n, { ...npcPose(n), i: n.id, k: n.kindKey }]);
    host.broadcast(myPose(), (g) => {
      const at = g.pose;
      if (!at) return [];
      return poses.filter(([n]) => (n.x - at.x) ** 2 + (n.z - at.z) ** 2 < 46 * 46).map(([, q]) => q);
    }, everyonePaused(), sky.env(), { af: ancients?.info() ?? null });
  }
}

function guestWorld(m) {
  const seen = new Set();
  for (const pl of m.players ?? []) {
    seen.add(pl.id);
    const p = otherPlayer(pl.id, pl.name, pl.k, pl.s?.ar);
    p.username = typeof pl.u === 'string' ? pl.u : null;
    p.set(pl.s);
  }
  for (const id of others.keys()) if (!seen.has(id)) others.delete(id);
  const seenNpcs = new Set();
  for (const pose of Array.isArray(m.npcs) ? m.npcs : []) {
    if (!Number.isInteger(pose?.i)) continue;
    seenNpcs.add(pose.i);
    let pp = npcPuppets.get(pose.i);
    if (!pp) {
      const body = society.bodyFor(pose.i, pose.k);
      if (!body) continue;
      npcPuppets.set(pose.i, pp = new Puppet(body, pose.i % 997));
      pp.id = pose.i;
      pp.person = society.people.person(pose.i);
      pp.kind = pose.k ?? null;
    }
    pp.set(pose);
  }
  for (const id of npcPuppets.keys()) if (!seenNpcs.has(id)) npcPuppets.delete(id);
  worldPaused = !!m.wp;
  ancients?.setInfo(m.af);
  if (m.env && typeof m.env === 'object') sky.set(m.env);
}

// As a guest: something in the host's world hit us. Our own browser works
// out the block and the damage (and the death).
function guestHit(h) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const kind = ['melee', 'arrow', 'flame'].includes(h.kind) ? h.kind : 'melee';
  strike(player, { amount: Math.max(0, Math.min(200, n(h.amount))), dx: n(h.dx), dz: n(h.dz), by: null, kind });
}

// As a guest: the host's NPCs, as things our own blows, arrows and fire can
// land on. A hit is sent to the host, whose browser works it out (the
// NPC's block and armour, and its death); what it leaves comes back as a
// gift. Only hostile ones (combat.js canHurt; the host tells us which).
const r3 = (v) => Math.round(v * 1000) / 1000;
class PuppetBody {
  constructor(pp) { this.pp = pp; this.control = { struck: false }; }
  get x() { return this.pp.x; }
  get z() { return this.pp.z; }
  get heading() { return this.pp.h; }
  get character() { return this.pp.character; }
  get temper() { return ['weak', 'hostile', 'defensive'][this.pp.pose?.ho ?? 0] ?? 'weak'; }
  // For their health bar (hud.js).
  get stats() { return { health: this.pp.pose?.hl ?? 1, max: { health: 1 } }; }
  get barTimer() { return (this.pp.pose?.hl ?? 1) < 1 ? 1 : 0; }
  get fighting() { return !!this.pp.pose?.fo; }
  get alive() { const p = this.pp.pose; return this.pp.visible && !p.dead && !(p.fa > 0.5); }
  get blocking() { return false; }
  remote(hit) {
    guest?.sendAct({ k: 'hit', i: this.pp.id, amount: r3(hit.amount), dx: r3(hit.dx), dz: r3(hit.dz), kind: hit.kind });
    return hit.amount;
  }
  onHit() {}
}
// The host's NPCs as things to hit (as a guest, out in the world).
const hittable = () => (isGuest() ? [...npcPuppets.values()].map((pp) => (pp.body ??= new PuppetBody(pp))) : []);
// What the aim and arrows can land on.
const aimBodies = () => (isGuest() ? hittable() : castHere());

// Other players and (as a guest) the host's NPCs breathing fire: drawn
// from their poses (`fd`), for show (the burning is done where they're run).
function firePuppets() {
  const list = [...others.values()];
  if (isGuest()) list.push(...npcPuppets.values());
  return list;
}
function puppetFire(dt) {
  for (const p of firePuppets()) {
    const dir = p.visible ? p.pose.fd : null;
    const firing = Array.isArray(dir) && dir.length === 3 && dir.every(Number.isFinite) && !!p.muzzle;
    if (!firing && !p.flames) continue;
    p.flames ??= new Flames();
    if (firing) p.flames.fire(p.muzzle, dir, weaponById(p.pose.wp)?.range ?? 8, dt, land, [], p, 0);
    p.flames.update(dt, land, [], firing);
  }
}

// Hosting: one of the NPCs we run, in the world or a pocket, by its id.
function npcById(id) {
  const n = society.byId.get(id);
  if (n) return n;
  for (const P of pockets.values()) for (const m of P.npcs) if (m.id === id) return m;
  return null;
}

// Hosting: a guest did something to our world.
function guestAct(a, g) {
  if (!a || typeof a !== 'object') return;
  // Talking to one of our NPCs: it stands still and faces them.
  if (a.k === 'talk' && Number.isInteger(a.i)) {
    const npc = society.byId.get(a.i), by = remotes.get(g.num);
    if (!npc || !by) return;
    if (a.on) { if (!npc.talking) npc.talking = by; } else if (npc.talking === by) npc.talking = null;
    return;
  }
  if (a.k === 'summon' && [0, 1, 2].includes(a.i)) { ancients?.start(a.i); return; }
  if (a.k !== 'hit' || !Number.isInteger(a.i)) return;
  const npc = npcById(a.i), by = remotes.get(g.num);
  if (!npc || !npc.alive || !by || Math.hypot(npc.x - by.x, npc.z - by.z) > 20) return;
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const d = Math.hypot(n(a.dx), n(a.dz)) || 1;
  const kind = ['melee', 'arrow', 'flame'].includes(a.kind) ? a.kind : 'melee';
  strike(npc, { amount: Math.max(0, Math.min(120, n(a.amount))), dx: n(a.dx) / d, dz: n(a.dz) / d, by, kind });
}

// As a guest: what we got off something we killed in the host's world.
function takeGift(l) {
  if (!l || typeof l !== 'object') return;
  const got = [];
  for (const it of Array.isArray(l.items) ? l.items.slice(0, 6) : []) {
    if (!Array.isArray(it) || !isItem(it[0]) || !Number.isInteger(it[1]) || it[1] < 1 || it[1] > 5) continue;
    bag.add(it[0], it[1]); got.push(itemName(it[0], scene.map));
  }
  const c = Number.isInteger(l.coins) ? Math.max(0, Math.min(200, l.coins)) : 0;
  if (c) { bag.coins += c; got.push(`${c} COINS`); }
  if (got.length) tell(`YOU TAKE ${got.join(', ')}`);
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
  enterStatus = '';
  if (mode !== 'game') {
    mode = 'game';
    menu.close();
    player.frozen = false;
    capture();
  }
}

// Ask the server who runs the world, then run it or join whoever does.
// dead: the host we last asked, who never answered (the server then lets
// someone else take over sooner).
async function enter(dead = null) {
  const session = current;
  if (!session || host || guest) return;
  tries++;
  enterStatus = lobby.connected ? 'ASKING THE SERVER' : 'REACHING THE SERVER';
  const r = await lobby.claim(session.world.id, dead);
  if (current !== session || host || guest) return; // gave up (or got in) meanwhile
  if (r.error) return failed(r.error);
  if (r.you) runWorld();
  else joinWorld(r.host);
}

function failed(why) {
  freeze();
  guest?.leave(); guest = null;
  if (host) { host.closeAll(); host = null; lobby?.release(); }
  enterStatus = '';
  menu.notice(mode === 'game' ? 'DISCONNECTED' : "COULDN'T GO IN", why, current ? retry : null);
}

// Try going in again (RETRY on the DISCONNECTED / COULDN'T GO IN page).
function retry() {
  if (!current) return;
  mode = 'title';
  player.frozen = true;
  tries = 0;
  enterStarted = performance.now();
  menu.open('waiting');
  enter();
}

// Make sure the server still has us down as running the world (after our
// connection to it dropped, or the page was in the background): if someone
// else runs it now, join them instead.
async function recheck() {
  if (!host || !current) return;
  const session = current;
  const r = await lobby.claim(current.world.id, null, true);
  if (r.error || r.you || !host || current !== session) return;
  host.closeAll(); host = null;
  if (r.host === account.username) return failed('YOU WENT INTO THIS WORLD FROM SOMEWHERE ELSE');
  say(`${r.host} TOOK OVER THE WORLD`);
  joinWorld(r.host);
}

// Every second: give up on going in after ENTER_WAIT seconds.
setInterval(() => {
  if (!current || mode === 'game' || menu.page !== 'waiting') return;
  if (performance.now() - enterStarted > ENTER_WAIT * 1000) {
    failed(enterStatus ? `TIMED OUT ${enterStatus}` : 'TIMED OUT');
  }
}, 1000);

// We run the world. Taking over from a host who left: the NPCs carry on
// from where we last saw them.
function runWorld() {
  const { world, char } = current;
  const takeover = mode === 'game';
  // Already in (taking over from a host who left, or back after a dropped
  // connection): the clock we had carries on.
  const carried = takeover && (sky.synced || changes.loaded) ? sky.now : null;
  if (takeover) say('THE HOST LEFT: YOU ARE RUNNING THE WORLD NOW');
  npcPuppets.clear();
  others.clear();
  remotes.clear();
  host = new Host(lobby, world.id, char.name, cleanAppearance(char.look), {
    // Only members of the world get in (the server's list, fresh each time).
    async member(u) {
      const r = await getWorld(world.id);
      return !!r.world?.members.some((m) => m.username === u && m.char);
    },
    // Someone came in or left: everyone gets the world's changes again.
    change() { changesSent = -1; },
    // A guest changed something (lifted a curse, emptied a hoard, pitched
    // their tent: only ever their own).
    worldChange(c, from) {
      if (c?.t === 'tent') c.u = from;
      changes.apply(c, Math.floor(sky.clock() / DAY));
    },
    // A guest's admin command, for us or for another guest.
    command: (m) => remoteCommand(m),
    // A guest hit one of our NPCs, or woke an ancient lord.
    act: (a, g) => guestAct(a, g),
    shot: (a) => showShot(a),
  });
  getChanges(world.id).then((r) => {
    if (!current || current.world.id !== world.id) return;
    if (r.error) { inGame(); return; } // (nothing of the world's is saved till it loads)
    const mine = changes.save();
    changes.load(r.changes);
    // Anything that happened before it arrived counts too.
    for (const [k, d] of Object.entries(mine.d)) changes.dead[k] = d;
    for (const id of mine.c) changes.cleansed[id] = 1;
    for (const k of mine.l) changes.looted[k] = 1;
    for (const [i, d] of Object.entries(mine.k ?? {})) changes.lords[i] ??= d;
    // Our own tent, if we pitched or packed it before the save arrived.
    const pitched = mine.t[me()];
    const tentMoved = !!pitched || tentTouched;
    if (pitched) changes.tents[me()] = pitched; else if (tentTouched) delete changes.tents[me()];
    // The world's clock: where it was left (it only runs while someone
    // plays). Saves from before kept a shift over real time instead; a world
    // never saved starts on the morning of day 1.
    let t = changes.clock;
    if (t === null) t = r.changes ? Date.now() / 1000 + changes.oldShift + (sky.seed % DAY) : START_CLOCK;
    if (carried !== null) t = Math.max(t, carried);
    sky.setClock(t);
    if (carried === null) sky.fresh = true;
    changes.setClock(t);
    clockSaved = t;
    changes.loaded = true;
    changes.dirty = mine.c.length + mine.l.length + Object.keys(mine.d).length + Object.keys(mine.k ?? {}).length > 0 || tentMoved;
    inGame();
  });
  enterStatus = '';
  // Fresh in: in once the world's clock (and changes) are here.
  if (takeover) inGame(); else enterStatus = 'LOADING THE WORLD';
}

// A world's clock when it's first played: day 1, 08:00.
const START_CLOCK = DAY + DAY * 8 / 24;

function joinWorld(hostName) {
  const { world, char } = current;
  others.clear();
  guest = new Guest(lobby, world.id, char.name, cleanAppearance(char.look), {
    welcome() {
      if (mode === 'game') say(`${hostName} IS RUNNING THE WORLD NOW`);
      inGame();
    },
    connecting() { enterStatus = `CONNECTING TO ${hostName}`; },
    end(why, how) {
      guest = null;
      others.clear();
      if ((how === 'left' || how === 'silent') && current && tries < REJOIN_TRIES) {
        // Back in, staggered a little so one of us wins and the rest join them.
        if (mode === 'game') say(`${why}: GETTING BACK IN...`);
        enterStatus = 'TRYING AGAIN';
        setTimeout(() => enter(how === 'silent' ? hostName : null), 300 + Math.random() * 1200);
        return;
      }
      failed(why);
    },
    world: guestWorld,
    hit: guestHit,
    gift: (l) => takeGift(l),
    shot: (a) => showShot(a),
    changes: (c) => changes.load(c),
    command: (m) => remoteCommand(m),
  });
  worldPaused = false;
  sky.synced = false; // our own clock's sky until the host's arrives
  enterStatus = `ASKING ${hostName}`;
  guest.ask(hostName);
}

const menu = new Menu(canvas, {
  // Go into `world` as `char` (their character in it).
  play(world, char) {
    current = { world, char };
    tries = 0;
    enterStarted = performance.now();
    enterLand(world);
    myAppearance = char.look;
    dressedAs = undefined;
    applySave(char.state);
    if (!lobby) {
      lobby = new Lobby(account.username, account.token);
      // Our connection to the server dropped and came back: claim the
      // world again if we're running it (the server forgot), or join
      // whoever took it over meanwhile.
      lobby.transport.onReconnect = recheck;
      // The server gave our world to someone else (we looked gone).
      lobby.onLost = (id) => { if (host && current?.world.id === id) recheck(); };
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheck(); });
    }
    menu.open('waiting');
    enter();
  },
  cancelJoin() {
    current = null;
    enterStatus = '';
    guest?.leave(); guest = null;
    if (host) { host.closeAll(); host = null; lobby.release(); }
  },
  isGuest,
  enterStatus: () => (enterStatus ? `${enterStatus}${tries > 1 ? ` (TRY ${tries})` : ''}` : ''),
  enterSeconds: () => Math.floor((performance.now() - enterStarted) / 1000),
  worldPaused: () => everyonePaused(),
  world: () => current?.world ?? null,
  hostName: () => (host ? account.username : guest?.hostId ?? ''),
  players: () => [...others.values()].map((p) => p.name),
  touchShown: () => touch.wanted,
  resume() {
    menu.close();
    backToPlay();
  },
  saveGame,
  command: (line) => runCommand(line),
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

// A menu or a conversation just went away: back to playing, unless
// another is still up (a talk under the pause or game menu waits there
// and comes back when they close), which keeps you standing still.
function backToPlay() {
  gamepad.sync();
  if (menu.active || gameMenu.open || talk.open) return;
  player.frozen = false;
  capture();
}

function openPause() {
  if (mode !== 'game' || menu.active) return;
  gameMenu.hide();
  freeze();
  menu.open('pause');
}

// The game menu: you stop where you are (and let go of everything) while
// the world carries on round you; the mouse is freed for clicking tabs.
function openGameMenu(tab) {
  if (mode !== 'game' || menu.active) return;
  freeze();
  gameMenu.show(tab);
  if (document.pointerLockElement) document.exitPointerLock();
}
function closeGameMenu() {
  if (!gameMenu.open) return;
  gameMenu.hide();
  backToPlay();
}
function toggleGameMenu() {
  if (gameMenu.open) closeGameMenu(); else openGameMenu();
}

// The land of a world, from its seed (worlds made before seeds were kept
// get one from their id), with its sky.
function enterLand(world) {
  const seed = Number.isInteger(world.seed) ? world.seed : seedFromId(world.id);
  leavePocket(true);
  if (scene.seed !== seed >>> 0) {
    scene = new World(seed);
    setWorld(scene);
    society.clear();
    society = new Society(scene, clock);
    society.player = player;
    society.onRemove = (n) => arrows.drop(n.character);
    npcs = society.npcs;
    land = scene;
    pockets.clear();
  }
  changes = new Changes();
  tentTouched = false;
  society.changes = changes;
  society.onDeath = onDeath;
  secrets = new Secrets(scene, society.people);
  secrets.changes = changes;
  monsters = new Monsters(scene, society, secrets);
  ancients = new Ancients(scene, society.people, ancientCtx);
  rumours = secrets.rumours().concat(ancients.rumours());
  knowledge = new Knowledge(scene.map);
  player.spawn = scene.spawn;
  sky.setSeed(seed);
  sky.synced = false;
}

// Inside the world's edge (mountains rise there, and this is the wall).
const LIMIT = WORLD_HALF - 40; // 2008 m: as far as a save can hold
function keepInside(b) {
  b.x = Math.max(-LIMIT, Math.min(LIMIT, b.x));
  b.z = Math.max(-LIMIT, Math.min(LIMIT, b.z));
}

// Not standing inside a tree or a rock: step out to the nearest free spot
// (a save from before the land grew there, say).
function unstick() {
  scene.update(player.x, player.z, 0, player.x, player.z, 0);
  for (let r = 0; r < 12; r += 0.5) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const x = player.x + Math.cos(a) * r, z = player.z + Math.sin(a) * r;
      if (isFree(x, z, 0.45, scene.collidersAt(x, z))) { player.x = x; player.z = z; return; }
      if (r === 0) break;
    }
  }
}

// Put the player where their character was saved (or at the spawn
// point, fresh: `st` is null for a new character).
function applySave(st) {
  bag.load(st?.bag);
  gearUpdate();
  horse = Horse.load(st?.horse);
  player.mount = null; player.seat = 0;
  // Your waypoint on the map (and the compass), if you'd put one down.
  const wp = st?.wp;
  mapView.waypoint = Array.isArray(wp) && Number.isFinite(wp[0]) && Number.isFinite(wp[1]) ? { x: wp[0], z: wp[1] } : null;
  player.sleep = null; player.lie = 0; player.ghost = false; player.alt = 0;
  knowledge = new Knowledge(scene.map);
  knowledge.load(st?.know);
  // Where you wake up: your inn (or where you first woke up). A new
  // character starts in a village picked at random, knowing nothing else.
  const home = st?.home && Number.isFinite(st.home.x) ? st.home : null;
  if (home) player.spawn = { x: home.x, z: home.z, yaw: home.yaw ?? 0, place: home.place };
  else {
    const towns = scene.map.places.filter((p) => p.kind === 'village');
    const start = towns[Math.floor(Math.random() * towns.length)] ?? scene.home;
    player.spawn = scene.spawnAt(start, Math.random() * Math.PI * 2);
  }
  player.respawn();
  knowledge.visit(player.x, player.z);
  dream = null;
  if (!st) { dream = takeDream(false); return; }
  player.x = st.x; player.z = st.z;
  keepInside(player);
  unstick();
  player.yaw = st.yaw; player.pitch = st.pitch ?? 0;
  player.heading = player.yaw + Math.PI;
  for (const k of ['health', 'stamina', 'mana']) if (st[k] > 0) player.stats[k] = Math.min(player.stats.max[k], st[k]);
  while (VIEWS.includes(st.view) && view.mode !== st.view) view.cycle();
  player.view = view.mode;
  // Where you'd wake if you died: as you last woke up. Never slept yet:
  // as you are now (a new character: as you started).
  dream = okDream(st.dream) ?? takeDream(false);
}

// The player's state for the save. Dead: you'd get up at the spawn point,
// fresh, so that's what's saved.
function snapshot() {
  const p = player, s = p.stats, dead = !p.alive;
  const at = pocket && pocketBack ? pocketBack : p;
  const keep = {
    know: knowledge.save(), dream,
    ...(mapView.waypoint ? { wp: [Math.round(mapView.waypoint.x * 10) / 10, Math.round(mapView.waypoint.z * 10) / 10] } : {}),
  };
  // Dead: you'll wake as you last woke up, so that's what's saved.
  if (dead && dream) { const { tent, ...d } = dream; return { ...d, view: view.mode, ...keep }; }
  return {
    x: dead ? p.spawn.x : at.x, z: dead ? p.spawn.z : at.z,
    yaw: dead ? p.spawn.yaw : at.yaw, pitch: dead ? 0 : p.pitch,
    view: view.mode, weapon: p.weapon.id,
    health: dead ? s.max.health : s.health, stamina: dead ? s.max.stamina : s.stamina, mana: dead ? s.max.mana : s.mana,
    home: { x: p.spawn.x, z: p.spawn.z, yaw: p.spawn.yaw, place: p.spawn.place ?? -1 },
    bag: bag.save(),
    ...(horse ? { horse: horse.save() } : {}),
    ...keep,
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
  if (onExit) {
    saveOnExit(world.id, char.state, char.playTime);
    if (!isGuest() && changes.loaded) { changes.setClock(sky.now); saveChangesOnExit(world.id, changes.save()); }
    return true;
  }
  const saving = saveWorldChanges();
  const r = await saveCharacter(world.id, char.state, char.playTime);
  await saving;
  if (r.status === 404 && current) {
    current = null;
    failed('YOU ARE NOT IN THIS WORLD ANY MORE');
  }
  return !r.error;
}

document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); });
window.addEventListener('pagehide', () => saveGame(true));

// Where you are, for the HUD (for now, while the world is being built).
let whereAt = null, whereCache = '';
function whereText() {
  if (pocket) return pocket.dark ? 'underground' : 'in the sky';
  if (whereAt && Math.hypot(whereAt[0] - player.x, whereAt[1] - player.z) < 4) return whereCache;
  whereAt = [player.x, player.z];
  const w = scene.whereIs(player.x, player.z), p = w.place && knowledge.knows(w.place.id) ? w.place : null;
  const near = !p ? '' : w.distance < p.r + 10 ? `in ${p.name} (${p.kind})` : `${Math.round(w.distance)} m from ${p.name} (${p.kind})`;
  return (whereCache = `${w.region} · ${near}`);
}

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
    ` <span class="dim">[5] weather: ${sky.weatherName}${sky.forced || isGuest() ? '' : ' (auto)'} · [6] +2h · ${sky.clockText}</span><br>` +
    `<span class="dim">${whereText()} · [E] talk / read / use · [Tab] game menu · [M] map</span><br>` +
    ` <span class="dim">[V] view ${VIEWS.indexOf(view.mode) + 1}: ${VIEW_NAMES[view.mode]} · [Q] ${player.weapon.name} · [P] ${paused ? 'resume' : 'pause'} · ${fps} fps · ${renderer.stats.triangles} tris</span>` +
    (touch.wanted ? `<br><span class="dim">touch: left thumb move · ❚❚ pause · ☰ game menu · drag right side to look · ATTACK ${player.weapon.type === 'melee' ? 'swing' : 'hold + drag to aim, let go to ' + (player.weapon.type === 'rapid' ? 'lower (let go and tap again quickly to breathe fire)' : 'shoot') + ', drop on ✕ to cancel'}</span>` : '') +
    (gamepad.connected ? `<br><span class="dim">pad: L-stick move (L3 run) · R-stick look · RT ${player.weapon.type === 'melee' ? 'attack' : 'aim / fire'} · LT block · D-pad ◄► weapon · R3 view · Start game menu · Select pause</span>` : '') +
    (touch.wanted ? '' : `<br><span class="dim">WASD move · Shift run · mouse look (${look}) · ${player.weapon.hint} · Q / wheel switch weapon</span>`) +
    `<br><span class="dim">${pools}${npcs.length ? ` · headbands: none = weak, <span style="color:#d6ac2c">gold</span> = defensive, <span style="color:#d0281c">red</span> = hostile` : ''}${fighting ? ` · <span style="color:#f77">${fighting} after you</span>` : ''}</span>`;
}

window.addEventListener('keydown', (e) => {
  if (toggles[e.code]) renderer.settings[toggles[e.code]] = !renderer.settings[toggles[e.code]];
  else if (e.code === 'KeyP' && !e.repeat) { if (menu.page === 'pause') menu.hooks.resume(); else openPause(); }
  else if (e.code === 'KeyV' && !e.repeat && !menu.active && !gameMenu.open) cycleView();
  else if (e.code === 'Digit5' && !e.repeat && mode === 'game') changeWeather();
  else if (e.code === 'Digit6' && !e.repeat && mode === 'game') skipTime();
  else if (mode !== 'game' || menu.active) return;
  // Talking (and no game menu over it): the list. Tab / M bring the game
  // menu up over the talk, which waits under it.
  else if (talk.open && !gameMenu.open && e.code !== 'Tab' && e.code !== 'KeyM') {
    if (e.code === 'ArrowUp' || e.code === 'KeyW') talk.move(-1);
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') talk.move(1);
    else if ((e.code === 'KeyE' || e.code === 'Enter' || e.code === 'Space') && !e.repeat) talk.choose();
    else if (e.code === 'Escape') { e.preventDefault(); talk.close(); }
    return;
  }
  else if (e.code === 'KeyE' && !e.repeat && !gameMenu.open) use();
  else if (e.code === 'Tab') { e.preventDefault(); if (!e.repeat) toggleGameMenu(); }
  else if (e.code === 'KeyM' && !e.repeat) {
    if (!gameMenu.open) openGameMenu('map');
    else if (gameMenu.tabId === 'map') closeGameMenu();
    else gameMenu.show('map');
  } else if (!gameMenu.open) return;
  else if (e.code === 'Escape') closeGameMenu();
  else if (e.code === 'KeyQ' || e.code === 'ArrowLeft') gameMenu.step(-1);
  else if (e.code === 'KeyE' || e.code === 'ArrowRight') gameMenu.step(1);
  else if (gameMenu.tabId === 'bag') {
    if (e.code === 'ArrowUp' || e.code === 'KeyW') gameMenu.bagMove(-1);
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') gameMenu.bagMove(1);
    else if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) gameMenu.bagUse();
  }
  else if (gameMenu.tabId !== 'map') return;
  else if (e.code === 'Equal' || e.code === 'NumpadAdd') mapView.zoomBy(1.5);
  else if (e.code === 'Minus' || e.code === 'NumpadSubtract') mapView.zoomBy(1 / 1.5);
});

// Testing the sky: [5] picks the weather (clear, rain, storm, then back to
// the world's own schedule), [6] jumps two hours ahead. Only whoever runs
// the world can (everyone else gets their sky).
function changeWeather() {
  if (isGuest()) { say('ONLY THE HOST CAN CHANGE THE WEATHER'); return; }
  const order = [null, ...WEATHERS];
  sky.forced = order[(order.indexOf(sky.forced) + 1) % order.length];
  say(sky.forced ? `WEATHER: ${sky.forced.toUpperCase()}` : 'WEATHER: THE WORLD\'S OWN AGAIN');
}
function skipTime() {
  if (isGuest()) { say('ONLY THE HOST CAN CHANGE THE TIME'); return; }
  sky.setClock(sky.now + DAY / 12);
  changes.setClock(sky.now);
  changes.touch();
}

function cycleView() {
  view.cycle();
  player.view = view.mode;
}
const padActions = {
  view: cycleView, pause: openPause, menu: toggleGameMenu, tab: (d) => gameMenu.step(d),
  // On the MAP tab: R3 zooms (2x, 3x, 1x), the right stick moves the view.
  mapZoom: () => { if (gameMenu.tabId === 'map') mapView.cycleZoom(player); },
  mapPan: (dx, dy) => { if (gameMenu.tabId === 'map') mapView.pan(dx, dy); },
  // On the MAP tab: the left stick moves a cursor, A puts a waypoint there
  // (or takes it away).
  mapCursor: (dx, dy) => { if (gameMenu.tabId === 'map') mapView.moveCursor(dx, dy, player); },
  menuMove: (d) => { if (gameMenu.tabId === 'bag') gameMenu.bagMove(d); },
  menuPick: () => {
    if (gameMenu.tabId === 'bag') gameMenu.bagUse();
    else if (gameMenu.tabId === 'map') mapView.pickAtCursor(player);
  },
  use: () => use(),
  talkMove: (d) => talk.move(d),
  talkPick: () => talk.choose(),
  talkClose: () => talk.close(),
};
const touch = new Touch(document.getElementById('stage'), player, padActions);

// --- Talking, reading, opening (E / A / the touch USE button) --------------
//
// Whatever's in front of you and close enough: a person to talk to, a
// signpost to read (and, see secrets / dungeon, doors and the like). The
// prompt for it shows at the bottom of the screen.

const extraUses = [];    // more things to use: () => [{ label, x, z, act, reach }] (dungeons and secrets)
let useTarget = null;
let say2 = '', say2Until = 0;  // a line in the frame (what you found, what happened)
function tell(msg, secs = 4) { say2 = msg; say2Until = performance.now() + secs * 1000; }

function findUse() {
  if (mode !== 'game' || !player.alive || talk.open) return null;
  // Asleep: the one thing to do is get up. On your horse: get off.
  if (player.sleep) return { label: 'GET UP', act: () => getUp() };
  if (player.mount) return { label: 'DISMOUNT', act: () => dismount() };
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  let best = null, bd = Infinity;
  const consider = (o, reach = 2.4, cone = 0.85) => {
    const dx = o.x - player.x, dz = o.z - player.z, d = Math.hypot(dx, dz);
    if (d > reach) return;
    if (d > 0.6 && (dx * fx + dz * fz) / d < Math.cos(cone)) return;
    if (d < bd) { bd = d; best = o; }
  };
  const asGuest = isGuest();
  // (Not anyone asleep in bed: they don't talk till they're woken.)
  const folk = asGuest ? [...npcPuppets.values()].filter((p) => p.person && p.visible && !p.pose.dead && !(p.pose.fa > 0.3))
    : npcs.filter((n) => n.person && n.alive && !(n.lying > 0.3));
  for (const n of folk) {
    if (n.person.job === 'outlaw' || n.foe === player) continue;
    consider({ x: n.x, z: n.z, label: `TALK TO ${n.person.first}`, act: () => startTalk(n) });
  }
  for (const place of scene.map.places) {
    if ((place.kind !== 'village' && place.kind !== 'city') || Math.hypot(place.x - player.x, place.z - player.z) > place.r + 30) continue;
    for (const sign of scene.layout(place).town.signs) consider({ x: sign.x, z: sign.z, label: 'READ THE SIGNPOST', act: () => startTalk(null, sign) }, 2.2, 1.2);
    if (!pocket) for (const bed of bedsNear(place)) consider(bed, 1.9, 1.0);
  }
  if (!pocket) {
    const mine = changes.tents[me()];
    if (mine) consider({ x: mine[0], z: mine[1], label: 'YOUR TENT', act: () => tentPanel(mine) }, 2.9, 1.0);
    if (horse && !player.ghost) consider({ x: horse.x, z: horse.z, label: `YOUR HORSE`, act: () => horsePanel() }, 2.6, 0.9);
  }
  for (const more of extraUses) for (const o of more()) consider(o, o.reach ?? 2.6, o.cone ?? 1.0);
  return best;
}

function use() {
  const u = findUse();
  if (u) u.act();
}

// Talk to `npc` (an NPC, or a puppet of one as a guest), or read `sign`.
function startTalk(npc, sign = null) {
  freeze();
  if (document.pointerLockElement) document.exitPointerLock();
  if (npc && !isGuest()) npc.talking = player;
  // (As a guest, the host's NPC is told to stop and face us.)
  if (npc && isGuest() && Number.isInteger(npc.id)) guest.sendAct({ k: 'talk', i: npc.id, on: 1 });
  const person = npc?.person ?? null;
  let tick = 0;
  talk.start({
    person, sign, map: scene.map, knowledge, bag, rumours,
    hour: sky.tod * 24, day: Math.floor(sky.clock() / DAY), lying: !!npc?.lying,
    wanted: person ? society.isWanted(person.place) : false,
    others: [...others.values()].filter((o) => o.visible).map((o) => ({ name: o.name, x: o.x, z: o.z })),
    tick: () => ++tick + Math.floor(performance.now() / 1000),
    rest: () => {
      const s = player.stats;
      s.health = s.max.health; s.stamina = s.max.stamina; s.mana = s.max.mana;
      const place = scene.map.places[person.place];
      player.spawn = { x: player.x, z: player.z, yaw: player.yaw, place: place.id };
      saveGame();
    },
    changed: () => {},
    hasHorse: () => !!horse,
    buyHorse,
    books: (p) => ancients?.booksAt(p) ?? [],
    onClose: () => {
      if (npc && !isGuest()) npc.talking = null;
      if (npc && isGuest() && Number.isInteger(npc.id)) guest.sendAct({ k: 'talk', i: npc.id, on: 0 });
      talking = null;
      backToPlay();
    },
  });
  talking = npc;
}
let talking = null;      // who we're talking to

// A few things to do with something that isn't a person (your tent, your
// horse): a panel like talking's.
function openPanel(title, said, options) {
  freeze();
  if (document.pointerLockElement) document.exitPointerLock();
  talk.start({
    panel: { title, said, options: [...options, { label: 'LEAVE', act: () => {} }] },
    onClose: () => { talking = null; backToPlay(); },
  });
  talking = null;
}

// --- Sleeping -----------------------------------------------------------------
//
// From sunset (18:00) to sunrise (06:00) you can lie down on any bed no one
// in town sleeps in (a bed of someone dead and buried counts as free), or in
// your tent. Asleep, the screen goes dark; when everyone in the world is
// asleep (on your own: just you), whoever runs the world moves its clock on
// to sunrise, and everyone wakes, rested. Until then you lie there, and E
// (or A) gets you up again. Something hitting you wakes you too. In a tent
// nothing can find you; in a bed in town, a hostile thing still can.

// The beds in `place` (a town) that are free, and the taken ones (which
// just say whose they are), as things to use.
function bedsNear(place) {
  if (Math.hypot(place.x - player.x, place.z - player.z) > place.r + 20) return [];
  const town = scene.layout(place).town;
  const { folk } = society.people.of(place);
  const out = [];
  for (const b of town.buildings) {
    for (const spot of b.spots?.bed ?? []) {
      if ((spot.x - player.x) ** 2 + (spot.z - player.z) ** 2 > 9) continue;
      const owner = folk.find((p) => p.bed && Math.abs(p.bed.x - spot.x) < 0.05 && Math.abs(p.bed.z - spot.z) < 0.05 && !society.isDead(p.id));
      if (owner) out.push({ x: spot.x, z: spot.z, label: `${owner.first}'S BED`, act: () => tell(`THIS IS ${owner.name}'S BED. FIND ONE NO ONE SLEEPS IN.`) });
      else out.push({ x: spot.x, z: spot.z, label: sky.night ? 'SLEEP' : 'SLEEP (AFTER SUNSET)', act: () => trySleep({ x: spot.x, z: spot.z, a: spot.a, lift: 0.55, tent: false, out: { x: player.x, z: player.z } }) });
    }
  }
  return out;
}

function trySleep(spot) {
  if (!sky.night) return tell(`TOO EARLY TO SLEEP: ${sky.clockText}. YOU CAN SLEEP FROM SUNSET (18:00).`, 5);
  if (npcs.some((n) => n.foe === player && n.alive)) return tell("YOU CAN'T SLEEP: SOMETHING IS AFTER YOU.");
  // As a guest: anything hostile fighting close by.
  if (hittable().some((b) => b.alive && b.temper === 'hostile' && b.fighting && Math.hypot(b.x - player.x, b.z - player.z) < 25)) return tell("YOU CAN'T SLEEP: SOMETHING IS AFTER YOU.");
  closeGameMenu();
  player.liedown(spot);
  sleepTime = 0;
}

function getUp() {
  player.wake();
  sleepTime = 0;
}

// Players in the world, and how many of them are asleep (you included).
function sleepers() {
  const list = [...others.values()].filter((p) => p.visible);
  return { all: list.length + 1, asleep: list.filter((p) => p.pose.sl).length + (player.sleep && player.lie > 0.8 ? 1 : 0) };
}

// Each frame while asleep.
function sleeping(dt, asGuest) {
  if (!player.sleep) { sleepTime = 0; return; }
  sleepTime += dt;
  // Morning (the world's clock was moved on, or it just got light): up.
  if (!sky.night && sleepTime > 1) {
    const s = player.stats;
    s.health = s.max.health; s.stamina = s.max.stamina; s.mana = s.max.mana;
    getUp();
    tell('YOU WAKE AT SUNRISE, RESTED.', 5);
    // If you die from here on, you wake up here again, just like this.
    dream = takeDream(true);
    saveGame();
    return;
  }
  // Whoever runs the world moves the clock on once everyone is asleep.
  if (!asGuest && sleepTime > 2.5 && (!host || host.allAsleep) && sleepers().asleep >= sleepers().all) {
    sky.setClock(sky.now + sky.untilSunrise() + 3); // (a second of clock is a minute of the day)
    changes.setClock(sky.now);
    changes.touch();
    sky.tick(0, false);
  }
}

// The dark over the screen while you sleep, and what you're waiting for.
function drawSleep() {
  const k = player.lie * Math.min(1, sleepTime / 2) * 0.88;
  if (k <= 0) return;
  const c = renderer.color, m = 1 - k;
  for (let i = 0; i < c.length; i++) {
    const v = c[i];
    c[i] = (0xff000000 | ((((v >> 16) & 255) * m) << 16) | ((((v >> 8) & 255) * m * 0.95) << 8) | (((v & 255) * m * 0.9) | 0)) >>> 0;
  }
  if (!player.sleep) return;
  const W = renderer.width, { all, asleep } = sleepers();
  drawText(renderer, 'Z z z', W / 2, 92, 2, rgb(200, 196, 230), { align: 'center' });
  drawText(renderer, sky.night ? (all > 1 && asleep < all ? `WAITING FOR EVERYONE TO SLEEP (${asleep}/${all})` : 'SLEEPING TILL SUNRISE...') : 'MORNING', W / 2, 116, 1, rgb(220, 214, 196), { align: 'center' });
  if (player.sleep.tent) drawText(renderer, 'SAFE IN YOUR TENT', W / 2, 128, 1, rgb(150, 160, 130), { align: 'center' });
}

// --- Tents (tent.js) -------------------------------------------------------------

let tentTouched = false;   // pitched or packed before the world's changes arrived

// Use a tent from the bag: pitch it a couple of metres in front of you,
// its door facing you. { ok, said }.
function pitchTent() {
  if (pocket) return { ok: false, said: 'NO ROOM FOR A TENT HERE' };
  if (player.mount) return { ok: false, said: 'GET DOWN FROM YOUR HORSE FIRST' };
  if (changes.tents[me()]) return { ok: false, said: 'YOUR TENT IS UP ALREADY. PACK IT UP FIRST.' };
  if (indoors()) return { ok: false, said: 'NOT INDOORS' };
  const x = player.x - Math.sin(player.yaw) * 2.3, z = player.z - Math.cos(player.yaw) * 2.3;
  if (!isFree(x, z, 1.35, scene.collidersAt(x, z).concat(tentColliders(x, z)))) return { ok: false, said: 'NO ROOM HERE: FIND OPEN GROUND' };
  const a = Math.atan2(player.x - x, player.z - z);
  changed({ t: 'tent', u: me(), at: [x, z, a] });
  tentTouched = true;
  return { ok: true, said: 'YOU PITCH YOUR TENT' };
}

function packTent() {
  if (!changes.tents[me()]) return;
  changed({ t: 'tent', u: me(), at: null });
  tentTouched = true;
  bag.add('tent');
  tell('YOU PACK UP YOUR TENT. IT IS IN YOUR BAG.');
}

function tentPanel(t) {
  openPanel('YOUR TENT', sky.night ? 'A DRY PLACE TO SLEEP. NOTHING WILL FIND YOU IN HERE.' : `YOU CAN SLEEP IN IT FROM SUNSET (NOW ${sky.clockText}).`, [
    { label: sky.night ? 'SLEEP IN IT' : 'SLEEP IN IT (AFTER SUNSET)', act: () => trySleep({ x: t[0], z: t[1], a: t[2] + Math.PI, lift: 0.05, tent: true, out: tentDoor(t) }) },
    { label: 'PACK IT UP', act: () => packTent() },
  ]);
}

// Everyone's tents near (x, z), as things to bump into.
function tentColliders(x, z, r = 24) {
  const out = [];
  if (pocket) return out;
  for (const t of Object.values(changes.tents)) if (Math.abs(t[0] - x) < r && Math.abs(t[1] - z) < r) out.push(tentCollider(t));
  return out;
}

// Under a roof (in a house, the tavern, the chapel...).
function indoors() {
  return !pocket && land.ceilings.some((c) => underCeiling(c, player.x, player.z));
}

// --- Waypoint and compass (mapview.js, compass.js) --------------------------------
//
// A waypoint is put down on the MAP tab (right click, a long press, or A on
// the pad's cursor; the same again on it takes it away). The compass, top
// right, shows it and the places you know of nearby. Getting there takes it
// away too.

const WAYPOINT_REACHED = 8; // metres
function reachWaypoint() {
  const w = mapView.waypoint;
  if (!w || pocket || Math.hypot(w.x - player.x, w.z - player.z) > WAYPOINT_REACHED) return;
  mapView.waypoint = null;
  tell('YOU REACHED YOUR WAYPOINT');
}

// --- Horses (horse.js) -----------------------------------------------------------

function buyHorse() {
  horse = new Horse();
  horse.bring(player, horseColliders);
  saveGame();
}

const horseColliders = (x, z) => scene.collidersAt(x, z).concat(tentColliders(x, z, 6));

function horsePanel() {
  openPanel(`YOUR ${horse.name}`, horse.waiting ? 'IT WAITS WHERE YOU LEFT IT.' : 'IT FOLLOWS YOU EVERYWHERE BUT INDOORS.', [
    { label: 'RIDE', act: () => mountHorse() },
    horse.waiting ? { label: 'FOLLOW ME', act: () => { horse.waiting = false; tell('YOUR HORSE FOLLOWS YOU'); } }
      : { label: 'WAIT HERE', act: () => { horse.waiting = true; tell('YOUR HORSE WAITS HERE'); } },
  ]);
}

// Up into the saddle: you steer it now (player.js ride), till you get off
// (E / A / USE: DISMOUNT). It goes where you go, but not indoors.
function mountHorse() {
  if (!horse || player.mount || !player.alive || player.sleep || player.ghost || pocket) return;
  horse.waiting = false;
  horse.ridden = true;
  player.mount = horse;
  player.equip(player.weapon); // (stops any swing in progress: no melee from the saddle)
  player.x = horse.x; player.z = horse.z;
  player.heading = horse.heading;
  player.yaw = horse.heading - Math.PI;
  player.pitch = 0;
  tell('YOU MOUNT YOUR HORSE');
}

// Off again, beside it (on its left, or its right, or wherever there's room).
// `quiet`: no message (going somewhere else, or fallen).
function dismount(quiet = false) {
  if (!player.mount) return;
  const h = player.mount;
  player.mount = null;
  player.seat = 0;
  h.ridden = false;
  const cols = land.colliders.concat(tentColliders(h.x, h.z));
  for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI, 0]) {
    const x = h.x + Math.sin(h.heading + a) * 1.05, z = h.z + Math.cos(h.heading + a) * 1.05;
    if (isFree(x, z, 0.4, cols) && !land.ceilings?.some((c) => underCeiling(c, x, z))) { player.x = x; player.z = z; break; }
  }
  if (!quiet) tell('YOU GET DOWN FROM YOUR HORSE');
}

// Your pose for the others: your horse goes with it.
function myPose() {
  return { ...playerPose(player), hs: horse ? horse.pose() : null, ...(pocket ? { pk: pocket.key } : {}) };
}

// Other players' horses, from their poses.
function updateHorsePuppets(dt) {
  for (const [id, p] of others) {
    const hs = p.visible && Array.isArray(p.pose?.hs) ? p.pose.hs : null;
    let h = horsePuppets.get(id);
    if (!hs) { horsePuppets.delete(id); continue; }
    if (!h || h.coat !== hs[6]) horsePuppets.set(id, h = new HorsePuppet(Number.isInteger(hs[6]) ? hs[6] : 0));
    h.set(hs);
    h.update(dt);
    // Ridden: right under its rider.
    if (p.pose.rd) { h.x = p.x; h.z = p.z; h.h = p.h; }
  }
  for (const id of horsePuppets.keys()) if (!others.has(id)) horsePuppets.delete(id);
}

// --- The command block (admins: pause menu > COMMAND BLOCK) ---------------------

const COMMANDS = [
  ['HELP()', 'LISTS THE COMMANDS'],
  ['ADDGOLD(N)', 'GIVES YOU N COINS (N<0 TAKES)'],
  ['GHOST(USERNAME)', 'GHOST MODE ON/OFF FOR THEM: NO'],
  ['', 'WALLS, UNSEEN, FLY WHERE YOU LOOK'],
  ['', '(SPACE UP, C DOWN). GHOST() IS YOU'],
  ['UNLOCKMAP()', 'SHOWS YOU THE WHOLE MAP: ALL LAND'],
  ['', 'AND EVERY PLACE (KEPT IN YOUR SAVE)'],
  ['ANCIENTS()', 'FOR TESTING THE ANCIENT LORDS: YOU'],
  ['', 'CAN READ ALL 3 TONGUES, GET EVERY'],
  ['', 'OFFERING, AND THE 3 RUINS GO ON'],
  ['', 'YOUR MAP'],
]

// Run a line typed into the command block: what it said back (lines).
async function runCommand(line) {
  if (account.role !== 'admin' && account.username) return ['ADMINS ONLY'];
  const m = /^\s*([a-z]+)\s*\(\s*([^)]*?)\s*\)\s*;?\s*$/i.exec(line);
  if (!m) return ['NOT A COMMAND. TRY HELP()'];
  const name = m[1].toLowerCase(), arg = m[2];
  if (name === 'help') return COMMANDS.map(([c, d]) => `${c.padEnd(16)}${d}`);
  if (name === 'addgold') {
    if (!/^[-+]?\d{1,6}$/.test(arg)) return ['ADDGOLD(N): N IS A WHOLE NUMBER'];
    const n = parseInt(arg, 10), before = bag.coins;
    bag.coins = Math.max(0, Math.min(99999, bag.coins + n));
    return [`${bag.coins - before >= 0 ? 'ADDED' : 'TOOK'} ${Math.abs(bag.coins - before)} COINS. YOU HAVE ${bag.coins}.`];
  }
  if (name === 'ghost') {
    const who = (arg || me()).toLowerCase();
    if (!/^[a-z0-9_-]{3,16}$/.test(who)) return ['GHOST(USERNAME): THEIR USERNAME'];
    if (who === me()) { toggleGhost(); return [`GHOST MODE ${player.ghost ? 'ON' : 'OFF'} FOR YOU`]; }
    const there = [...others.values()].some((p) => p.username === who);
    if (!there) return [`${who} IS NOT IN THIS WORLD NOW`];
    if (host) host.command(who, { cmd: { c: 'ghost' }, by: me() });
    else if (isGuest()) guest.sendCommand({ c: 'ghost' }, who);
    return [`GHOST MODE SWITCHED FOR ${who}`];
  }
  if (name === 'unlockmap') {
    if (arg) return ['UNLOCKMAP() TAKES NOTHING IN THE BRACKETS'];
    const n = knowledge.unlockAll();
    const saved = await saveGame();
    return [`THE WHOLE MAP IS YOURS: ${scene.map.places.length} PLACES (${n} NEW).`, saved ? 'SAVED.' : 'IT SAVES WITH YOUR NEXT SAVE.'];
  }
  if (name === 'ancients') {
    if (arg) return ['ANCIENTS() TAKES NOTHING IN THE BRACKETS'];
    if (!ancients) return ['NOT IN A WORLD'];
    const out = [];
    for (const L of ancients.lords) {
      knowledge.learnTongue(L.style);
      for (const [id, n] of L.recipe) bag.add(id, n);
      const site = ancients.sites[L.style];
      if (site) knowledge.learn(site.id, SEEN, true);
      out.push(`${site?.name ?? '?'}: ${L.recipe.map(([id, n]) => `${n} ${itemName(id, scene.map)}`).join(', ')}`);
    }
    const saved = await saveGame();
    return ['YOU CAN READ ALL THREE TONGUES NOW. IN YOUR BAG:', ...out, saved ? 'SAVED.' : 'IT SAVES WITH YOUR NEXT SAVE.'];
  }
  return [`NO COMMAND ${name}(). TRY HELP()`];
}

function toggleGhost() {
  player.ghost = !player.ghost;
  if (player.ghost) { getUp(); dismount(true); say('GHOST MODE: FLY WHERE YOU LOOK, SPACE UP, C DOWN'); }
  else { unstick(); say('GHOST MODE OFF'); }
}

// A command from another player's command block (through the host). Only
// obeyed if the server says whoever sent it is an admin.
async function remoteCommand(m) {
  if (!m || typeof m !== 'object' || typeof m.to !== 'string') return;
  if (host && m.to !== me()) { host.command(m.to, m); return; }
  if (m.to !== me() || !await isAdmin(m.by)) return;
  if (m.cmd?.c === 'ghost') {
    toggleGhost();
    say(`${String(m.by).toUpperCase()} ${player.ghost ? 'MADE YOU A GHOST: FLY WHERE YOU LOOK, SPACE UP, C DOWN' : 'ENDED YOUR GHOST MODE'}`);
  }
}

// The prompt for what's in front of you, and lines of news.
function drawPrompts() {
  const W = renderer.width;
  // (Riding, E / A gets you off the horse, but no prompt says so.)
  if (useTarget && !talk.open && !gameMenu.open && !menu.active && !player.mount) {
    const key = gamepad.connected ? 'A' : touch.wanted ? '' : 'E';
    drawText(renderer, `${key ? `(${key}) ` : ''}${useTarget.label}`, W / 2, 176, 1, rgb(255, 238, 200), { align: 'center' });
  }
  const n = knowledge.news[0];
  let y = 22;
  if (performance.now() < say2Until && !talk.open) {
    // Long news on a few lines.
    const lines = [''];
    for (const w of say2.split(' ')) {
      if (lines[lines.length - 1].length + w.length + 1 > 50 && lines[lines.length - 1]) lines.push('');
      lines[lines.length - 1] += (lines[lines.length - 1] ? ' ' : '') + w;
    }
    for (const l of lines.slice(0, 4)) { drawText(renderer, l, W / 2, y, 1, rgb(255, 226, 160), { align: 'center' }); y += 10; }
  }
  if (n && !talk.open) {
    drawText(renderer, n.text, W / 2, y, 1, rgb(220, 230, 190), { align: 'center' });
    n.time -= 1 / 60;
    if (n.time <= 0) knowledge.news.shift();
  }
}

// --- Arms and armour (gear.js) -----------------------------------------------

let myAppearance = null;   // how you made your character (appearance.js)
let dressedAs;             // the armour your body was last dressed in

// Put what your bag says you hold and wear on you: the weapon in hand, the
// body dressed in your armour (in your cut of it), and how hard you hit and
// how much your armour takes off, worn-out things at 10%.
function gearUpdate() {
  const g = bag.gear;
  const def = g.weaponDef();
  if (player.weapon !== def) player.equip(def);
  const arm = g.armour?.id ?? null;
  if (arm !== dressedAs) { dressedAs = arm; player.setLook(lookFor(myAppearance, arm)); }
  player.armourId = arm;
  player.power = strength(g.held);
  player.armourCut = g.armour ? ARMS[g.armour.id].cut * strength(g.armour) : 0;
}

function wearOut(t, n) {
  if (bag.gear.wear(t, n)) tell(`YOUR ${ARMS[t.id].name} IS WORN OUT. A SMITH CAN MEND IT.`, 5);
}

// Q / wheel / D-pad: through the weapons you own, and bare hands.
player.onSwitch = (step) => {
  const g = bag.gear, list = [-1, ...g.weapons()];
  g.hand = list[(list.indexOf(g.hand) + step + list.length) % list.length];
  gearUpdate();
};
player.onArmourHit = (amount) => wearOut(bag.gear.armour, 1 + amount * 0.05);

// One line about a thing of yours (BAG tab).
function gearAbout(t) {
  const a = ARMS[t.id];
  if (t.d <= 0) return 'WORN OUT: 10% STRENGTH. A SMITH CAN MEND IT.';
  return a.kind === 'a' ? `${a.about} TAKES ${Math.round(a.cut * 100)}% OFF BLOWS.` : a.about;
}

// Using things from the bag (BAG tab).
const bagInfo = {
  // Every line of the BAG: your arms and armour, then everything else.
  rows() {
    const g = bag.gear;
    const gear = g.items.map((t, i) => ({
      key: `#${i}`, name: `${ARMS[t.id].name}${i === g.hand ? ' (IN HAND)' : i === g.worn ? ' (WORN)' : ''}`,
      right: `${condition(t)}%`, about: gearAbout(t), worn: t.d <= 0,
    }));
    return [...gear, ...bag.list().map((id) => ({ key: id, name: itemName(id, scene.map), right: `X${bag.count(id)}`, about: itemAbout(id) }))];
  },
  get gear() { return bag.gear; },
  bag,
  get knowledge() { return knowledge; },
  name: (id) => itemName(id, scene.map),
  about: (id) => itemAbout(id),
  get charName() { return current?.char?.name ?? 'YOU'; },
  get home() { return scene.map.places[player.spawn.place]?.name ?? 'WHERE YOU FIRST WOKE'; },
  get time() {
    return { clock: sky.clockText, part: sky.partOfDay, note: sky.night ? ['YOU CAN', 'SLEEP NOW'] : ['SLEEP FROM', 'SUNSET', '(18:00)'] };
  },
  use: (id) => {
    if (id.startsWith('#')) {
      const g = bag.gear, i = +id.slice(1), t = g.items[i];
      if (!t) return null;
      if (!player.alive) return null;
      g.use(i);
      gearUpdate();
      const n = ARMS[t.id].name, w = ARMS[t.id].kind === 'w';
      return w ? (g.hand === i ? `YOU TAKE UP THE ${n}` : `YOU PUT AWAY THE ${n}`) : (g.worn === i ? `YOU PUT ON THE ${n}` : `YOU TAKE OFF THE ${n}`);
    }
    return useItem(bag, id, {
    player, knowledge, map: scene.map,
    pitchTent,
    lightTorch: () => { torch = 300; },
    cleanse: () => cleanse?.() ?? null,
  });
  },
};
let cleanse = () => wonders.cleanse();  // holy water's work
// What the player can't do just now (a sword on horseback), as a line on screen.
player.onNote = (msg) => tell(msg, 2.5);

// --- Secrets, dangers and changes to the world ------------------------------

// Something changed in the world (changes.js): as a guest, the host is told
// (and it's changed here at once too).
function changed(c) {
  changes.apply(c, Math.floor(sky.clock() / DAY));
  if (isGuest()) guest.sendChange(c);
}

// Whoever runs the world saves its changes (and its clock) now and then.
// Not before they've loaded: that would wipe what was saved.
function saveWorldChanges() {
  if (!current || isGuest() || !changes.loaded) return null;
  if (!changes.dirty && Math.abs(sky.now - clockSaved) < 1) return null;
  changes.dirty = false;
  changesSaved = performance.now();
  changes.setClock(sky.now);
  clockSaved = sky.now;
  changes.prune(Math.floor(sky.clock() / DAY), 10);
  return saveChanges(current.world.id, changes.save()).then((r) => { if (r.error) changes.dirty = true; });
}

// Something died: if you killed it, what it had is yours.
function onDeath(npc) {
  // A guest killed it: what it had is theirs.
  if (npc.lastBy instanceof RemoteBody) {
    const l = lootOf(npc);
    if (l.items.length || l.coins) host?.gift(npc.lastBy.num, l);
    return;
  }
  if (npc.lastBy !== player) return;
  const l = lootOf(npc);
  const got = [];
  for (const [id, n] of l.items) { bag.add(id, n); got.push(itemName(id, scene.map)); }
  if (l.coins) { bag.coins += l.coins; got.push(`${l.coins} COINS`); }
  if (got.length) tell(`YOU TAKE ${got.join(', ')}`);
}

// Moving the player somewhere else on the land at once.
function teleport(x, z, yaw) {
  dismount(true);
  player.x = x; player.z = z; player.yaw = yaw; player.heading = yaw + Math.PI;
  keepInside(player);
  unstick();
  knowledge.visit(player.x, player.z);
}

function enterPocket(p) {
  if (pocket) return;
  dismount(true);
  pocketBack = { x: player.x, z: player.z, yaw: player.yaw };
  pocket = p; land = p;
  setWorld(p);
  // (Its dead are whoever runs the world's to run, for everyone in it: see
  // runPockets. A guest sees them as puppets.)
  player.x = p.spawn.x; player.z = p.spawn.z; player.yaw = p.spawn.yaw; player.heading = p.spawn.yaw + Math.PI;
  p.at = null;
  p.update(player.x, player.z, 0);
}

// Out again (`quiet`: going somewhere else anyway, or died).
function leavePocket(quiet = false) {
  if (!pocket) return;
  for (const n of pocket.npcs) arrows.drop(n.character);
  pocket = null; land = scene;
  setWorld(scene);
  if (!quiet && pocketBack) teleport(pocketBack.x, pocketBack.z, pocketBack.yaw + Math.PI);
  pocketBack = null;
}
player.onRespawn = () => { leavePocket(true); wakeFromDream(); };

// --- Dying ------------------------------------------------------------------
//
// Death is a bad dream. Each time you wake from a night's sleep, you're
// remembered just as you are: where you woke, your coins and bag, your
// weapon, your horse (where it stood), your tent (pitched or packed), your
// inn. Die, and you wake up there again with exactly that: whatever you
// used, sold, bought or found since never happened. What you learned (your
// map, rumours) you keep, and the world goes on: its clock, the other
// players, the dead and the emptied hoards aren't put back.

// You, as you are now, to wake up as. `tent`: with your tent as it is
// (only once the world's changes have loaded; otherwise left alone).
function takeDream(tent) {
  const { know, wp, dream: _, ...d } = snapshot();
  const s = player.stats;
  d.health = s.max.health; d.stamina = s.max.stamina; d.mana = s.max.mana; d.pitch = 0;
  if (tent && changes.loaded) d.tent = changes.tents[me()] ?? null;
  return d;
}

// A saved dream, checked.
function okDream(d) {
  if (!d || typeof d !== 'object' || !Number.isFinite(d.x) || !Number.isFinite(d.z)) return null;
  if ('tent' in d && d.tent !== null && !(Array.isArray(d.tent) && d.tent.length === 3 && d.tent.every(Number.isFinite))) delete d.tent;
  return d;
}

// Back from the dead: wake as you last woke up.
function wakeFromDream() {
  const d = dream;
  if (!d) return;
  dismount(true);
  bag.load(d.bag);
  gearUpdate();
  if (horse) horse.ridden = false;
  horse = Horse.load(d.horse);
  const home = d.home && Number.isFinite(d.home.x) ? d.home : null;
  if (home) player.spawn = { x: home.x, z: home.z, yaw: home.yaw ?? 0, place: home.place };
  if ('tent' in d) {
    const now = changes.tents[me()] ?? null, then = d.tent;
    if (JSON.stringify(now) !== JSON.stringify(then)) { changed({ t: 'tent', u: me(), at: then }); tentTouched = true; }
  }
  teleport(d.x, d.z, Number.isFinite(d.yaw) ? d.yaw : player.yaw);
  tell('YOU WAKE WITH A START. IT WAS ONLY A DREAM...', 6);
  if (mode === 'game') saveGame();
}

function pocketFor(kind, thing) {
  const k = `${kind}:${thing.id}`;
  let p = pockets.get(k);
  if (!p) {
    p = kind === 'dungeon' ? makeDungeon(thing, scene) : makeIsland(thing, scene);
    p.onDeath = onDeath;
    pockets.set(k, p);
    // Forget the oldest one nobody is in.
    if (pockets.size > 8) for (const [key, q] of pockets) if (q !== p && q !== pocket && !q.npcs.length) { pockets.delete(key); break; }
  }
  return p;
}

// A pocket by its key ("dungeon:4", "isle:1"), as another player's pose
// names it.
function pocketByKey(key) {
  const m = /^(dungeon|isle):(\d{1,4})$/.exec(String(key));
  if (!m) return null;
  if (m[1] === 'dungeon') { const p = scene.map.places[+m[2]]; return p?.kind === 'dungeon' ? pocketFor('dungeon', p) : null; }
  const isl = secrets?.islands[+m[2]];
  return isl ? pocketFor('isle', isl) : null;
}

// Back as it was: nobody's in it now (its dead rise again next time).
function resetPocket(P) {
  for (const n of P.npcs) arrows.drop(n.character);
  P.npcs.length = 0; P.queue.length = 0;
  for (const r of P.rooms) r.woken = false;
}

// Whoever runs the world runs every dungeon and sky island a player is in,
// for all the players in it: the dead wake as anyone comes near, and go for
// whoever is nearest (you, or a guest: their browser takes the hits). The
// guests see them as puppets, like the world's NPCs. One nobody's in goes
// back as it was. Returns the other players in your own pocket (for your
// arrows).
let pocketRemotes = [];
function runPockets(dt, remoteList) {
  const inside = new Map();
  const add = (P, b) => { if (!inside.has(P)) inside.set(P, []); inside.get(P).push(b); };
  if (pocket) add(pocket, player);
  for (const r of remoteList) { const P = pocketByKey(r.puppet.pose?.pk); if (P) add(P, r); }
  pocketRemotes = pocket ? (inside.get(pocket) ?? []).filter((b) => b !== player) : [];
  for (const P of pockets.values()) {
    const who = inside.get(P);
    if (!who) { if (P.npcs.length || P.queue.length || P.rooms.some((r) => r.woken)) resetPocket(P); continue; }
    // (Heights and walls are that pocket's while it runs.)
    if (P !== pocket) setWorld(P);
    const ar = P === pocket ? arrows : (P.arrows ??= new Arrows());
    for (const b of who) if (b.alive) P.tick(b.x, b.z);
    const cols = [...who.map((b) => (b === player ? playerCollider : { type: 'circle', x: b.x, z: b.z, r: 0.35 })), ...P.npcs.map((n) => n.collider)];
    const tg = [...who, ...P.npcs];
    for (const npc of P.npcs) {
      let foe = null, bd = Infinity;
      for (const b of who) { const d = Math.hypot(b.x - npc.x, b.z - npc.z); if (b.alive && !b.hidden && d < bd) { bd = d; foe = b; } }
      if (bd > 40 && npc.alive) continue;
      npc.update(dt, P.collidersAt(npc.x, npc.z), cols, foe ?? who[0], P.npcs);
      const c = npc.control;
      if (npc.alive && c.struck) meleeStrike(npc, tg);
      if (c.shot && npc.alive && npc.aimTarget) npcLoose(npc, c.shot.power, ar);
      c.shot = null;
      if (npc.flames) {
        const firing = npc.alive && c.firing && c.aimAmt > 0.6 && !!npc.aimTarget;
        if (firing) npcBreathe(dt, npc, tg, P); else npc.fireDir = null;
        npc.flames.update(dt, P, tg, firing);
      }
      if (npc.vanished) { ar.drop(npc.character); npc.vanished = false; }
    }
    if (P !== pocket) { ar.update(dt, P, tg); setWorld(land); }
  }
}

// Using things in a pocket: the way out, the hoard.
function pocketAct(act) {
  if (act === 'out') return leavePocket();
  if (act !== 'hoard') return;
  const lord = isGuest()
    ? [...npcPuppets.values()].find((p) => String(p.kind).startsWith('lord.') && p.visible && !p.pose.dead)
    : pocket.npcs.find((n) => n.monster === 'lord' && n.alive);
  if (lord && Math.hypot(lord.x - player.x, lord.z - player.z) < 12) return tell('THE DEAD LORD STANDS OVER HIS HOARD.');
  if (changes.isLooted(pocket.key)) return tell('IT HAS BEEN EMPTIED. SOMEONE GOT HERE FIRST.');
  changed({ t: 'loot', key: pocket.key });
  const got = [];
  const give = (id, n) => { bag.add(id, n); got.push(`${n > 1 ? `${n} ` : ''}${itemName(id, scene.map)}`); };
  if (pocket.kind === 'dungeon') {
    give('gem', 2 + Math.floor(Math.random() * 3));
    if (Math.random() < 0.5) give('draught', 1);
    const c = 40 + Math.floor(Math.random() * 50);
    bag.coins += c; got.push(`${c} COINS`);
  } else {
    give('metal', 1); give('shard', 2);
    const c = 30;
    bag.coins += c; got.push(`${c} COINS`);
  }
  tell(`YOU TAKE ${got.join(', ')}`, 6);
}

const wonders = new Wonders({
  player, bag, clock, tell,
  get world() { return scene; },
  get secrets() { return secrets; },
  get knowledge() { return knowledge; },
  inPocket: () => !!pocket,
  talking: () => talk.open || !!ancients?.inFight(),
  kill: () => { if (!player.dead) player.die(); },
  teleport,
  changed,
  enterDungeon: (p) => { enterPocket(pocketFor('dungeon', p)); tell(`YOU GO DOWN INTO ${p.name}`); },
  enterIsland: (isl) => { enterPocket(pocketFor('isle', isl)); tell('THE GROUND FALLS AWAY. YOU ARE IN THE SKY.', 5); },
});
extraUses.push(() => (pocket ? pocket.uses.map((u) => ({ ...u, act: () => pocketAct(u.act) })) : wonders.uses()));
extraUses.push(() => (pocket || !ancients ? [] : ancients.uses()));

// What the ancient ruins (ancients.js) need of the game.
const ancientCtx = {
  player, bag, tell,
  get changes() { return changes; },
  get knowledge() { return knowledge; },
  get society() { return society; },
  get monsters() { return monsters; },
  isGuest,
  inPocket: () => !!pocket,
  // Everyone a fight counts: you, and (running the world) the other players.
  players: () => [player, ...remoteBodies()],
  changed,
  sendSummon: (i) => guest?.sendAct({ k: 'summon', i }),
  openPanel: (title, said, options) => openPanel(title, said, options),
  dropArrows: (n) => arrows.drop(n.character),
  saveSoon: () => saveGame(),
};

// Dark underground: only the torches (and yours) to see by.
function pocketLight() {
  if (!pocket?.dark) return;
  renderer.fog.color = [8, 6, 10];
  renderer.fog.near = 2;
  renderer.fog.far = 19;
  renderer.sun = [0.06, 0.05, 0.05];
  renderer.ambient = [0.2, 0.18, 0.2];
  renderer.sky = null;
}

// White over everything (being taken).
function whiteout(k) {
  if (k <= 0) return;
  const c = renderer.color, a = Math.min(1, k), w = Math.round(255 * a);
  for (let i = 0; i < c.length; i++) {
    const v = c[i];
    const r = v & 255, g = (v >> 8) & 255, b = (v >> 16) & 255;
    const m = 1 - a;
    c[i] = (0xff000000 | (((b * m + w) | 0) << 16) | (((g * m + w) | 0) << 8) | ((r * m + w) | 0)) >>> 0;
  }
}

// Loose an arrow from `from` so it comes down on `target`: aimed straight
// at it with a little loft added so gravity brings it down right there.
// `f` is the aim direction, used if the target is right in your face.
function loose(shooter, power, from, target, f, ar = arrows) {
  let d = [target[0] - from[0], target[1] - from[1], target[2] - from[2]];
  let len = Math.hypot(...d);
  // Something right in your face: just shoot straight along the aim.
  if (len < 1 || d[0] * f[0] + d[1] * f[1] + d[2] * f[2] < 0) { d = f; len = 1; }
  const speed = 16 + 36 * power;
  const t = len / speed;
  const vel = [d[0] / len * speed, d[1] / len * speed + GRAVITY * t / 2, d[2] / len * speed];
  ar.fire(from, vel, shooter, arrowDamage(shooter.weapon, power) * shooter.power);
  // Everyone else sees it fly too (whoever's near: in the world, or in the
  // same dungeon or sky island).
  const a = [from.map(r3), vel.map(r3)];
  if (host) host.shot(a); else if (isGuest()) guest.sendShot(a);
}

// An arrow someone else loosed in the world: [nock, velocity].
function showShot(a) {
  const ok = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 5000);
  if (!Array.isArray(a) || !ok(a[0]) || !ok(a[1])) return;
  if (Math.hypot(a[0][0] - player.x, a[0][2] - player.z) > 120) return;
  arrows.show(a[0], a[1]);
}

// The player's arrow flies towards whatever is under the middle of the
// screen (so the reticle is honest at any range).
function playerLoose(power, eye, f) {
  const dist = rayDistance(eye, f, land, aimBodies(), view.distance + 0.3, 60, player);
  loose(player, power, player.nock ?? player.eye(), [eye[0] + f[0] * dist, eye[1] + f[1] * dist, eye[2] + f[2] * dist], f);
}

// An NPC's arrow goes at its foe's chest, scattered more the further off
// the foe is.
function npcLoose(npc, power, ar = arrows) {
  const from = npc.nock ?? [npc.x, 1.4, npc.z];
  const t = npc.aimTarget;
  const spread = 0.12 + 0.03 * Math.hypot(t[0] - npc.x, t[2] - npc.z);
  const target = [t[0] + (Math.random() - 0.5) * 2 * spread, t[1] + (Math.random() - 0.5) * 1.4 * spread, t[2] + (Math.random() - 0.5) * 2 * spread];
  const d = [target[0] - from[0], target[1] - from[1], target[2] - from[2]], l = Math.hypot(...d);
  loose(npc, power, from, target, [d[0] / l, d[1] / l, d[2] / l], ar);
}

// Where the middle of the screen is pointing, up to `reach` metres past the
// camera: the thing under the reticle, or that far along the aim.
function aimPoint(eye, f, reach) {
  const start = view.distance + 0.3;
  const dist = rayDistance(eye, f, land, aimBodies(), start, start + reach, player);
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
  player.fireDir = d;
  player.flames.fire(from, d, w.range, dt, land, targets, player, w.damage * player.power);
}

// An NPC breathes fire at its foe.
function npcBreathe(dt, npc, targets, where = land) {
  const w = npc.weapon;
  const from = npc.muzzle ?? [npc.x, 1.4, npc.z];
  const t = npc.aimTarget;
  const d = [t[0] - from[0], t[1] - from[1], t[2] - from[2]], l = Math.hypot(...d) || 1;
  npc.fireDir = [d[0] / l, d[1] / l, d[2] / l];
  npc.flames.fire(from, npc.fireDir, w.range, dt, where, targets, npc, w.damage * npc.power);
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

// The NPCs where you are: a pocket's own, or (running the world) the
// world's. A guest sees the world's as puppets instead.
const castHere = () => (isGuest() ? [] : pocket ? pocket.npcs : npcs);

// --- Sound (sound.js, ambience.js) ---------------------------------------
//
// Everyone near you in one plain shape, so their steps, swings, fire and
// falls can be heard: you, the NPCs and monsters (or, as a guest, the
// host's NPCs as puppets), the other players, and the horses.

const ambience = new Ambience();
const CREATURE = { wolf: 1, spider: 1, watcher: 1 };
const kindOf = (character) => (CREATURE[character?.kind] ? character.kind : 'human');
function fromPose(id, p, pp, remote) {
  const ch = pp.character;
  return {
    id, kind: kindOf(ch), x: pp.x, y: groundY(pp.x, pp.z) - (p.sk ?? 0), z: pp.z, size: ch?.scale ?? 1,
    walk: p.w ?? 0, run: p.r ?? 0, phase: p.p ?? 0, attack: p.a ?? -1, wp: p.wp, heat: p.f ?? 0, draw: p.d ?? 0,
    fall: p.fa ?? 0, flinch: p.fl ?? 0, air: !!p.rd || (p.sk ?? 0) < -0.3 || !!p.hd, remote,
  };
}
function fromHorse(id, h) {
  return { id, kind: 'horse', x: h.x, y: groundY(h.x, h.z), z: h.z, size: 1.4, walk: h.walk ?? 0, run: h.run ?? 0, phase: h.phase ?? 0, attack: -1, heat: 0, draw: 0, fall: 0 };
}
function hearable() {
  const list = [];
  const pl = player, c = pl.control;
  list.push({
    id: 'me', kind: 'human', x: pl.x, y: groundY(pl.x, pl.z), z: pl.z, size: 1, walk: pl.walk, run: pl.run, phase: pl.phase,
    attack: pl.attack ?? -1, wp: pl.weapon.id, heat: c.heat ?? 0, draw: c.charge ?? 0, fall: Math.max(pl.fall ?? 0, pl.lie ?? 0),
    air: !!pl.mount || (pl.alt ?? 0) > 0.3 || !!pl.sleep,
  });
  if (isGuest()) for (const [id, pp] of npcPuppets) { if (pp.visible) list.push(fromPose('n' + id, pp.pose, pp, true)); }
  else {
    for (const n of castHere()) {
      if (n.gone || Math.abs(n.x - pl.x) > 40 || Math.abs(n.z - pl.z) > 40) continue;
      const nc = n.control;
      list.push({
        id: n, kind: kindOf(n.character), x: n.x, y: groundY(n.x, n.z) - (n.sink ?? 0), z: n.z, size: n.character?.scale ?? 1,
        walk: n.dead ? 0 : n.walk, run: n.run, phase: n.phase, attack: n.attack ?? -1, wp: n.weapon?.id, heat: nc?.heat ?? 0,
        draw: nc?.charge ?? 0, fall: Math.max(n.fall ?? 0, n.lying ?? 0), air: (n.sink ?? 0) < -0.3 || !!n.lying,
      });
    }
  }
  for (const [id, pp] of others) if (pp.visible) list.push(fromPose('p' + id, pp.pose, pp, true));
  if (!pocket) {
    if (horse) list.push(fromHorse('myhorse', horse));
    for (const [id, h] of horsePuppets) if (h.p) list.push({ ...fromHorse('h' + id, h.p), x: h.x, z: h.z });
  }
  return list;
}
// What the ground is at (x, z), for footsteps.
function groundKind(x, z) {
  if (pocket) return pocket.dark ? 'stone' : 'gravel';
  const y = groundY(x, z), w = scene.waterAt?.(x, z) ?? 0;
  if (y < w - 0.05) return 'water';
  if (land.ceilings?.some((c) => underCeiling(c, x, z))) return 'wood';
  const m = scene.map;
  if (m?.onBridge(x, z)) return 'wood';
  const road = m?.roadAt(x, z), site = m?.siteAt(x, z);
  const inTown = site && site.d < site.place.r;
  if (road && road.d < road.w / 2 + 0.4) return inTown && site.place.kind === 'city' ? 'stone' : 'dirt';
  if (inTown) return site.place.kind === 'city' ? 'stone' : site.place.kind === 'village' ? 'dirt' : 'stone';
  const b = BIOMES[scene.biomeAt(x, z)];
  return b === 'marsh' ? 'mud' : b === 'forest' ? 'leaves' : b === 'highlands' ? 'gravel' : 'grass';
}
function soundFrame(dt, eye, f) {
  listen(eye, f);
  if (!paused) sfx.track(hearable(), groundKind, dt);
  ambience.update(dt, {
    x: player.x, z: player.z, land: pocket ? null : scene, pocket: pocket ? (pocket.dark ? 'dungeon' : 'isle') : null,
    indoors: !pocket && indoors(), hour: sky.hour, rain: sky.rain, storm: sky.storm,
    quiet: paused || (player.sleep && (player.lie ?? 0) > 0.8),
  });
}

let time = 0, last = performance.now(), frames = 0, fpsTimer = 0, fps = 0;

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  menu.update(dt);
  paused = menu.active || testPause;
  // Another menu came up (or we left the game): the game menu goes.
  if (gameMenu.open && (menu.active || mode !== 'game')) gameMenu.hide();
  // A talk waits under the pause and game menus (hidden, deaf) and comes
  // back when they close; leaving the game ends it.
  if (talk.open && mode !== 'game') talk.close();
  talk.hidden = menu.active || gameMenu.open;
  // The menu reads the pad itself while it's up.
  if (!menu.active) gamepad.update(dt, player, padActions, paused, gameMenu.open, talk.open);
  else player.padMove = null;
  touch.update(mode === 'game' && !menu.active, mode === 'game' && menu.page === 'settings', gameMenu.open || talk.open);
  useTarget = findUse();
  touch.setUse?.(useTarget && !gameMenu.open && !talk.open ? (player.mount ? 'USE' : useTarget.label.split(' ')[0]) : null);
  if (mode === 'title') { ambience.update(dt, { quiet: true, hour: 12 }); titleFrame(dt); return; }
  // With others in the world it doesn't stop for a menu (you just stand
  // there, open to attack) until everyone is in the menu.
  paused = testPause || everyonePaused();
  const asGuest = isGuest();
  // A guest's hits land on the host's NPCs' puppets (sent to the host, see
  // above), and in a pocket on its own (its dead are your own). Hosting,
  // the NPCs' hits can land on the other players too.
  const cast = castHere();
  const remoteList = remoteBodies();
  let targets = !asGuest ? bodies : [player, ...hittable()];
  // The sky: ours by the world's clock (which stops while everyone is
  // paused), or the host's once it's arrived.
  if (asGuest && sky.synced) sky.animate(dt); else sky.tick(dt, !paused);
  // The land round us: what to draw, and what we can bump into.
  land.update(player.x, player.z, renderer.fog.far);
  if (!paused) {
    sinceSave += dt;
    if (sinceSave >= AUTOSAVE && player.alive) saveGame();
    if ((changes.dirty || Math.abs(sky.now - clockSaved) >= 30) && performance.now() - changesSaved > 30000) saveWorldChanges();
    time += dt;
    for (const p of others.values()) p.update(dt);
    if (asGuest) for (const p of npcPuppets.values()) p.update(dt);
    // The people (and monsters) round the players (whoever runs the world runs them).
    if (!asGuest) {
      society.focus = pocket ? remoteList : [player, ...remoteList];
      society.update(dt);
      monsters?.update(dt);
    }
    bodies = [player, ...cast];
    if (!pocket) knowledge.visit(player.x, player.z);
    wonders.update(dt);
    // Walked off (or they went for you, or died): the conversation ends.
    if (talk.open && talking && (Math.hypot(talking.x - player.x, talking.z - player.z) > 4 || talking.foe || (talking.alive === false) || talking.pose?.dead)) talk.close();
    torch = Math.max(0, torch - dt);
    targets = !asGuest ? bodies : [player, ...hittable()];
    const npcTargets = asGuest ? targets : !pocket && remoteList.length ? bodies.concat(remoteList) : bodies.concat(pocketRemotes);
    // Hosting from inside a pocket: the world's NPCs still go after the others.
    const worldTargets = pocket && !asGuest ? [...npcs, ...remoteList] : null;
    const otherCol = otherColliders();
    const npcCol = asGuest ? [...npcPuppets.values()].filter((p) => p.visible && !p.pose.dead && !(p.pose.fa > 0.5)).map((p) => ({ type: 'circle', x: p.x, z: p.z, r: 0.3 })) : cast.filter((n) => !n.lying).map((n) => n.collider);
    const wasAt = [player.x, player.z];
    player.update(dt, land.colliders.concat(npcCol, otherCol, tentColliders(player.x, player.z)));
    if (player.mount) {
      // Horses don't go under roofs: pulled up at the door.
      if (indoors()) { player.x = wasAt[0]; player.z = wasAt[1]; }
      // Fallen (or dead): off you come.
      if (!player.alive) dismount(true);
    }
    sleeping(dt, asGuest);
    reachWaypoint();
    // Your horse follows you about (but waits outside, and while you're away
    // down a dungeon or up in the sky); everyone else's goes where they say.
    // (Left waiting a long way off, it just stands there till you come back.)
    if (horse && player.mount === horse) horse.carry(dt, player);
    else if (horse && !pocket && !(horse.waiting && Math.hypot(horse.x - player.x, horse.z - player.z) > 80)) horse.update(dt, player, indoors(), horseColliders);
    updateHorsePuppets(dt);
    if (pocket) pocket.contain(player); else keepInside(player);
    // The ancient lords' fights (and their walls).
    ancients?.update(dt);
    playerCollider.x = player.x;
    playerCollider.z = player.z;
    playerCollider.r = player.alive ? (player.mount ? 0.6 : 0.35) : 0;
    if (!asGuest) {
      const dynamic = [playerCollider, ...npcs.map((n) => n.collider), ...otherCol];
      for (const npc of npcs) {
        const cols = society.nearPlayer(npc.x, npc.z, 26) ? scene.collidersAt(npc.x, npc.z) : NO_COLLIDERS;
        npc.update(dt, cols, dynamic, nearestPlayer(npc, remoteList), npcs);
      }
    }
    // The dungeons and sky islands players are in.
    if (!asGuest) runPockets(dt, remoteList);
    // Swings that connect this frame (anyone in a wedge in front, in reach).
    gearUpdate();
    for (const b of targets) {
      // (A pocket's dead swing in runPockets.)
      if (!b.alive || !b.control.struck || b.pocketed) continue;
      const hits = meleeStrike(b, b === player ? targets : npcTargets);
      if (b === player && hits) wearOut(bag.gear.held, 1);
    }
    if (worldTargets) for (const b of npcs) if (b.alive && b.control.struck) meleeStrike(b, worldTargets);
    // NPC arrows and fire.
    const shooters = asGuest ? [] : npcs;
    for (const npc of shooters) {
      const c = npc.control;
      const tg = worldTargets ?? npcTargets;
      if (c.shot && npc.alive && npc.aimTarget) npcLoose(npc, c.shot.power);
      c.shot = null;
      if (!npc.flames) continue;
      const firing = npc.alive && c.firing && c.aimAmt > 0.6 && !!npc.aimTarget;
      if (firing) npcBreathe(dt, npc, tg); else npc.fireDir = null;
      npc.flames.update(dt, land, tg, firing);
    }
    for (const npc of shooters) if (npc.vanished) { arrows.drop(npc.character); npc.vanished = false; }
    arrows.update(dt, land, worldTargets ? npcTargets.concat(worldTargets) : npcTargets);
    hud.update(dt, player);
  }
  // Send poses (also while paused, so others see you standing there).
  netTimer += dt;
  if (netTimer >= NET_RATE) {
    netTimer = 0;
    if (host) hostTick();
    if (asGuest) guest.sendPose({ ...myPose(), pz: menu.active ? 1 : 0 });
  }

  // Aiming the bow from the free view borrows the shoulder view.
  view.aiming = player.aimView;
  player.view = view.active;
  const cam = view.update(paused ? 0 : dt, player, land);
  let eye = cam.eye, f = cam.forward;
  if (testCam) {
    // A test placed the camera (screenshots from above).
    eye = testCam.eye;
    const d = testCam.at.map((v, i) => v - eye[i]), l = Math.hypot(...d);
    f = d.map((v) => v / l);
  }
  const control = player.control;
  if (control.shot && !paused) { playerLoose(control.shot.power, eye, f); wearOut(bag.gear.held, 1); }
  control.shot = null;
  // Fire only once the arm is up, so it doesn't come out of a lowered hand.
  const firing = !paused && control.firing && control.aimAmt > 0.6;
  if (firing) { breathe(dt, eye, f, targets); wearOut(bag.gear.held, dt); } else player.fireDir = null;
  if (!paused) puppetFire(dt);
  if (!paused) player.flames.update(dt, land, targets, firing);
  const seen = castHere();
  renderer.lights.length = 0;
  player.flames.lights(renderer.lights);
  for (const p of firePuppets()) p.flames?.lights(renderer.lights);
  if (torch > 0) renderer.lights.push({ pos: [player.x, groundY(player.x, player.z) + 2.2, player.z], color: [1.0, 0.7, 0.35], radius: 9 + Math.sin(time * 13) * 0.4 });
  for (const npc of seen) npc.flames?.lights(renderer.lights);
  if (pocket) pocket.lights(renderer.lights, player.x, player.z, time);
  else { wonders.lights(renderer.lights); ancients?.lights(renderer.lights); }
  fov += (FOV - control.zoom - fov) * Math.min(1, dt * 10);
  renderer.setCamera(lookAt(eye, [eye[0] + f[0], eye[1] + f[1], eye[2] + f[2]]), projFor(fov));
  sky.light(renderer);
  pocketLight();
  wonders.tint(renderer);

  renderer.clear();
  if (!pocket?.dark) sky.drawHeavens(renderer);
  for (const obj of land.objects) renderer.drawMesh(obj, worldModel);
  if (!pocket) {
    // Tents, horses.
    const far = renderer.fog.far + 6;
    for (const t of Object.values(changes.tents)) if (Math.abs(t[0] - eye[0]) < far && Math.abs(t[1] - eye[2]) < far) drawTent(renderer, t);
    if (horse && Math.hypot(horse.x - eye[0], horse.z - eye[2]) < far) horse.draw(renderer);
    for (const h of horsePuppets.values()) if (Math.hypot(h.x - eye[0], h.z - eye[2]) < far) h.draw(renderer);
  }
  if (asGuest) for (const p of npcPuppets.values()) p.draw(renderer, eye);
  else for (const npc of seen) npc.draw(renderer, eye);
  for (const p of others.values()) p.draw(renderer, eye);
  player.draw(renderer, cam.firstPerson, cam.hideHead, eye);
  arrows.draw(renderer);
  wonders.draw(renderer);
  ancients?.draw(renderer);
  // Fire last: it's added on top of everything else.
  for (const npc of seen) npc.flames?.draw(renderer);
  player.flames.draw(renderer);
  for (const p of firePuppets()) p.flames?.draw(renderer);
  if (!pocket?.dark) sky.drawRain(renderer, eye, paused ? 0 : dt);
  whiteout(wonders.whiteout);
  drawSleep();
  for (const p of others.values()) p.label(renderer);
  if (!menu.active) hud.draw(renderer, player, asGuest ? hittable() : seen);
  if (!menu.active && !gameMenu.open) ancients?.hud(renderer);
  if (!menu.active && !gameMenu.open && !pocket) drawCompass(renderer, player, scene.map, knowledge, mapView.waypoint, time);
  if (!menu.active) drawPrompts();
  if (!menu.active && !gameMenu.open) talk.draw(renderer);
  if (!menu.active) gameMenu.draw(renderer, scene, pocket && pocketBack ? Object.assign(Object.create(player), pocketBack) : player, dt, { pad: gamepad.connected, touch: touch.wanted, info: bagInfo });
  if (control.reticle && player.alive && !paused && !gameMenu.open) reticle(control.reticle);
  menu.draw(renderer);
  soundFrame(dt, eye, f);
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

// Behind the title menu: the camera drifts slowly round the well in the
// middle of the title screen's own world's first village, under its sky.
function titleFrame(dt) {
  time += dt;
  sky.tick(dt);
  if (menu.page === 'look' && menu.look) { previewFrame(dt); return; }
  const a = time * 0.06 + 0.6, r = 6.5;
  const sx = scene.home.x, sz = scene.home.z;
  const eye = [sx + Math.sin(a) * r, 0, sz + Math.cos(a) * r];
  eye[1] = groundY(eye[0], eye[2]) + 3.2;
  scene.update(eye[0], eye[2], renderer.fog.far, eye[0], eye[2], 3);
  renderer.lights.length = 0;
  renderer.setCamera(lookAt(eye, [sx, groundY(sx, sz) + 1.6, sz]), projFor(FOV));
  sky.light(renderer);
  renderer.clear();
  sky.drawHeavens(renderer);
  for (const obj of scene.objects) renderer.drawMesh(obj, worldModel);
  for (const npc of npcs) npc.draw(renderer, eye);
  sky.drawRain(renderer, eye, dt);
  menu.draw(renderer);
  finish(dt);
}

// NEW CHARACTER's look page: the character being made stands on the
// village square, turning slowly from side to side, on the right of the
// screen (the options are on the left). Rebuilt whenever an option changes.
const PREVIEW = { x: 0, z: 0 };
let preview = null;      // { appearance, character }
function previewFrame(dt) {
  if (!preview || !sameAppearance(preview.appearance, menu.look)) {
    const a = cleanAppearance(menu.look);
    preview = { appearance: a, character: dress(a, START_GEAR.find((id) => ARMS[id].kind === 'a')) }; // as they'll start: in the padded jacket
  }
  PREVIEW.x = scene.home.x + 3.6; PREVIEW.z = scene.home.z - 1.2;
  const c = preview.character, s = c.scale;
  const gy = groundY(PREVIEW.x, PREVIEW.z);
  const eye = [PREVIEW.x - 0.85, gy + 1.2 * s + 0.05, PREVIEW.z + 2.3];
  scene.update(eye[0], eye[2], renderer.fog.far, eye[0], eye[2], 3);
  renderer.lights.length = 0;
  renderer.setCamera(lookAt(eye, [PREVIEW.x - 0.85, gy + 1.0 * s, PREVIEW.z]), projFor(FOV));
  sky.light(renderer);
  renderer.clear();
  sky.drawHeavens(renderer);
  for (const obj of scene.objects) renderer.drawMesh(obj, worldModel);
  renderer.drawMesh(blobShadow(), translationXZ(PREVIEW.x, PREVIEW.z));
  c.pose({ walk: 0, run: 0, phase: 0, time, headYaw: Math.sin(time * 0.7) * 0.25, headPitch: 0, seed: preview.appearance.seed, attack: -1 });
  c.draw(renderer, PREVIEW.x, PREVIEW.z, menu.lookYaw, gy);
  sky.drawRain(renderer, eye, dt);
  menu.draw(renderer);
  finish(dt);
}

requestAnimationFrame(frame);

// Small hook for automated checks: lets a test place the camera directly.
window.__w3dg = {
  // Walk straight into the land of a world with this seed, offline (tests).
  testWorld(seed, look = null) {
    myAppearance = look; dressedAs = undefined;
    enterLand({ seed });
    applySave(null);
    mode = 'game';
    menu.close();
    player.frozen = false;
  },
  mapView, gameMenu, openGameMenu, closeGameMenu,
  get horse() { return horse; }, get dream() { return dream; }, get ancients() { return ancients; }, gearUpdate, buyHorse, mountHorse, dismount, startTalk, myPose, pitchTent, packTent, trySleep, getUp, bedsNear, runCommand, findUse, talk, bagInfo,
  player, renderer, get scene() { return scene; }, sky, get npcs() { return npcs; }, get society() { return society; }, get pocket() { return pocket; }, get secrets() { return secrets; }, get changes() { return changes; }, get monsters() { return monsters; }, wonders, bag, teleport, use, enterPocket, leavePocket, pocketFor, view, arrows, hud, WEAPONS, menu, others, net: () => ({ host, guest, current, remotes, paused }), setPaused: (p) => { testPause = p; }, setCam: (c) => { testCam = c; } };
