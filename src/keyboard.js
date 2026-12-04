// The game's own on-screen keyboard. It pops up over the bottom of the frame
// when a text box is picked (clicked, tapped, or A on a gamepad), so typing
// never needs the phone's own keyboard and works with a gamepad.
//
//   gamepad    D-pad / left stick: move between keys  A: press the key
//              B: delete (on an empty box: close)  X: space  Y: shift
//              LB / RB: letters <-> signs  START: OK
//   mouse /    click or tap a key. A click off the keys presses the key
//   touch      picked (a TV browser's pointer); clicking another box or
//              button closes the keyboard and does that instead
//   TV remote  arrows: move between keys  OK: press the key  BACK: close
//   keyboard   a real keyboard types straight in, but only the characters
//              that are on this keyboard (and that the box takes). Enter:
//              OK, Esc: close, Backspace: delete, arrows: move between keys
//
// SHIFT once: the next letter is a capital. Twice quickly: CAPS (stays on).
// Keys a box doesn't take (e.g. signs in a username) are greyed out and
// skipped.
//
// What it types into is a target:
//   { label, get(), set(v), max, allow(ch) -> ch | null, letters: 'lower' |
//     'upper' | 'any', secret, ok(), okLabel, closed() }
// allow() gets each character and gives back what goes in the box (e.g.
// lower-cased) or null to refuse it.

import { text, textWidth, rgb } from './font.js';

const W = 320;

const C = {
  panel: rgb(14, 10, 9),
  panelEdge: rgb(120, 96, 70),
  key: rgb(38, 30, 26),
  keyEdge: rgb(92, 80, 68),
  keyOff: rgb(22, 18, 16),
  label: rgb(214, 204, 186),
  off: rgb(66, 62, 56),
  dim: rgb(120, 112, 100),
  hi: rgb(255, 238, 200),
  head: rgb(214, 172, 44),
  selFill: rgb(84, 18, 14),
  selEdge: rgb(176, 44, 30),
  flash: rgb(150, 70, 40),
  box: rgb(6, 4, 4),
};

// The two layers. A string is a key that types itself; an object is a
// special key ({ a: action, w: width in key units, label }).
const SHIFT = { a: 'shift', w: 2, label: 'SHIFT' };
const DEL = { a: 'del', w: 1.5, label: 'DEL' };
const SPACE = { a: 'space', w: 3, label: 'SPACE' };
const OK = { a: 'ok', w: 2, label: 'OK' };
const LAYOUTS = [
  [
    [...'1234567890'],
    [...'qwertyuiop'],
    [...'asdfghjkl-'],
    [SHIFT, ...'zxcvbnm', "'"],
    [{ a: 'layer', w: 1.5, label: '#+=' }, '@', SPACE, '.', DEL, OK],
  ],
  [
    [...'1234567890'],
    [...'!@#$%^&*()'],
    [...'-_=+[]{};:'],
    [...'\'"`|<>/\\?~'],
    [{ a: 'layer', w: 1.5, label: 'ABC' }, ',', SPACE, '.', DEL, OK],
  ],
];

// Every character on the keyboard (a real keyboard may type only these).
export const KEYBOARD_CHARS = new Set();
for (const layer of LAYOUTS) for (const row of layer) for (const k of row) {
  if (typeof k === 'string') { KEYBOARD_CHARS.add(k); KEYBOARD_CHARS.add(k.toUpperCase()); }
}
KEYBOARD_CHARS.add(' ');

// Where it sits in the 320x240 frame.
const UNIT = 29, KEY_H = 14, ROW = 16;
const PX = 8, PW = W - 16, PY = 124, PH = 114;
const KX = (W - 10 * UNIT) / 2, KY = PY + 21;
const BOX = { x: PX + 6, y: PY + 4, w: PW - 12, h: 13 };
export const KEYBOARD_TOP = PY;

