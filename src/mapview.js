// The world map: the MAP tab of the game menu (gamemenu.js; M opens it
// straight there). It only shows what you know (knowledge.js): the land
// you've walked through, and the places you've found (or heard of: those
// blink and have a "?"). Drawn straight into the frame: the
// land shaded by its height, water, rivers, roads, the borders of the
// regions, the places, and you (a small triangle pointing the way you face).
//
// Zoom 1x to 3x: mouse wheel, pinch, + / -, or R3 on the pad (2x, 3x, 1x).
// Zoomed in, drag with the left mouse button or one finger, or push the
// right stick, to move the view round. The input arrives through
// gamemenu.js; this file only keeps the view and draws it.
//
// Waypoint: right click, a long press (a finger held still), or A on a
// gamepad (the left stick moves a cursor) puts it down there; the same on
// the waypoint takes it away. It's shown as a yellow flag here, and on the
// compass (compass.js). main.js keeps it in your save, and takes it away
// when you get there.

import { text, rgb } from './font.js';

const W = 320, H = 240;
const SIZE = 184;                 // pixels across the map
const X0 = (W - SIZE) >> 1, Y0 = 21; // under the game menu's tab bar
export const MAP_BOX = { x: X0, y: Y0, w: SIZE, h: SIZE };
export const MAX_ZOOM = 3;
const HI = 3;                     // the sharp image is painted at 3x
const HI_ROWS = 48;               // rows of it painted per frame (~16 ms)

const BIOME = [[96, 122, 64], [52, 82, 46], [118, 112, 88], [82, 88, 58]];
const WATER = [44, 72, 92];
const PARCH = [rgb(58, 50, 38), rgb(62, 53, 40), rgb(56, 48, 37), rgb(60, 52, 39)];
const KCELL = 32;                 // metres per explored square (knowledge.js CELL)
export const WAYPOINT_COLOR = rgb(255, 214, 40);
const PICK = 6;                   // pixels: this close to the waypoint takes it away
export const MARK = {
  city: { color: rgb(240, 214, 140), size: 2, label: true },
  village: { color: rgb(226, 190, 120), size: 1, label: true },
  ruin: { color: rgb(170, 160, 150), size: 1 },
  dungeon: { color: rgb(200, 60, 50), size: 1 },
  stones: { color: rgb(200, 200, 210), size: 1 },
  ancient: { color: rgb(196, 120, 255), size: 2, label: true },   // the three ancient ruins (ancients.js)
};

// One painting of the whole map, `res` pixels across, done a few rows at a
// time (`step`) so the sharp one doesn't stall a frame.
class Painting {
  constructor(world, res) {
    this.world = world;
    this.res = res;
    this.img = new Uint32Array(res * res);
    this.hs = new Float32Array(res * res);
    this.reg = new Uint8Array(res * res);
    this.row = 0;
    this.done = false;
  }

