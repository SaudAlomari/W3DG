// The three ancient ruins, built from blocks (see ancients.js for what they
// are). Each stands in an open ring of ground where a lord can be fought,
// with an altar and a carved stone (the inscription) on the far side.
//
//   0 the Obsidian Stair   black glassy stone: a stepped pyramid with a
//                          shrine on top, a ring of obelisks, a black floor
//   1 the Sun Court        pale gold sandstone: a ring of columns, some
//                          still joined by lintels, a great carved disc
//   2 the Root Gate        mossy grey-green stone: broken arches round the
//                          ring, roots, and a giant stone head half sunk in
//                          the ground
//
// Pieces are built in their own frame like village.js's (x along the front,
// z out of it, y up) and registered with it (ANCIENT_PIECES).

const RUNES = ['runes0', 'runes1', 'runes2'];
const STONE = ['obsidian', 'sunstone', 'moss'];

export const ARENA = 17;          // metres: the ring the energy wall stands on
export const ALTAR = [0, -7];      // where the altar and the carved stone are (local)
export const STELE = [3.4, -7.4];
export const RISE = [0, 1.5];      // where the lord rises

export const ANCIENT_PIECES = {
  // A flat floor of big slabs.
  aFloor(k, p) {
    const h = p.half;
    k.box(STONE[p.style], -h, -0.4, -h, h, 0.14, h, { tile: 4, skip: ['bottom'] });
  },
  // The altar: a block with the old letters cut in its front.
  aAltar(k, p) {
    const s = STONE[p.style], r = RUNES[p.style];
    k.box(s, -1.3, 0, -0.75, 1.3, 0.25, 0.75);
    k.box(r, -1.0, 0.25, -0.5, 1.0, 1.0, 0.5, { skip: ['bottom'] });
    k.box(s, -1.2, 1.0, -0.65, 1.2, 1.15, 0.65, { skip: ['bottom'] });
    p.solid(-1.3, -0.75, 1.3, 0.75, 1.15);
  },
  // The carved stone: a tall slab, lettered all over.
  aStele(k, p) {
    k.box(STONE[p.style], -0.9, 0, -0.35, 0.9, 0.35, 0.35);
    k.box(RUNES[p.style], -0.7, 0.35, -0.18, 0.7, 2.6, 0.18, { skip: ['bottom'] });
    if (p.style !== 2) k.box(STONE[p.style], -0.8, 2.6, -0.25, 0.8, 2.85, 0.25, { skip: ['bottom'] });
    p.solid(-0.9, -0.35, 0.9, 0.35, 2.8);
  },
  // --- The Obsidian Stair ---
  // A stepped pyramid, its front (+z) to the ring, a shrine on top.
  aZiggurat(k, p) {
    const tiers = [[6.4, 4.2], [4.8, 3.2], [3.2, 2.2]];
    tiers.forEach(([w, d], i) => k.box('obsidian', -w, i * 1.3 - 0.2, -d, w, (i + 1) * 1.3, d, { tile: 2, skip: i ? ['bottom'] : [] }));
    k.box('runes0', -1.3, 3.9, -1.2, 1.3, 5.9, 1.2, { skip: ['bottom'] });
    k.box('obsidian', -1.6, 5.9, -1.5, 1.6, 6.3, 1.5, { skip: ['bottom'] });
    // A stair up the front.
    for (let i = 0; i < 6; i++) k.box('obsidian', -1.0, 0, 4.2, 1.0, 0.65 * (i + 1), 4.2 + 0.5 * (6 - i), { skip: ['bottom'] });
    p.solid(-6.4, -4.2, 6.4, 4.2, 3.9);
    p.solid(-1.0, 4.2, 1.0, 7.2, 1.5);
  },
  // A black obelisk (broken off short if `h` is low).
  aObelisk(k, p) {
    const h = p.h;
    k.box('obsidian', -0.75, -0.2, -0.75, 0.75, 0.5, 0.75);
    k.box('obsidian', -0.55, 0.5, -0.55, 0.55, Math.min(h, 2.2), 0.55, { skip: ['bottom'] });
    if (h > 2.2) k.box('runes0', -0.48, 2.2, -0.48, 0.48, Math.min(h, 4.6), 0.48, { skip: ['bottom'] });
    if (h > 4.6) {
      k.box('obsidian', -0.38, 4.6, -0.38, 0.38, h, 0.38, { skip: ['bottom'] });
      k.box('obsidian', -0.18, h, -0.18, 0.18, h + 0.6, 0.18, { skip: ['bottom'] });
    }
    p.solid(-0.75, -0.75, 0.75, 0.75, h);
  },
  // --- The Sun Court ---
  aColumn(k, p) {
    const h = p.h;
    k.box('sunstone', -0.8, -0.2, -0.8, 0.8, 0.45, 0.8);
    for (let y = 0.45, i = 0; y < h - 0.01; y += 1.1, i++) {
      const w = 0.5 - (i & 1) * 0.04;
      k.box('sunstone', -w, y, -w, w, Math.min(h, y + 1.1), w, { skip: ['bottom'] });
    }
    if (p.whole) k.box('sunstone', -0.75, h, -0.75, 0.75, h + 0.45, 0.75, { skip: [] });
    p.solid(-0.8, -0.8, 0.8, 0.8, h + (p.whole ? 0.45 : 0));
  },
  aLintel(k, p) {
    k.box('sunstone', -p.len / 2, p.y0, -0.55, p.len / 2, p.y0 + 0.8, 0.55, { skip: [] });
  },
  // The great disc behind the altar, on two posts, lettered.
  aSunDisc(k, p) {
    for (const x of [-2.6, 2.6]) { k.box('sunstone', x - 0.45, 0, -0.45, x + 0.45, 3.2, 0.45); p.solid(x - 0.45, -0.45, x + 0.45, 0.45, 3.2); }
    // A round-ish disc: stacked slabs, widest in the middle.
    const rows = [1.0, 1.7, 2.1, 2.3, 2.3, 2.1, 1.7, 1.0];
    rows.forEach((w, i) => k.box(i === 3 || i === 4 ? 'runes1' : 'sunstone', -w, 1.2 + i * 0.6, -0.25, w, 1.8 + i * 0.6, 0.25, { skip: i ? ['bottom'] : [] }));
    k.box('runes1', -0.6, 2.9, 0.25, 0.6, 4.1, 0.32, { skip: ['bottom', '-z'] });
    p.solid(-2.3, -0.3, 2.3, 0.3, 6.0);
  },
  // A fallen drum of a column, lying on its side.
  aDrum(k, p) {
    k.box('sunstone', -0.9, -0.1, -0.5, 0.9, 0.85, 0.5);
    p.solid(-0.9, -0.5, 0.9, 0.5, 0.85);
  },
  // --- The Root Gate ---
  aArch(k, p) {
    const hl = p.hl, hr = p.hr;
    k.box('moss', -2.4, -0.2, -0.6, -1.4, hl, 0.6);
    k.box('moss', 1.4, -0.2, -0.6, 2.4, hr, 0.6);
    if (p.whole) {
      k.box('moss', -2.8, 5, -0.7, 2.8, 5.9, 0.7, { skip: [] });
      k.box('runes2', -1.0, 4.35, -0.5, 1.0, 5.0, 0.5, { skip: [] });
    }
    p.solid(-2.4, -0.6, -1.4, 0.6, hl);
    p.solid(1.4, -0.6, 2.4, 0.6, hr);
  },
  // A great stone head, sunk to the chin, looking at the ring.
  aHead(k, p) {
    k.box('moss', -2.6, -1.0, -2.3, 2.6, 4.2, 2.3, { tile: 2 });
    k.box('moss', -2.8, 4.2, -2.5, 2.8, 5.2, 2.1, { skip: ['bottom'] });       // the brow and crown
    k.box('runes2', -2.0, 3.5, 2.3, 2.0, 4.15, 2.36, { skip: ['bottom', '-z'] }); // letters on the brow
    for (const x of [-1.25, 1.25]) k.box('dark', x - 0.55, 2.3, 2.3, x + 0.55, 3.1, 2.34, { skip: ['bottom', '-z'] }); // empty eyes
    k.box('moss', -0.45, 1.3, 2.3, 0.45, 2.7, 2.9);                             // the nose
    k.box('dark', -1.2, 0.3, 2.3, 1.2, 0.7, 2.34, { skip: ['bottom', '-z'] });  // the mouth
    p.solid(-2.8, -2.5, 2.8, 2.9, 5.2);
  },
  aRoot(k, p) {
    k.box('bark', -p.len / 2, -0.15, -0.22, p.len / 2, 0.3, 0.22);
    k.box('bark', p.len / 2 - 0.4, -0.15, -0.16, p.len / 2 + 1.2, 0.18, 0.16, { skip: ['bottom'] });
  },
  aSlab(k, p) {
    k.box('moss', -p.w, -0.3, -p.d, p.w, 0.06, p.d, { skip: ['bottom'] });
  },
};

