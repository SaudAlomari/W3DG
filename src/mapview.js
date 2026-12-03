// The world map on screen (M, for now while the world is being built: later
// you'll have to find your own way). Drawn straight into the frame: the
// land shaded by its height, water, rivers, roads, the borders of the
// regions, the places, and you (the blinking arrow).

import { text, rgb } from './font.js';

const W = 320, H = 240;
const SIZE = 196;                 // pixels across the map
const X0 = (W - SIZE) >> 1, Y0 = 22;

const BIOME = [[96, 122, 64], [52, 82, 46], [118, 112, 88], [82, 88, 58]];
const MARK = {
  city: { color: rgb(240, 214, 140), size: 2, label: true },
  village: { color: rgb(226, 190, 120), size: 1, label: true },
  ruin: { color: rgb(170, 160, 150), size: 1 },
  dungeon: { color: rgb(200, 60, 50), size: 1 },
  stones: { color: rgb(200, 200, 210), size: 1 },
};

export class MapView {
  constructor() {
    this.open = false;
    this.world = null;
    this.image = null;
    this.time = 0;
  }

  toggle() { this.open = !this.open; }

  // Paint the map of `world` once (it never changes).
  paint(world) {
    this.world = world;
    const map = world.map, half = map.half, px = (2 * half) / SIZE;
    const img = new Uint32Array(SIZE * SIZE);
    const hs = new Float32Array(SIZE * SIZE), reg = new Uint8Array(SIZE * SIZE);
    const at = (i) => -half + (i + 0.5) * px;
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
      hs[j * SIZE + i] = world.landHeight(at(i), at(j));
      reg[j * SIZE + i] = map.regionAt(at(i), at(j));
    }
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
      const k = j * SIZE + i, x = at(i), z = at(j), h = hs[k];
      let c;
      if (h < world.waterAt(x, z) - 0.05) c = [44, 72, 92];
      else {
        const b = BIOME[world.biomeAt(x, z)];
        // Light from the top left.
        const slope = (hs[k] - (hs[k - SIZE - 1] ?? h)) * 0.09;
        const lift = Math.max(0, Math.min(1, h / 30)) * 50;
        const shade = Math.max(0.45, Math.min(1.5, 1 + slope));
        c = b.map((v) => (v + lift) * shade);
      }
      // Region borders: a darker dotted line.
      if (i && j && (reg[k] !== reg[k - 1] || reg[k] !== reg[k - SIZE]) && (i + j) % 2) c = c.map((v) => v * 0.45);
      img[k] = rgb(...c.map((v) => Math.max(0, Math.min(255, v | 0))));
    }
    const plot = (x, z, color, r = 0) => {
      const i = Math.floor((x + half) / px), j = Math.floor((z + half) / px);
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
        const u = i + a, v = j + b;
        if (u >= 0 && v >= 0 && u < SIZE && v < SIZE) img[v * SIZE + u] = color;
      }
    };
    const line = (pts, color, r = 0) => {
      for (let n = 0; n < pts.length - 1; n++) {
        const a = pts[n], b = pts[n + 1];
        const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (px * 0.5));
        for (let s = 0; s <= steps; s++) plot(a.x + (b.x - a.x) * (s / steps), a.z + (b.z - a.z) * (s / steps), color, r);
      }
    };
    for (const l of map.lakes) {
      for (let a = 0; a < 40; a++) for (let d = 0; d < l.r; d += px * 0.7) plot(l.x + Math.cos(a / 6.4) * d, l.z + Math.sin(a / 6.4) * d, rgb(44, 72, 92));
    }
    for (const r of map.rivers) line(r.pts, rgb(84, 140, 196));
    for (const r of map.roads) if (!r.lane) line(r.pts, rgb(196, 150, 92));
    this.image = img;
  }

  draw(renderer, world, player, dt) {
    if (!this.open) return;
    if (this.world !== world) this.paint(world);
    this.time += dt;
    const c = renderer.color, map = world.map, half = map.half, px = (2 * half) / SIZE;
    // Darken the game behind it.
    for (let i = 0; i < W * H; i++) {
      const v = c[i];
      c[i] = 0xff000000 | (((v >> 16) & 0xff) >> 2 << 16) | (((v >> 8) & 0xff) >> 2 << 8) | ((v & 0xff) >> 2);
    }
    // Frame and land.
    for (let j = -2; j < SIZE + 2; j++) for (let i = -2; i < SIZE + 2; i++) {
      const inside = i >= 0 && j >= 0 && i < SIZE && j < SIZE;
      c[(Y0 + j) * W + X0 + i] = inside ? this.image[j * SIZE + i] : rgb(70, 56, 40);
    }
    const toScreen = (x, z) => [X0 + Math.floor((x + half) / px), Y0 + Math.floor((z + half) / px)];
    const dot = (sx, sy, r, color) => {
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
        const x = sx + a, y = sy + b;
        if (x >= X0 && y >= Y0 && x < X0 + SIZE && y < Y0 + SIZE) c[y * W + x] = color;
      }
    };
    for (const p of map.places) {
      const m = MARK[p.kind];
      const [sx, sy] = toScreen(p.x, p.z);
      dot(sx, sy, m.size + 1, rgb(30, 22, 16));
      dot(sx, sy, m.size, m.color);
    }
    for (const p of map.places) {
      if (!MARK[p.kind].label) continue;
      const [sx, sy] = toScreen(p.x, p.z);
      text(renderer, p.name, sx, sy + 4, 1, p.kind === 'city' ? rgb(255, 236, 180) : rgb(220, 204, 170), { align: 'center' });
    }
    // You: an arrow pointing the way you face, blinking.
    const [sx, sy] = toScreen(player.x, player.z);
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const on = Math.sin(this.time * 8) > -0.3;
    for (let t = 0; t <= 8; t++) dot(sx + Math.round(fx * t), sy + Math.round(fz * t), 0, rgb(255, 255, 255));
    dot(sx, sy, 2, rgb(20, 14, 10));
    dot(sx, sy, 1, on ? rgb(255, 60, 40) : rgb(255, 255, 255));

    const where = world.whereIs(player.x, player.z);
    text(renderer, where.region, W / 2, 6, 1, rgb(240, 220, 170), { align: 'center' });
    const near = where.place;
    const line = near ? (where.distance < near.r + 10 ? `IN ${near.name}` : `${Math.round(where.distance)} M FROM ${near.name}`) : '';
    text(renderer, `${line} - M CLOSES`, W / 2, H - 13, 1, rgb(200, 190, 170), { align: 'center' });
  }
}
