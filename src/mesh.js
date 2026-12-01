// Models built from code. A mesh is a flat list of vertices (position + UV)
// and a list of triangles (indices into the vertex list), plus a texture.
// Triangles are counter-clockwise when seen from the front (outside).

export class Mesh {
  constructor(texture) {
    this.texture = texture;
    this.positions = []; // x, y, z per vertex
    this.uvs = [];       // u, v per vertex
    this.indices = [];   // 3 per triangle
  }

  addVertex(x, y, z, u, v) {
    this.positions.push(x, y, z);
    this.uvs.push(u, v);
    return this.positions.length / 3 - 1;
  }

  addTri(a, b, c) {
    this.indices.push(a, b, c);
  }

  // Quad a-b-c-d given counter-clockwise from the front.
  addQuad(a, b, c, d) {
    this.indices.push(a, b, c, a, c, d);
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  // Bounding sphere (center + radius) in the mesh's own space, used to skip
  // whole objects that are off screen or lost in the fog.
  computeBounds() {
    const p = this.positions;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
      minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
      minZ = Math.min(minZ, p[i + 2]); maxZ = Math.max(maxZ, p[i + 2]);
    }
    this.center = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
    this.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
    return this;
  }
}

// Unit cube centered on the origin, one full texture per face.
export function cube(texture, size = 1) {
  const m = new Mesh(texture);
  const s = size / 2;
  // Each face: 4 corners (CCW from outside) as [x,y,z].
  const faces = [
    [[-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s]],     // +Z
    [[s, -s, -s], [-s, -s, -s], [-s, s, -s], [s, s, -s]], // -Z
    [[s, -s, s], [s, -s, -s], [s, s, -s], [s, s, s]],     // +X
    [[-s, -s, -s], [-s, -s, s], [-s, s, s], [-s, s, -s]], // -X
    [[-s, s, s], [s, s, s], [s, s, -s], [-s, s, -s]],     // +Y
    [[-s, -s, -s], [s, -s, -s], [s, -s, s], [-s, -s, s]], // -Y
  ];
  const uv = [[0, 1], [1, 1], [1, 0], [0, 0]];
  for (const face of faces) {
    const idx = face.map((p, i) => m.addVertex(p[0], p[1], p[2], uv[i][0], uv[i][1]));
    m.addQuad(idx[0], idx[1], idx[2], idx[3]);
  }
  return m;
}

// --- World builders -------------------------------------------------------
// These add geometry in world units (1 unit = 1 metre). Big faces are split
// into a grid of small quads no wider than `tile`. That keeps PS1 affine
// texture warping in check and gives near-plane clipping small pieces to
// work with, the same trick PS1 games used. UVs come from world position
// divided by `texScale`, so textures line up across neighbouring pieces.

const add = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// A flat rectangle starting at `origin`, spanning uLen along unit vector
// `uAxis` and vLen along `vAxis`. The front face points along uAxis x vAxis.
// With `local` set, the texture starts at the panel's own corner instead of
// following world position (used for crates: one whole texture per face).
export function panel(m, origin, uAxis, vAxis, uLen, vLen, tile = 1, texScale = 2, local = false) {
  const nu = Math.max(1, Math.ceil(uLen / tile - 1e-6));
  const nv = Math.max(1, Math.ceil(vLen / tile - 1e-6));
  const u0 = local ? 0 : dot(origin, uAxis) / texScale;
  const v0 = local ? -vLen / texScale : dot(origin, vAxis) / texScale;
  const base = m.vertexCount;
  for (let j = 0; j <= nv; j++) {
    const t = (vLen * j) / nv;
    for (let i = 0; i <= nu; i++) {
      const s = (uLen * i) / nu;
      const p = add(add(origin, uAxis, s), vAxis, t);
      // Texture v runs downward, so it decreases as we go "up" the panel.
      m.addVertex(p[0], p[1], p[2], u0 + s / texScale, -(v0 + t / texScale));
    }
  }
  const row = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = base + j * row + i;
      m.addQuad(a, a + 1, a + 1 + row, a + row);
    }
  }
  return m;
}

const X = [1, 0, 0], NX = [-1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], NZ = [0, 0, -1];

// Axis-aligned box from (x0,y0,z0) to (x1,y1,z1). `skip` can list faces to
// leave out ('top', 'bottom', '+x', '-x', '+z', '-z'), e.g. bottoms that sit
// on the ground and can never be seen.
export function box(m, x0, y0, z0, x1, y1, z1, { tile = 1, texScale = 2, skip = ['bottom'], local = false } = {}) {
  const w = x1 - x0, h = y1 - y0, d = z1 - z0;
  const f = (o, u, v, ul, vl) => panel(m, o, u, v, ul, vl, tile, texScale, local);
  if (!skip.includes('+z')) f([x0, y0, z1], X, Y, w, h);
  if (!skip.includes('-z')) f([x1, y0, z0], NX, Y, w, h);
  if (!skip.includes('+x')) f([x1, y0, z1], NZ, Y, d, h);
  if (!skip.includes('-x')) f([x0, y0, z0], Z, Y, d, h);
  if (!skip.includes('top')) f([x0, y1, z1], X, NZ, w, d);
  if (!skip.includes('bottom')) f([x0, y0, z0], X, Z, w, d);
  return m;
}