const DOUBLE_TAP = 0.35;   // two SHIFTs this close: CAPS
const SHOW_LAST = 0.9;     // a password's last character shows this long
const REPEAT_DELAY = 0.4, REPEAT_RATE = 0.07; // holding B deletes on

// Arrows, Enter and Back from a keyboard or a TV remote (whose keys come
// through under all sorts of names): 'up' 'down' 'left' 'right' 'enter'
// 'back', or null.
export function navKey(e) {
  const k = e.key, c = e.keyCode;
  if (k === 'ArrowUp' || k === 'Up' || c === 19) return 'up';
  if (k === 'ArrowDown' || k === 'Down' || c === 20) return 'down';
  if (k === 'ArrowLeft' || k === 'Left' || c === 21) return 'left';
  if (k === 'ArrowRight' || k === 'Right' || c === 22) return 'right';
  if (k === 'Enter' || k === 'Select' || k === 'Accept' || e.code === 'NumpadEnter' || c === 13 || c === 23) return 'enter';
  if (k === 'Escape' || k === 'GoBack' || k === 'BrowserBack' || k === 'Esc') return 'back';
  return null;
}

// A gamepad button that a browser turned into a key press (Android TV
// browsers do: KEYCODE_BUTTON_A = 96 and so on), by name, or null.
export function padKey(e) {
  const m = /^Gamepad(A|B|X|Y|LeftShoulder|RightShoulder|Start|Select)/.exec(e.key ?? '');
  if (m) return { LeftShoulder: 'LB', RightShoulder: 'RB', Start: 'START', Select: 'SELECT' }[m[1]] ?? m[1];
  return { 96: 'A', 97: 'B', 99: 'X', 100: 'Y', 102: 'LB', 103: 'RB', 108: 'START', 109: 'SELECT' }[e.keyCode] ?? null;
}

// Standard gamepad buttons.
const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, START: 9 };

export class Keyboard {
  constructor() {
    this.open = false;
    this.target = null;
    this.layer = 0;
    this.shift = 0;        // 0 off, 1 the next letter, 2 CAPS
    this.shiftTime = -1;
    this.time = 0;
    this.row = 1; this.col = 0;
    this.flashKey = null; this.flashTime = 0;
    this.lastTyped = -10;
    this.bHeld = 0;
    this.build();
  }

  // --- Opening and closing ---------------------------------------------------

  // keyNav: opened with the arrows and Enter (a TV remote), so Enter
  // presses keys.
  show(target, keyNav = this.keyNav ?? false) {
    const was = this.open;
    this.target = target;
    this.open = true;
    this.shift = 0;
    this.lastTyped = -10;
    this.keyNav = keyNav;
    // A new box starts on the letters.
    if (!was) { this.layer = 0; this.build(); this.focusOn('q'); }
    else if (this.layer) this.setLayer(0);
    else this.build();
    if (this.cur()?.off) this.focusFirst();
  }

  hide() {
    if (!this.open) return;
    this.open = false;
    const t = this.target;
    this.target = null;
    t?.closed?.();
  }

  // --- Keys ------------------------------------------------------------------

  // Lay out the current layer: rows of { ch | a, label, x, y, w, h, off }.
  build() {
    this.rows = LAYOUTS[this.layer].map((row, r) => {
      let u = 0;
      return row.map((k) => {
        const key = typeof k === 'string' ? { ch: k, w: 1 } : { ...k };
        key.x = KX + u * UNIT; key.y = KY + r * ROW;
        key.pw = key.w * UNIT - 2; key.h = KEY_H;
        u += key.w;
        key.off = !this.usable(key);
        return key;
      });
    });
  }

  // Does the box take what this key types?
  usable(key) {
    const t = this.target;
    if (!t) return true;
    if (key.ch) {
      if (/[a-z]/.test(key.ch)) return !!(t.allow(key.ch) ?? t.allow(key.ch.toUpperCase()));
      return t.allow(key.ch) != null;
    }
    if (key.a === 'space') return t.allow(' ') != null;
    if (key.a === 'shift') return t.letters === 'any';
    if (key.a === 'layer') {
      // Only if the other layer has something the box takes.
      return LAYOUTS[1 - this.layer].some((row) => row.some((k) => typeof k === 'string' && t.allow(k) != null
        && !LAYOUTS[this.layer].some((r2) => r2.includes(k))));
    }
    return true;
  }

