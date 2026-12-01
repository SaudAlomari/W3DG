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

  // Quad a-b-c-d given counter-clockwise from the front.
  addQuad(a, b, c, d) {
    this.indices.push(a, b, c, a, c, d);
  }

  get vertexCount() {
    return this.positions.length / 3;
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

// Flat ground made of `tiles` x `tiles` quads, each `tileSize` wide, facing +Y.
// Splitting into many small quads keeps affine texture warping in check,
// the same trick PS1 games used.
export function groundGrid(texture, tiles, tileSize) {
  const m = new Mesh(texture);
  const half = (tiles * tileSize) / 2;
  for (let z = 0; z < tiles; z++) {
    for (let x = 0; x < tiles; x++) {
      const x0 = x * tileSize - half, z0 = z * tileSize - half;
      const x1 = x0 + tileSize, z1 = z0 + tileSize;
      const a = m.addVertex(x0, 0, z1, 0, 1);
      const b = m.addVertex(x1, 0, z1, 1, 1);
      const c = m.addVertex(x1, 0, z0, 1, 0);
      const d = m.addVertex(x0, 0, z0, 0, 0);
      m.addQuad(a, b, c, d);
    }
  }
  return m;
}
