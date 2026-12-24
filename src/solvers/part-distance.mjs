// How far a point lies outside the solid parts that solveGrip works with, and
// which way is out. Negative inside.
import { rotate } from './vectors.mjs';

const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;

// Each part writes [gap, normal x, y, z] of a point into `out`.
function shell(part) {
  const [cx, cy, cz] = part.center ?? [0, 0, 0], yaw = part.yaw ?? 0;
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(axis => rotate(axis, yaw)), [x, y, z] = axes;
  // Beyond an edge the nearest point lies on that edge. Elsewhere the nearest wall counts.
  const join = (out, count, gaps, walls) => {
    let sum = 0, beyond = 0, best = 0;
    for (let i = 0; i < count; i++) {
      if (gaps[i] > 0) {
        sum += gaps[i] * gaps[i];
        beyond++;
      }
      if (gaps[i] > gaps[best]) best = i;
    }
    if (beyond < 2) {
      out[0] = gaps[best];
      for (let k = 0; k < 3; k++) out[k + 1] = walls[3 * best + k];
      return;
    }
    out[0] = Math.sqrt(sum);
    for (let k = 0; k < 3; k++) {
      out[k + 1] = 0;
      for (let i = 0; i < count; i++) if (gaps[i] > 0) out[k + 1] += gaps[i] * walls[3 * i + k] / out[0];
    }
  };
  const gaps = new Float64Array(3), walls = new Float64Array(9);
  const radius = part.cornerRadius ?? 0;
  if (part.half) return (px, py, pz, out) => {
    const dx = px - cx, dy = py - cy, dz = pz - cz;
    for (let i = 0; i < 3; i++) {
      const s = dot(axes[i], dx, dy, dz), sign = s < 0 ? -1 : 1;
      gaps[i] = Math.abs(s) - part.half[i] + radius;
      for (let k = 0; k < 3; k++) walls[3 * i + k] = sign * axes[i][k];
    }
    join(out, 3, gaps, walls);
    out[0] -= radius;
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
  return (px, py, pz, out) => {
    const dx = px - cx, dy = py - cy, dz = pz - cz, s = dot(line, dx, dy, dz);
    const rx = dx - s * line[0], ry = dy - s * line[1], rz = dz - s * line[2];
    gaps[0] = Math.abs(s) - part.height / 2;
    for (let k = 0; k < 3; k++) walls[k] = s < 0 ? -line[k] : line[k];
    if (faces.length) {
      let best = faces[0], most = -Infinity;
      for (const face of faces) {
        const off = dot(face, rx, ry, rz);
        if (off > most) {
          most = off;
          best = face;
        }
      }
      gaps[1] = most - inner;
      walls.set(best, 3);
    } else {
      const r = Math.hypot(rx, ry, rz), thin = r <= 1e-9;
      gaps[1] = r - part.radius;
      walls[3] = thin ? z[0] : rx / r;
      walls[4] = thin ? z[1] : ry / r;
      walls[5] = thin ? z[2] : rz / r;
    }
    join(out, 2, gaps, walls);
  };
}

export function partDistance(parts) {
  const shells = parts.map(shell), out = new Float64Array(4);
  return p => {
    let gap = Infinity, nx = 0, ny = 0, nz = 0;
    for (const measure of shells) {
      measure(p[0], p[1], p[2], out);
      if (out[0] < gap) [gap, nx, ny, nz] = out;
    }
    return { gap, normal: [nx, ny, nz] };
  };
}
