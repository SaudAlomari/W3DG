// Procedural textures for the outdoors: ground for each biome, water, bark,
// leaves, rock. All 64x64, made at startup like the ones in texture.js.

import { Texture, hash, fbm } from './texture.js';

// Fill a texture from fn(x, y, n) -> [r, g, b], where n is a little noise.
function paint(seed, fn, size = 64) {
  const tex = new Texture(size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = fn(x / size, y / size, x, y);
      tex.set(x, y, r, g, b);
    }
  }
  return tex;
}

// Meadow grass: mid green, patchy, with light and dark blades.
export function grassTexture(seed = 101) {
  return paint(seed, (u, v, x, y) => {
    const n = fbm(u, v, 4, seed), p = fbm(u, v, 2, seed + 5);
    const blade = hash(x, y >> 1, seed);
    let g = 0.78 + (n - 0.5) * 0.5 + (blade > 0.9 ? 0.25 : blade < 0.08 ? -0.25 : 0);
    const dry = Math.max(0, p - 0.55) * 2;
    return [(58 + dry * 40) * g, (92 + dry * 10) * g, (40 + dry * 6) * g];
  });
}

// Forest floor: dark moss, brown needles and leaf litter.
export function forestFloorTexture(seed = 111) {
  return paint(seed, (u, v, x, y) => {
    const n = fbm(u, v, 4, seed), litter = fbm(u, v, 8, seed + 9);
    const needle = hash(x, y, seed) > 0.86;
    let g = 0.7 + (n - 0.5) * 0.5;
    if (needle) g *= 1.25;
    const brown = Math.max(0, litter - 0.45) * 2;
    return [(42 + brown * 38) * g, (60 + brown * 6) * g, (30 + brown * 4) * g];
  });
}

// Marsh mud: dark, wet olive-brown with puddle sheen.
export function mudTexture(seed = 121) {
  return paint(seed, (u, v, x, y) => {
    const n = fbm(u, v, 4, seed), wet = fbm(u, v, 2, seed + 3);
    let g = 0.7 + (n - 0.5) * 0.6;
    const sheen = wet > 0.62 ? 0.25 : 0;
    const moss = hash(x >> 1, y >> 1, seed) > 0.8 ? 0.2 : 0;
    return [(64 - moss * 20) * g + sheen * 30, (58 + moss * 30) * g + sheen * 34, 38 * g + sheen * 36];
  });
}

// Highland ground: thin grass over grey stones.
export function heathTexture(seed = 131) {
  return paint(seed, (u, v, x, y) => {
    const n = fbm(u, v, 4, seed), stones = fbm(u, v, 6, seed + 7);
    const stone = stones > 0.58;
    let g = 0.75 + (n - 0.5) * 0.5 + (hash(x, y, seed) - 0.5) * 0.15;
    if (stone) return [104 * g, 104 * g, 98 * g];
    return [70 * g, 80 * g, 52 * g];
  });
}

// Bare rock: grey with dark cracks running roughly level.
export function rockTexture(seed = 141) {
  return paint(seed, (u, v, x, y) => {
    const n = fbm(u, v, 4, seed);
    const strata = fbm(u * 0.5, v * 3, 4, seed + 4);
    let g = 0.72 + (n - 0.5) * 0.6;
    if (Math.abs(strata - 0.5) < 0.03) g *= 0.5;
    const moss = Math.max(0, fbm(u, v, 2, seed + 8) - 0.55) * 2;
    return [(96 - moss * 30) * g, (96 + moss * 10) * g, (92 - moss * 34) * g];
  });
}

// Still, dark water with a few lighter ripples.
export function waterTexture(seed = 151) {
  return paint(seed, (u, v) => {
    const n = fbm(u, v, 4, seed);
    const ripple = Math.sin((v * 6 + fbm(u, v, 2, seed + 2) * 3) * Math.PI * 2) > 0.92;
    const g = 0.8 + (n - 0.5) * 0.3 + (ripple ? 0.3 : 0);
    return [34 * g, 58 * g, 66 * g];
  });
}

// Bark: dark brown in vertical streaks (v runs up the trunk).
export function barkTexture(seed = 161) {
  return paint(seed, (u, v, x, y) => {
    const streak = fbm(u * 4, v * 0.5, 4, seed);
    const n = hash(x, y >> 2, seed);
    const g = 0.6 + streak * 0.6 + (n - 0.5) * 0.2;
    return [70 * g, 52 * g, 36 * g];
  });
}

// Grey, dead wood.
export function deadwoodTexture(seed = 171) {
  return paint(seed, (u, v, x, y) => {
    const streak = fbm(u * 4, v * 0.5, 4, seed);
    const g = 0.6 + streak * 0.6 + (hash(x, y >> 2, seed) - 0.5) * 0.2;
    return [84 * g, 78 * g, 68 * g];
  });
}

// Broad leaves: clumps of green with dark gaps.
export function leavesTexture(seed = 181) {
  return paint(seed, (u, v, x, y) => {
    const clump = fbm(u, v, 8, seed);
    const n = hash(x, y, seed);
    let g = 0.55 + clump * 0.8 + (n - 0.5) * 0.25;
    if (clump < 0.38) g *= 0.5;
    return [46 * g, 78 * g, 34 * g];
  });
}