  step(rows) {
    if (this.done) return;
    const { world, res, img, hs, reg } = this, map = world.map, half = map.half, px = (2 * half) / res;
    const at = (i) => -half + (i + 0.5) * px;
    const k1 = res / SIZE; // pixels per map pixel at 1x
    const end = Math.min(res, this.row + rows);
    for (let j = this.row; j < end; j++) {
      for (let i = 0; i < res; i++) {
        hs[j * res + i] = world.landHeight(at(i), at(j));
        reg[j * res + i] = map.regionAt(at(i), at(j));
      }
      for (let i = 0; i < res; i++) {
        const k = j * res + i, x = at(i), z = at(j), h = hs[k];
        let c;
        if (h < world.waterAt(x, z) - 0.05) c = WATER;
        else {
          const b = BIOME[world.biomeAt(x, z)];
          // Light from the top left (the same slope whatever the size).
          const back = i && j ? hs[k - res - 1] : h;
          const slope = (h - back) * 0.09 * k1;
          const lift = Math.max(0, Math.min(1, h / 30)) * 50;
          const shade = Math.max(0.45, Math.min(1.5, 1 + slope));
          c = b.map((v) => (v + lift) * shade);
        }
        // Region borders: a darker dotted line.
        if (i && j && (reg[k] !== reg[k - 1] || reg[k] !== reg[k - res]) && (i + j) % 2) c = c.map((v) => v * 0.45);
        img[k] = rgb(...c.map((v) => Math.max(0, Math.min(255, v | 0))));
      }
    }
    this.row = end;
    if (end < res) return;
    // Water and roads over the land. Lines are a pixel wide at 1x; on the
    // sharp image two, so they don't break up when it's shown at 2x.
    const n = res > SIZE ? 2 : 1;
    const plot = (x, z, color) => {
      const i = Math.floor((x + half) / px), j = Math.floor((z + half) / px);
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
        const u = i + a, v = j + b;
        if (u >= 0 && v >= 0 && u < res && v < res) img[v * res + u] = color;
      }
    };
    const line = (pts, color) => {
      for (let m = 0; m < pts.length - 1; m++) {
        const a = pts[m], b = pts[m + 1];
        const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (px * 0.5));
        for (let s = 0; s <= steps; s++) plot(a.x + (b.x - a.x) * (s / steps), a.z + (b.z - a.z) * (s / steps), color);
      }
    };
    for (const l of map.lakes) {
      const turns = Math.ceil(40 * k1);
      for (let a = 0; a < turns; a++) for (let d = 0; d < l.r; d += px * 0.7) plot(l.x + Math.cos(a * 2 * Math.PI / turns) * d, l.z + Math.sin(a * 2 * Math.PI / turns) * d, rgb(...WATER));
    }
    for (const r of map.rivers) line(r.pts, rgb(84, 140, 196));
    for (const r of map.roads) if (!r.lane) line(r.pts, rgb(196, 150, 92));
    this.hs = this.reg = null;
    this.done = true;
  }
}

export class MapView {
  constructor() {
    this.world = null;
    this.lo = null;   // 1x painting
    this.hi = null;   // 3x painting, for zooming in
    this.time = 0;
    this.zoom = 1;
    this.cx = 0;      // the world point in the middle of the map box
    this.cz = 0;
    this.waypoint = null; // { x, z } in the world, or null
    this.cursor = null;   // the gamepad's cursor, { x, z } in the world (null till the stick moves it)
    this.press = null;    // a finger being held for a long press: { x, y, k (0..1) } canvas point
  }

  toWorld(x, y) {
    const s = this.scale;
    return { x: this.cx + (x - X0 - SIZE / 2) / s, z: this.cz + (y - Y0 - SIZE / 2) / s };
  }
  toScreen(x, z) {
    const s = this.scale;
    return [X0 + SIZE / 2 + (x - this.cx) * s, Y0 + SIZE / 2 + (z - this.cz) * s];
  }

  // Right click / long press / A at canvas point (x, y): a waypoint there,
  // or (on the waypoint) none. Returns 'set', 'removed' or null (off the map).
  pickAt(x, y) {
    if (!this.world || !this.inside(x, y)) return null;
    if (this.waypoint) {
      const [wx, wy] = this.toScreen(this.waypoint.x, this.waypoint.z);
      if (Math.hypot(wx - x, wy - y) <= PICK || (x >= wx - 2 && x <= wx + 8 && y >= wy - 11 && y <= wy + 1)) { this.waypoint = null; this.said('WAYPOINT REMOVED'); return 'removed'; }
    }
    const half = this.world.map.half - 1, w = this.toWorld(x, y);
    this.waypoint = { x: Math.max(-half, Math.min(half, w.x)), z: Math.max(-half, Math.min(half, w.z)) };
    this.said('WAYPOINT SET');
    return 'set';
  }

  said(msg) { this.note = msg; this.noteTime = 1.6; }

