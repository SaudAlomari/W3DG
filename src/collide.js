// 2D collision on the ground plane, shared by the player and the NPCs.
// Colliders are footprints: { type: 'box', x0, z0, x1, z1 } or
// { type: 'circle', x, z, r }. Bodies are circles.

// Push a circle at (body.x, body.z) out of every collider it overlaps. A few
// passes settle corners where two colliders meet. Pushing out along the
// shortest direction makes bodies slide along walls instead of sticking.
// `ignore` is a collider to skip (a body's own circle).
export function resolveCircle(body, radius, colliders, ignore = null) {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const c of colliders) {
      if (c === ignore) continue;
      if (c.type === 'circle') {
        const dx = body.x - c.x, dz = body.z - c.z;
        const min = c.r + radius, d2 = dx * dx + dz * dz;
        if (d2 < min * min) {
          const d = Math.sqrt(d2) || 1e-4;
          body.x = c.x + (dx / d) * min;
          body.z = c.z + (dz / d) * min;
          moved = true;
        }
      } else {
        const cx = Math.max(c.x0, Math.min(body.x, c.x1));
        const cz = Math.max(c.z0, Math.min(body.z, c.z1));
        const dx = body.x - cx, dz = body.z - cz, d2 = dx * dx + dz * dz;
        if (d2 >= radius * radius) continue;
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          body.x = cx + (dx / d) * radius;
          body.z = cz + (dz / d) * radius;
        } else {
          // Centre is inside the box: leave through the nearest side.
          const out = [
            [body.x - c.x0, c.x0 - radius, null], [c.x1 - body.x, c.x1 + radius, null],
            [body.z - c.z0, null, c.z0 - radius], [c.z1 - body.z, null, c.z1 + radius],
          ].sort((a, b) => a[0] - b[0])[0];
          if (out[1] !== null) body.x = out[1]; else body.z = out[2];
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
}

// True if a circle of `radius` at (x, z) touches no collider.
export function isFree(x, z, radius, colliders) {
  for (const c of colliders) {
    if (c.type === 'circle') {
      const min = c.r + radius;
      if ((x - c.x) ** 2 + (z - c.z) ** 2 < min * min) return false;
    } else {
      const cx = Math.max(c.x0, Math.min(x, c.x1)), cz = Math.max(c.z0, Math.min(z, c.z1));
      if ((x - cx) ** 2 + (z - cz) ** 2 < radius * radius) return false;
    }
  }
  return true;
}

// True if a circle can travel in a straight line from a to b without
// touching anything (checked at small steps along the way).
export function isPathClear(ax, az, bx, bz, radius, colliders) {
  const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / (radius * 0.5));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!isFree(ax + (bx - ax) * t, az + (bz - az) * t, radius, colliders)) return false;
  }
  return true;
}
