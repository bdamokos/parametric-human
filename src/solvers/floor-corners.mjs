// Where a seat has an edge the faces of a skirt are longer than that is round: each of
// their corners keeps off the seat, and its edge still shows through the middle of them.
// The corners of such a face go out until all of it is clear.
const { ceil, max, min, sqrt } = Math;
// How near the seat a face has to come, how far apart its points are looked at, and how
// short it is where cloth takes any edge.
const NEAR = .035, STEP = .008, SHORT = .012;
// How deep in the seat a face still comes out at an edge. One that is deeper goes right
// through, over the seat and under it, where nobody sees it. How far it goes at most.
const DEEP = [.010, .018], MOST = .012;
const SWEEPS = 5;

// The faces of a `mesh` of which the net moves all corners: `ids` are the vertices on the
// net, `own` is how far each belongs to it, and `full` the places as they are cut. What
// is sewn at a place goes one way.
export function cornersOf({ mesh, ids, own, full }) {
  const { array } = mesh.geometry.index, at = new Map(), places = new Map(), first = new Uint32Array(ids.length), faces = [], looks = [];
  ids.forEach((id, n) => {
    const key = [0, 1, 2].map(e => Math.round(full[3 * id + e] * 1e5)).join();
    if (!places.has(key)) places.set(key, n);
    first[n] = places.get(key);
    at.set(id, n);
  });
  for (let k = 0; k < array.length; k += 3) {
    const face = [array[k], array[k + 1], array[k + 2]], [a, b, c] = face.map(id => at.get(id));
    if (!(own[a] === 1 && own[b] === 1 && own[c] === 1)) continue;
    const long = max(...face.map((id, i) => sqrt([0, 1, 2].reduce((sum, e) => sum + (full[3 * id + e] - full[3 * face[(i + 1) % 3] + e]) ** 2, 0))));
    if (long < SHORT) continue;
    faces.push(3 * first[a], 3 * first[b], 3 * first[c]);
    looks.push(min(12, ceil(long / STEP)));
  }
  const close = new Uint8Array(ids.length), by = [0, 0, 0], now = new Float64Array(3 * ids.length);
  // Moves `world`, the places of the vertices, `room` off the seat. `moved` is told of
  // each one that went, and how far.
  return (world, seat, room, moved) => {
    let any = false, went = false;
    for (let n = 0; n < first.length; n++) if (close[n] = +(first[n] === n && !!seat.against(world[3 * n], world[3 * n + 1], world[3 * n + 2], NEAR))) any = true;
    if (!any) return;
    now.set(world);
    let list = [];
    for (let k = 0; k < looks.length; k++) if (close[faces[3 * k] / 3] || close[faces[3 * k + 1] / 3] || close[faces[3 * k + 2] / 3]) list.push(k);
    for (let sweep = 0; sweep < SWEEPS && list.length; sweep++) list = list.filter(k => {
      const a = faces[3 * k], b = faces[3 * k + 1], c = faces[3 * k + 2], steps = looks[k];
      // All points that are in the seat count by how deep they are, so that the way out
      // turns as slowly as the cloth does.
      let most = 0, all = 0, depth = 0, u = 0, v = 0, x = 0, y = 0, z = 0;
      for (let i = 0; i <= steps; i++) for (let j = 0; i + j <= steps; j++) {
        const p = i / steps, q = j / steps, r = 1 - p - q, hit = seat.against(r * now[a] + p * now[b] + q * now[c], r * now[a + 1] + p * now[b + 1] + q * now[c + 1], r * now[a + 2] + p * now[b + 2] + q * now[c + 2], room, true);
        if (!hit) continue;
        const d = hit.depth, w = d * d;
        if (d > most) most = d;
        all += w; depth += w * d; u += w * p; v += w * q; x += w * hit.x; y += w * hit.y; z += w * hit.z;
      }
      if (!(most > 1e-4)) return false;
      u /= all; v /= all;
      const t = min(1, max(0, (most - room - DEEP[0]) / (DEEP[1] - DEEP[0]))), w = 1 - u - v, push = depth / all / all * (1 - t * t * (3 - 2 * t)) / (w * w + u * u + v * v);
      if (!push) return false;
      for (const [o, share] of [[a, w], [b, u], [c, v]]) {
        by[0] = now[o] + push * share * x - world[o]; by[1] = now[o + 1] + push * share * y - world[o + 1]; by[2] = now[o + 2] + push * share * z - world[o + 2];
        const back = min(1, MOST / (sqrt(by[0] * by[0] + by[1] * by[1] + by[2] * by[2]) + 1e-12));
        for (let e = 0; e < 3; e++) now[o + e] = world[o + e] + back * by[e];
      }
      return went = true;
    });
    if (!went) return;
    for (let n = 0; n < first.length; n++) {
      const o = 3 * first[n], x = now[o] - world[o], y = now[o + 1] - world[o + 1], z = now[o + 2] - world[o + 2];
      if (x || y || z) moved(n, x, y, z);
    }
  };
}
