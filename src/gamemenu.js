// The game menu (Tab, gamepad Start, or the ☰ touch button): a row of tabs
// along the top (CHARACTER, BAG, MAP) over the game, which keeps going
// behind it. Unlike the pause menu it never stops the world, even alone:
// you just stand there while you look.
//
// CHARACTER shows how you are and what you know; BAG what you carry (use
// things from it); MAP the land you've explored. Switch tabs with Q / E or the arrow keys, LT / RT on a gamepad, or by
// clicking / tapping a tab. M opens it straight on MAP. Tab, Esc, Start,
// B, ✕ (top right) or M on the map closes it.
//
// On the MAP tab: mouse wheel or two fingers zoom, left-drag or one finger
// drags the map (mapview.js has the pad's R3 / right stick and + / -).
// Right click or a long press (a finger held still for LONG_PRESS seconds)
// puts a waypoint down (or, on it, takes it away); on a pad, A at the
// cursor (main.js / gamepad.js).

import { text, textWidth, rgb } from './font.js';
import { MAP_BOX, WAYPOINT_COLOR } from './mapview.js';
import { direction } from './knowledge.js';
import { ARMS, condition } from './gear.js';

const W = 320, H = 240;
const BAR_Y = 3, BAR_H = 13;
const BAG_Y = 40, BAG_LINE = 11, BAG_ROWS = 14;
const LONG_PRESS = 0.5;  // seconds a finger is held still on the map to put a waypoint down
const STILL = 4;         // canvas pixels it may wander meanwhile

export const TABS = [
  { id: 'character', label: 'CHARACTER', ready: true },
  { id: 'bag', label: 'BAG', ready: true },
  { id: 'map', label: 'MAP', ready: true },
];

const C = {
  text: rgb(196, 188, 172),
  dim: rgb(120, 112, 100),
  hi: rgb(255, 238, 200),
  head: rgb(214, 172, 44),
  selFill: rgb(84, 18, 14),
  selEdge: rgb(176, 44, 30),
  box: rgb(18, 14, 12),
  boxEdge: rgb(90, 80, 70),
  hoverEdge: rgb(150, 130, 110),
  worn: rgb(200, 90, 60),
};

export class GameMenu {
  // `mapView` draws the MAP tab.
  constructor(canvas, mapView) {
    this.canvas = canvas;
    this.mapView = mapView;
    this.open = false;
    this.tab = TABS.findIndex((t) => t.id === 'map'); // opens where you left it
    this.hover = -1;
    this.items = [];  // clickable boxes: { x, y, w, h, tab } or { close: true }
    this.onClose = () => {};
    this.layout();

    canvas.addEventListener('mousemove', (e) => {
      if (!this.open || document.pointerLockElement) return;
      this.hover = this.itemAt(e);
    });
    canvas.addEventListener('click', (e) => {
      if (!this.open || document.pointerLockElement) return;
      if (this.dragged) { this.dragged = false; return; }
      const i = this.itemAt(e);
      if (i < 0) { this.bagClick(...this.point(e)); return; }
      const it = this.items[i];
      if (it.close) this.onClose();
      else this.tab = it.tab;
    });

    // The map: drag with the left button, wheel to zoom.
    this.drag = null;     // { x, y } last canvas point while dragging the map
    this.dragged = false; // the last press moved the map (so it's no click)
    canvas.addEventListener('mousedown', (e) => {
      if (!this.onMap()) return;
      // Right click: a waypoint.
      if (e.button === 2) { this.mapView.pickAt(...this.point(e)); return; }
      if (e.button !== 0) return;
      const [x, y] = this.point(e);
      if (!this.mapView.inside(x, y)) return;
      this.drag = { x, y };
      this.dragged = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.drag) return;
      if (!this.onMap()) { this.drag = null; return; }
      const [x, y] = this.point(e);
      if (Math.abs(x - this.drag.x) + Math.abs(y - this.drag.y) > 0) this.dragged = true;
      this.mapView.pan(x - this.drag.x, y - this.drag.y);
      this.drag = { x, y };
    });
    window.addEventListener('mouseup', () => { this.drag = null; });
    canvas.addEventListener('wheel', (e) => {
      if (!this.onMap()) return;
      e.preventDefault();
      const [x, y] = this.point(e);
      // Mouse wheels send big steps, trackpads a stream of small ones.
      const d = Math.max(-200, Math.min(200, e.deltaMode ? e.deltaY * 40 : e.deltaY));
      this.mapView.zoomBy(Math.pow(1.0018, -d), x, y);
    }, { passive: false });