// Upright n-sided prism (a low-poly cylinder) standing on y0.
export function cylinder(m, cx, cz, radius, y0, y1, { sides = 8, tile = 1, texScale = 2, cap = true } = {}) {
  const h = y1 - y0;
  const nv = Math.max(1, Math.ceil(h / tile - 1e-6));
  const circ = 2 * Math.PI * radius;
  // Angle runs so that each side's front faces outward: point(a) = (cos a, -sin a).
  const pt = (k) => {
    const a = (k / sides) * Math.PI * 2;
    return [cx + Math.cos(a) * radius, cz - Math.sin(a) * radius];
  };
  for (let k = 0; k < sides; k++) {
    const [ax, az] = pt(k), [bx, bz] = pt(k + 1);
    const ua = (k / sides) * circ / texScale, ub = ((k + 1) / sides) * circ / texScale;
    for (let j = 0; j < nv; j++) {
      const ya = y0 + (h * j) / nv, yb = y0 + (h * (j + 1)) / nv;
      const a = m.addVertex(ax, ya, az, ua, -ya / texScale);
      const b = m.addVertex(bx, ya, bz, ub, -ya / texScale);
      const c = m.addVertex(bx, yb, bz, ub, -yb / texScale);
      const d = m.addVertex(ax, yb, az, ua, -yb / texScale);
      m.addQuad(a, b, c, d);
    }
  }
  if (cap) {
    const c = m.addVertex(cx, y1, cz, cx / texScale, cz / texScale);
    for (let k = 0; k < sides; k++) {
      const [ax, az] = pt(k), [bx, bz] = pt(k + 1);
      m.addTri(c, m.addVertex(ax, y1, az, ax / texScale, az / texScale), m.addVertex(bx, y1, bz, bx / texScale, bz / texScale));
    }
  }
  return m;
}

// Hollow ring (like a well): outer wall facing out, inner wall facing in,
// and a flat rim on top.
export function ring(m, cx, cz, inner, outer, y0, y1, { sides = 10, tile = 1, texScale = 2 } = {}) {
  cylinder(m, cx, cz, outer, y0, y1, { sides, tile, texScale, cap: false });
  const pt = (k, r) => {
    const a = (k / sides) * Math.PI * 2;
    return [cx + Math.cos(a) * r, cz - Math.sin(a) * r];
  };
  for (let k = 0; k < sides; k++) {
    const [ax, az] = pt(k, inner), [bx, bz] = pt(k + 1, inner);
    const [cx2, cz2] = pt(k, outer), [dx, dz] = pt(k + 1, outer);
    const u = (k / sides) * 2 * Math.PI * inner / texScale, u2 = ((k + 1) / sides) * 2 * Math.PI * inner / texScale;
    // Inner wall: reverse winding so it faces the centre.
    const a = m.addVertex(bx, y0, bz, u2, -y0 / texScale), b = m.addVertex(ax, y0, az, u, -y0 / texScale);
    const c = m.addVertex(ax, y1, az, u, -y1 / texScale), d = m.addVertex(bx, y1, bz, u2, -y1 / texScale);
    m.addQuad(a, b, c, d);
    // Rim.
    const r0 = m.addVertex(ax, y1, az, ax / texScale, az / texScale), r1 = m.addVertex(cx2, y1, cz2, cx2 / texScale, cz2 / texScale);
    const r2 = m.addVertex(dx, y1, dz, dx / texScale, dz / texScale), r3 = m.addVertex(bx, y1, bz, bx / texScale, bz / texScale);
    m.addQuad(r0, r1, r2, r3);
  }
  return m;
}

// Generic quad from four corners (CCW from the front), split into an
// nu x nv grid with UVs in [0..uRepeat] x [0..vRepeat]. Used for sloped
// surfaces like roofs.
export function quadGrid(m, p0, p1, p2, p3, nu, nv, uRepeat = 1, vRepeat = 1) {
  const base = m.vertexCount;
  for (let j = 0; j <= nv; j++) {
    const t = j / nv;
    for (let i = 0; i <= nu; i++) {
      const s = i / nu;
      // Bilinear blend: p0 -> p1 along s at the bottom, p3 -> p2 at the top.
      const p = [0, 1, 2].map((k) => {
        const bot = p0[k] + (p1[k] - p0[k]) * s, top = p3[k] + (p2[k] - p3[k]) * s;
        return bot + (top - bot) * t;
      });
      m.addVertex(p[0], p[1], p[2], s * uRepeat, (1 - t) * vRepeat);
    }
  }
  const row = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = base + j * row + i;
      m.addQuad(a, a + 1, a + 1 + row, a + row);
    }
  }
  return m;
}