// Lay out an ancient ruin. `make(kind, x, y, z, angle, opts)` makes a piece
// (village.js). Returns the pieces, plus where the altar, the carved stone
// and the middle of the ring are (world x, z) and the way it faces.
export function layoutAncient(place, make, rng) {
  const style = place.style, y = place.h, turn = rng() * Math.PI * 2;
  const c = Math.cos(turn), s = Math.sin(turn);
  const world = (lx, lz) => [place.x + lx * c - lz * s, place.z + lx * s + lz * c];
  const pieces = [];
  const put = (kind, lx, lz, a, opts = {}) => { const [x, z] = world(lx, lz); pieces.push(make(kind, x, y, z, turn + a, { style, ...opts })); };
  // Round the ring, `n` things at radius `r`, leaving the back (where the
  // big piece stands) clear: `fn(i, angle)` puts each.
  const ring = (n, r, gapBack, fn) => {
    for (let i = 0; i < n; i++) {
      const a = (i + 0.5) / n * Math.PI * 2;      // 0 at the front (+z)
      const lx = Math.sin(a) * r, lz = Math.cos(a) * r;
      if (gapBack && lz < -r * 0.62) continue;
      fn(i, lx, lz, -a);
    }
  };
  if (style === 0) {
    put('aFloor', 0, 0, 0, { half: 11.5 });
    put('aZiggurat', 0, -12.6, 0);
    ring(10, 15, true, (i, lx, lz, a) => put('aObelisk', lx, lz, a, { h: rng() < 0.3 ? 1.4 + rng() * 2 : 5.4 + rng() * 1.4 }));
  } else if (style === 1) {
    put('aFloor', 0, 0, 0, { half: 10.5 });
    put('aFloor', 0, 0, Math.PI / 4, { half: 10.5 });
    put('aSunDisc', 0, -10.2, 0);
    const n = 14, R = 14.2, whole = [];
    for (let i = 0; i < n; i++) whole.push(rng() > 0.3);
    ring(n, R, true, (i, lx, lz, a) => put('aColumn', lx, lz, a, whole[i] ? { h: 6, whole: true } : { h: 1.2 + rng() * 3.2, whole: false }));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = (i + 1) / n * Math.PI * 2;
      if (!whole[i] || !whole[j] || Math.cos(a) < -0.5) continue;
      const lx = Math.sin(a) * R * Math.cos(Math.PI / n), lz = Math.cos(a) * R * Math.cos(Math.PI / n);
      put('aLintel', lx, lz, -a, { len: 2 * R * Math.sin(Math.PI / n) + 1.4, y0: 6.45 });
    }
    for (let i = 0; i < 4; i++) {
      const a = rng() * Math.PI * 2, d = 6 + rng() * 6;
      if (Math.cos(a) * d < -5) continue;
      put('aDrum', Math.sin(a) * d, Math.cos(a) * d, rng() * 3);
    }
  } else {
    put('aHead', 0, -12.8, 0);
    ring(7, 13.2, true, (i, lx, lz, a) => {
      const whole = rng() > 0.35;
      put('aArch', lx, lz, a, { whole, hl: whole ? 5 : 1.5 + rng() * 3, hr: whole ? 5 : 1 + rng() * 2.5 });
    });
    for (let i = 0; i < 9; i++) {
      const a = rng() * Math.PI * 2, d = 4 + rng() * 9;
      if (Math.cos(a) * d < -6 && Math.abs(Math.sin(a) * d) < 4) continue;
      put('aSlab', Math.sin(a) * d, Math.cos(a) * d, rng() * 3, { w: 0.7 + rng() * 0.7, d: 0.5 + rng() * 0.5 });
    }
    for (let i = 0; i < 7; i++) {
      const a = (rng() - 0.5) * 2.6 + Math.PI, d = 9 + rng() * 6;
      put('aRoot', Math.sin(a) * d, Math.cos(a) * d, rng() * Math.PI, { len: 2.5 + rng() * 3 });
    }
  }
  put('aAltar', ...ALTAR, 0);
  put('aStele', ...STELE, -0.35);
  pieces.turn = turn;
  const [ax, az] = world(ALTAR[0], ALTAR[1] + 1.1), [sx, sz] = world(STELE[0] - 0.4, STELE[1] + 0.9), [rx, rz] = world(...RISE);
  pieces.ancient = { altar: { x: ax, z: az }, stele: { x: sx, z: sz }, rise: { x: rx, z: rz }, faces: turn };
  return pieces;
}
