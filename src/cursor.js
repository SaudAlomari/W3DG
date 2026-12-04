// Hide the mouse pointer while a gamepad is being used; it comes back when
// the mouse really moves. (A TV browser's own pointer, such as Android TV's
// blue dot, is drawn by the browser itself: a page can't hide that one.)

import { padKey } from './keyboard.js';

const root = document.documentElement;
const style = document.createElement('style');
style.textContent = 'html.pad, html.pad * { cursor: none !important; }';
document.head.appendChild(style);

let padTime = -1e9;

function padUsed() {
  padTime = performance.now();
  root.classList.add('pad');
}

// Any button down or stick pushed, on any pad.
function poll() {
  for (const p of navigator.getGamepads?.() ?? []) {
    if (!p || !p.connected) continue;
    if (p.buttons.some((b) => (typeof b === 'object' ? b.pressed : b > 0.5)) || p.axes.some((a) => Math.abs(a) > 0.4)) { padUsed(); break; }
  }
  requestAnimationFrame(poll);
}
requestAnimationFrame(poll);

window.addEventListener('keydown', (e) => { if (padKey(e)) padUsed(); }, true);
let mx = null, my = null;
window.addEventListener('mousemove', (e) => {
  // A real move (a few pixels), not one while the pad is in use.
  const moved = mx != null && Math.abs(e.clientX - mx) + Math.abs(e.clientY - my) >= 3;
  mx = e.clientX; my = e.clientY;
  if (moved && performance.now() - padTime > 300) root.classList.remove('pad');
}, true);
