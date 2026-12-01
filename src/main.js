// Step 1 test scene: a spinning brick cube over a foggy stone floor.

import { Renderer } from './renderer.js';
import { perspective, lookAt, multiply, translation, rotationX, rotationY } from './math.js';
import { brickTexture, groundTexture } from './texture.js';
import { cube, groundGrid } from './mesh.js';

const canvas = document.getElementById('screen');
const renderer = new Renderer(canvas);

const cubeMesh = cube(brickTexture(64), 1.4);
const ground = groundGrid(groundTexture(64), 24, 2);

const proj = perspective((60 * Math.PI) / 180, canvas.width / canvas.height, renderer.near, 100);

// Keyboard toggles so the director can compare PS1 effects on and off.
const toggles = { j: 'jitter', a: 'affine', f: 'fog', d: 'dither' };
const hud = document.getElementById('hud');
let paused = false;

function updateHud(fps) {
  const s = renderer.settings;
  const flag = (k, name) => `<span class="${s[name] ? 'on' : 'off'}">[${k.toUpperCase()}] ${name}</span>`;
  hud.innerHTML =
    Object.entries(toggles).map(([k, n]) => flag(k, n)).join(' ') +
    ` <span class="dim">[Space] ${paused ? 'resume' : 'pause'} · ${fps} fps · ${renderer.stats.triangles} tris</span>`;
}

window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (toggles[key]) renderer.settings[toggles[key]] = !renderer.settings[toggles[key]];
  else if (key === ' ') { paused = !paused; e.preventDefault(); }
});

let time = 0, last = performance.now(), frames = 0, fpsTimer = 0, fps = 0;

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!paused) time += dt;

  // Camera drifts slowly around the cube so the floor and fog are visible.
  const camAngle = time * 0.15;
  const eye = [Math.sin(camAngle) * 5, 2.2, Math.cos(camAngle) * 5];
  renderer.setCamera(lookAt(eye, [0, 1.1, 0]), proj);

  renderer.clear();
  renderer.drawMesh(ground, translation(0, 0, 0));
  const spin = multiply(rotationY(time * 0.9), rotationX(time * 0.6));
  renderer.drawMesh(cubeMesh, multiply(translation(0, 1.3 + Math.sin(time * 1.5) * 0.15, 0), spin));
  renderer.present();

  frames++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) { fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0; }
  updateHud(fps);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
