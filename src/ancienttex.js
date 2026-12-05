// Textures for the three ancient ruins (ancients.js): each in its own stone,
// and a carved face of each with its letters in it, glowing faintly.
//
//   obsidian   black glassy blocks, violet glints (the Obsidian Stair)
//   sunstone   pale gold sandstone, worn smooth (the Sun Court)
//   moss       grey-green stone under moss and roots (the Root Gate)
//   runes0-2   the same stones, carved with rows of the old letters

import { Texture, hash, fbm } from './texture.js';

function paint(fn, size = 64) {
  const t = new Texture(size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) t.set(x, y, ...fn(x / size, y / size, x, y));
  return t;
}

// Big blocks with thin dark joints: (lx, ly) inside the block, its tint.
function blocks(x, y, bw, bh, seed) {
  const row = Math.floor(y / bh), off = (row & 1) * (bw >> 1);
  const bx = (x + off) % 64, col = Math.floor(bx / bw);
  return { lx: bx - col * bw, ly: y - row * bh, tint: hash(col, row, seed), joint: bx - col * bw < 1 || y - row * bh < 1 };
}

export function obsidianTexture(seed = 301) {
  return paint((u, v, x, y) => {
    const b = blocks(x, y, 32, 16, seed);
    if (b.joint) return [8, 6, 12];
    const n = fbm(u, v, 4, seed), glint = hash(x, y, seed + 3) > 0.985 ? 70 : 0;
    const k = 0.75 + b.tint * 0.35 + (n - 0.5) * 0.4 + (b.ly < 2 ? 0.35 : 0);
    return [(26 + glint) * k, (22 + glint * 0.5) * k, (36 + glint * 1.3) * k];
  });
}

export function sunstoneTexture(seed = 311) {
  return paint((u, v, x, y) => {
    const b = blocks(x, y, 32, 21, seed);
    if (b.joint) return [92, 70, 44];
    const n = fbm(u, v, 4, seed), streak = fbm(u * 0.3, v * 3, 3, seed + 7);
    const k = 0.82 + b.tint * 0.18 + (n - 0.5) * 0.3 + (streak - 0.5) * 0.25 - (b.ly > 18 ? 0.12 : 0);
    return [196 * k, 160 * k, 108 * k];
  });
}

export function mossStoneTexture(seed = 321) {
  return paint((u, v, x, y) => {
    const b = blocks(x, y, 21, 16, seed);
    const n = fbm(u, v, 4, seed), moss = Math.max(0, fbm(u, v, 3, seed + 5) - 0.42) * 2.4;
    if (b.joint) return [30, 40, 26];
    const k = 0.7 + b.tint * 0.25 + (n - 0.5) * 0.35;
    const m = Math.min(1, moss + (hash(x, y, seed + 1) > 0.93 ? 0.4 : 0));
    return [(104 - m * 50) * k, (112 - m * 6) * k, (100 - m * 52) * k];
  });
}

// The letters: a little made-up alphabet per ruin, carved in rows into the
// stone and lit from within (`glow`).
const GLOW = [[190, 90, 255], [255, 170, 60], [110, 255, 150]];
export function runesTexture(style) {
  const base = [obsidianTexture, sunstoneTexture, mossStoneTexture][style]();
  const t = new Texture(64), g = GLOW[style];
  t.data.set(base.data);
  for (let row = 0; row < 5; row++) {
    for (let c = 0; c < 8; c++) {
      if (hash(c, row, 40 + style) < 0.12) continue;
      const ox = 2 + c * 8, oy = 3 + row * 12;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 6; x++) {
        // Strokes: a stem, and bars and slants picked per letter.
        const id = Math.floor(hash(c, row, 50 + style) * 64);
        let on = false;
        if ((id & 1) && x === (style === 1 ? 3 : 1)) on = true;
        if ((id & 2) && y === 0) on = true;
        if ((id & 4) && y === 4 && x < 4) on = true;
        if ((id & 8) && x === y - (style === 2 ? 1 : 2)) on = true;
        if ((id & 16) && x === 5 - (y >> 1)) on = true;
        if ((id & 32) && y === 7 && x > 1) on = true;
        if (style === 1 && (x - 2.5) ** 2 + (y - 3) ** 2 < 2.5 && (id & 3) === 3) on = true;
        if (!on) continue;
        const k = 0.75 + hash(ox + x, oy + y, 9) * 0.25;
        t.set(ox + x, oy + y, g[0] * k, g[1] * k, g[2] * k);
      }
    }
  }
  return t;
}

// The energy wall round a lord's fight: bright streaks running upward.
export function wallTexture(style) {
  const g = GLOW[style];
  return paint((u, v, x, y) => {
    const streak = hash(x, 0, 70 + style), wave = 0.5 + 0.5 * Math.sin(v * Math.PI * 4 + streak * 6);
    const k = (0.25 + streak * 0.45) * (0.55 + wave * 0.45) * (1 - v * 0.6);
    return [g[0] * k, g[1] * k, g[2] * k];
  }, 16 * 4);
}

export const GLOWS = GLOW;
