// Smoother characters for the "Gothic night streets" direction: rounded,
// multi-segment limbs (lathed tubes instead of boxes) and, optionally,
// Gouraud shading (light worked out per vertex and blended across each
// polygon, as the PS1 did) instead of one flat shade per polygon.
// Open tools/smooth.html. The game doesn't use this yet.

import { Renderer } from '../src/renderer.js';
import { lookAt } from '../src/math.js';
import { Mesh } from '../src/mesh.js';
import { Texture, hash, fbm } from '../src/texture.js';
import { swordMesh } from '../src/sword.js';
import { street, ghoul as blockGhoul, rig, painter, box, sides, mul, mixc, person, put, proj, IDENT } from './moods.js';

// --- Gouraud renderer ----------------------------------------------------------
//
// Meshes that carry per-vertex `normals` are lit per vertex; everything else
// goes through the normal flat path. Shade is interpolated straight across
// the screen (affine), like the PS1's GPU.

const STRIDE = 9; // view x, y, z, u, v, fog, shade r, g, b

export class SmoothRenderer extends Renderer {
  constructor(canvas) {
    super(canvas);
    this.gouraud = true;
  }

  drawMesh(mesh, model) {
    if (!this.gouraud || !mesh.normals) return super.drawMesh(mesh, model);
    const mv = mulM(this.view, model);
    if (!this.isVisible(mesh, mv)) return;
    this.stats.meshes++;
    const n = mesh.vertexCount, pos = mesh.positions, uvs = mesh.uvs, nrm = mesh.normals;
    const vv = new Float32Array(n * STRIDE);
    const fogNear = this.fog.near, fogRange = this.fog.far - this.fog.near;
    const L = this.light;
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      const wx = model[0] * x + model[4] * y + model[8] * z + model[12];
      const wy = model[1] * x + model[5] * y + model[9] * z + model[13];
      const wz = model[2] * x + model[6] * y + model[10] * z + model[14];
      const nx0 = nrm[i * 3], ny0 = nrm[i * 3 + 1], nz0 = nrm[i * 3 + 2];
      const nx = model[0] * nx0 + model[4] * ny0 + model[8] * nz0;
      const ny = model[1] * nx0 + model[5] * ny0 + model[9] * nz0;
      const nz = model[2] * nx0 + model[6] * ny0 + model[10] * nz0;
      const lam = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      let sr = Math.min(1.2, this.ambient + lam * 0.75), sg = sr, sb = sr;
      for (const P of this.lights) {
        const dx = wx - P.pos[0], dy = wy - P.pos[1], dz = wz - P.pos[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= P.radius * P.radius) continue;
        const d = Math.sqrt(d2) || 1;
        // Faces turned towards the light get more of it.
        const facing = Math.max(0.25, -(nx * dx + ny * dy + nz * dz) / d);
        let k = 1 - d / P.radius; k *= k * facing * 1.3;
        sr += P.color[0] * k; sg += P.color[1] * k; sb += P.color[2] * k;
      }
      const o = i * STRIDE;
      vv[o] = mv[0] * x + mv[4] * y + mv[8] * z + mv[12];
      vv[o + 1] = mv[1] * x + mv[5] * y + mv[9] * z + mv[13];
      const vz = mv[2] * x + mv[6] * y + mv[10] * z + mv[14];
      vv[o + 2] = vz;
      vv[o + 3] = uvs[i * 2]; vv[o + 4] = uvs[i * 2 + 1];
      const f = (-vz - fogNear) / fogRange;
      vv[o + 5] = f < 0 ? 0 : f > 1 ? 1 : f;
      vv[o + 6] = sr; vv[o + 7] = sg; vv[o + 8] = sb;
    }
    const idx = mesh.indices, p = this.proj, W = this.width, H = this.height, jitter = this.settings.jitter;
    for (let t = 0; t < idx.length; t += 3) {
      let poly = [idx[t], idx[t + 1], idx[t + 2]].map((k) => Array.from(vv.subarray(k * STRIDE, k * STRIDE + STRIDE)));
      poly = clip(poly, -this.near);
      if (poly.length < 3) continue;
      const s = poly.map((v) => {
        const w = -v[2];
        let sx = ((p[0] * v[0] + p[8] * v[2]) / w * 0.5 + 0.5) * W;
        let sy = (0.5 - (p[5] * v[1] + p[9] * v[2]) / w * 0.5) * H;
        if (jitter) { sx = Math.round(sx); sy = Math.round(sy); }
        return { x: sx, y: sy, iw: 1 / w, u: v[3], v: v[4], f: v[5], r: v[6], g: v[7], b: v[8] };
      });
      for (let i = 1; i < s.length - 1; i++) this.rasterizeG(s[0], s[i], s[i + 1], mesh.texture);
    }
  }

  // Same as Renderer.rasterize, with the shade blended per pixel.
  rasterizeG(v0, v1, v2, tex) {
    let area = (v1.x - v0.x) * (v2.y - v0.y) - (v2.x - v0.x) * (v1.y - v0.y);
    if (area >= 0) return;
    { const tmp = v1; v1 = v2; v2 = tmp; area = -area; }
    this.stats.triangles++;
    const W = this.width, H = this.height;
    const minX = Math.max(0, Math.floor(Math.min(v0.x, v1.x, v2.x))), maxX = Math.min(W - 1, Math.ceil(Math.max(v0.x, v1.x, v2.x)));
    const minY = Math.max(0, Math.floor(Math.min(v0.y, v1.y, v2.y))), maxY = Math.min(H - 1, Math.ceil(Math.max(v0.y, v1.y, v2.y)));
    if (minX > maxX || minY > maxY) return;
    const inv = 1 / area;
    const e0dx = -(v2.y - v1.y), e0dy = v2.x - v1.x, e1dx = -(v0.y - v2.y), e1dy = v0.x - v2.x, e2dx = -(v1.y - v0.y), e2dy = v1.x - v0.x;
    const px = minX + 0.5, py = minY + 0.5;
    let r0 = (v2.x - v1.x) * (py - v1.y) - (v2.y - v1.y) * (px - v1.x);
    let r1 = (v0.x - v2.x) * (py - v2.y) - (v0.y - v2.y) * (px - v2.x);
    let r2 = (v1.x - v0.x) * (py - v0.y) - (v1.y - v0.y) * (px - v0.x);
    const affine = this.settings.affine;
    const u0 = affine ? v0.u : v0.u * v0.iw, u1 = affine ? v1.u : v1.u * v1.iw, u2 = affine ? v2.u : v2.u * v2.iw;
    const t0 = affine ? v0.v : v0.v * v0.iw, t1 = affine ? v1.v : v1.v * v1.iw, t2 = affine ? v2.v : v2.v * v2.iw;
    const fogOn = this.settings.fog, ditherOn = this.settings.dither;
    const [fr, fg, fb] = this.fog.color;
    const texData = tex.data, tmask = tex.mask, tsize = tex.size;
    const color = this.color, depth = this.depth, dt = this.ditherTable;
    for (let y = minY; y <= maxY; y++) {
      let w0 = r0, w1 = r1, w2 = r2, row = y * W + minX;
      const drow = (y & 3) << 2;
      for (let x = minX; x <= maxX; x++, row++) {
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          const b0 = w0 * inv, b1 = w1 * inv, b2 = w2 * inv;
          const iw = b0 * v0.iw + b1 * v1.iw + b2 * v2.iw;
          if (iw > depth[row]) {
            let u = b0 * u0 + b1 * u1 + b2 * u2, v = b0 * t0 + b1 * t1 + b2 * t2;
            if (!affine) { u /= iw; v /= iw; }
            const ti = ((((v * tsize) & tmask) * tsize) + ((u * tsize) & tmask)) * 3;
            let r = texData[ti] * (b0 * v0.r + b1 * v1.r + b2 * v2.r);
            let g = texData[ti + 1] * (b0 * v0.g + b1 * v1.g + b2 * v2.g);
            let b = texData[ti + 2] * (b0 * v0.b + b1 * v1.b + b2 * v2.b);
            depth[row] = iw;
            if (fogOn) { const f = b0 * v0.f + b1 * v1.f + b2 * v2.f; r += (fr - r) * f; g += (fg - g) * f; b += (fb - b) * f; }
            if (ditherOn) {
              const d = dt[drow | (x & 3)];
              r += d; g += d; b += d;
              r = r < 0 ? 0 : r > 255 ? 248 : r & 0xf8; g = g < 0 ? 0 : g > 255 ? 248 : g & 0xf8; b = b < 0 ? 0 : b > 255 ? 248 : b & 0xf8;
            } else { r = r > 255 ? 255 : r | 0; g = g > 255 ? 255 : g | 0; b = b > 255 ? 255 : b | 0; }
            color[row] = 0xff000000 | (b << 16) | (g << 8) | r;
          }
        }
        w0 += e0dx; w1 += e1dx; w2 += e2dx;
      }
      r0 += e0dy; r1 += e1dy; r2 += e2dy;
    }
  }
}