// Pine needles: dark blue-green, in drooping bands.
export function pineTexture(seed = 191) {
  return paint(seed, (u, v, x, y) => {
    const band = (y % 16) / 16;
    const n = hash(x, y, seed);
    const g = 0.55 + band * 0.5 + (n - 0.5) * 0.3 + (fbm(u, v, 4, seed) - 0.5) * 0.3;
    return [30 * g, 62 * g, 48 * g];
  });
}

// Reeds and dry tall grass: pale yellow-green stalks.
export function reedTexture(seed = 201) {
  return paint(seed, (u, v, x) => {
    const stalk = hash(x, 0, seed);
    const g = 0.6 + stalk * 0.5 + (fbm(u, v, 4, seed) - 0.5) * 0.3;
    return [112 * g, 118 * g, 66 * g];
  });
}

// --- Villages ---------------------------------------------------------------

// A dirt road: packed brown earth, wheel ruts, a few pebbles.
export function roadTexture(seed = 211) {
  return paint(seed, (u, v, x, y) => {
    const n = fbm(u, v, 4, seed), clump = fbm(u, v, 8, seed + 3);
    let g = 0.78 + (n - 0.5) * 0.45 + (clump - 0.5) * 0.2;
    const pebble = hash(x >> 1, y >> 1, seed) > 0.93;
    if (pebble) return [118 * g, 112 * g, 100 * g];
    return [104 * g, 84 * g, 60 * g];
  });
}

// Thatch: straw in bundles running down the roof (v), darker with age.
export function thatchTexture(seed = 221) {
  return paint(seed, (u, v, x, y) => {
    const straw = hash(x, y >> 3, seed);
    const course = (y % 16) / 16;
    const old = fbm(u, v, 4, seed + 4);
    let g = 0.6 + straw * 0.35 + course * 0.25 - Math.max(0, old - 0.55) * 0.8;
    if (y % 16 === 15) g *= 0.6;
    return [118 * g, 98 * g, 58 * g];
  });
}

// Timber frame: dark oak beams (posts, a rail and a brace) over pale,
// stained wattle and daub.
export function timberTexture(seed = 231) {
  return paint(seed, (u, v, x, y) => {
    const n = fbm(u, v, 4, seed), grime = fbm(u, v, 2, seed + 7);
    const post = x < 6 || x >= 58, rail = y >= 28 && y < 34, top = y < 5;
    const brace = Math.abs((x - 6) - (y - 34) * 1.7) < 4 && y >= 34 && x < 58;
    if (post || rail || top || brace) {
      const g = 0.55 + hash(x >> 2, y, seed) * 0.15 + (n - 0.5) * 0.3;
      return [70 * g, 50 * g, 34 * g];
    }
    const g = 0.82 + (n - 0.5) * 0.3 - Math.max(0, grime - 0.5) * 0.5 - (y / 64) * 0.12;
    return [164 * g, 152 * g, 126 * g];
  });
}

// A dark doorway or the black of a deep place.
export function darkTexture(seed = 241) {
  return paint(seed, (u, v, x, y) => {
    const g = 0.6 + hash(x, y, seed) * 0.4;
    return [14 * g, 12 * g, 12 * g];
  });
}

// Iron: dark, pitted, a little rust.
export function ironTexture(seed = 251) {
  return paint(seed, (u, v, x, y) => {
    const n = fbm(u, v, 4, seed), rust = Math.max(0, fbm(u, v, 2, seed + 5) - 0.55) * 2;
    const g = 0.7 + (n - 0.5) * 0.5 + (hash(x, y, seed) - 0.5) * 0.15;
    return [(46 + rust * 50) * g, (46 + rust * 20) * g, 50 * g];
  });
}

// Cobbles: rounded grey stones packed in rows, dark earth between.
export function cobbleTexture(seed = 261) {
  return paint(seed, (u, v, x, y) => {
    const row = y >> 3, off = (row & 1) * 4;
    const cx = (x + off) >> 3, lx = (x + off) & 7, ly = y & 7;
    const edge = Math.max(Math.abs(lx - 3.5), Math.abs(ly - 3.5));
    const n = fbm(u, v, 4, seed);
    if (edge > 3) return [44 * (0.8 + n * 0.4), 40 * (0.8 + n * 0.4), 34];
    const tint = hash(cx, row, seed);
    const g = (0.7 + tint * 0.35 + (n - 0.5) * 0.3) * (edge > 2.4 ? 0.8 : lx + ly < 5 ? 1.12 : 1);
    return [100 * g, 98 * g, 92 * g];
  });
}

// Log walls: round logs laid one on another, dark gaps between, the cut
// ends showing at the corners now and then.
export function logTexture(seed = 271) {
  return paint(seed, (u, v, x, y) => {
    const row = y >> 3, ly = y & 7;
    const n = fbm(u, v, 4, seed);
    const round = 1 - Math.abs(ly - 3.5) / 4.5;
    let g = (0.55 + round * 0.45) * (0.85 + hash(x >> 3, row, seed) * 0.2 + (n - 0.5) * 0.3);
    if (ly === 7) g *= 0.4;
    if (hash(x, y >> 1, seed + 3) > 0.94) g *= 0.75;
    return [96 * g, 72 * g, 48 * g];
  });
}
