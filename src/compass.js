// The compass, top right of the screen: a small dial that turns with you
// (up is the way you're looking), with N, E, S, W round it, the places you
// know of within RANGE metres as dots where they lie (bright: found, dim:
// only heard of), and your waypoint (mapview.js) as a yellow diamond, held
// on the rim when it's further off than that. Under it: the known place
// most nearly straight ahead, and how far the waypoint is.

import { text, rgb } from './font.js';
import { MARK, WAYPOINT_COLOR } from './mapview.js';

const W = 320;
const R = 17;                 // radius of the dial, pixels
const CX = W - R - 4, CY = R + 4;
const RANGE = 600;            // metres from the middle to the rim
const AHEAD = 0.45;           // radians either side of straight ahead that count as "ahead"

const RIM = rgb(150, 126, 92), RIM_DARK = rgb(40, 30, 22);
const NORTH = rgb(230, 60, 44), LETTER = rgb(196, 186, 166);
const YOU = rgb(255, 244, 220);

export function drawCompass(renderer, player, map, knowledge, waypoint, time) {
  const c = renderer.color;
  const put = (x, y, col) => { if (x >= 0 && y >= 0 && x < W && y < 240) c[y * W + x] = col; };
  // The dial: the game shows through darkened, a two-tone rim.
  for (let y = -R - 1; y <= R + 1; y++) for (let x = -R - 1; x <= R + 1; x++) {
    const d = Math.hypot(x, y);
    if (d > R + 1.2) continue;
    const i = (CY + y) * W + CX + x;
    if (d > R) c[i] = RIM_DARK;
    else if (d > R - 1.2) c[i] = RIM;
    else {
      const v = c[i];
      c[i] = 0xff000000 | (((v >> 16) & 0xff) >> 2 << 16) | (((v >> 8) & 0xff) >> 2 << 8) | ((v & 0xff) >> 2);
    }
  }
  // World (dx, dz) from you -> dial (x, y): forward is up, right is right.
  const sy = Math.sin(player.yaw), cy = Math.cos(player.yaw);
  const onDial = (dx, dz) => [dx * cy - dz * sy, dx * sy + dz * cy];
  // N E S W, just inside the rim.
  for (const [l, dx, dz] of [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]]) {
    const [x, y] = onDial(dx, dz);
    const lx = Math.round(CX + x * (R - 6)), ly = Math.round(CY + y * (R - 6));
    if (l === 'N') text(renderer, l, lx, ly - 3, 1, NORTH, { align: 'center' });
    else for (let k = -1; k <= 1; k++) put(lx + (y > 0.7 || y < -0.7 ? k : 0), ly + (y > 0.7 || y < -0.7 ? 0 : k), LETTER);
  }
  // Places you know of nearby.
  const scale = (R - 2.5) / RANGE;
  let ahead = null, best = AHEAD;
  for (const p of map.places) {
    const how = knowledge.knows(p.id);
    if (!how) continue;
    const dx = p.x - player.x, dz = p.z - player.z, d = Math.hypot(dx, dz);
    if (d > RANGE) continue;
    const [x, y] = onDial(dx, dz);
    const sx = Math.round(CX + x * scale), sy2 = Math.round(CY + y * scale);
    const m = MARK[p.kind];
    const col = how === 2 ? m.color : rgb(120, 104, 84);
    put(sx, sy2, col); put(sx + 1, sy2, col); put(sx, sy2 + 1, col); put(sx + 1, sy2 + 1, col);
    // The one most nearly ahead (and not where you're standing) gets named.
    const off = Math.abs(Math.atan2(x, -y));
    if (d > p.r + 6 && off < best) { best = off; ahead = { p, d, how }; }
  }
  // You, in the middle.
  put(CX, CY - 1, YOU); put(CX - 1, CY, YOU); put(CX, CY, YOU); put(CX + 1, CY, YOU);
  // The waypoint.
  let ty = CY + R + 4;
  if (waypoint) {
    const dx = waypoint.x - player.x, dz = waypoint.z - player.z, d = Math.hypot(dx, dz);
    let [x, y] = onDial(dx, dz);
    let r = d * scale;
    const rim = r > R - 3;
    if (rim) r = R - 3;
    const len = Math.hypot(x, y) || 1;
    const wx = Math.round(CX + (x / len) * r), wy = Math.round(CY + (y / len) * r);
    if (!rim || (time * 3 & 1) === 0 || d < RANGE * 1.5) {
      for (let k = -2; k <= 2; k++) for (let j = -(2 - Math.abs(k)); j <= 2 - Math.abs(k); j++) put(wx + j, wy + k, Math.abs(k) + Math.abs(j) === 2 ? RIM_DARK : WAYPOINT_COLOR);
    }
    text(renderer, `${d >= 1000 ? `${(d / 1000).toFixed(1)} KM` : `${Math.round(d)} M`}`, W - 3, ty, 1, WAYPOINT_COLOR, { align: 'right' });
    ty += 9;
  }
  if (ahead) {
    const name = ahead.how === 2 ? ahead.p.name : `${ahead.p.name}?`;
    text(renderer, name, W - 3, ty, 1, ahead.how === 2 ? rgb(226, 210, 176) : rgb(160, 148, 128), { align: 'right' });
  }
}