  cur() { return this.rows[this.row]?.[this.col]; }

  focusOn(ch) {
    this.rows.forEach((row, r) => row.forEach((k, c) => { if (k.ch === ch) { this.row = r; this.col = c; } }));
  }

  focusFirst() {
    for (let r = 0; r < this.rows.length; r++) {
      const c = this.rows[r].findIndex((k) => !k.off);
      if (c >= 0) { this.row = r; this.col = c; return; }
    }
  }

  // What a letter key types now (and shows).
  caseOf(ch) {
    if (!/[a-z]/.test(ch)) return ch;
    const l = this.target?.letters ?? 'any';
    if (l === 'upper' || (l === 'any' && this.shift)) return ch.toUpperCase();
    return ch;
  }

  // Move between keys: along the row (round the ends), or to the key
  // nearest above / below, skipping greyed-out keys.
  move(dx, dy) {
    const rows = this.rows;
    if (dx) {
      const row = rows[this.row];
      for (let i = 1; i <= row.length; i++) {
        const c = (this.col + dx * i + row.length * 2) % row.length;
        if (!row[c].off) { this.col = c; return; }
      }
      return;
    }
    const k = this.cur(), cx = k.x + k.pw / 2;
    for (let i = 1; i < rows.length; i++) {
      const r = (this.row + dy * i + rows.length * 2) % rows.length;
      let best = -1, bestD = Infinity;
      rows[r].forEach((o, c) => {
        if (o.off) return;
        const d = Math.abs(o.x + o.pw / 2 - cx);
        if (d < bestD) { bestD = d; best = c; }
      });
      if (best >= 0) { this.row = r; this.col = best; return; }
    }
  }

  press(key = this.cur()) {
    if (!key || key.off) return;
    this.flash(key);
    switch (key.a) {
      case 'shift': {
        const quick = this.time - this.shiftTime < DOUBLE_TAP;
        this.shift = this.shift === 0 ? 1 : this.shift === 1 && quick ? 2 : 0;
        this.shiftTime = this.time;
        break;
      }
      case 'layer': this.setLayer(1 - this.layer); break;
      case 'space': this.type(' '); break;
      case 'del': this.erase(); break;
      case 'ok': this.ok(); break;
      default: {
        this.type(this.caseOf(key.ch));
        if (this.shift === 1 && /[a-z]/.test(key.ch)) this.shift = 0;
      }
    }
  }

  // Letters (0) or signs (1). The focus stays where it was (on the same
  // key spot), or on the next key along if that one's greyed out.
  setLayer(n) {
    if (n === this.layer) return;
    const onLayerKey = this.cur()?.a === 'layer';
    this.layer = n;
    this.build();
    if (onLayerKey) { this.row = 4; this.col = this.rows[4].findIndex((k) => k.a === 'layer'); return; }
    this.row = Math.min(this.row, this.rows.length - 1);
    this.col = Math.min(this.col, this.rows[this.row].length - 1);
    if (this.cur().off) { this.move(1, 0); if (this.cur().off) this.focusFirst(); }
  }

  key(a) { return this.rows.flat().find((k) => k.a === a); }

  flash(key) { this.flashKey = key.ch ?? key.a; this.flashTime = this.time; }

  // --- Typing ----------------------------------------------------------------

  type(ch) {
    const t = this.target;
    if (!t || !KEYBOARD_CHARS.has(ch)) return false;
    const v = t.get();
    if (v.length >= t.max) return false;
    const c = t.allow(ch, v);
    if (c == null) return false;
    t.set(v + c);
    this.lastTyped = this.time;
    return true;
  }