    // Fingers on the map: one drags it, two pinch to zoom (and drag).
    this.touches = new Map(); // identifier -> [x, y] canvas point
    const fingers = () => [...this.touches.values()];
    const pinch = () => {
      const [a, b] = fingers();
      return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
    };
    // One finger held still: a long press (see LONG_PRESS), timed in draw().
    this.long = null; // { id, x, y, t }
    canvas.addEventListener('touchstart', (e) => {
      if (!this.onMap()) return;
      for (const t of e.changedTouches) {
        const p = this.point(t);
        if (this.mapView.inside(...p) && this.touches.size < 2) this.touches.set(t.identifier, p);
      }
      this.long = this.touches.size === 1 && e.touches.length === 1
        ? { id: e.changedTouches[0].identifier, x: this.touches.values().next().value[0], y: this.touches.values().next().value[1], t: 0 } : null;
    }, { passive: true });
    canvas.addEventListener('touchmove', (e) => {
      if (!this.touches.size) return;
      e.preventDefault();
      if (!this.onMap()) { this.touches.clear(); return; }
      const before = this.touches.size === 2 ? pinch() : null;
      let dx = 0, dy = 0;
      for (const t of e.changedTouches) {
        const old = this.touches.get(t.identifier);
        if (!old) continue;
        const p = this.point(t);
        dx += p[0] - old[0]; dy += p[1] - old[1];
        this.touches.set(t.identifier, p);
      }
      // Moved (or a second finger): no long press.
      if (this.long) {
        const p = this.touches.get(this.long.id);
        if (before || !p || Math.hypot(p[0] - this.long.x, p[1] - this.long.y) > STILL) this.long = null;
      }
      if (before) {
        // Zoom round the middle of the two fingers, then follow it.
        const now = pinch();
        if (before.d > 2) this.mapView.zoomBy(now.d / before.d, before.x, before.y);
        this.mapView.pan(now.x - before.x, now.y - before.y);
      } else this.mapView.pan(dx, dy);
    }, { passive: false });
    const lift = (e) => {
      for (const t of e.changedTouches) {
        this.touches.delete(t.identifier);
        if (this.long?.id === t.identifier) this.long = null;
      }
    };
    canvas.addEventListener('touchend', lift);
    canvas.addEventListener('touchend', (e) => {
      if (!this.open || this.tabId !== 'bag') return;
      const t = e.changedTouches[0];
      if (this.bagClick(...this.point(t))) e.preventDefault();
    });
    canvas.addEventListener('touchcancel', lift);
  }

  onMap() { return this.open && this.tabId === 'map' && !document.pointerLockElement; }

  // A mouse event or touch, in canvas pixels.
  point(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H];
  }

  // Tab boxes, left to right from the left edge, and ✕ on the right.
  layout() {
    let x = 4;
    this.items = TABS.map((t, i) => {
      const w = textWidth(t.label) + 10;
      const box = { x, y: BAR_Y, w, h: BAR_H, tab: i };
      x += w + 3;
      return box;
    });
    this.items.push({ x: W - 4 - BAR_H, y: BAR_Y, w: BAR_H, h: BAR_H, close: true });
  }

  show(tab) {
    if (tab) this.tab = TABS.findIndex((t) => t.id === tab);
    this.open = true;
    this.hover = -1;
  }

  hide() { this.open = false; }

  get tabId() { return TABS[this.tab].id; }

  // Next / previous tab, wrapping round.
  step(d) {
    this.tab = (this.tab + d + TABS.length) % TABS.length;
  }

  itemAt(e) {
    const [x, y] = this.point(e);
    return this.items.findIndex((it) => x >= it.x - 1 && x < it.x + it.w + 1 && y >= it.y - 2 && y < it.y + it.h + 2);
  }

  // BAG: pick a line with up / down (W S, the D-pad), use it with E,
  // Enter or A, or click / tap it (twice: pick, then use). Your arms and
  // armour come first (using one takes it in hand or puts it on, or away /
  // off again), then everything else in the bag.
  rows() { return this.info?.rows() ?? []; }
  bagMove(d) {
    const n = this.rows().length;
    if (n) this.bagSel = ((this.bagSel ?? 0) + d + n) % n;
  }
  bagUse() {
    const row = this.rows()[this.bagSel ?? 0];
    if (row) this.said = this.info.use(row.key) ?? `YOU CAN'T USE THAT NOW`;
    this.saidTime = 3;
    this.bagSel = Math.min(this.bagSel ?? 0, Math.max(0, this.rows().length - 1));
  }
  bagClick(x, y) {
    if (this.tabId !== 'bag' || !this.info) return false;
    const i = Math.floor((y - BAG_Y) / BAG_LINE) + (this.bagTop ?? 0);
    const n = this.rows().length;
    if (x < 20 || x > W - 20 || y < BAG_Y - 2 || i >= Math.min(n, (this.bagTop ?? 0) + BAG_ROWS)) return false;
    if (this.bagSel === i) this.bagUse(); else this.bagSel = i;
    return true;
  }

  // `info`: { bag, map, name, home, knowledge, use(id) } for the CHARACTER and
  // BAG tabs, and `time` ({ clock, part, note: [lines] }) for the MAP tab.
  draw(renderer, world, player, dt, { pad = false, touch = false, info = null } = {}) {
    this.info = info;
    if (!this.open) return;
    const c = renderer.color;
    // Darken the game behind it.
    for (let i = 0; i < W * H; i++) {
      const v = c[i];
      c[i] = 0xff000000 | (((v >> 16) & 0xff) >> 2 << 16) | (((v >> 8) & 0xff) >> 2 << 8) | ((v & 0xff) >> 2);
    }
    // The tab bar.
    this.items.forEach((it, i) => {
      const sel = !it.close && it.tab === this.tab;
      const hot = i === this.hover;
      rect(renderer, it.x, it.y, it.w, it.h, sel ? C.selFill : C.box, sel ? C.selEdge : hot ? C.hoverEdge : C.boxEdge);
      if (it.close) {
        // A pixel ✕.
        const col = hot ? C.hi : C.text;
        for (let k = 3; k < it.w - 3; k++) {
          put(renderer, it.x + k, it.y + k, col);
          put(renderer, it.x + it.w - 1 - k, it.y + k, col);
        }
        return;
      }
      const t = TABS[it.tab];
      text(renderer, t.label, it.x + it.w / 2, it.y + 3, 1, sel ? C.hi : t.ready ? C.text : C.dim, { align: 'center' });
    });
    // Which buttons switch tabs, beside the ✕.
    const hint = pad ? 'LT RT' : touch ? '' : 'Q E';
    if (hint) text(renderer, hint, W - 8 - BAR_H, BAR_Y + 3, 1, C.dim, { align: 'right' });
    // How to zoom, under the map's left edge.
    if (TABS[this.tab].id === 'map') {
      // Bottom right (the health bars are bottom left).
      const zoom = Math.round(this.mapView.zoom * 10) / 10;
      const zoomHint = `${pad ? 'R3' : touch ? 'PINCH' : 'WHEEL'} ZOOM ${zoom}X`;
      text(renderer, zoomHint, W - 4, MAP_BOX.y + MAP_BOX.h + 4, 1, zoom > 1 ? C.text : C.dim, { align: 'right' });
      if (zoom > 1) text(renderer, pad ? 'R-STICK MOVE' : 'DRAG MOVE', W - 4, MAP_BOX.y + MAP_BOX.h + 14, 1, C.dim, { align: 'right' });
    }

    const t = TABS[this.tab];
    if (t.id === 'map') {
      // A finger held still on the map: a waypoint once it's been long enough.
      if (this.long && this.onMap()) {
        this.long.t += dt;
        this.mapView.press = { x: this.long.x, y: this.long.y, k: Math.min(1, this.long.t / LONG_PRESS) };
        if (this.long.t >= LONG_PRESS) { this.mapView.pickAt(this.long.x, this.long.y); this.long = null; }
      }
      if (!this.long) this.mapView.press = null;
      this.mapView.draw(renderer, world, player, dt, info?.knowledge, pad);
      // The time of day, in the space left of the map.
      const tm = info?.time;
      if (tm) {
        const x = (MAP_BOX.x - 2) / 2;
        text(renderer, 'TIME', x, MAP_BOX.y + 4, 1, C.dim, { align: 'center' });
        text(renderer, tm.clock, x, MAP_BOX.y + 14, 1, C.hi, { align: 'center' });
        text(renderer, tm.part, x, MAP_BOX.y + 24, 1, C.head, { align: 'center' });
        if (tm.note) tm.note.forEach((l, i) => text(renderer, l, x, MAP_BOX.y + 38 + i * 9, 1, C.dim, { align: 'center' }));
      }
      // The waypoint, in the space right of the map: how far, which way,
      // and how to put one down.
      const rx = (MAP_BOX.x + MAP_BOX.w + 2 + W) / 2, wp = this.mapView.waypoint;
      text(renderer, 'WAYPOINT', rx, MAP_BOX.y + 4, 1, C.dim, { align: 'center' });
      if (wp) {
        const d = Math.hypot(wp.x - player.x, wp.z - player.z);
        text(renderer, d >= 1000 ? `${(d / 1000).toFixed(1)} KM` : `${Math.round(d)} M`, rx, MAP_BOX.y + 14, 1, WAYPOINT_COLOR, { align: 'center' });
        text(renderer, direction(player.x, player.z, wp.x, wp.z), rx, MAP_BOX.y + 24, 1, C.head, { align: 'center' });
      } else text(renderer, 'NONE', rx, MAP_BOX.y + 14, 1, C.dim, { align: 'center' });
      const how = pad ? ['A: PUT ONE', 'AT THE +', '(L-STICK', 'MOVES IT)'] : touch ? ['HOLD A', 'FINGER ON', 'THE MAP'] : ['RIGHT CLICK', 'THE MAP'];
      const y0 = MAP_BOX.y + 40;
      how.forEach((l, i) => text(renderer, l, rx, y0 + i * 9, 1, C.dim, { align: 'center' }));
      if (wp) {
        const again = pad ? ['A ON IT', 'TAKES IT', 'AWAY'] : touch ? ['HOLD ON IT', 'TO TAKE IT', 'AWAY'] : ['AGAIN ON IT', 'TAKES IT', 'AWAY'];
        again.forEach((l, i) => text(renderer, l, rx, y0 + (how.length + 1) * 9 + i * 9, 1, C.dim, { align: 'center' }));
      }
    } else if (t.id === 'bag' && info) {
      this.drawBag(renderer, info, pad, touch, dt);
    } else if (t.id === 'character' && info) {
      this.drawCharacter(renderer, world, player, info);
    }
  }

  drawBag(renderer, info, pad, touch, dt) {
    const bag = info.bag, list = info.rows();
    text(renderer, `${bag.coins} COINS`, W / 2, 24, 1, C.head, { align: 'center' });
    if (!list.length) text(renderer, 'NOTHING IN YOUR BAG', W / 2, 60, 1, C.dim, { align: 'center' });
    this.bagSel = Math.min(this.bagSel ?? 0, Math.max(0, list.length - 1));
    // More lines than fit: the list scrolls to keep the one picked in view.
    const top = this.bagTop = Math.max(0, Math.min(this.bagSel - Math.floor(BAG_ROWS / 2), list.length - BAG_ROWS));
    list.slice(top, top + BAG_ROWS).forEach((row, k) => {
      const i = top + k, y = BAG_Y + k * BAG_LINE, sel = i === this.bagSel;
      if (sel) rect(renderer, 20, y - 2, W - 40, BAG_LINE, C.selFill, C.selEdge);
      text(renderer, row.name, 26, y, 1, sel ? C.hi : C.text);
      text(renderer, row.right, W - 26, y, 1, row.worn ? C.worn : sel ? C.hi : C.dim, { align: 'right' });
    });
    if (top > 0) text(renderer, '^', W - 14, BAG_Y, 1, C.dim);
    if (top + BAG_ROWS < list.length) text(renderer, 'V', W - 14, BAG_Y + (BAG_ROWS - 1) * BAG_LINE, 1, C.dim);
    const row = list[this.bagSel];
    if (row) text(renderer, row.about, W / 2, 196, 1, row.worn ? C.worn : C.text, { align: 'center' });
    text(renderer, `${pad ? 'A' : touch ? 'TAP AGAIN' : 'ENTER'} TO USE${row?.key.startsWith('#') ? ', HOLD OR WEAR' : ''}`, W / 2, 208, 1, C.dim, { align: 'center' });
    if (this.said && (this.saidTime -= dt) > 0) text(renderer, this.said, W / 2, 222, 1, C.hi, { align: 'center' });
  }

  drawCharacter(renderer, world, player, info) {
    const s = player.stats, k = info.knowledge;
    let seen = 0, heard = 0;
    for (const how of k.places.values()) if (how === 2) seen++; else heard++;
    const rows = [
      ['NAME', info.charName],
      ['HEALTH', `${Math.ceil(s.health)} / ${s.max.health}`],
      ['STAMINA', `${Math.round(s.stamina)} / ${s.max.stamina}`],
      ['MANA', `${Math.round(s.mana)} / ${s.max.mana}`],
      ['COINS', `${info.bag.coins}`],
      ['WAKES UP AT', info.home],
      ['PLACES FOUND', `${seen}`],
      ['PLACES HEARD OF', `${heard}`],
      ['WEAPON', gearLine(info.gear?.held, player.weapon.name.toUpperCase())],
      ['ARMOUR', gearLine(info.gear?.armour, 'NONE')],
    ];
    rows.forEach(([a, b], i) => {
      text(renderer, a, 60, 30 + i * 15, 1, C.dim);
      text(renderer, b ?? '', 160, 30 + i * 15, 1, C.text);
    });
  }
}

// "LONGSWORD 80%", or `none` for nothing.
function gearLine(t, none) {
  if (!t) return none;
  return `${ARMS[t.id].name} ${condition(t)}%${t.d <= 0 ? ' WORN OUT' : ''}`;
}

function put(renderer, x, y, col) {
  if (x >= 0 && y >= 0 && x < W && y < H) renderer.color[y * W + x] = col;
}

// A filled box with a 1-pixel edge.
function rect(renderer, x, y, w, h, fill, edge) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    put(renderer, x + i, y + j, (i === 0 || j === 0 || i === w - 1 || j === h - 1) ? edge : fill);
  }
}
