// The foggy courtyard with a few code-built characters wandering around in
// it, and you: seen from your own eyes, from just off your shoulder, or from
// a free chase camera (V cycles).

import { Renderer } from './renderer.js';
import { perspective, lookAt, multiply, identity, translation, rotationX, rotationY } from './math.js';
import { buildScene } from './scene.js';
import { Player } from './player.js';
import { NPC } from './npc.js';
import { LOOKS } from './character.js';
import { ViewCamera, VIEWS, VIEW_NAMES } from './camera.js';
import { Arrows, rayDistance, GRAVITY } from './arrows.js';

const canvas = document.getElementById('screen');
const renderer = new Renderer(canvas);
renderer.fog.near = 3;
renderer.fog.far = 20;

const scene = buildScene();
const player = new Player(canvas, scene.spawn);
const FOV = 65, AIM_ZOOM = 12; // degrees; drawing the bow narrows the view a little
const projFor = (deg) => perspective((deg * Math.PI) / 180, canvas.width / canvas.height, renderer.near, 100);
let fov = FOV;
const worldModel = identity();
const view = new ViewCamera();
const arrows = new Arrows();

// The cast: one waiting near the spawn point so you meet them straight away,
// and two more out in the courtyard.
const npcs = [
  new NPC(LOOKS[0], 2.2, 11.5, 0.3, 1.0),
  new NPC(LOOKS[1], -4, 12, 2.2, 0.95),
  new NPC(LOOKS[2], 10, -1, -1.2, 1.04),
];
const playerCollider = { type: 'circle', x: 0, z: 0, r: 0.35 };

// Number keys toggle PS1 effects so the director can compare looks.
// (Letters are taken by WASD now.)
const toggles = { Digit1: 'jitter', Digit2: 'affine', Digit3: 'fog', Digit4: 'dither' };
const hud = document.getElementById('hud');
let paused = false;

function updateHud(fps) {
  const s = renderer.settings;
  const flag = (code, name) => `<span class="${s[name] ? 'on' : 'off'}">[${code.slice(-1)}] ${name}</span>`;
  const look = player.locked ? 'Esc frees mouse' : 'click to look';
  hud.innerHTML =
    Object.entries(toggles).map(([c, n]) => flag(c, n)).join(' ') +
    ` <span class="dim">[V] view ${VIEWS.indexOf(view.mode) + 1}: ${VIEW_NAMES[view.mode]} · [Q] ${player.weapon} · [P] ${paused ? 'resume' : 'pause'} · ${fps} fps · ${renderer.stats.triangles} tris</span>` +
    `<br><span class="dim">WASD move · Shift run · mouse look (${look}) · ${player.weapon === 'bow' ? 'hold left click to draw, release to shoot · right click cancels a shot, else blocks' : 'left click / F swing · hold right click to block'} · Q / wheel switch weapon</span>`;
}

window.addEventListener('keydown', (e) => {
  if (toggles[e.code]) renderer.settings[toggles[e.code]] = !renderer.settings[toggles[e.code]];
  else if (e.code === 'KeyP') paused = !paused;
  else if (e.code === 'KeyV' && !e.repeat) {
    view.cycle();
    player.view = view.mode;
  }
});

// Loose an arrow. It flies from the nock towards whatever is under the
// middle of the screen, with a little loft added so gravity brings it down
// right there (so the reticle is honest at any range).
function loose(power, eye, f) {
  const from = player.nock ?? player.eye();
  const dist = rayDistance(eye, f, scene, npcs, view.distance + 0.3);
  const target = [eye[0] + f[0] * dist, eye[1] + f[1] * dist, eye[2] + f[2] * dist];
  let d = [target[0] - from[0], target[1] - from[1], target[2] - from[2]];
  let len = Math.hypot(...d);
  // Something right in your face: just shoot straight along the aim.
  if (len < 1 || d[0] * f[0] + d[1] * f[1] + d[2] * f[2] < 0) { d = f; len = 1; }
  const speed = 16 + 36 * power;
  const t = len / speed;
  arrows.fire(from, [d[0] / len * speed, d[1] / len * speed + GRAVITY * t / 2, d[2] / len * speed]);
}

// Aim reticle: four short ticks round the centre that close in as the
// string comes back, plus a centre dot once at full draw.
function reticle(draw) {
  const W = renderer.width, cx = W >> 1, cy = renderer.height >> 1;
  const gap = Math.round(3 + 7 * (1 - draw));
  const full = draw >= 1;
  const light = full ? 0xffb0f0ff : 0xffe8f0f0, dark = 0xff202020;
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
  if (!paused) {
    time += dt;
    player.update(dt, scene.colliders.concat(npcs.map((n) => n.collider)));
    playerCollider.x = player.x;
    playerCollider.z = player.z;
    const dynamic = [playerCollider, ...npcs.map((n) => n.collider)];
    for (const npc of npcs) npc.update(dt, scene.colliders, dynamic, player);
    if (player.struck) {
      // Anyone in a wedge in front of you, within sword reach, gets hit.
      for (const npc of npcs) {
        const dx = npc.x - player.x, dz = npc.z - player.z, d = Math.hypot(dx, dz);
        const off = Math.atan2(Math.sin(Math.atan2(dx, dz) - player.heading), Math.cos(Math.atan2(dx, dz) - player.heading));
        if (d < 1.9 && Math.abs(off) < 1.1) npc.hit(dx / d, dz / d);
      }
    }
    arrows.update(dt, scene, npcs);
  }

  // Aiming the bow from the free view borrows the shoulder view.
  view.aiming = player.aimView;
  player.view = view.active;
  const cam = view.update(paused ? 0 : dt, player, scene);
  const eye = cam.eye, f = cam.forward;
  if (player.shot && !paused) loose(player.shot.power, eye, f);
  player.shot = null;
  fov += (FOV - AIM_ZOOM * player.drawAmt * player.aimAmt - fov) * Math.min(1, dt * 10);
  renderer.setCamera(lookAt(eye, [eye[0] + f[0], eye[1] + f[1], eye[2] + f[2]]), projFor(fov));

  renderer.clear();
  for (const obj of scene.objects) renderer.drawMesh(obj, worldModel);
  const spin = multiply(rotationY(time * 0.9), rotationX(time * 0.6));
  for (const npc of npcs) npc.draw(renderer);
  player.draw(renderer, cam.firstPerson, cam.hideHead, eye);
  arrows.draw(renderer);
  renderer.drawMesh(scene.floater, multiply(translation(0, 1.9 + Math.sin(time * 1.5) * 0.12, 0), spin));
  if (player.weapon === 'bow' && player.aimAmt > 0.5) reticle(player.drawAmt);
  renderer.present();

  frames++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) { fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0; }
  updateHud(fps);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

// Small hook for automated checks: lets a test place the camera directly.
window.__w3dg = { player, renderer, scene, npcs, view, arrows, setPaused: (p) => { paused = p; } };