  // The gamepad's cursor: moved (dx, dy) screen pixels, starting from you.
  // Pushed against the edge of the map, the view follows it.
  moveCursor(dx, dy, player) {
    if (!this.world) return;
    if (!this.cursor) this.cursor = { x: player.x, z: player.z };
    let [sx, sy] = this.toScreen(this.cursor.x, this.cursor.z);
    sx = Math.max(X0 - 40, Math.min(X0 + SIZE + 40, sx)); sy = Math.max(Y0 - 40, Math.min(Y0 + SIZE + 40, sy));
    sx += dx; sy += dy;
    const m = 6;
    const px = sx < X0 + m ? sx - (X0 + m) : sx > X0 + SIZE - m ? sx - (X0 + SIZE - m) : 0;
    const py = sy < Y0 + m ? sy - (Y0 + m) : sy > Y0 + SIZE - m ? sy - (Y0 + SIZE - m) : 0;
    if (px || py) this.pan(-px, -py);
    sx = Math.max(X0 + 1, Math.min(X0 + SIZE - 2, sx)); sy = Math.max(Y0 + 1, Math.min(Y0 + SIZE - 2, sy));
    this.cursor = this.toWorld(sx, sy);
  }

  // A: a waypoint under the cursor (or none, on it).
  pickAtCursor(player) {
    if (!this.cursor) this.moveCursor(0, 0, player);
    const [sx, sy] = this.toScreen(this.cursor.x, this.cursor.z);
    this.pickAt(Math.max(X0, Math.min(X0 + SIZE - 1, sx)), Math.max(Y0, Math.min(Y0 + SIZE - 1, sy)));
  }

  // World units per screen pixel and back.
  get scale() { return SIZE * this.zoom / (2 * this.world.map.half); }

  // Is canvas point (x, y) on the map?
  inside(x, y) {
    return x >= X0 && y >= Y0 && x < X0 + SIZE && y < Y0 + SIZE;
  }

  // Keep the view on the map.
  clamp() {
    if (!this.world) return;
    const half = this.world.map.half, lim = half - half / this.zoom;
    this.cx = Math.max(-lim, Math.min(lim, this.cx));
    this.cz = Math.max(-lim, Math.min(lim, this.cz));
  }

  // Zoom to `zoom`, keeping the world point under canvas point (x, y)
  // where it is (the middle of the map if not given).
  zoomTo(zoom, x = X0 + SIZE / 2, y = Y0 + SIZE / 2) {
    if (!this.world) return;
    zoom = Math.max(1, Math.min(MAX_ZOOM, zoom));
    const s0 = this.scale;
    const wx = this.cx + (x - X0 - SIZE / 2) / s0, wz = this.cz + (y - Y0 - SIZE / 2) / s0;
    this.zoom = zoom;
    const s1 = this.scale;
    this.cx = wx - (x - X0 - SIZE / 2) / s1;
    this.cz = wz - (y - Y0 - SIZE / 2) / s1;
    this.clamp();
  }

  zoomBy(k, x, y) { this.zoomTo(this.zoom * k, x, y); }

  // R3: 1x -> 2x -> 3x -> 1x. Zooming in from the whole map goes to you.
  cycleZoom(player) {
    if (!this.world) return;
    const next = this.zoom < 1.99 ? 2 : this.zoom < 2.99 ? 3 : 1;
    if (this.zoom < 1.01 && next > 1) { this.cx = player.x; this.cz = player.z; }
    this.zoom = next;
    this.clamp();
  }

  // Drag the map by (dx, dy) canvas pixels (it follows the finger).
  pan(dx, dy) {
    if (!this.world) return;
    const s = this.scale;
    this.cx -= dx / s;
    this.cz -= dy / s;
    this.clamp();
  }

