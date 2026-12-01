// Procedural textures. Every texture is generated from code at startup.
// Sizes must be powers of two so the rasterizer can wrap UVs with a bit mask.

export class Texture {
  constructor(size) {
    this.size = size;
    this.mask = size - 1;
    this.data = new Uint8Array(size * size * 3); // packed RGB
  }

  set(x, y, r, g, b) {
    const i = (y * this.size + x) * 3;
    this.data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    this.data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    this.data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
}

// Deterministic integer hash -> [0, 1).
function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Tileable value noise with a given period (in lattice cells).
function valueNoise(x, y, period, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const wrap = (v) => ((v % period) + period) % period;
  const a = hash(wrap(x0), wrap(y0), seed), b = hash(wrap(x0 + 1), wrap(y0), seed);
  const c = hash(wrap(x0), wrap(y0 + 1), seed), d = hash(wrap(x0 + 1), wrap(y0 + 1), seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

// A few octaves of tileable noise, roughly in [0, 1).
function fbm(u, v, baseCells, seed, octaves = 3) {
  let sum = 0, amp = 0.5, norm = 0, cells = baseCells;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(u * cells, v * cells, cells, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    cells *= 2;
  }
  return sum / norm;
}

// Weathered stone bricks: running-bond pattern, dark mortar, per-brick tint.
export function brickTexture(size = 64, seed = 1) {
  const tex = new Texture(size);
  const rows = 4, cols = 2;
  const bh = size / rows, bw = size / cols;
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / bh);
    const offset = (row & 1) * (bw / 2);
    for (let x = 0; x < size; x++) {
      const bx = (x + offset) % size;
      const col = Math.floor(bx / bw);
      const lx = bx - col * bw, ly = y - row * bh;
      const n = fbm(x / size, y / size, 4, seed);
      const mortar = lx < 2 || ly < 2;
      if (mortar) {
        const m = 40 + n * 30;
        tex.set(x, y, m, m - 4, m - 8);
      } else {
        const tint = hash(col, row, seed + 99);
        // Bevel: light top-left edge, shadowed bottom-right edge.
        let shade = 1;
        if (lx < 4 || ly < 4) shade = 1.18;
        if (lx > bw - 3 || ly > bh - 3) shade = 0.72;
        const base = (110 + tint * 50 + (n - 0.5) * 70) * shade;
        const moss = Math.max(0, fbm(x / size, y / size, 2, seed + 5) - 0.55) * 160;
        tex.set(x, y, base * 0.95 - moss * 0.3, base * 0.9 + moss * 0.25, base * 0.82 - moss * 0.3);
      }
    }
  }
  return tex;
}

// Mossy flagstone ground tile.
export function groundTexture(size = 64, seed = 7) {
  const tex = new Texture(size);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm(x / size, y / size, 4, seed);
      const lx = x % half, ly = y % half;
      const crack = lx < 1 || ly < 1;
      const stone = hash(Math.floor(x / half), Math.floor(y / half), seed) * 0.25;
      const g = crack ? 0.35 : 0.75 + stone + (n - 0.5) * 0.6;
      const moss = Math.max(0, fbm(x / size, y / size, 2, seed + 3) - 0.45) * 2;
      tex.set(x, y, (70 - moss * 25) * g, (78 + moss * 30) * g, (62 - moss * 20) * g);
    }
  }
  return tex;
}
