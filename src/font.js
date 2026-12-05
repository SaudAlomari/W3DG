// A 5x7 pixel font, drawn straight into the renderer's framebuffer (ABGR
// pixels, 320x240). Capitals, digits and every ASCII sign: lower case is
// drawn as capitals (unless asked for), anything unknown as a blank.

const W = 320, H = 240;

// ABGR, as the renderer's framebuffer stores it.
export const rgb = (r, g, b) => (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;

const G = {
  A: ['.XXX.', 'X...X', 'X...X', 'XXXXX', 'X...X', 'X...X', 'X...X'],
  B: ['XXXX.', 'X...X', 'X...X', 'XXXX.', 'X...X', 'X...X', 'XXXX.'],
  C: ['.XXX.', 'X...X', 'X....', 'X....', 'X....', 'X...X', '.XXX.'],
  D: ['XXXX.', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', 'XXXX.'],
  E: ['XXXXX', 'X....', 'X....', 'XXXX.', 'X....', 'X....', 'XXXXX'],
  F: ['XXXXX', 'X....', 'X....', 'XXXX.', 'X....', 'X....', 'X....'],
  G: ['.XXX.', 'X...X', 'X....', 'X.XXX', 'X...X', 'X...X', '.XXXX'],
  H: ['X...X', 'X...X', 'X...X', 'XXXXX', 'X...X', 'X...X', 'X...X'],
  I: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', 'XXXXX'],
  J: ['..XXX', '...X.', '...X.', '...X.', '...X.', 'X..X.', '.XX..'],
  K: ['X...X', 'X..X.', 'X.X..', 'XX...', 'X.X..', 'X..X.', 'X...X'],
  L: ['X....', 'X....', 'X....', 'X....', 'X....', 'X....', 'XXXXX'],
  M: ['X...X', 'XX.XX', 'X.X.X', 'X.X.X', 'X...X', 'X...X', 'X...X'],
  N: ['X...X', 'X...X', 'XX..X', 'X.X.X', 'X..XX', 'X...X', 'X...X'],
  O: ['.XXX.', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.XXX.'],
  P: ['XXXX.', 'X...X', 'X...X', 'XXXX.', 'X....', 'X....', 'X....'],
  Q: ['.XXX.', 'X...X', 'X...X', 'X...X', 'X.X.X', 'X..X.', '.XX.X'],
  R: ['XXXX.', 'X...X', 'X...X', 'XXXX.', 'X.X..', 'X..X.', 'X...X'],
  S: ['.XXXX', 'X....', 'X....', '.XXX.', '....X', '....X', 'XXXX.'],
  T: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', '..X..'],
  U: ['X...X', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.XXX.'],
  V: ['X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.X.X.', '..X..'],
  W: ['X...X', 'X...X', 'X...X', 'X.X.X', 'X.X.X', 'X.X.X', '.X.X.'],
  X: ['X...X', 'X...X', '.X.X.', '..X..', '.X.X.', 'X...X', 'X...X'],
  Y: ['X...X', 'X...X', '.X.X.', '..X..', '..X..', '..X..', '..X..'],
  Z: ['XXXXX', '....X', '...X.', '..X..', '.X...', 'X....', 'XXXXX'],
  0: ['.XXX.', 'X...X', 'X..XX', 'X.X.X', 'XX..X', 'X...X', '.XXX.'],
  1: ['..X..', '.XX..', '..X..', '..X..', '..X..', '..X..', '.XXX.'],
  2: ['.XXX.', 'X...X', '....X', '...X.', '..X..', '.X...', 'XXXXX'],
  3: ['XXXX.', '....X', '....X', '.XXX.', '....X', '....X', 'XXXX.'],
  4: ['...X.', '..XX.', '.X.X.', 'X..X.', 'XXXXX', '...X.', '...X.'],
  5: ['XXXXX', 'X....', 'XXXX.', '....X', '....X', 'X...X', '.XXX.'],
  6: ['..XX.', '.X...', 'X....', 'XXXX.', 'X...X', 'X...X', '.XXX.'],
  7: ['XXXXX', '....X', '...X.', '..X..', '.X...', '.X...', '.X...'],
  8: ['.XXX.', 'X...X', 'X...X', '.XXX.', 'X...X', 'X...X', '.XXX.'],
  9: ['.XXX.', 'X...X', 'X...X', '.XXXX', '....X', '...X.', '.XX..'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.XX..', '.XX..'],
  ',': ['.....', '.....', '.....', '.....', '.XX..', '..X..', '.X...'],
  ':': ['.....', '.XX..', '.XX..', '.....', '.XX..', '.XX..', '.....'],
  '!': ['..X..', '..X..', '..X..', '..X..', '..X..', '.....', '..X..'],
  '?': ['.XXX.', 'X...X', '....X', '...X.', '..X..', '.....', '..X..'],
  '-': ['.....', '.....', '.....', 'XXXXX', '.....', '.....', '.....'],
  '_': ['.....', '.....', '.....', '.....', '.....', '.....', 'XXXXX'],
  "'": ['..X..', '..X..', '.X...', '.....', '.....', '.....', '.....'],
  '/': ['....X', '....X', '...X.', '..X..', '.X...', 'X....', 'X....'],
  '(': ['...X.', '..X..', '.X...', '.X...', '.X...', '..X..', '...X.'],
  ')': ['.X...', '..X..', '...X.', '...X.', '...X.', '..X..', '.X...'],
  '<': ['...X.', '..X..', '.X...', 'X....', '.X...', '..X..', '...X.'],
  '>': ['.X...', '..X..', '...X.', '....X', '...X.', '..X..', '.X...'],
  '+': ['.....', '..X..', '..X..', 'XXXXX', '..X..', '..X..', '.....'],
  '@': ['.XXX.', 'X...X', 'X.XXX', 'X.X.X', 'X.XXX', 'X....', '.XXX.'],
  '*': ['.....', 'X.X.X', '.XXX.', 'XXXXX', '.XXX.', 'X.X.X', '.....'],
  '#': ['.X.X.', '.X.X.', 'XXXXX', '.X.X.', 'XXXXX', '.X.X.', '.X.X.'],
  '"': ['.X.X.', '.X.X.', '.X.X.', '.....', '.....', '.....', '.....'],
  '$': ['..X..', '.XXXX', 'X.X..', '.XXX.', '..X.X', 'XXXX.', '..X..'],
  '%': ['XX...', 'XX..X', '...X.', '..X..', '.X...', 'X..XX', '...XX'],
  '^': ['..X..', '.X.X.', 'X...X', '.....', '.....', '.....', '.....'],
  '&': ['.XX..', 'X..X.', 'X.X..', '.X...', 'X.X.X', 'X..X.', '.XX.X'],
  '=': ['.....', '.....', 'XXXXX', '.....', 'XXXXX', '.....', '.....'],
  '[': ['.XXX.', '.X...', '.X...', '.X...', '.X...', '.X...', '.XXX.'],
  ']': ['.XXX.', '...X.', '...X.', '...X.', '...X.', '...X.', '.XXX.'],
  '{': ['...XX', '..X..', '..X..', '.X...', '..X..', '..X..', '...XX'],
  '}': ['XX...', '..X..', '..X..', '...X.', '..X..', '..X..', 'XX...'],
  ';': ['.....', '.XX..', '.XX..', '.....', '.XX..', '..X..', '.X...'],
  '\\': ['X....', 'X....', '.X...', '..X..', '...X.', '....X', '....X'],
  '`': ['.X...', '..X..', '...X.', '.....', '.....', '.....', '.....'],
  '|': ['..X..', '..X..', '..X..', '..X..', '..X..', '..X..', '..X..'],
  '~': ['.....', '.....', '.X...', 'X.X.X', '...X.', '.....', '.....'],
};

// Lower case, only drawn when asked for (text(..., { exact: true })): the
// on-screen keyboard, which has to show which case it types.
const LOWER = {
  a: ['.....', '.....', '.XXX.', '....X', '.XXXX', 'X...X', '.XXXX'],
  b: ['X....', 'X....', 'XXXX.', 'X...X', 'X...X', 'X...X', 'XXXX.'],
  c: ['.....', '.....', '.XXX.', 'X....', 'X....', 'X...X', '.XXX.'],
  d: ['....X', '....X', '.XXXX', 'X...X', 'X...X', 'X...X', '.XXXX'],
  e: ['.....', '.....', '.XXX.', 'X...X', 'XXXXX', 'X....', '.XXX.'],
  f: ['..XX.', '.X..X', '.X...', 'XXX..', '.X...', '.X...', '.X...'],
  g: ['.....', '.XXXX', 'X...X', 'X...X', '.XXXX', '....X', '.XXX.'],
  h: ['X....', 'X....', 'XXXX.', 'X...X', 'X...X', 'X...X', 'X...X'],
  i: ['..X..', '.....', '.XX..', '..X..', '..X..', '..X..', '.XXX.'],
  j: ['...X.', '.....', '..XX.', '...X.', '...X.', 'X..X.', '.XX..'],
  k: ['X....', 'X....', 'X..X.', 'X.X..', 'XX...', 'X.X..', 'X..X.'],
  l: ['.XX..', '..X..', '..X..', '..X..', '..X..', '..X..', '.XXX.'],
  m: ['.....', '.....', 'XX.X.', 'X.X.X', 'X.X.X', 'X.X.X', 'X.X.X'],
  n: ['.....', '.....', 'XXXX.', 'X...X', 'X...X', 'X...X', 'X...X'],
  o: ['.....', '.....', '.XXX.', 'X...X', 'X...X', 'X...X', '.XXX.'],
  p: ['.....', 'XXXX.', 'X...X', 'X...X', 'XXXX.', 'X....', 'X....'],
  q: ['.....', '.XXXX', 'X...X', 'X...X', '.XXXX', '....X', '....X'],
  r: ['.....', '.....', 'X.XX.', 'XX..X', 'X....', 'X....', 'X....'],
  s: ['.....', '.....', '.XXXX', 'X....', '.XXX.', '....X', 'XXXX.'],
  t: ['.X...', '.X...', 'XXX..', '.X...', '.X...', '.X..X', '..XX.'],
  u: ['.....', '.....', 'X...X', 'X...X', 'X...X', 'X..XX', '.XX.X'],
  v: ['.....', '.....', 'X...X', 'X...X', 'X...X', '.X.X.', '..X..'],
  w: ['.....', '.....', 'X...X', 'X...X', 'X.X.X', 'X.X.X', '.X.X.'],
  x: ['.....', '.....', 'X...X', '.X.X.', '..X..', '.X.X.', 'X...X'],
  y: ['.....', 'X...X', 'X...X', 'X...X', '.XXXX', '....X', '.XXX.'],
  z: ['.....', '.....', 'XXXXX', '...X.', '..X..', '.X...', 'XXXXX'],
};

// Width in screen pixels of `str` at `scale`.
export function textWidth(str, scale = 1) {
  return str.length * 6 * scale - scale;
}

// Draw `str` with its left edge at x (or centred on x with align 'center',
// right edge at x with 'right'), top at y. Each font pixel is `scale`
// screen pixels. A dark drop shadow unless `shadow` is null. `exact`: draw
// lower case as lower case (normally it's drawn as capitals).
export function text(renderer, str, x, y, scale, color, { align = 'left', shadow = rgb(12, 4, 4), exact = false } = {}) {
  const c = renderer.color;
  const width = textWidth(str, scale);
  const x0 = Math.round(align === 'center' ? x - width / 2 : align === 'right' ? x - width : x);
  y = Math.round(y);
  const passes = shadow == null ? [[0, 0, color]] : [[scale, scale, shadow], [0, 0, color]];
  for (const [dx, dy, col] of passes) {
    [...(exact ? str : str.toUpperCase())].forEach((ch, n) => {
      const g = (exact && LOWER[ch]) || G[ch.toUpperCase()] || G[' '];
      for (let row = 0; row < 7; row++) for (let i = 0; i < 5; i++) {
        if (g[row][i] !== 'X') continue;
        for (let a = 0; a < scale; a++) for (let b = 0; b < scale; b++) {
          const px = x0 + (n * 6 + i) * scale + b + dx, py = y + row * scale + a + dy;
          if (px >= 0 && px < W && py >= 0 && py < H) c[py * W + px] = col;
        }
      }
    });
  }
}

// Characters the font can draw (for text entry).
export const hasGlyph = (ch) => ch.toUpperCase() in G;

// Add a character to the font (the ancient ruins' letters, ancients.js):
// `rows` as in G, 7 strings of 5 'X' or '.'.
export function addGlyph(ch, rows) { G[ch] = rows; }