  // `known`: the player's Knowledge (knowledge.js): only what they've
  // explored and the places they know of are shown.
  // `pad`: a gamepad is in use (the cursor shows).
  draw(renderer, world, player, dt, known = null, pad = false) {
    if (this.world !== world) {
      this.world = world;
      this.cursor = null;
      this.lo = new Painting(world, SIZE);
      this.hi = new Painting(world, SIZE * HI);
      this.zoom = 1; this.cx = this.cz = 0;
    }
    this.lo.step(SIZE);
    this.hi.step(HI_ROWS);
    this.time += dt;
    const c = renderer.color, map = world.map, half = map.half;
    const s = this.scale;
    // Sharp image once zoomed in (and painted); the 1x one otherwise.
    const p = this.zoom > 1.2 && this.hi.done ? this.hi : this.lo;
    const res = p.res, img = p.img, k = res / (2 * half);
    const cols = new Int32Array(SIZE), kcols = new Int32Array(SIZE);
    const kn = known?.n ?? 0;
    for (let i = 0; i < SIZE; i++) {
      const wx = this.cx + (i - SIZE / 2 + 0.5) / s;
      cols[i] = Math.max(0, Math.min(res - 1, Math.floor((wx + half) * k)));
      kcols[i] = Math.floor((wx + half) / KCELL);
    }
    // Frame and land.
    const edge = rgb(70, 56, 40);
    for (let j = -2; j < SIZE + 2; j++) {
      const y = Y0 + j;
      if (j < 0 || j >= SIZE) {
        for (let i = -2; i < SIZE + 2; i++) c[y * W + X0 + i] = edge;
        continue;
      }
      c[y * W + X0 - 2] = c[y * W + X0 - 1] = c[y * W + X0 + SIZE] = c[y * W + X0 + SIZE + 1] = edge;
      const wz = this.cz + (j - SIZE / 2 + 0.5) / s;
      const row = Math.max(0, Math.min(res - 1, Math.floor((wz + half) * k))) * res;
      if (!known) { for (let i = 0; i < SIZE; i++) c[y * W + X0 + i] = img[row + cols[i]]; continue; }
      // Unexplored: blank parchment, with a faint grain.
      const kj = Math.floor((wz + half) / KCELL);
      for (let i = 0; i < SIZE; i++) {
        const ki = kcols[i];
        const bit = kj >= 0 && kj < kn && ki >= 0 && ki < kn ? kj * kn + ki : -1;
        c[y * W + X0 + i] = bit >= 0 && (known.bits[bit >> 3] & (1 << (bit & 7))) ? img[row + cols[i]] : PARCH[(i * 7 + j * 13) & 3];
      }
    }
    const toScreen = (x, z) => [Math.floor(X0 + SIZE / 2 + (x - this.cx) * s), Math.floor(Y0 + SIZE / 2 + (z - this.cz) * s)];
    const put = (x, y, color) => {
      if (x >= X0 && y >= Y0 && x < X0 + SIZE && y < Y0 + SIZE) c[y * W + x] = color;
    };
    const dot = (sx, sy, r, color) => {
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) put(sx + a, sy + b, color);
    };
    // Places get a little bigger zoomed in.
    const grow = this.zoom >= 2.5 ? 1 : 0;
    const how = (pl) => (known ? known.knows(pl.id) : 2);
    for (const pl of map.places) {
      if (!how(pl)) continue;
      const m = MARK[pl.kind];
      const [sx, sy] = toScreen(pl.x, pl.z);
      dot(sx, sy, m.size + 1 + grow, rgb(30, 22, 16));
      dot(sx, sy, m.size + grow, how(pl) === 1 && (this.time * 2 & 1) ? rgb(120, 100, 80) : m.color);
    }
    for (const pl of map.places) {
      const h = how(pl);
      if (!h || (!MARK[pl.kind].label && this.zoom < 1.9)) continue;
      const [sx, sy] = toScreen(pl.x, pl.z);
      if (!this.inside(sx, sy) || sy + 12 + grow > Y0 + SIZE) continue;
      const name = h === 1 ? `${pl.name}?` : pl.name;
      text(renderer, name, sx, sy + 4 + grow, 1, h === 1 ? rgb(170, 160, 140) : pl.kind === 'city' ? rgb(255, 236, 180) : rgb(220, 204, 170), { align: 'center' });
    }
    // The waypoint: a little yellow flag on a pole, its foot on the spot.
    if (this.waypoint) {
      const [wx, wy] = toScreen(this.waypoint.x, this.waypoint.z);
      const dark = rgb(30, 22, 16);
      const flag = (ox, oy, pole, cloth) => {
        for (let k = 0; k < 10; k++) put(wx + ox, wy - k + oy, pole);
        [2, 4, 6, 4, 2].forEach((w, r) => { for (let j = 1; j <= w; j++) put(wx + j + ox, wy - 9 + r + oy, cloth); });
      };
      flag(1, 1, dark, dark);
      flag(0, 0, rgb(236, 226, 206), WAYPOINT_COLOR);
      put(wx - 1, wy, dark); put(wx + 1, wy, dark);
    }
    // You: a small triangle pointing the way you face, blinking.
    const [px, py] = toScreen(player.x, player.z);
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const on = Math.sin(this.time * 8) > -0.3;
    triangle(put, px + 0.5, py + 0.5, fx, fz, 6.2, 4.6, rgb(20, 14, 10));
    triangle(put, px + 0.5, py + 0.5, fx, fz, 4.5, 3.2, on ? rgb(255, 60, 40) : rgb(255, 255, 255));