function mulM(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function clip(poly, zp) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ai = a[2] <= zp, bi = b[2] <= zp;
    if (ai) out.push(a);
    if (ai !== bi) { const t = (zp - a[2]) / (b[2] - a[2]); out.push(a.map((c, k) => c + (b[k] - c) * t)); }
  }
  return out;
}

// --- Lathed tubes ---------------------------------------------------------------
//
// A tube is a stack of elliptical rings, `prof` = [[y, rx, rz = rx, zOff = 0], ...]
// from the bottom up. A ring of radius 0 closes the end into a rounded tip.
// The texture region `wrap` goes once round it (front, +Z, in the middle)
// and from the top ring (v = 0) to the bottom (v = 1). Smooth normals.

const S = 128;
function tube(m, prof, wrap, { n = 10, x = 0 } = {}) {
  if (!m.normals) m.normals = [];
  const [wx, wy, ww, wh] = wrap;
  const ys = prof.map((p) => p[0]), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const rings = prof.map(([y, rx, rz = rx, zo = 0], i) => {
    const a = prof[Math.max(0, i - 1)], b = prof[Math.min(prof.length - 1, i + 1)];
    const dy = b[0] - a[0], dr = ((b[1] + (b[2] ?? b[1])) - (a[1] + (a[2] ?? a[1]))) / 2;
    const v = (wy + 0.25 + (1 - (y - y0) / (y1 - y0 || 1)) * (wh - 0.5)) / S;
    const verts = [];
    for (let k = 0; k <= n; k++) {
      const ang = -Math.PI + (k / n) * Math.PI * 2;
      const sx = Math.sin(ang), cz = Math.cos(ang);
      let hx = sx / (rx || 1), hz = cz / (rz || 1);
      const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
      let nx = hx * dy, ny = -dr, nz = hz * dy;
      const nl = Math.hypot(nx, ny, nz) || 1;
      verts.push(m.addVertex(x + sx * rx, y, zo + cz * rz, (wx + 0.25 + (k / n) * (ww - 0.5)) / S, v));
      m.normals.push(nx / nl, ny / nl, nz / nl);
    }
    return verts;
  });
  for (let i = 0; i < rings.length - 1; i++) {
    const lo = rings[i], hi = rings[i + 1];
    for (let k = 0; k < n; k++) m.addQuad(lo[k], lo[k + 1], hi[k + 1], hi[k]);
  }
}
// Flat boxes inside a smooth mesh get their face normals.
function fillNormals(m) {
  if (!m.normals) return;
  const p = m.positions, nv = m.vertexCount;
  while (m.normals.length < nv * 3) m.normals.push(NaN, 0, 0);
  const idx = m.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const k of [a, b, c]) if (Number.isNaN(m.normals[k * 3])) { m.normals[k * 3] = nx / l; m.normals[k * 3 + 1] = ny / l; m.normals[k * 3 + 2] = nz / l; }
  }
}
function smoothRig(plan, tex, scale) {
  const r = rig(plan.map((p) => ({ ...p, build: (m) => { p.build(m); fillNormals(m); } })), tex, scale);
  return r;
}
const L_R = (fn) => ['L', 'R'].flatMap((s) => fn(s, s === 'L' ? 1 : -1));
const cap = (y, zo = 0) => [y, 0, 0, zo];

