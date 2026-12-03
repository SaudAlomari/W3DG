// Software renderer: everything is drawn pixel by pixel into a 320x240
// framebuffer, then copied to the canvas once per frame.
//
// PS1-style features (each can be toggled at runtime):
//   jitter      - screen-space vertices snap to whole pixels (no sub-pixel precision)
//   affine      - textures are interpolated linearly in screen space, which
//                 makes them swim and warp as polygons turn
//   fog         - per-vertex distance fog, blended toward the fog colour
//   dither      - 4x4 ordered dither, then colour reduced to 15-bit (5 bits per channel)
//
// Also, the way the PS1 did them:
//   lights      - coloured point lights (renderer.lights), worked out once per
//                 polygon from its centre, so big floor tiles light up in
//                 flat, blocky patches
//   additive    - meshes flagged `additive` add their colour on top of what's
//                 there (the PS1's B+F semi-transparency) and don't hide
//                 what's behind them: fire, glows. Black texels add nothing.

import { multiply } from './math.js';

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// Vertex layout used during clipping and rasterization.
// View space: x, y, z (camera looks down -Z), plus u, v, fog.
const VX = 0, VY = 1, VZ = 2, VU = 3, VV = 4, VF = 5, VSTRIDE = 6;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.width = canvas.width;
    this.height = canvas.height;
    this.ctx = canvas.getContext('2d');
    this.image = this.ctx.createImageData(this.width, this.height);
    this.color = new Uint32Array(this.image.data.buffer); // ABGR on little-endian
    this.depth = new Float32Array(this.width * this.height); // stores 1/w; 0 = far

    this.settings = { jitter: true, affine: true, fog: true, dither: true };
    this.fog = { color: [96, 104, 112], near: 4, far: 22 };
    this.near = 0.1;
    this.light = normalize([0.4, 0.8, 0.5]);
    // Light colours (1 = full white): `sun` comes from `light`'s direction,
    // `ambient` from everywhere. sky.js changes them through the day.
    this.sun = [0.75, 0.75, 0.75];
    this.ambient = [0.45, 0.45, 0.45];
    // Sky colours straight up and at the horizon ([r,g,b] 0..255). The
    // horizon should match the fog so far-off land fades into it. Null:
    // the background is just the fog colour.
    this.sky = null;
    // Point lights, refilled each frame: { pos: [x,y,z], color: [r,g,b], radius }.
    // Colour is added to the polygon's shade per channel (1 = full white light).
    this.lights = [];

    this.view = null;
    this.proj = null;
    this.stats = { triangles: 0, meshes: 0 };

    // Precomputed dither offsets in the range [-4, 4).
    this.ditherTable = new Float32Array(16);
    for (let i = 0; i < 16; i++) this.ditherTable[i] = (BAYER4[i] / 16 - 0.5) * 8;
  }

  setCamera(view, proj) {
    this.view = view;
    this.proj = proj;
  }

  clear() {
    const [r, g, b] = this.fog.color;
    if (this.sky && this.view && this.proj) this.drawSky();
    else this.color.fill(0xff000000 | (b << 16) | (g << 8) | r);
    this.depth.fill(0);
    this.stats.triangles = 0;
    this.stats.meshes = 0;
  }

  // Fill the background with the sky: each row gets the colour of how far
  // above the horizon it looks (below the horizon is fog colour), dithered.
  drawSky() {
    const v = this.view, ky = 1 / this.proj[5], W = this.width, H = this.height;
    const { top, horizon } = this.sky;
    const color = this.color, dt = this.ditherTable, dither = this.settings.dither;
    for (let y = 0; y < H; y++) {
      // World-space height of the view ray through this row (no roll).
      const vy = (1 - (2 * (y + 0.5)) / H) * ky;
      const e = (v[5] * vy - v[6]) / Math.sqrt(vy * vy + 1);
      const t = e <= 0 ? 0 : Math.sqrt(Math.min(1, e * 1.6));
      const r = horizon[0] + (top[0] - horizon[0]) * t;
      const g = horizon[1] + (top[1] - horizon[1]) * t;
      const b = horizon[2] + (top[2] - horizon[2]) * t;
      const row = y * W, drow = (y & 3) << 2;
      for (let k = 0; k < 4; k++) {
        const d = dither ? dt[drow | k] : 0;
        const cr = Math.max(0, Math.min(248, r + d)) & 0xf8, cg = Math.max(0, Math.min(248, g + d)) & 0xf8, cb = Math.max(0, Math.min(248, b + d)) & 0xf8;
        const c = 0xff000000 | (cb << 16) | (cg << 8) | cr;
        for (let x = k; x < W; x += 4) color[row + x] = c;
      }
    }
  }

  // Where a world-space direction lands on screen (for the sun, moon and
  // stars), or null if it's behind the camera or off screen.
  projectDir(d) {
    const v = this.view, p = this.proj;
    const vx = v[0] * d[0] + v[4] * d[1] + v[8] * d[2];
    const vy = v[1] * d[0] + v[5] * d[1] + v[9] * d[2];
    const vz = v[2] * d[0] + v[6] * d[1] + v[10] * d[2];
    if (vz > -0.05) return null;
    const sx = (p[0] * vx / -vz * 0.5 + 0.5) * this.width, sy = (0.5 - p[5] * vy / -vz * 0.5) * this.height;
    if (sx < -20 || sx > this.width + 20 || sy < -20 || sy > this.height + 20) return null;
    return [sx, sy];
  }

  present() {
    this.ctx.putImageData(this.image, 0, 0);
  }

  // True if a mesh's bounding sphere may be on screen: in front of the
  // camera, inside the four side planes, and not entirely past the fog wall.
  isVisible(mesh, mv) {
    if (!mesh.center) return true;
    const [x, y, z] = mesh.center, r = mesh.radius;
    const vx = mv[0] * x + mv[4] * y + mv[8] * z + mv[12];
    const vy = mv[1] * x + mv[5] * y + mv[9] * z + mv[13];
    const vz = mv[2] * x + mv[6] * y + mv[10] * z + mv[14];
    if (vz - r > -this.near) return false;
    if (this.settings.fog && -vz - r > this.fog.far) return false;
    const kx = 1 / this.proj[0], ky = 1 / this.proj[5];
    const nx = Math.sqrt(1 + kx * kx), ny = Math.sqrt(1 + ky * ky);
    if ((vx + vz * kx) / nx > r || (-vx + vz * kx) / nx > r) return false;
    if ((vy + vz * ky) / ny > r || (-vy + vz * ky) / ny > r) return false;
    return true;
  }

  drawMesh(mesh, model) {
    const mv = multiply(this.view, model);
    if (!this.isVisible(mesh, mv)) return;
    this.stats.meshes++;
    const n = mesh.vertexCount;
    const pos = mesh.positions, uvs = mesh.uvs;
    const world = new Float32Array(n * 3);
    const viewVerts = new Float32Array(n * VSTRIDE);
    const fogNear = this.fog.near, fogRange = this.fog.far - this.fog.near;

    for (let i = 0; i < n; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      world[i * 3] = model[0] * x + model[4] * y + model[8] * z + model[12];
      world[i * 3 + 1] = model[1] * x + model[5] * y + model[9] * z + model[13];
      world[i * 3 + 2] = model[2] * x + model[6] * y + model[10] * z + model[14];
      const o = i * VSTRIDE;
      viewVerts[o + VX] = mv[0] * x + mv[4] * y + mv[8] * z + mv[12];
      viewVerts[o + VY] = mv[1] * x + mv[5] * y + mv[9] * z + mv[13];
      const vz = mv[2] * x + mv[6] * y + mv[10] * z + mv[14];
      viewVerts[o + VZ] = vz;
      viewVerts[o + VU] = uvs[i * 2];
      viewVerts[o + VV] = uvs[i * 2 + 1];
      const f = (-vz - fogNear) / fogRange;
      viewVerts[o + VF] = f < 0 ? 0 : f > 1 ? 1 : f;
    }

    const idx = mesh.indices;
    const far = this.fog.far;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      // Skip triangles entirely beyond the fog wall; they'd be invisible.
      if (this.settings.fog &&
          -viewVerts[a * VSTRIDE + VZ] > far &&
          -viewVerts[b * VSTRIDE + VZ] > far &&
          -viewVerts[c * VSTRIDE + VZ] > far) continue;

      // Flat lighting from the world-space face normal.
      const ux = world[b * 3] - world[a * 3], uy = world[b * 3 + 1] - world[a * 3 + 1], uz = world[b * 3 + 2] - world[a * 3 + 2];
      const wx = world[c * 3] - world[a * 3], wy = world[c * 3 + 1] - world[a * 3 + 1], wz = world[c * 3 + 2] - world[a * 3 + 2];
      const nrm = normalize([uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]);
      const lambert = Math.max(0, nrm[0] * this.light[0] + nrm[1] * this.light[1] + nrm[2] * this.light[2]);
      let sr, sg, sb;
      if (mesh.additive) {
        sr = sg = sb = 1; // glowing: no lighting
      } else {
        const am = this.ambient, sun = this.sun;
        sr = Math.min(1.2, am[0] + lambert * sun[0]);
        sg = Math.min(1.2, am[1] + lambert * sun[1]);
        sb = Math.min(1.2, am[2] + lambert * sun[2]);
        for (const L of this.lights) {
          const cx = (world[a * 3] + world[b * 3] + world[c * 3]) / 3 - L.pos[0];
          const cy = (world[a * 3 + 1] + world[b * 3 + 1] + world[c * 3 + 1]) / 3 - L.pos[1];
          const cz = (world[a * 3 + 2] + world[b * 3 + 2] + world[c * 3 + 2]) / 3 - L.pos[2];
          const d2 = cx * cx + cy * cy + cz * cz;
          if (d2 >= L.radius * L.radius) continue;
          let k = 1 - Math.sqrt(d2) / L.radius;
          k *= k;
          sr += L.color[0] * k; sg += L.color[1] * k; sb += L.color[2] * k;
        }
      }

      this.drawTriangle(viewVerts, a, b, c, mesh.texture, sr, sg, sb, mesh.additive);
    }
  }

  // Clip one view-space triangle against the near plane, project, rasterize.
  drawTriangle(vv, a, b, c, texture, sr, sg, sb, additive) {
    let poly = [slice(vv, a), slice(vv, b), slice(vv, c)];
    poly = clipNear(poly, -this.near);
    if (poly.length < 3) return;

    const p = this.proj, W = this.width, H = this.height;
    const jitter = this.settings.jitter;
    const screen = poly.map((v) => {
      const cx = p[0] * v[VX] + p[8] * v[VZ];
      const cy = p[5] * v[VY] + p[9] * v[VZ];
      const w = -v[VZ];
      let sx = (cx / w * 0.5 + 0.5) * W;
      let sy = (0.5 - cy / w * 0.5) * H;
      if (jitter) { sx = Math.round(sx); sy = Math.round(sy); }
      return { x: sx, y: sy, iw: 1 / w, u: v[VU], v: v[VV], f: v[VF] };
    });

    // Fan-triangulate the clipped polygon.
    for (let i = 1; i < screen.length - 1; i++) {
      this.rasterize(screen[0], screen[i], screen[i + 1], texture, sr, sg, sb, additive);
    }
  }

  rasterize(v0, v1, v2, tex, sr, sg, sb, additive) {
    // Signed area. Front faces are CCW in NDC, which becomes negative in
    // screen space because Y is flipped. Cull the rest.
    // Additive meshes (fire, glows) are seen from both sides.
    let area = (v1.x - v0.x) * (v2.y - v0.y) - (v2.x - v0.x) * (v1.y - v0.y);
    if (area === 0 || (area > 0 && !additive)) return;
    if (area < 0) {
      // Swap to positive orientation so the edge tests below are all >= 0.
      const tmp = v1; v1 = v2; v2 = tmp;
      area = -area;
    }
    this.stats.triangles++;

    const W = this.width, H = this.height;
    const minX = Math.max(0, Math.floor(Math.min(v0.x, v1.x, v2.x)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(v0.x, v1.x, v2.x)));
    const minY = Math.max(0, Math.floor(Math.min(v0.y, v1.y, v2.y)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(v0.y, v1.y, v2.y)));
    if (minX > maxX || minY > maxY) return;

    const inv = 1 / area;
    // Edge function E(a,b,p) = (b.x-a.x)(p.y-a.y) - (b.y-a.y)(p.x-a.x).
    // e0 is opposite v0 (edge v1->v2), and so on. Each is the barycentric
    // weight of its vertex once divided by the area.
    const e0dx = -(v2.y - v1.y), e0dy = v2.x - v1.x;
    const e1dx = -(v0.y - v2.y), e1dy = v0.x - v2.x;
    const e2dx = -(v1.y - v0.y), e2dy = v1.x - v0.x;
    const px = minX + 0.5, py = minY + 0.5;
    let r0 = (v2.x - v1.x) * (py - v1.y) - (v2.y - v1.y) * (px - v1.x);
    let r1 = (v0.x - v2.x) * (py - v2.y) - (v0.y - v2.y) * (px - v2.x);
    let r2 = (v1.x - v0.x) * (py - v0.y) - (v1.y - v0.y) * (px - v0.x);

    const affine = this.settings.affine;
    // Per-vertex attributes. For perspective-correct mode, interpolate u/w and
    // v/w and divide by interpolated 1/w per pixel. Affine mode skips that.
    const u0 = affine ? v0.u : v0.u * v0.iw, u1 = affine ? v1.u : v1.u * v1.iw, u2 = affine ? v2.u : v2.u * v2.iw;
    const t0 = affine ? v0.v : v0.v * v0.iw, t1 = affine ? v1.v : v1.v * v1.iw, t2 = affine ? v2.v : v2.v * v2.iw;

    const fogOn = this.settings.fog;
    const ditherOn = this.settings.dither;
    const [fr, fg, fb] = this.fog.color;
    const texData = tex.data, tmask = tex.mask, tsize = tex.size;
    const color = this.color, depth = this.depth, dt = this.ditherTable;

    for (let y = minY; y <= maxY; y++) {
      let w0 = r0, w1 = r1, w2 = r2;
      let row = y * W + minX;
      const drow = (y & 3) << 2;
      for (let x = minX; x <= maxX; x++, row++) {
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          const b0 = w0 * inv, b1 = w1 * inv, b2 = w2 * inv;
          const iw = b0 * v0.iw + b1 * v1.iw + b2 * v2.iw;
          if (iw > depth[row]) {
            let u = b0 * u0 + b1 * u1 + b2 * u2;
            let v = b0 * t0 + b1 * t1 + b2 * t2;
            if (!affine) { u /= iw; v /= iw; }
            const tx = (u * tsize) & tmask, ty = (v * tsize) & tmask;
            const ti = (ty * tsize + tx) * 3;
            let r = texData[ti] * sr, g = texData[ti + 1] * sg, b = texData[ti + 2] * sb;
            if (additive) {
              // Add onto what's already there; nothing is hidden behind it,
              // so the depth isn't written. Fog fades the glow out.
              if (r + g + b < 6) { w0 += e0dx; w1 += e1dx; w2 += e2dx; continue; }
              if (fogOn) {
                const k = 1 - (b0 * v0.f + b1 * v1.f + b2 * v2.f);
                r *= k; g *= k; b *= k;
              }
              const old = color[row];
              r += old & 255; g += (old >> 8) & 255; b += (old >> 16) & 255;
            } else {
              depth[row] = iw;
              if (fogOn) {
                const f = b0 * v0.f + b1 * v1.f + b2 * v2.f;
                r += (fr - r) * f; g += (fg - g) * f; b += (fb - b) * f;
              }
            }
            if (ditherOn) {
              const d = dt[drow | (x & 3)];
              r += d; g += d; b += d;
              r = r < 0 ? 0 : r > 255 ? 248 : r & 0xf8;
              g = g < 0 ? 0 : g > 255 ? 248 : g & 0xf8;
              b = b < 0 ? 0 : b > 255 ? 248 : b & 0xf8;
            } else {
              r = r > 255 ? 255 : r | 0; g = g > 255 ? 255 : g | 0; b = b > 255 ? 255 : b | 0;
            }
            color[row] = 0xff000000 | (b << 16) | (g << 8) | r;
          }
        }
        w0 += e0dx; w1 += e1dx; w2 += e2dx;
      }
      r0 += e0dy; r1 += e1dy; r2 += e2dy;
    }
  }
}

function slice(arr, i) {
  return Array.from(arr.subarray(i * VSTRIDE, i * VSTRIDE + VSTRIDE));
}

// Sutherland-Hodgman clip of a polygon against the plane z = zPlane,
// keeping the side in front of the camera (z <= zPlane).
function clipNear(poly, zPlane) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i], nxt = poly[(i + 1) % poly.length];
    const curIn = cur[VZ] <= zPlane, nxtIn = nxt[VZ] <= zPlane;
    if (curIn) out.push(cur);
    if (curIn !== nxtIn) {
      const t = (zPlane - cur[VZ]) / (nxt[VZ] - cur[VZ]);
      out.push(cur.map((c, k) => c + (nxt[k] - c) * t));
    }
  }
  return out;
}

function normalize(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
