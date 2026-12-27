// Finer skin for bare feet. The base has edges of 15 mm on the heel and up to 30 mm on
// the sole, against 5 mm on the toes, so that heel and arch would show their corners.
import { plain, turnedNormals } from '../geometry.mjs';
import { pointsNow } from '../shared/body-shape.mjs';
import { smooth } from './anatomy.mjs';

const { abs, max, min, hypot, round } = Math;
// In metres. The skin up to HIGH over the floor is that of the foot. Edges up to SOLE get no
// longer than LONG, those above it by MORE for each metre, and one as short as SHORT stays whole.
const HIGH = .17, SOLE = .035, LONG = .0085, MORE = .04, SHORT = .005;
// An edge stays whole when its middle lies this near to the round surface.
const FLAT = 1.5e-4;
// How far a middle may come out, and how near to the floor skin lies on it.
const MOST = .0025, ON = .003;

/** How far the middle of an edge comes out of it, for skin that is as round as its two normals say. */
const outOf = (p, q, n, m) => ((q[0] - p[0]) * (m[0] - n[0]) + (q[1] - p[1]) * (m[1] - n[1]) + (q[2] - p[2]) * (m[2] - n[2])) / 8;
const at = (a, i) => [a.getX(i), a.getY(i), a.getZ(i)];

/** What ../detail.mjs asks to draw the bare feet of the resting base round. */
export function roundFeet({ geometry }) {
  const points = plain(geometry.userData.fullPosition ?? geometry.attributes.position);
  let floor = Infinity;
  for (let i = 1; i < points.length; i += 3) floor = min(floor, points[i]);
  const low = (body, i, j) => max(body.getY(i), body.getY(j)) - floor < HIGH;
  // Skin on the floor stays on it.
  const middle = (p, q, n, m) => {
    const way = [0, 1, 2].map(k => n[k] + m[k]), size = hypot(...way) || 1, out = max(-MOST, min(MOST, outOf(p, q, n, m))) / size;
    const centre = [0, 1, 2].map(k => (p[k] + q[k]) / 2 + out * way[k]), least = min(p[1], q[1]);
    if (least - floor < ON) centre[1] = max(centre[1], least);
    return centre;
  };
  return {
    low,
    // The resting base alone decides, so that all bare feet have the same points.
    edges: ({ position, normal }) => (i, j) => {
      if (!low(position, i, j)) return false;
      const p = at(position, i), q = at(position, j), long = hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      return long > SHORT && (long > LONG + MORE * max(0, (p[1] + q[1]) / 2 - floor - SOLE) || abs(outOf(p, q, at(normal, i), at(normal, j))) > FLAT);
    },
    middle: (body, normal, i, j) => middle(at(body, i), at(body, j), at(normal, i), at(normal, j)),
  };
}

// Heel, sole, arch and ankle are evened out below these heights, and up to these shares of the
// length of the foot: the toes keep their shape. In turn points go to the middle of
// their neighbours and a little further back out, so that nothing shrinks.
const LOW = [.12, .165], AHEAD = [.62, .74], ROUNDS = 80, IN = .6, OUT = -.64, RIM = .006;

/**
 * Even out the feet of a divided `mesh` as their target `name` shapes them. The target is a
 * rule at the few points of the base, so that the rim of the sole would be a zigzag.
 */
