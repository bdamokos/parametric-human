// How far a point lies outside the solid parts that solveGrip works with, and
// which way is out. Negative inside.
import { rotate } from './vectors.mjs';

function shell(part) {
  const [cx, cy, cz] = part.center ?? [0, 0, 0], yaw = part.yaw ?? 0;
  const [x, y, z] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(axis => rotate(axis, yaw));
  // Lengths that must all be negative for a point inside, with their directions.
  if (part.half) return p => {
    const d = [p[0] - cx, p[1] - cy, p[2] - cz];
    return [x, y, z].map((axis, i) => {
      const s = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2], sign = s < 0 ? -1 : 1;
      return [Math.abs(s) - part.half[i], axis.map(v => sign * v)];
    });
  };
  const line = part.horizontal ? x : y, faces = [];
  if (part.type === 'prism') {
    const n = part.sides ?? 3;
    for (let k = 0; k < n; k++) {
      const a = (2 * k + 1) * Math.PI / n;
      faces.push(rotate(part.horizontal ? [0, -Math.sin(a), -Math.cos(a)] : [Math.sin(a), 0, -Math.cos(a)], yaw));
    }
  }
  const inner = part.radius * Math.cos(Math.PI / (part.sides ?? 3));
  return p => {
    const d = [p[0] - cx, p[1] - cy, p[2] - cz], s = d[0] * line[0] + d[1] * line[1] + d[2] * line[2];
    const cap = [Math.abs(s) - part.height / 2, line.map(v => (s < 0 ? -v : v))], round = d.map((v, i) => v - s * line[i]);
    if (!faces.length) {
      const r = Math.hypot(...round);
      return [cap, [r - part.radius, r > 1e-9 ? round.map(v => v / r) : z]];
    }
    const out = faces.map(f => [round[0] * f[0] + round[1] * f[1] + round[2] * f[2] - inner, f]);
    return [cap, out.reduce((best, f) => (f[0] > best[0] ? f : best))];
  };
}

export function partDistance(parts) {
  const shells = parts.map(shell);
  return p => {
    let near = { gap: Infinity, normal: null };
    for (const sides of shells) {
      const walls = sides(p), out = walls.filter(([gap]) => gap > 0);
      let gap, normal;
      if (out.length > 1) {
        gap = Math.hypot(...out.map(([g]) => g));
        normal = [0, 1, 2].map(i => out.reduce((sum, [g, n]) => sum + g * n[i], 0) / gap);
      } else [gap, normal] = walls.reduce((best, wall) => (wall[0] > best[0] ? wall : best));
      if (gap < near.gap) near = { gap, normal };
    }
    return near;
  };
}