    // The gamepad's cursor: a small cross.
    if (pad) {
      if (!this.cursor) this.cursor = { x: player.x, z: player.z };
      const [ux, uy] = toScreen(this.cursor.x, this.cursor.z);
      const on = rgb(255, 255, 255), dark = rgb(20, 14, 10);
      for (let k = 2; k <= 5; k++) for (const [a, b] of [[k, 0], [-k, 0], [0, k], [0, -k]]) { put(ux + a + 1, uy + b + 1, dark); put(ux + a, uy + b, on); }
    }
    // A finger held still: a ring closing round it till the waypoint goes down.
    if (this.press) {
      const n = Math.ceil(24 * this.press.k);
      for (let a = 0; a < n; a++) {
        const t = (a / 24) * Math.PI * 2 - Math.PI / 2;
        put(Math.round(this.press.x + Math.cos(t) * 7), Math.round(this.press.y + Math.sin(t) * 7), WAYPOINT_COLOR);
      }
    }
    if (this.note && (this.noteTime -= dt) > 0) text(renderer, this.note, X0 + SIZE / 2, Y0 + 4, 1, WAYPOINT_COLOR, { align: 'center' });

    const where = world.whereIs(player.x, player.z);
    const B = Y0 + SIZE + 4;
    text(renderer, where.region, W / 2, B, 1, rgb(240, 220, 170), { align: 'center' });
    const near = where.place && (!known || known.knows(where.place.id)) ? where.place : null;
    const line = near ? (where.distance < near.r + 10 ? `IN ${near.name}` : `${Math.round(where.distance)} M FROM ${near.name}`) : '';
    text(renderer, line, W / 2, B + 10, 1, rgb(200, 190, 170), { align: 'center' });
  }
}

// A filled triangle at (cx, cy) pointing along (fx, fz): its tip `len`
// pixels ahead of the middle, its back corners `len` * 0.7 behind and
// `wide` out to the sides.
function triangle(put, cx, cy, fx, fz, len, wide, color) {
  const pts = [
    [cx + fx * len, cy + fz * len],
    [cx - fx * len * 0.7 - fz * wide, cy - fz * len * 0.7 + fx * wide],
    [cx - fx * len * 0.7 + fz * wide, cy - fz * len * 0.7 - fx * wide],
  ];
  const x0 = Math.floor(Math.min(...pts.map((q) => q[0]))), x1 = Math.ceil(Math.max(...pts.map((q) => q[0])));
  const y0 = Math.floor(Math.min(...pts.map((q) => q[1]))), y1 = Math.ceil(Math.max(...pts.map((q) => q[1])));
  const side = (a, b, x, y) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const X = x + 0.5, Y = y + 0.5;
    const d0 = side(pts[0], pts[1], X, Y), d1 = side(pts[1], pts[2], X, Y), d2 = side(pts[2], pts[0], X, Y);
    if ((d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0)) put(x, y, color);
  }
}
