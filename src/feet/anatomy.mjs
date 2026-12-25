// Where the parts of a foot are, read from its skin in the bind pose. The rig has
// one joint for all the toes, so the toes are found by the gaps between them: skin
// in front of the webs falls into five pieces. All lengths are in millimetres with
// x from the inner to the outer side, y up from the floor and z towards the toes.

const { abs, max, min, round, hypot } = Math;
export const TOES = ['big', 'second', 'third', 'fourth', 'little'];
export const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const JOINT = 24, HIGH = 330;

/** The skin of one lower leg: its places without doubles along texture seams, its triangles and the place of each vertex. */
export function legSkin(points, index, sign, floor) {
  const places = [], known = new Map(), of = new Int32Array(points.length / 3).fill(-1), faces = [];
  for (let i = 0; i < of.length; i++) {
    const x = 1e3 * sign * points[3 * i], y = 1e3 * (points[3 * i + 1] - floor), z = 1e3 * points[3 * i + 2];
    if (x <= 0 || y > HIGH) continue;
    const key = round(1e3 * x) + ',' + round(1e3 * y) + ',' + round(1e3 * z);
    if (!known.has(key)) known.set(key, places.push([x, y, z]) - 1);
    of[i] = known.get(key);
  }
  for (let k = 0; k < index.count; k += 3) {
    const t = [0, 1, 2].map(j => of[index.getX(k + j)]);
    if (t.every(i => i >= 0)) faces.push(t);
  }
  return { places, faces, of };
}

// Lower a level plane from the toes to the heel and watch pieces meet. Returns the
// tips of the five toes and the four webs, from the inner side to the outer.
function findToes({ places, faces }) {
  const near = places.map(() => []), root = new Int32Array(places.length).fill(-1), tip = [], met = [];
  for (const [a, b, c] of faces) near[a].push(b, c), near[b].push(a, c), near[c].push(a, b);
  const find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  const low = places.map((p, i) => [p, i]).filter(([p]) => p[1] < 60).sort((a, b) => b[0][2] - a[0][2]);
  for (const [p, i] of low) {
    root[i] = i;
    tip[i] = p;
    for (const j of near[i]) if (root[j] >= 0) {
      const a = find(i), b = find(j);
      if (a === b) continue;
      const [on, off] = tip[a][2] >= tip[b][2] ? [a, b] : [b, a];
      if (tip[off][2] - p[2] > 9) met.push({ web: p, tips: [tip[on], tip[off]] });
      root[off] = on;
    }
    if (met.length === 4) break;
  }
  if (met.length !== 4) throw new Error('Cannot find five toes on this foot');
  const tips = [...new Set(met.flatMap(({ tips }) => tips))].sort((a, b) => a[0] - b[0]);
  // A web belongs between the neighbours on whose border it lies.
  const webs = met.map(({ web }) => web).sort((a, b) => a[0] - b[0]);
  return { tips, webs };
}

/** For each gap between toes, the skin on its inner side (0) and outer side (1), or -1 behind the web. */
export function toeSides({ places, faces }, { toes, webs }) {
  return webs.map((web, gap) => {
    const root = places.map((p, i) => p[2] > web[2] + .4 && p[1] < 60 ? i : -1), find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
    for (const [a, b, c] of faces) for (const [i, j] of [[a, b], [b, c]]) if (root[i] >= 0 && root[j] >= 0) root[find(i)] = find(j);
    const side = new Map();
    toes.forEach(({ tip }, k) => {
      let best = -1, least = Infinity;
      places.forEach((p, i) => {
        const d = root[i] >= 0 ? hypot(p[0] - tip[0], p[1] - tip[1], p[2] - tip[2]) : Infinity;
        if (d < least) [least, best] = [d, i];
      });
      if (least < 6) side.set(find(best), k <= gap ? 0 : 1);
    });
    return root.map((r, i) => r < 0 ? -1 : side.get(find(i)) ?? -1);
  });
}

/** Height of the sole over the point x, z of the floor, or null beside it. */
export function soleAt({ places, faces }, x, z) {
  let low = null;
  for (const t of faces) {
    const [a, b, c] = [places[t[0]], places[t[1]], places[t[2]]];
    if (min(a[2], b[2], c[2]) > z || max(a[2], b[2], c[2]) < z || min(a[0], b[0], c[0]) > x || max(a[0], b[0], c[0]) < x) continue;
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (abs(d) < 1e-9) continue;
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
    if (min(u, v, 1 - u - v) < 0) continue;
    const y = u * a[1] + v * b[1] + (1 - u - v) * c[1];
    if (low === null || y < low) low = y;
  }
  return low;
}

/** The landmarks of one foot. */
export function readFoot(skin) {
  const { places } = skin, { tips, webs } = findToes(skin), foot = { webs, toes: tips.map(tip => ({ tip })) };
  const sides = toeSides(skin, foot), low = places.filter(p => p[1] < 45), heel = min(...low.map(p => p[2])), end = max(...tips.map(p => p[2])), length = end - heel;
  foot.toes.forEach((toe, k) => {
    // The free part of the toe, in slices from its web to the tip.
    const free = max(webs[k - 1]?.[2] ?? 0, webs[k]?.[2] ?? 0), back = min(webs[k - 1]?.[2] ?? Infinity, webs[k]?.[2] ?? Infinity);
    const own = places.filter((p, i) => p[2] > free && (k === 0 || sides[k - 1][i] === 1) && (k === 4 || sides[k][i] === 0));
    toe.pieces = [];
    for (let z = free + 3; z < toe.tip[2] - 1; z += 3) {
      const ring = own.filter(p => abs(p[2] - z) < 4);
      if (ring.length < 5) continue;
      const [x0, x1, y0, y1] = [min(...ring.map(p => p[0])), max(...ring.map(p => p[0])), min(...ring.map(p => p[1])), max(...ring.map(p => p[1]))];
      toe.pieces.push({ z, x: (x0 + x1) / 2, y: (y0 + y1) / 2, wide: (x1 - x0) / 2, high: (y1 - y0) / 2 });
    }
    // Its axis is a level line through the middle of the slices, down to the joint behind the web.
    const n = toe.pieces.length, mz = toe.pieces.reduce((s, p) => s + p.z, 0) / n, mx = toe.pieces.reduce((s, p) => s + p.x, 0) / n;
    const slope = max(-.25, min(.25, toe.pieces.reduce((s, p) => s + (p.z - mz) * (p.x - mx), 0) / toe.pieces.reduce((s, p) => s + (p.z - mz) ** 2, 0)));
    const size = hypot(1, slope), z = back - JOINT;
    Object.assign(toe, { own, web: back, joint: [mx + slope * (z - mz), toe.pieces[0].y, z], along: [slope / size, 1 / size] });
    toe.reach = max(...own.map(p => (p[0] - toe.joint[0]) * toe.along[0] + (p[2] - z) * toe.along[1]));
  });
  // Where the inner and the outer edge of the foot are at a distance from the heel.
  const edge = (outer, t) => {
    const z = heel + t * length, near = places.filter(p => p[1] < 32 && abs(p[2] - z) < .05 * length).map(p => p[0]);
    return outer ? max(...near) : min(...near);
  };
  const top = t => max(...places.filter(p => p[1] < 130 && abs(p[2] - heel - t * length) < 5).map(p => p[1]));
  return Object.assign(foot, { heel, end, length, edge, top });
}