  typeText(str) { for (const ch of str) this.type(ch); }

  erase() {
    const t = this.target;
    if (t) t.set(t.get().slice(0, -1));
    this.lastTyped = -10;
  }

  ok() { this.target?.ok?.(); }

  // --- Input -----------------------------------------------------------------

  // A real keyboard, while the keyboard is up. True if it was used.
  // Enter: after moving between keys with the arrows (a TV remote's
  // D-pad), it presses the key picked; after typing, it's OK.
  onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const nav = navKey(e);
    if (e.key.length === 1) {
      // Only what's on the keyboard: anything else is swallowed.
      this.keyNav = false;
      if (KEYBOARD_CHARS.has(e.key)) {
        if (this.type(e.key)) this.flashChar(e.key);
      }
    } else if (padKey(e)) this.button(padKey(e));
    else if (nav === 'enter') { if (this.keyNav) this.press(); else this.ok(); }
    else if (nav === 'back') this.hide();
    else if (e.code === 'Backspace' || e.key === 'Backspace') this.erase();
    else if (nav) {
      this.keyNav = true;
      this.navBy = 'pad';
      this.move(...{ up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[nav]);
    } else if (e.key === 'Tab') { /* nothing */ } else return false;
    return true;
  }

  flashChar(ch) {
    const low = ch.toLowerCase();
    for (const row of this.rows) for (const key of row) {
      if (key.ch === low || key.ch === ch) { this.flash(key); return; }
      if (ch === ' ' && key.a === 'space') { this.flash(key); return; }
    }
  }

