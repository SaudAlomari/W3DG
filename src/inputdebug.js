// An input check for odd devices (a TV's browser, say): a box in the top
// right corner listing what the page actually gets, so we can see how a
// device's buttons come through. Open the game with ?debug=input in the
// address, or type debugInput() in the command block.
//
//   PADS   every gamepad the browser lets the page see: its name, layout
//          (standard or not), buttons held (by number) and pushed sticks
//   the rest, newest first: key presses (key / code / keyCode), pointer
//          presses and clicks (mouse, touch or pen, and where), touches,
//          and whether the page has focus

const LINES = 14;
let box = null, log = [], last = '';

function add(line) {
  if (line === last && log.length) { log[0] = log[0].replace(/( x\d+)?$/, (m) => ` x${(parseInt(m.slice(2), 10) || 1) + 1}`); return; }
  last = line;
  log.unshift(line);
  log = log.slice(0, LINES);
}

function pads() {
  const out = [];
  let any = false;
  for (const p of navigator.getGamepads?.() ?? []) {
    if (!p) continue;
    any = true;
    const held = [];
    p.buttons.forEach((b, i) => { if (typeof b === 'object' ? b.pressed || b.value > 0.5 : b > 0.5) held.push(i); });
    const axes = p.axes.map((a, i) => (Math.abs(a) > 0.3 ? `${i}:${a.toFixed(1)}` : null)).filter(Boolean);
    out.push(`PAD ${p.index} ${p.connected ? '' : '(gone) '}${p.mapping || 'no-layout'} "${p.id.slice(0, 28)}"`);
    out.push(`  buttons: ${held.join(',') || '-'}  sticks: ${axes.join(' ') || '-'}`);
  }
  if (!navigator.getGamepads) out.push('NO GAMEPAD API IN THIS BROWSER');
  else if (!any) out.push('NO PADS SEEN (press a button on it)');
  return out;
}

function frame() {
  if (!box) return;
  box.textContent = [`INPUT CHECK  focus:${document.hasFocus() ? 'yes' : 'NO'}`, ...pads(), '--- newest first ---', ...log].join('\n');
  requestAnimationFrame(frame);
}

export function startInputDebug() {
  if (box) return;
  box = document.createElement('pre');
  box.style.cssText = 'position:fixed;right:4px;top:4px;z-index:99999;margin:0;padding:6px 8px;max-width:46vw;'
    + 'background:rgba(0,0,0,0.78);color:#ffe9c0;font:12px/1.3 monospace;pointer-events:none;white-space:pre-wrap;border:1px solid #b02c1e';
  (document.getElementById('stage') ?? document.body).appendChild(box); // stays in sight in full screen
  const o = { capture: true, passive: true };
  addEventListener('keydown', (e) => add(`keydown  key=${JSON.stringify(e.key)} code=${e.code || '-'} keyCode=${e.keyCode}`), o);
  addEventListener('keyup', (e) => add(`keyup    key=${JSON.stringify(e.key)} keyCode=${e.keyCode}`), o);
  for (const t of ['pointerdown', 'pointerup']) addEventListener(t, (e) => add(`${t} ${e.pointerType} at ${e.clientX | 0},${e.clientY | 0} button=${e.button}`), o);
  addEventListener('click', (e) => add(`click    at ${e.clientX | 0},${e.clientY | 0} detail=${e.detail}`), o);
  addEventListener('touchstart', (e) => add(`touchstart x${e.touches.length}`), o);
  addEventListener('gamepadconnected', (e) => add(`gamepadconnected ${e.gamepad.index} ${e.gamepad.mapping || 'no-layout'}`), o);
  addEventListener('gamepaddisconnected', (e) => add(`gamepaddisconnected ${e.gamepad.index}`), o);
  addEventListener('blur', () => add('page lost focus'), o);
  addEventListener('focus', () => add('page got focus'), o);
  let moves = 0;
  addEventListener('mousemove', () => { if (++moves % 20 === 1) add('mousemove (pointer moving)'); }, o);
  requestAnimationFrame(frame);
}

if (new URLSearchParams(location.search).get('debug') === 'input') startInputDebug();