// --- Painting helpers --------------------------------------------------------------

function cloth(c, x, y, s, rough = 0.3) { return mul(c, 0.82 + fbm(x / 32, y / 32, 3, s) * rough + ((x + y) & 1) * 0.02); }

// Head wrap 64x32: face centred at x = 32. Hair covers the top and back.
function paintHead(paint, rect, o) {
  const { skin, hair, eyes } = o;
  paint(rect, (x, y) => {
    const f = Math.abs(x - 32);
    let c = mul(skin, 0.95 + hash(x, y, 3) * 0.06);
    if (f > 9) c = mul(c, 0.92);
    // Hair: the crown, the back, and (long) down the sides.
    const hairline = o.long ? (f < 9 ? 7 : f < 13 ? 12 : 99) : (f < 9 ? 7 : f < 13 ? 9 : f < 16 ? 13 : 26);
    if (y < hairline) return mul(hair, 0.7 + hash(x, 0, 5) * 0.35 + (hash(x, y >> 2, 6) - 0.5) * 0.12);
    if (o.bald && y < 6) c = mul(c, 1.05);
    if (y === 11 && (f >= 2 && f <= 6)) c = mul(hair, 0.7);
    if (y === 13 && (f >= 2 && f <= 6)) c = f === 4 || f === 3 ? (o.glow || eyes) : [200, 190, 175];
    if (y === 12 && (f >= 2 && f <= 6)) c = mul(c, 0.7);
    if (y === 14 && (f >= 2 && f <= 6)) c = mul(c, 0.85);
    if (y >= 15 && y <= 18 && x === 31) c = mul(c, 0.85);
    if (y === 19 && (x === 31 || x === 33)) c = mul(c, 0.7);
    if (y === 22 && f <= 3) c = [skin[0] * 0.6, skin[1] * 0.4, skin[2] * 0.4];
    if (o.stubble && y >= 19 && f <= 12 && !(y === 22 && f <= 3)) c = mixc(c, hair, 0.15 + hash(x, y, 8) * 0.2);
    if (o.scar && x >= 36 && x <= 37 && y >= 10 && y <= 20 && (x + y) & 1) c = mixc(c, [140, 64, 54], 0.6);
    if (y >= 28) c = mul(c, 0.85);
    return c;
  });
}