export function* smoothFeet(mesh, name) {
  const { geometry, morphTargetDictionary: names, morphTargetInfluences: shares } = mesh, k = names?.[name];
  if (k === undefined) return;
  const { morphAttributes: { position, normal }, userData: { fullIndex, sourceVertexCount: first } } = geometry, index = plain(fullIndex ?? geometry.index);
  // The person before the feet had their shape.
  const before = Object.fromEntries(Object.entries(names).filter(([, at]) => at < k).map(([one, at]) => [one, shares[at]]));
  const points = pointsNow(mesh, before), moved = plain(position[k]), at = Float64Array.from(points, (v, i) => v + moved[i]);
  let floor = Infinity;
  for (let i = 1; i < 3 * first; i += 3) floor = min(floor, at[i]);
  // The target presses the ends of an edge flat, but not what its middle came out by.
  for (let i = 1; i < at.length; i += 3) if (at[i] < floor) {
    moved[i] += floor - at[i];
    at[i] = floor;
  }
  const ends = [[Infinity, -Infinity], [Infinity, -Infinity]], side = i => at[3 * i] > 0 ? 0 : 1;
  for (let i = 0; i < at.length / 3; i++) if (at[3 * i + 1] - floor < LOW[0]) {
    const own = ends[side(i)], z = at[3 * i + 2];
    own[0] = min(own[0], z);
    own[1] = max(own[1], z);
  }
  // One place for the points of each seam.
  const places = new Map(), of = new Int32Array(at.length / 3).fill(-1), free = [], now = [];
  const add = i => {
    if (of[i] >= 0) return;
    const [x, y, z] = [at[3 * i], at[3 * i + 1], at[3 * i + 2]], key = round(1e6 * x) + ',' + round(1e6 * y) + ',' + round(1e6 * z);
    if (!places.has(key)) {
      const [heel, tip] = ends[side(i)];
      places.set(key, free.length);
      free.push((1 - smooth(...LOW, y - floor)) * (1 - smooth(...AHEAD, (z - heel) / (tip - heel))));
      now.push(x, y, z);
    }
    of[i] = places.get(key);
  };
  const near = [], faces = [];
  for (let f = 0; f < index.length; f += 3) {
    const face = [index[f], index[f + 1], index[f + 2]];
    if (face.every(i => at[3 * i + 1] - floor > LOW[1])) continue;
    face.forEach(add);
    faces.push(...face.map(i => of[i]));
    for (let e = 0; e < 3; e++) for (const next of [1, 2]) (near[of[face[e]]] ??= new Set()).add(of[face[(e + next) % 3]]);
  }
  yield;
  const rings = near.map(ring => [...ring]), next = Float64Array.from(now), last = Float64Array.from(now);
  const pass = (by, free) => {
    for (let n = 0; n < free.length; n++) if (free[n]) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (const m of rings[n]) sum += last[3 * m + c];
      const v = last[3 * n + c];
      next[3 * n + c] = v + by * free[n] * (sum / rings[n].length - v);
      if (c === 1) next[3 * n + 1] = max(floor, next[3 * n + 1]);
    }
    last.set(next);
  };
  for (let k = 0; k < ROUNDS; k++) pass(IN, free), pass(OUT, free);
  // The sole meets the sides in a round rim, as round whatever the length of the edges.
  const rim = free.map((share, n) => share * (1 - smooth(.03, .06, now[3 * n + 1] - floor)));
  let long = 0, count = 0;
  rings.forEach((ring, n) => { if (rim[n] > .5) for (const m of ring) long += hypot(last[3 * m] - last[3 * n], last[3 * m + 1] - last[3 * n + 1], last[3 * m + 2] - last[3 * n + 2]), count++; });
  for (let k = round(2 * RIM ** 2 / IN / (long / count) ** 2); k > 0; k--) pass(IN, rim);
  yield;
  for (let i = 0; i < of.length; i++) if (free[of[i]]) for (let c = 0; c < 3; c++) moved[3 * i + c] = last[3 * of[i] + c] - points[3 * i + c];
  if (!normal) return;
  const [tilt] = turnedNormals(mesh, points, [moved], before), out = new Float64Array(last.length), had = [0, 0, 0];
  for (let f = 0; f < faces.length; f += 3) {
    const [a, b, c] = [3 * faces[f], 3 * faces[f + 1], 3 * faces[f + 2]], [px, py, pz, qx, qy, qz] = [b, c].flatMap(p => [last[p] - last[a], last[p + 1] - last[a + 1], last[p + 2] - last[a + 2]]);
    for (const p of [a, b, c]) out[p] += py * qz - pz * qy, out[p + 1] += pz * qx - px * qz, out[p + 2] += px * qy - py * qx;
  }
  // A tight rim over few points would look puckered.
  for (let k = 0; k < 2; k++) {
    const was = out.slice();
    rings.forEach((ring, n) => { for (let c = 0; c < 3; c++) out[3 * n + c] = ring.reduce((sum, m) => sum + was[3 * m + c], was[3 * n + c]) / (ring.length + 1); });
  }
  // Light falls on the skin as it lies now, without what is left of the corners of the base.
  const own = plain(geometry.attributes.normal), shaped = Object.entries(before).filter(([one, share]) => share && normal[names[one]]).map(([one, share]) => [plain(normal[names[one]]), share]);
  for (let i = 0; i < of.length; i++) if (free[of[i]]) {
    const n = 3 * of[i], size = hypot(out[n], out[n + 1], out[n + 2]) || 1;
    for (let c = 0; c < 3; c++) had[c] = shaped.reduce((sum, [by, share]) => sum + share * by[3 * i + c], own[3 * i + c]);
    const long = hypot(...had);
    for (let c = 0; c < 3; c++) tilt[3 * i + c] += free[of[i]] * (long * out[n + c] / size - had[c] - tilt[3 * i + c]);
  }
  normal[k].array.set(tilt);
}
