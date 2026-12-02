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
import { meleeStrike, arrowDamage } from './combat.js';
import { WEAPONS } from './weapons.js';
import { Hud } from './hud.js';
import { Gamepad } from './gamepad.js';
import './fullscreen.js';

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
let paused = false;

function updateHud(fps) {
  const s = renderer.settings;
  const flag = (code, name) => `<span class="${s[name] ? 'on' : 'off'}">[${code.slice(-1)}] ${name}</span>`;
  const look = player.locked ? 'Esc frees mouse' : 'click to look';
  const st = player.stats;
  const pools = `HP ${Math.ceil(st.health)} · ST ${Math.round(st.stamina)}${st.out.stamina ? ' (winded)' : ''} · MP ${Math.round(st.mana)}`;
  const fighting = npcs.filter((n) => n.foe === player).length;
  hudText.innerHTML =
    Object.entries(toggles).map(([c, n]) => flag(c, n)).join(' ') +
    ` <span class="dim">[V] view ${VIEWS.indexOf(view.mode) + 1}: ${VIEW_NAMES[view.mode]} · [Q] ${player.weapon.name} · [P] ${paused ? 'resume' : 'pause'} · ${fps} fps · ${renderer.stats.triangles} tris</span>` +
    (gamepad.connected ? `<br><span class="dim">pad: L-stick move (L3 run) · R-stick look · RT ${player.weapon.type === 'melee' ? 'attack' : 'aim / fire'} · LT block · D-pad ◄► weapon · R3 view · Start pause</span>` : '') +
    `<br><span class="dim">WASD move · Shift run · mouse look (${look}) · ${player.weapon.hint} · Q / wheel switch weapon</span>` +
    `<br><span class="dim">${pools} · headbands: none = weak, <span style="color:#d6ac2c">gold</span> = defensive, <span style="color:#d0281c">red</span> = hostile${fighting ? ` · <span style="color:#f77">${fighting} after you</span>` : ''}</span>`;
}

window.addEventListener('keydown', (e) => {
  if (toggles[e.code]) renderer.settings[toggles[e.code]] = !renderer.settings[toggles[e.code]];
  else if (e.code === 'KeyP') paused = !paused;
  else if (e.code === 'KeyV' && !e.repeat) cycleView();
});

function cycleView() {
  view.cycle();
  player.view = view.mode;
}
const padActions = { view: cycleView, pause: () => { paused = !paused; } };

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
  const dist = rayDistance(eye, f, scene, npcs, view.distance + 0.3);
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
  const dist = rayDistance(eye, f, scene, npcs, start, start + reach);
  return [eye[0] + f[0] * dist, eye[1] + f[1] * dist, eye[2] + f[2] * dist];
}

// Breathe fire this frame: from the glove towards what the reticle is over.
function breathe(dt, eye, f) {
  const w = player.weapon;
  const from = player.muzzle ?? player.eye();
  const target = aimPoint(eye, f, w.range);
  let d = [target[0] - from[0], target[1] - from[1], target[2] - from[2]];
  const len = Math.hypot(...d);
  d = [d[0] / len, d[1] / len, d[2] / len];
  // Something right in your face: just go straight along the aim.
  if (len < 0.5 || d[0] * f[0] + d[1] * f[1] + d[2] * f[2] < 0.3) d = f;
  player.flames.fire(from, d, w.range, dt, scene, bodies, player, w.damage * player.power);
}

// An NPC breathes fire at its foe.
function npcBreathe(dt, npc) {
  const w = npc.weapon;
  const from = npc.muzzle ?? [npc.x, 1.4, npc.z];
  const t = npc.aimTarget;
  const d = [t[0] - from[0], t[1] - from[1], t[2] - from[2]], l = Math.hypot(...d) || 1;
  npc.flames.fire(from, [d[0] / l, d[1] / l, d[2] / l], w.range, dt, scene, bodies, npc, w.damage * npc.power);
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
  gamepad.update(dt, player, padActions, paused);
  if (!paused) {
    time += dt;
    player.update(dt, scene.colliders.concat(npcs.map((n) => n.collider)));
    playerCollider.x = player.x;
    playerCollider.z = player.z;
    playerCollider.r = player.alive ? 0.35 : 0;
    const dynamic = [playerCollider, ...npcs.map((n) => n.collider)];
    for (const npc of npcs) npc.update(dt, scene.colliders, dynamic, player);
    // Swings that connect this frame (anyone in a wedge in front, in reach).
    for (const b of bodies) if (b.alive && b.control.struck) meleeStrike(b, bodies);
    // NPC arrows and fire.
    for (const npc of npcs) {
      const c = npc.control;
      if (c.shot && npc.alive && npc.aimTarget) npcLoose(npc, c.shot.power);
      c.shot = null;
      if (!npc.flames) continue;
      const firing = npc.alive && c.firing && c.aimAmt > 0.6 && !!npc.aimTarget;
      if (firing) npcBreathe(dt, npc);
      npc.flames.update(dt, scene, bodies, firing);
    }
    for (const npc of npcs) if (npc.vanished) { arrows.drop(npc.character); npc.vanished = false; }
    arrows.update(dt, scene, bodies);
    hud.update(dt, player);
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
  if (firing) breathe(dt, eye, f);
  if (!paused) player.flames.update(dt, scene, bodies, firing);
  renderer.lights.length = 0;
  player.flames.lights(renderer.lights);
  for (const npc of npcs) npc.flames?.lights(renderer.lights);
  fov += (FOV - control.zoom - fov) * Math.min(1, dt * 10);
  renderer.setCamera(lookAt(eye, [eye[0] + f[0], eye[1] + f[1], eye[2] + f[2]]), projFor(fov));

  renderer.clear();
  for (const obj of scene.objects) renderer.drawMesh(obj, worldModel);
  const spin = multiply(rotationY(time * 0.9), rotationX(time * 0.6));
  for (const npc of npcs) npc.draw(renderer, eye);
  player.draw(renderer, cam.firstPerson, cam.hideHead, eye);
  arrows.draw(renderer);
  renderer.drawMesh(scene.floater, multiply(translation(0, 1.9 + Math.sin(time * 1.5) * 0.12, 0), spin));
  // Fire last: it's added on top of everything else.
  for (const npc of npcs) npc.flames?.draw(renderer);
  player.flames.draw(renderer);
  hud.draw(renderer, player, npcs);
  if (control.reticle && player.alive) reticle(control.reticle);
  renderer.present();

  frames++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) { fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0; }
  updateHud(fps);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

// Small hook for automated checks: lets a test place the camera directly.
window.__w3dg = { player, renderer, scene, npcs, view, arrows, hud, WEAPONS, setPaused: (p) => { paused = p; } };