// --- Hunter: long coat, wide-brimmed hat, scarf, long hair --------------------------

function hunter() {
  const tex = new Texture(S), paint = painter(tex);
  const R = { head: [0, 0, 64, 32], hat: [64, 0, 32, 16], hand: [96, 0, 16, 16], skin: [112, 0, 16, 16],
    sleeve: [64, 16, 32, 16], scarf: [96, 16, 32, 16], coat: [0, 32, 64, 32], skirt: [64, 32, 64, 32],
    thigh: [0, 64, 32, 32], boot: [32, 64, 32, 32], foot: [64, 64, 32, 16], hair: [96, 64, 16, 16] };
  const C = { skin: [196, 160, 132], hair: [36, 30, 28], coat: [34, 32, 36], trim: [70, 30, 30], leather: [56, 40, 30], boot: [32, 26, 22], pants: [44, 42, 46] };
  paintHead(paint, R.head, { skin: C.skin, hair: C.hair, eyes: [70, 80, 70], long: true, stubble: true, scar: true });
  paint(R.hair, (x, y) => mul(C.hair, 0.7 + hash(x, 0, 5) * 0.35));
  paint(R.hat, (x, y) => { const c = cloth([30, 28, 30], x, y, 11); return y === 12 || y === 13 ? [70, 30, 30] : c; });
  paint(R.hand, (x, y) => cloth(mul(C.leather, 0.8), x, y, 12));
  paint(R.skin, (x, y) => mul(C.skin, 0.95 + hash(x, y, 3) * 0.06));
  paint(R.sleeve, (x, y) => { const c = cloth(C.coat, x, y, 13); return y >= 13 ? cloth(C.trim, x, y, 14) : c; });
  paint(R.scarf, (x, y) => cloth(C.trim, x, y, 15, 0.4));
  paint(R.coat, (x, y) => {
    const f = Math.abs(x - 32);
    let c = cloth(C.coat, x, y, 16);
    if (f <= 1) c = mul(c, 0.55);                                  // opening
    if (f >= 2 && f <= 5 && y < 14) c = mul(c, 1.25);              // lapels
    if (f === 4 && y > 14 && y % 5 === 0) c = [120, 100, 60];      // buttons
    if (y >= 24 && y <= 26) c = cloth(C.leather, x, y, 17);        // belt
    if (f === 0 && y >= 24 && y <= 26) c = [150, 130, 70];
    if (f > 22 && y > 2) c = mul(c, 0.9);
    return c;
  });
  paint(R.skirt, (x, y) => {
    const f = Math.abs(x - 32);
    let c = cloth(C.coat, x, y, 18);
    if (f <= 1) c = [10, 10, 12];                                  // split front
    if (x % 8 === 0) c = mul(c, 0.8);                              // folds
    if (y >= 30) c = mul(c, 0.7);
    return c;
  });
  paint(R.thigh, (x, y) => cloth(C.pants, x, y, 19));
  paint(R.boot, (x, y) => { const c = cloth(C.boot, x, y, 20); return y <= 1 ? mul(c, 1.3) : c; });
  paint(R.foot, (x, y) => { const c = cloth(C.boot, x, y, 20); return y >= 12 ? mul(c, 0.5) : c; });

  const plan = [
    { name: 'hips', parent: null, at: [0, 0.92, 0], build: (m) => {
      tube(m, [[-0.56, 0.25, 0.2], [-0.45, 0.235, 0.185], [-0.25, 0.2, 0.155], [-0.05, 0.17, 0.125], [0.06, 0.155, 0.115]], R.skirt, { n: 12 });
    } },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => {
      tube(m, [[0, 0.155, 0.115], [0.14, 0.16, 0.115], [0.3, 0.185, 0.125], [0.42, 0.2, 0.13], [0.48, 0.17, 0.115], [0.52, 0.1, 0.08], cap(0.535)], R.coat, { n: 12 });
      tube(m, [[0.43, 0.13, 0.11, 0.0], [0.5, 0.12, 0.1, 0.0], [0.57, 0.075, 0.075, 0.01], [0.58, 0.05, 0.05, 0.01]], R.scarf);
    } },
    { name: 'head', parent: 'torso', at: [0, 0.5, 0], build: (m) => {
      tube(m, [cap(0.04, 0.02), [0.05, 0.065, 0.075, 0.02], [0.1, 0.088, 0.1, 0.012], [0.16, 0.095, 0.108, 0.01], [0.22, 0.098, 0.11, 0.005], [0.27, 0.088, 0.1], [0.3, 0.06, 0.07], cap(0.32)], R.head, { n: 12 });
      box(m, S, { w: 0.03, d: 0.035, wt: 0.022, dt: 0.02, y0: 0.13, y1: 0.18, z: 0.115 }, sides(R.skin, R.skin));
      tube(m, [[-0.06, 0.09, 0.05, -0.08], [0.1, 0.1, 0.06, -0.085], [0.26, 0.095, 0.06, -0.06]], R.hair);
      tube(m, [cap(0.245), [0.245, 0.25, 0.26], [0.262, 0.25, 0.26], [0.27, 0.13, 0.14], [0.36, 0.115, 0.125], [0.39, 0.09, 0.1], cap(0.4)], R.hat, { n: 14 });
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.225, 0.44, 0], build: (m) => tube(m, [cap(-0.31), [-0.29, 0.05, 0.055], [-0.15, 0.06, 0.065], [0, 0.07, 0.075], [0.05, 0.06, 0.065], cap(0.075)], R.sleeve) },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.29, 0], build: (m) => {
        tube(m, [[-0.25, 0.06, 0.065], [-0.18, 0.055, 0.06], [-0.05, 0.05, 0.055], [0.02, 0.05, 0.055], cap(0.04)], R.sleeve);
        tube(m, [cap(-0.355, 0.005), [-0.345, 0.03, 0.045, 0.005], [-0.3, 0.04, 0.05, 0.005], [-0.25, 0.036, 0.045], cap(-0.235)], R.hand, { n: 8 });
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.095, -0.06, 0], build: (m) => tube(m, [cap(-0.43), [-0.41, 0.055, 0.06], [-0.25, 0.07, 0.075], [-0.05, 0.08, 0.085], cap(0.03)], R.thigh) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.41, 0], build: (m) => tube(m, [cap(-0.41), [-0.4, 0.052, 0.06], [-0.2, 0.06, 0.068], [-0.05, 0.068, 0.075], [0.02, 0.066, 0.072], cap(0.04)], R.boot) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.41, 0], build: (m) => tube(m, [cap(-0.04, 0.05), [-0.035, 0.055, 0.125, 0.05], [0.02, 0.052, 0.11, 0.045], [0.05, 0.04, 0.06, 0.02], cap(0.06, 0.01)], R.foot) },
    ]),
  ];
  return smoothRig(plan, tex, 1);
}