  // The gamepad, each frame: `pressed(i)` true the frame button i goes
  // down, `held(i)` while it's down. (Directions are the menu's: it calls
  // move().)
  pad(pressed, held, dt) {
    const name = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'START'].find((n) => pressed(PAD[n]));
    if (name) this.button(name);
    if (name === 'B') this.bHeld = 0;
    // Holding B keeps deleting.
    if (held(PAD.B) && this.open) {
      const before = this.bHeld;
      this.bHeld += dt;
      if (before < REPEAT_DELAY && this.bHeld >= REPEAT_DELAY) this.erase();
      else if (this.bHeld > REPEAT_DELAY && Math.floor((this.bHeld - REPEAT_DELAY) / REPEAT_RATE) > Math.floor((before - REPEAT_DELAY) / REPEAT_RATE)) this.erase();
    } else this.bHeld = 0;
  }

  // A gamepad button by name (from the Gamepad API, or a key event that a
  // TV's browser makes from the pad: see padKey).
  button(name) {
    this.navBy = 'pad';
    switch (name) {
      case 'A': this.padPressTime = performance.now(); this.press(); break;
      case 'B': if (!this.target?.get()) this.hide(); else this.erase(); break;
      case 'X': { const k = this.key('space'); if (!k.off) this.press(k); break; }
      // SHIFT (from the signs, back to the letters first).
      case 'Y': if (this.target?.letters === 'any') { this.setLayer(0); this.press(this.key('shift')); } break;
      case 'LB': case 'RB': { const k = this.key('layer'); if (!k.off) { this.flash(k); this.setLayer(1 - this.layer); } break; }
      case 'START': this.ok(); break;
    }
  }

  // Frame point (x, y): over the keyboard at all?
  contains(x, y) { return this.open && x >= PX && x < PX + PW && y >= PY && y < PY + PH; }

  keyAt(x, y) {
    for (let r = 0; r < this.rows.length; r++) for (let c = 0; c < this.rows[r].length; c++) {
      const k = this.rows[r][c];
      if (x >= k.x - 1 && x < k.x + k.pw + 1 && y >= k.y - 1 && y < k.y + k.h + 1) return [r, c];
    }
    return null;
  }

  hover(x, y) {
    const at = this.keyAt(x, y);
    if (!at || this.rows[at[0]][at[1]].off || (at[0] === this.row && at[1] === this.col)) return;
    [this.row, this.col] = at;
    this.navBy = 'pointer';
  }

  // A click or tap at frame point (x, y). True if the keyboard took it.
  click(x, y) {
    // Picking keys with the pad / arrows: a click (which some TV browsers
    // make from the pad's A, wherever their pointer is) presses the key
    // picked, not what's under the pointer; right after the pad's own A
    // press, it's the same press twice, so it's dropped.
    if (this.open && this.navBy === 'pad') {
      if (performance.now() - (this.padPressTime ?? -1e9) > 400) this.press();
      return true;
    }
    if (!this.contains(x, y)) return false;
    // On a key: that key. Elsewhere on the keyboard: the key picked (a TV
    // browser's pointer can sit anywhere while its remote picks keys).
    const at = this.keyAt(x, y);
    if (at && !this.rows[at[0]][at[1]].off) [this.row, this.col] = at;
    this.press();
    return true;
  }

  // --- Drawing ---------------------------------------------------------------

  update(dt) { this.time += dt; }

  draw(renderer, { pad = false } = {}) {
    if (!this.open) return;
    const t = this.target;
    rect(renderer, PX, PY, PW, PH, C.panel, C.panelEdge);

    // The box being typed in: its name, then what's in it.
    rect(renderer, BOX.x, BOX.y, BOX.w, BOX.h, C.box, C.keyEdge);
    const label = `${t.label}:`;
    text(renderer, label, BOX.x + 4, BOX.y + 3, 1, C.head);
    const x0 = BOX.x + 4 + textWidth(label + ' ');
    let v = t.get();
    if (t.secret) v = v.length ? '*'.repeat(v.length - 1) + (this.time - this.lastTyped < SHOW_LAST ? v.slice(-1) : '*') : '';
    const room = Math.floor((BOX.x + BOX.w - 4 - x0) / 6) - 1;
    if (v.length > room) v = v.slice(v.length - room);
    const full = t.get().length >= t.max;
    text(renderer, v + (!full && this.time * 2.5 & 1 ? '_' : ''), x0, BOX.y + 3, 1, C.hi, { exact: true });

    // The keys.
    this.rows.forEach((row, r) => row.forEach((k, c) => {
      const sel = r === this.row && c === this.col;
      const lit = this.flashKey === (k.ch ?? k.a) && this.time - this.flashTime < 0.12;
      const on = k.a === 'shift' && this.shift;
      rect(renderer, k.x, k.y, k.pw, k.h, k.off ? C.keyOff : lit ? C.flash : sel ? C.selFill : C.key,
        sel && !k.off ? C.selEdge : k.off ? C.keyOff : on ? C.head : C.keyEdge);
      let lab = k.ch ? this.caseOf(k.ch) : k.label;
      if (k.a === 'shift' && this.shift === 2) lab = 'CAPS';
      if (k.a === 'ok' && t.okLabel) lab = t.okLabel;
      const col = k.off ? C.off : sel ? C.hi : on ? C.head : k.a === 'ok' ? C.head : C.label;
      text(renderer, lab, k.x + k.pw / 2, k.y + 4, 1, col, { align: 'center', exact: true });
    }));

    const hint = pad ? 'A KEY  B DEL  X SPACE  Y SHIFT  RB #+=  START OK'
      : 'TAP KEYS OR TYPE  ENTER: OK  ESC: CLOSE';
    text(renderer, hint, W / 2, PY + PH - 10, 1, C.dim, { align: 'center' });
  }
}

// A filled box with a 1-pixel edge.
function rect(renderer, x, y, w, h, fill, edge) {
  const c = renderer.color, H = renderer.color.length / W;
  x = Math.round(x); y = Math.round(y); w = Math.round(w);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = x + i, py = y + j;
    if (px < 0 || px >= W || py < 0 || py >= H) continue;
    c[py * W + px] = (i === 0 || j === 0 || i === w - 1 || j === h - 1) ? edge : fill;
  }
}
