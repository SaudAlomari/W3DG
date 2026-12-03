// The game menu (Tab, gamepad Start, or the ☰ touch button): a row of tabs
// along the top (CHARACTER, BAG, MAP) over the game, which keeps going
// behind it. Unlike the pause menu it never stops the world, even alone:
// you just stand there while you look.
//
// Only MAP works for now; CHARACTER and BAG are there to show where they'll
// go. Switch tabs with Q / E or the arrow keys, LT / RT on a gamepad, or by
// clicking / tapping a tab. M opens it straight on MAP. Tab, Esc, Start,
// B, ✕ (top right) or M on the map closes it.
//
// On the MAP tab: mouse wheel or two fingers zoom, left-drag or one finger
// drags the map (mapview.js has the pad's R3 / right stick and + / -).

import { text, textWidth, rgb } from './font.js';
import { MAP_BOX } from './mapview.js';

const W = 320, H = 240;
const BAR_Y = 3, BAR_H = 13;

export const TABS = [
  { id: 'character', label: 'CHARACTER', ready: false },
  { id: 'bag', label: 'BAG', ready: false },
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
      if (i < 0) return;
      const it = this.items[i];
      if (it.close) this.onClose();
      else this.tab = it.tab;
    });

    // The map: drag with the left button, wheel to zoom.
    this.drag = null;     // { x, y } last canvas point while dragging the map
    this.dragged = false; // the last press moved the map (so it's no click)
    canvas.addEventListener('mousedown', (e) => {
      if (!this.onMap() || e.button !== 0) return;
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
    canvas.addEventListener('touchstart', (e) => {
      if (!this.onMap()) return;
      for (const t of e.changedTouches) {
        const p = this.point(t);
        if (this.mapView.inside(...p) && this.touches.size < 2) this.touches.set(t.identifier, p);
      }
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
      if (before) {
        // Zoom round the middle of the two fingers, then follow it.
        const now = pinch();
        if (before.d > 2) this.mapView.zoomBy(now.d / before.d, before.x, before.y);
        this.mapView.pan(now.x - before.x, now.y - before.y);
      } else this.mapView.pan(dx, dy);
    }, { passive: false });
    const lift = (e) => { for (const t of e.changedTouches) this.touches.delete(t.identifier); };
    canvas.addEventListener('touchend', lift);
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

  draw(renderer, world, player, dt, { pad = false, touch = false } = {}) {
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
      this.mapView.draw(renderer, world, player, dt);
    } else {
      text(renderer, t.label, W / 2, 100, 2, C.head, { align: 'center' });
      text(renderer, 'COMING LATER', W / 2, 124, 1, C.dim, { align: 'center' });
    }
  }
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