// --- Villager: shirt, waistcoat, short hair ---------------------------------------

function villager() {
  const tex = new Texture(S), paint = painter(tex);
  const R = { head: [0, 0, 64, 32], hand: [96, 0, 16, 16], skin: [112, 0, 16, 16], sleeve: [64, 16, 32, 16], fore: [96, 16, 32, 16],
    torso: [0, 32, 64, 32], hips: [64, 32, 64, 32], thigh: [0, 64, 32, 32], boot: [32, 64, 32, 32], foot: [64, 64, 32, 16] };
  const C = { skin: [204, 166, 136], hair: [120, 84, 50], shirt: [176, 166, 140], vest: [90, 60, 40], pants: [74, 66, 56], boot: [58, 42, 30] };
  paintHead(paint, R.head, { skin: C.skin, hair: C.hair, eyes: [60, 70, 90] });
  paint(R.hand, (x, y) => mul(C.skin, 0.93 + hash(x, y, 3) * 0.06));
  paint(R.skin, (x, y) => mul(C.skin, 0.95 + hash(x, y, 3) * 0.06));
  paint(R.sleeve, (x, y) => cloth(C.shirt, x, y, 21));
  paint(R.fore, (x, y) => (y < 5 ? mul(cloth(C.shirt, x, y, 21), y === 4 ? 0.8 : 1) : mul(C.skin, 0.95 + hash(x, y, 3) * 0.06)));
  paint(R.torso, (x, y) => {
    const f = Math.abs(x - 32);
    if (f <= 5 && y < 26) { let c = cloth(C.shirt, x, y, 21); if (y < 4 && f <= 2) c = mul(C.skin, 0.9); return c; }
    let c = cloth(C.vest, x, y, 22);
    if (f === 6 || f === 7) c = mul(c, 1.2);
    if (f === 7 && y > 8 && y % 5 === 0) c = [160, 140, 90];
    if (f > 20 && f < 26 && y < 10) c = cloth(C.shirt, x, y, 21);
    if (y >= 26) c = cloth([52, 38, 28], x, y, 23);
    return c;
  });
  paint(R.hips, (x, y) => { const c = cloth(C.pants, x, y, 24); return Math.abs(x - 32) === 0 && y < 16 ? mul(c, 0.7) : c; });
  paint(R.thigh, (x, y) => cloth(C.pants, x, y, 24));
  paint(R.boot, (x, y) => (y < 12 ? cloth(C.pants, x, y, 24) : y === 12 ? mul(cloth(C.boot, x, y, 25), 1.3) : cloth(C.boot, x, y, 25)));
  paint(R.foot, (x, y) => { const c = cloth(C.boot, x, y, 25); return y >= 12 ? mul(c, 0.5) : c; });
  const plan = [
    { name: 'hips', parent: null, at: [0, 0.92, 0], build: (m) => tube(m, [cap(-0.14), [-0.12, 0.13, 0.1], [-0.04, 0.155, 0.115], [0.06, 0.15, 0.11]], R.hips, { n: 12 }) },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => {
      tube(m, [[0, 0.15, 0.11], [0.14, 0.15, 0.115], [0.3, 0.175, 0.12], [0.42, 0.19, 0.125], [0.48, 0.16, 0.11], [0.52, 0.09, 0.075], [0.56, 0.05, 0.05], [0.58, 0.045, 0.045]], R.torso, { n: 12 });
    } },
    { name: 'head', parent: 'torso', at: [0, 0.5, 0], build: (m) => {
      tube(m, [cap(0.04, 0.02), [0.05, 0.065, 0.075, 0.02], [0.1, 0.088, 0.1, 0.012], [0.16, 0.095, 0.108, 0.01], [0.22, 0.098, 0.11, 0.005], [0.27, 0.09, 0.102], [0.3, 0.065, 0.075], cap(0.325)], R.head, { n: 12 });
      box(m, S, { w: 0.03, d: 0.035, wt: 0.022, dt: 0.02, y0: 0.13, y1: 0.18, z: 0.115 }, sides(R.skin, R.skin));
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.215, 0.44, 0], build: (m) => tube(m, [cap(-0.31), [-0.29, 0.048, 0.052], [-0.15, 0.056, 0.06], [0, 0.064, 0.068], [0.05, 0.055, 0.06], cap(0.07)], R.sleeve) },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.29, 0], build: (m) => {
        tube(m, [[-0.25, 0.034, 0.04], [-0.18, 0.04, 0.045], [-0.05, 0.05, 0.052], [0.02, 0.052, 0.056], cap(0.04)], R.fore);
        tube(m, [cap(-0.355, 0.005), [-0.345, 0.028, 0.042, 0.005], [-0.3, 0.038, 0.048, 0.005], [-0.25, 0.032, 0.04], cap(-0.235)], R.hand, { n: 8 });
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.09, -0.06, 0], build: (m) => tube(m, [cap(-0.43), [-0.41, 0.052, 0.058], [-0.25, 0.066, 0.07], [-0.05, 0.075, 0.08], cap(0.03)], R.thigh) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.41, 0], build: (m) => tube(m, [cap(-0.41), [-0.4, 0.05, 0.056], [-0.25, 0.055, 0.062], [-0.08, 0.062, 0.068], [0.02, 0.058, 0.064], cap(0.04)], R.boot) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.41, 0], build: (m) => tube(m, [cap(-0.04, 0.05), [-0.035, 0.05, 0.12, 0.05], [0.02, 0.048, 0.105, 0.045], [0.05, 0.036, 0.055, 0.02], cap(0.06, 0.01)], R.foot) },
    ]),
  ];
  return smoothRig(plan, tex, 1);
}

