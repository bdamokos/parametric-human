// The skin of the lids as a net of vertices, for the folds that a smooth field cannot make.
// Lengths are in millimetres from the middle of the eye: along to the temple, up and forwards.
import { MathUtils } from 'three';

const { smoothstep, lerp, clamp } = MathUtils, { hypot, max, min } = Math;

// A value along the rim of a lid.
export const along = (row, a, axis) => {
  if (a <= row[0][0]) return row[0][axis];
  for (let i = 1; i < row.length; i++) if (a <= row[i][0]) return lerp(row[i - 1][axis], row[i][axis], (a - row[i - 1][0]) / (row[i][0] - row[i - 1][0] || 1));
  return row.at(-1)[axis];
};

// How far a point is from a line, seen from the front.
function distance(line, a, b) {
  let least = Infinity;
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], u = line[i][0] - p[0], v = line[i][1] - p[1], t = clamp(((a - p[0]) * u + (b - p[1]) * v) / (u * u + v * v || 1), 0, 1);
    least = min(least, hypot(a - p[0] - t * u, b - p[1] - t * v));
  }
  return least;
}

// The outer skin where `take` says so. `at(i)` is a vertex from the middle of the eye,
// `front(i)` how much it faces forwards. Copies along texture seams are one vertex, `s` is
// how far it is from the opening.
export function gather(at, front, faces, { upper, lower }, take) {
  const [ka, kb] = upper[0], end = upper.at(-1)[0], line = [...upper.slice().reverse(), ...lower.slice(1)], known = new Map(), nodes = [];
  const node = i => {
    const p = at(i);
    if (!take(p)) return -1;
    const key = p.map(v => Math.round(1000 * v)).join();
    if (!known.has(key)) {
      known.set(key, nodes.length);
      const s = distance(line, p[0], p[1]), rim = lerp(along(lower, max(p[0], ka + 1.5), 2), along(upper, max(p[0], ka + 1.5), 2), smoothstep(p[1] - kb, -.5, 1.5)) - max(0, p[0] - end);
      const inside = p[0] > ka && p[1] < along(upper, p[0], 1) && p[1] > along(lower, p[0], 1);
      nodes.push({ p, s, copies: new Set(), links: new Set(), skin: !inside && p[2] > rim - 1.6 && front(i) > lerp(.35, .1, smoothstep(s, 1, 4)) });
    }
    const n = known.get(key);
    nodes[n].copies.add(i);
    return n;
  };
  const triangles = [];
  for (let k = 0; k < faces.length; k += 3) {
    const ids = [node(faces[k]), node(faces[k + 1]), node(faces[k + 2])];
    if (ids.includes(-1)) continue;
    for (let j = 0; j < 3; j++) {
      nodes[ids[j]].links.add(ids[(j + 1) % 3]);
      nodes[ids[(j + 1) % 3]].links.add(ids[j]);
    }
    if (ids.every(n => nodes[n].skin)) triangles.push(ids);
  }
  // From below upwards, so that what is worked out one after the other is the same on both sides of a face.
  const order = [...nodes.keys()].sort((i, j) => nodes[i].p[1] - nodes[j].p[1] || nodes[i].p[0] - nodes[j].p[0] || nodes[i].p[2] - nodes[j].p[2]), place = [];
  order.forEach((i, k) => { place[i] = k; });
  return {
    nodes: order.map(i => ({ ...nodes[i], links: new Set([...nodes[i].links].map(j => place[j]).sort((a, b) => a - b)) })),
    triangles: triangles.map(ids => ids.map(i => place[i])),
  };
}

// The vertices one after the other between two of them that `off`, in millimetres, keeps closest to a line.
export function rowOf(nodes, from, to, off) {
  const cost = new Map([[from, 0]]), back = new Map(), done = new Set();
  for (;;) {
    let next = -1;
    for (const [i, c] of cost) if (!done.has(i) && (next < 0 || c < cost.get(next))) next = i;
    if (next < 0) return null;
    if (next === to) break;
    done.add(next);
    for (const j of nodes[next].links) if (nodes[j].skin && !done.has(j)) {
      const c = cost.get(next) + hypot(...nodes[next].p.map((v, k) => v - nodes[j].p[k])) * (1 + 6 * off(nodes[j]) ** 2);
      if (!(cost.get(j) <= c)) {
        cost.set(j, c);
        back.set(j, next);
      }
    }
  }
  const row = [to];
  while (row[0] !== from) row.unshift(back.get(row[0]));
  return row;
}

// The vertex of the skin closest to a place seen from the front.
export const nearest = (nodes, a, b) => nodes.reduce((best, n, i) => n.skin && (best < 0 || hypot(n.p[0] - a, n.p[1] - b) < hypot(nodes[best].p[0] - a, nodes[best].p[1] - b)) ? i : best, -1);

// Depth of the skin as it was, seen from the front.
export function depthOf(nodes, triangles, a, b) {
  let front = -Infinity;
  for (const ids of triangles) {
    const [p, q, r] = ids.map(i => nodes[i].p), area = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
    if (area < 1e-9) continue;
    const s = ((a - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (b - p[1])) / area, t = ((q[0] - p[0]) * (b - p[1]) - (a - p[0]) * (q[1] - p[1])) / area;
    if (s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) front = max(front, p[2] + s * (q[2] - p[2]) + t * (r[2] - p[2]));
  }
  return front;
}
