// Things drawn straight onto the finished frame, in screen pixels:
//
//   bars       the player's health (red), stamina (green) and mana (blue),
//              bottom left. A pale "ghost" shows what a hit just took off
//              before it drains away. A pool that has run dry blinks.
//   NPC bars   a small health bar floating over an NPC that has been hurt
//              lately (or is fighting). Its frame is the colour of their
//              headband (grey for weak). Hidden behind walls.
//   hurt       the screen edges flash red when you're hit.
//   death      the picture dims and reddens, with YOU DIED across it.

const W = 320, H = 240;

// ABGR, as the renderer's framebuffer stores it.
const rgb = (r, g, b) => (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;

// [full, empty] per pool.
const POOL_COLOR = {
  health: [rgb(196, 40, 34), rgb(70, 18, 16)],
  stamina: [rgb(92, 176, 64), rgb(30, 56, 24)],
  mana: [rgb(64, 112, 220), rgb(22, 34, 80)],
};

export class Hud {
  constructor() {
    this.ghost = { health: 100, stamina: 100, mana: 100 };
    this.time = 0;
    // How much each pixel counts as "edge of the screen" (0 centre .. 1 edge).
    this.edge = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = (x - W / 2) / (W / 2), dy = (y - H / 2) / (H / 2);
      this.edge[y * W + x] = Math.min(1, Math.max(0, (Math.hypot(dx * 0.9, dy) - 0.45) / 0.75));
    }
  }

  update(dt, player) {
    this.time += dt;
    // The ghost trails a moment behind, then drains down to the real value.
    for (const k in this.ghost) {
      const v = player.stats[k];
      this.ghost[k] = v > this.ghost[k] ? v : this.ghost[k] - Math.max(0, this.ghost[k] - v) * Math.min(1, dt * 2.5);
    }
  }

  draw(renderer, player, npcs) {
    for (const npc of npcs) if (npc.alive && (npc.barTimer > 0 || npc.fighting)) this.npcBar(renderer, npc);
    const hurt = player.hurt;
    if (hurt > 0) this.tint(renderer, [200, 16, 12], hurt * 0.7, true);
    if (player.dead) {
      const k = Math.min(1, player.dead / 1.2);
      this.tint(renderer, [70, 0, 0], k * 0.55, false);
      if (player.dead > 0.6) text(renderer, 'YOU DIED', W / 2, H / 2 - 14, 3, rgb(210, 30, 24));
    }
    this.bars(renderer, player);
  }

  bars(renderer, player) {
    const s = player.stats, x = 6, w = 64;
    let y = H - 7 - 3 * 6;
    for (const k of ['health', 'stamina', 'mana']) {
      const blinkOff = s.out[k] && (this.time * 4 & 1);
      bar(renderer, x, y, w, 4, s[k] / s.max[k], this.ghost[k] / s.max[k],
        blinkOff ? POOL_COLOR[k][1] : POOL_COLOR[k][0], POOL_COLOR[k][1], rgb(16, 16, 18));
      y += 6;
    }
  }

  npcBar(renderer, npc) {
    const v = renderer.view, p = renderer.proj;
    const top = 1.98 * npc.character.scale;
    // World -> clip space.
    const vx = v[0] * npc.x + v[4] * top + v[8] * npc.z + v[12];
    const vy = v[1] * npc.x + v[5] * top + v[9] * npc.z + v[13];
    const vz = v[2] * npc.x + v[6] * top + v[10] * npc.z + v[14];
    if (-vz < 0.5 || -vz > renderer.fog.far * 0.8) return;
    const cx = p[0] * vx + p[8] * vz, cy = p[5] * vy + p[9] * vz, cw = -vz;
    const sx = Math.round((cx / cw * 0.5 + 0.5) * W), sy = Math.round((0.5 - cy / cw * 0.5) * H);
    if (sx < 0 || sx >= W || sy < 0 || sy >= H) return;
    // Behind a wall? (the depth buffer holds 1/w; bigger is nearer)
    if (renderer.depth[sy * W + sx] > (1 / cw) * 1.03) return;
    const w = Math.max(12, Math.min(26, Math.round(60 / cw)));
    const band = { weak: [150, 150, 150], defensive: [214, 172, 44], hostile: [200, 36, 28] }[npc.temper];
    bar(renderer, sx - (w >> 1), sy - 2, w, 2, npc.stats.health / npc.stats.max.health, 0,
      rgb(196, 40, 34), rgb(90, 20, 18), rgb(...band.map((c) => c * 0.75 | 0)));
  }

  // Blend the frame towards a colour, `edges`: only round the edges.
  tint(renderer, [r, g, b], amount, edges) {
    const c = renderer.color;
    for (let i = 0; i < c.length; i++) {
      const k = edges ? amount * this.edge[i] : amount;
      if (k <= 0.01) continue;
      const v = c[i];
      const vr = v & 255, vg = (v >> 8) & 255, vb = (v >> 16) & 255;
      c[i] = rgb(vr + (r - vr) * k | 0, vg + (g - vg) * k | 0, vb + (b - vb) * k | 0);
    }
  }
}

// A framed bar: `fill` 0..1 in colour `on`, `ghost` (0..1, behind it) in a
// paler shade of it, the rest in `off`, with a 1-pixel frame.
function bar(renderer, x, y, w, h, fill, ghost, on, off, frame) {
  const c = renderer.color;
  const pale = lighten(on);
  const n = Math.round(w * Math.max(0, Math.min(1, fill)));
  const g = Math.round(w * Math.max(0, Math.min(1, ghost)));
  for (let j = -1; j <= h; j++) for (let i = -1; i <= w; i++) {
    const px = x + i, py = y + j;
    if (px < 0 || px >= W || py < 0 || py >= H) continue;
    let col = frame;
    if (i >= 0 && i < w && j >= 0 && j < h) col = i < n ? (j === 0 ? lighten(on) : on) : i < g ? pale : off;
    c[py * W + px] = col;
  }
}

function lighten(c) {
  const r = c & 255, g = (c >> 8) & 255, b = (c >> 16) & 255;
  return rgb(Math.min(255, r + 70), Math.min(255, g + 70), Math.min(255, b + 70));
}

// --- Pixel font --------------------------------------------------------------
// Just the letters we need, 5x7, one string per row.
const GLYPHS = {
  Y: ['X...X', 'X...X', '.X.X.', '..X..', '..X..', '..X..', '..X..'],
  O: ['.XXX.', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.XXX.'],
  U: ['X...X', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.XXX.'],
  D: ['XXXX.', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', 'XXXX.'],
  I: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', 'XXXXX'],
  E: ['XXXXX', 'X....', 'X....', 'XXXX.', 'X....', 'X....', 'XXXXX'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

// Draw `str` centred on (cx, y), each font pixel `scale` screen pixels, with
// a dark drop shadow.
function text(renderer, str, cx, y, scale, color) {
  const c = renderer.color;
  const width = str.length * 6 * scale - scale;
  const x0 = Math.round(cx - width / 2);
  const shadow = rgb(12, 4, 4);
  for (const [dx, dy, col] of [[scale, scale, shadow], [0, 0, color]]) {
    [...str].forEach((ch, n) => {
      const g = GLYPHS[ch] ?? GLYPHS[' '];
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