// --- Ghoul: emaciated, hunched, long clawed arms -------------------------------------

function ghoulSmooth() {
  const tex = new Texture(S), paint = painter(tex);
  const R = { head: [0, 0, 64, 32], jaw: [64, 0, 32, 16], claw: [96, 0, 16, 16], skin: [112, 0, 16, 16],
    arm: [64, 16, 32, 16], torso: [0, 32, 64, 32], rag: [64, 32, 64, 32], leg: [0, 64, 32, 32], shin: [32, 64, 32, 32], foot: [64, 64, 32, 16] };
  const SK = [116, 124, 96];
  const skin = (x, y, s = 0) => { let c = mul(SK, 0.72 + fbm(x / 32, y / 32, 3, 80 + s) * 0.45); if (fbm(x / 16, y / 16, 2, 81 + s) > 0.64) c = mixc(c, [92, 62, 72], 0.35); return c; };
  paint(R.head, (x, y) => {
    const f = Math.abs(x - 32);
    let c = skin(x, y);
    if (y === 10 && f <= 8) c = mul(c, 0.6);
    if (y >= 11 && y <= 14 && f >= 2 && f <= 7) c = [14, 12, 10];
    if (y >= 12 && y <= 13 && (f === 4 || f === 5)) c = [240, 210, 70];
    if (y >= 17 && y <= 18 && (x === 31 || x === 33)) c = [24, 18, 16];
    if (f > 12) c = mul(c, 0.9);
    if (x % 9 === 0 && y < 9) c = mul(c, 0.85);
    return c;
  });
  paint(R.jaw, (x, y) => {
    const f = Math.abs(x - 16);
    if (f <= 9 && y <= 6) return y === 0 || y === 6 ? ((x & 1) ? [210, 198, 150] : [40, 18, 16]) : [32, 8, 8];
    return skin(x, y, 1);
  });
  paint(R.claw, (x, y) => mul([60, 50, 38], 0.8 + hash(x, y, 82) * 0.3));
  paint(R.skin, (x, y) => skin(x, y, 2));
  paint(R.arm, (x, y) => skin(x, y, 3));
  paint(R.torso, (x, y) => {
    const f = Math.abs(x - 32);
    let c = skin(x, y, 4);
    if (f < 18 && f > 1 && y > 4 && y < 22 && y % 3 === 0) c = mul(c, 0.62);    // ribs
    if (f > 26 && (x & 1) && y % 3 === 0) c = mul(c, 1.2);                      // spine knobs (back)
    if (y > 24) c = mul(c, 0.85);
    return c;
  });
  paint(R.rag, (x, y) => (y > 24 && hash(x, 0, 84) > 0.45 ? [16, 14, 10] : cloth([54, 44, 34], x, y, 83, 0.5)));
  paint(R.leg, (x, y) => (y < 10 ? cloth([54, 44, 34], x, y, 83, 0.5) : skin(x, y, 5)));
  paint(R.shin, (x, y) => skin(x, y, 6));
  paint(R.foot, (x, y) => skin(x, y, 7));
  const claws = (m, y0) => [-0.024, 0, 0.024].forEach((cx) => tube(m, [[y0 - 0.14, 0.002, 0.002, 0.03], [y0 - 0.06, 0.009, 0.009, 0.025], [y0, 0.012, 0.012, 0.015]], R.claw, { n: 5, x: cx }));
  const plan = [
    { name: 'hips', parent: null, at: [0, 0.84, 0], build: (m) => tube(m, [[-0.14, 0.15, 0.11], [-0.04, 0.14, 0.1], [0.05, 0.125, 0.09]], R.rag, { n: 12 }) },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], build: (m) => {
      tube(m, [cap(-0.02), [0, 0.12, 0.085], [0.12, 0.115, 0.085], [0.26, 0.16, 0.115, -0.01], [0.38, 0.19, 0.13, -0.03], [0.44, 0.16, 0.12, -0.03], [0.48, 0.08, 0.07, 0.0], cap(0.5, 0.02)], R.torso, { n: 12 });
    } },
    { name: 'head', parent: 'torso', at: [0, 0.44, 0.05], build: (m) => {
      tube(m, [[-0.02, 0.04, 0.04], [0.06, 0.04, 0.045, 0.01]], R.skin, { n: 8 });
      tube(m, [cap(0.06, 0.04), [0.08, 0.07, 0.08, 0.04], [0.13, 0.085, 0.1, 0.02], [0.19, 0.09, 0.105, 0.01], [0.24, 0.08, 0.095], [0.27, 0.05, 0.065, -0.01], cap(0.285, -0.01)], R.head, { n: 12 });
      tube(m, [cap(-0.005, 0.07), [0.0, 0.06, 0.07, 0.07], [0.06, 0.075, 0.08, 0.06], [0.09, 0.07, 0.075, 0.05]], R.jaw, { n: 10 });
      for (const ex of [-1, 1]) tube(m, [[0.12, 0.012, 0.02, -0.01], [0.2, 0.008, 0.012, -0.02], [0.27, 0.0, 0.0, -0.03]], R.skin, { n: 4, x: ex * 0.09 });
    } },
    ...L_R((s, x) => [
      { name: 'arm' + s, parent: 'torso', at: [x * 0.205, 0.4, 0], build: (m) => tube(m, [cap(-0.38), [-0.36, 0.035, 0.04], [-0.2, 0.04, 0.045], [-0.02, 0.05, 0.055], [0.03, 0.045, 0.05], cap(0.05)], R.arm, { n: 8 }) },
      { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.36, 0], build: (m) => {
        tube(m, [cap(-0.36), [-0.34, 0.028, 0.032], [-0.2, 0.034, 0.038], [-0.02, 0.04, 0.042], cap(0.02)], R.arm, { n: 8 });
        tube(m, [cap(-0.44, 0.01), [-0.43, 0.035, 0.03, 0.01], [-0.38, 0.045, 0.035, 0.008], [-0.34, 0.03, 0.03], cap(-0.33)], R.skin, { n: 8 });
        claws(m, -0.42);
      } },
      { name: 'thigh' + s, parent: 'hips', at: [x * 0.085, -0.05, 0], build: (m) => tube(m, [cap(-0.42), [-0.4, 0.038, 0.042], [-0.2, 0.05, 0.055], [0, 0.065, 0.07], cap(0.04)], R.leg, { n: 8 }) },
      { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.4, 0], build: (m) => tube(m, [cap(-0.39), [-0.37, 0.03, 0.035], [-0.2, 0.038, 0.045], [-0.02, 0.045, 0.05], cap(0.03)], R.shin, { n: 8 }) },
      { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.38, 0], build: (m) => {
        tube(m, [cap(-0.01, 0.06), [-0.005, 0.045, 0.12, 0.06], [0.04, 0.035, 0.08, 0.04], cap(0.06, 0.02)], R.foot, { n: 8 });
      } },
    ]),
  ];
  const r = smoothRig(plan, tex, 0.95);
  r.hunch = blockGhoul().hunch;
  return r;
}

