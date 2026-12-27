// In a layered patch, only height changes. At each overlapping triangle pair
// the gap is affine in the projected coordinates and in the amount of indentation.
const EPS = 1e-10;

function triangles(before, moved, index, changed, { a, b, reach, rimReach }) {
  const out = [], width = a * rimReach, length = b * rimReach;
  for (let k = 0; k < index.length; k += 3) {
    const i = index[k], j = index[k + 1], l = index[k + 2], x = 3 * i, y = 3 * j, z = 3 * l;
    const minX = Math.min(before[x], before[y], before[z]), maxX = Math.max(before[x], before[y], before[z]);
    if (maxX < -width || minX > width) continue;
    const minY = Math.min(before[x + 1], before[y + 1], before[z + 1]), maxY = Math.max(before[x + 1], before[y + 1], before[z + 1]);
    if (maxY < -length || minY > length) continue;
    const hi = before[x + 2], hj = before[y + 2], hl = before[z + 2];
    if (Math.max(hi, hj, hl) < -reach || Math.min(hi, hj, hl) > reach) continue;
    const ux = before[y] - before[x], uy = before[y + 1] - before[x + 1];
    const vx = before[z] - before[x], vy = before[z + 1] - before[x + 1];
    const area = ux * vy - uy * vx;
    if (area <= EPS) continue;
    const p = [before.subarray(x, x + 3), before.subarray(y, y + 3), before.subarray(z, z + 3)];
    const delta = [moved[x + 2] - hi, moved[y + 2] - hj, moved[z + 2] - hl];
    out.push({ p, minX, maxX, minY, maxY, ux, uy, vx, vy, area, delta, active: changed[i] || changed[j] || changed[l] });
  }
  return out.sort((l, r) => l.minX - r.minX);
}

// Clip a convex polygon by the three inward half-planes of a triangle.
function overlap(polygon, { p }) {
  for (let i = 0; i < 3 && polygon.length; i++) {
    const a = p[i], b = p[(i + 1) % 3], next = [];
    const side = v => (b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (v[0] - a[0]);
    let u = polygon.at(-1), du = side(u);
    for (const v of polygon) {
      const dv = side(v);
      if ((du >= 0) !== (dv >= 0)) {
        const t = du / (du - dv);
        next.push([u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t]);
      }
      if (dv >= 0) next.push(v);
      u = v;
      du = dv;
    }
    polygon = next;
  }
  return polygon;
}

function heights({ p, ux, uy, vx, vy, area, delta }, x, y) {
  const j = ((x - p[0][0]) * vy - (y - p[0][1]) * vx) / area;
  const k = (ux * (y - p[0][1]) - uy * (x - p[0][0])) / area;
  const i = 1 - j - k;
  return [i * p[0][2] + j * p[1][2] + k * p[2][2], i * delta[0] + j * delta[1] + k * delta[2]];
}

export function limitLayers(layers, field, clearance) {
  const surfaces = layers.map(({ before, moved, index, changed }) => triangles(before, moved, index, changed, field));
  let limit = Infinity, initialOverlap = false;
  for (let i = 1; i < surfaces.length; i++) {
    const outer = surfaces[i - 1], inner = surfaces[i];
    let start = 0;
    for (const above of outer) {
      while (start < inner.length && inner[start].maxX < above.minX) start++;
      for (let j = start; j < inner.length && inner[j].minX <= above.maxX; j++) {
        const below = inner[j];
        if ((!above.active && !below.active) || below.maxX < above.minX || below.maxY < above.minY || below.minY > above.maxY) continue;
        for (const [x, y] of overlap(above.p, below)) {
          const [top, rise] = heights(above, x, y), [bottom, lift] = heights(below, x, y);
          const gap = top - bottom, closing = lift - rise;
          initialOverlap ||= gap < -1e-6;
          if (closing > EPS) limit = Math.min(limit, Math.max(0, gap - Math.min(clearance, gap)) / closing);
        }
      }
    }
  }
  // Round the transition into the limit without closing any additional gap.
  const t = Math.max(0, Math.min(.10, limit - .95));
  const scale = limit >= 1.05 ? 1 : limit - t * t / .20;
  return { scale, initialOverlap };
}