// --- Shots -----------------------------------------------------------------------

export const SMOOTH = { hunter, villager, ghoul: ghoulSmooth };

const tris = (ch) => ch.parts.reduce((n, p) => n + (p.mesh ? p.mesh.indices.length / 3 : 0), 0);

function setupS(canvas, gouraud) {
  const sc = street(), r = new SmoothRenderer(canvas);
  Object.assign(r.fog, sc.fog);
  r.ambient = sc.ambient; r.light = sc.sun; r.lights = sc.lights; r.gouraud = gouraud;
  return { r, sc };
}

// mode: 'block' (the earlier sample), 'smooth-flat', 'smooth'.
export function lineup(canvas, mode) {
  const { r, sc } = setupS(canvas, mode === 'smooth');
  const cz = -8;
  r.lights = [...sc.lights, { pos: [0.3, 2.4, cz + 1.8], color: [0.55, 0.45, 0.38], radius: 4.5 }];
  r.setCamera(lookAt([0, 1.15, cz + 3.4], [0, 1.0, cz]), proj(canvas, 50));
  r.clear();
  for (const o of sc.objects) r.drawMesh(o, IDENT);
  const cast = mode === 'block'
    ? [person('hunter', true), person('villager', false), blockGhoul()]
    : [hunter(), villager(), ghoulSmooth()];
  if (mode !== 'block') cast[0].hold(swordMesh());
  put(r, cast[0], -0.95, cz, 0.35, { headYaw: -0.2 });
  put(r, cast[1], 0.0, cz - 0.3, 0.05, {});
  put(r, cast[2], 1.0, cz + 0.1, -0.45, {});
  r.present();
  return cast.map(tris);
}

export function closeup(canvas, mode, who) {
  const { r, sc } = setupS(canvas, mode === 'smooth');
  const cz = -8;
  const y = who === 'ghoul' ? 1.25 : 1.62;
  r.lights = [...sc.lights, { pos: [0.5, y + 0.3, cz + 1.2], color: [0.5, 0.42, 0.36], radius: 3 }];
  r.setCamera(lookAt([0.2, y + 0.03, cz + 1.0], [0, y - 0.04, cz]), proj(canvas, 42));
  r.clear();
  for (const o of sc.objects) r.drawMesh(o, IDENT);
  const ch = mode === 'block' ? (who === 'ghoul' ? blockGhoul() : person(who, false)) : SMOOTH[who]();
  put(r, ch, 0, cz, 0.3, {});
  r.present();
}

// Average milliseconds to draw one character (posed, in a cleared frame),
// so the cost of the extra triangles and per-pixel shading shows.
export function timing(canvas) {
  const out = {};
  for (const mode of ['block', 'smooth-flat', 'smooth']) {
    const { r } = setupS(canvas, mode === 'smooth');
    r.setCamera(lookAt([0, 1.1, 3], [0, 1.0, 0]), proj(canvas, 50));
    const cast = mode === 'block' ? [person('hunter', false), person('villager', false), blockGhoul()] : [hunter(), villager(), ghoulSmooth()];
    const N = 150;
    for (let pass = 0; pass < 2; pass++) {
      const t0 = performance.now();
      for (let i = 0; i < N; i++) {
        r.clear();
        cast.forEach((ch, k) => put(r, ch, -0.8 + k * 0.8, 0, 0, { walk: 1, phase: i * 0.1 }));
      }
      out[mode] = (performance.now() - t0) / N / 3;
    }
  }
  return out;
}
