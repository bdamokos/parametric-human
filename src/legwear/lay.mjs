// Knit that slides over a bent leg. The leg is round, and the bent calf more so, so a stitch that is moved along the
// skin leaves it, and the flat faces between moved stitches cut across it elsewhere.
const { abs, hypot, max, min, sqrt } = Math;
// How far a stitch slides at most, and so how far beyond a face it can lie that it comes to.
const NEAR = .014;
// How far apart the places on a long edge are that have to stay covered.
const PACE = .007;
// How many faces a walk over the knit crosses at most.
const STEPS = 12;

/** Lays the stitches of a patch of knit. `points` are { at, to, out }: where each lay, where it goes and which way is
 * out there. `faces` are the triangles between them, by their numbers, and `rest` the place of each in the pattern. */
export function layer(points, faces, rest) {
  const count = faces.length / 3, planes = new Float64Array(16 * count), shifted = new Uint8Array(count), lift = new Float64Array(points.length);
  const centre = k => [0, 1, 2].map(c => (rest[3 * faces[k] + c] + rest[3 * faces[k + 1] + c] + rest[3 * faces[k + 2] + c]) / 3);
  const gap = (i, c) => hypot(rest[3 * i] - c[0], rest[3 * i + 1] - c[1], rest[3 * i + 2] - c[2]);
  // The face across each edge, for a walk over the knit.
  const around = points.map(() => []), edges = new Map(), beside = new Int32Array(3 * count).fill(-1);
  for (let f = 0; f < count; f++) {
    const c = centre(3 * f), reach = NEAR + max(gap(faces[3 * f], c), gap(faces[3 * f + 1], c), gap(faces[3 * f + 2], c));
    for (let i = 0; i < points.length; i++) {
      const far = gap(i, c);
      if (far < reach) around[i].push([far, f]);
    }
    for (let k = 0; k < 3; k++) {
      const p = faces[3 * f + k], q = faces[3 * f + (k + 1) % 3], key = min(p, q) + '/' + max(p, q), other = edges.get(key)?.at;
      if (other !== undefined) {
        beside[3 * f + k] = Math.floor(other / 3);
        beside[other] = f;
      } else edges.set(key, { ends: [p, q, Math.ceil(hypot(...[0, 1, 2].map(c => rest[3 * p + c] - rest[3 * q + c])) / PACE)], at: 3 * f + k });
    }
  }
  // The nearest first: that is where a walk starts.
  const near = around.map(list => Uint32Array.from(list.sort((a, b) => a[0] - b[0]), ([, f]) => f)), pairs = Array.from(edges.values(), edge => edge.ends), met = new Float64Array(4);

  // Each face where the knit lay (`at`) or where it goes (`to`): its unit normal and how far along that it is, then the
  // share of its first and of its third corner at a place, both as a slope and a start, then its middle and its size.
  function read(where) {
    for (let f = 0, o = 0; f < count; f++, o += 16) {
      const p = points[faces[3 * f]][where], q = points[faces[3 * f + 1]][where], r = points[faces[3 * f + 2]][where];
      const ax = q.x - p.x, ay = q.y - p.y, az = q.z - p.z, bx = r.x - p.x, by = r.y - p.y, bz = r.z - p.z, cx = r.x - q.x, cy = r.y - q.y, cz = r.z - q.z;
      let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
      const size = sqrt(x * x + y * y + z * z) || 1, mx = (p.x + q.x + r.x) / 3, my = (p.y + q.y + r.y) / 3, mz = (p.z + q.z + r.z) / 3;
      x /= size; y /= size; z /= size;
      planes[o] = x; planes[o + 1] = y; planes[o + 2] = z; planes[o + 3] = x * mx + y * my + z * mz;
      const u = (y * cz - z * cy) / size, v = (z * cx - x * cz) / size, w = (x * cy - y * cx) / size;
      planes[o + 4] = u; planes[o + 5] = v; planes[o + 6] = w; planes[o + 7] = -(u * q.x + v * q.y + w * q.z);
      const i = (y * az - z * ay) / size, j = (z * ax - x * az) / size, k = (x * ay - y * ax) / size;
      planes[o + 8] = i; planes[o + 9] = j; planes[o + 10] = k; planes[o + 11] = -(i * p.x + j * p.y + k * p.z);
      planes[o + 12] = mx; planes[o + 13] = my; planes[o + 14] = mz;
      planes[o + 15] = sqrt(max((p.x - mx) ** 2 + (p.y - my) ** 2 + (p.z - mz) ** 2, (q.x - mx) ** 2 + (q.y - my) ** 2 + (q.z - mz) ** 2, (r.x - mx) ** 2 + (r.y - my) ** 2 + (r.z - mz) ** 2));
    }
  }
  // How far it is from a place along a way to the plane of a face, or NaN if the face looks elsewhere. `met` gets the
  // face and the shares of its corners there: all are positive on the face itself.
  function meet(f, x, y, z, u, v, w) {
    const o = 16 * f, a = planes[o], b = planes[o + 1], c = planes[o + 2], facing = a * u + b * v + c * w;
    if (facing <= .3) return NaN;
    const far = (planes[o + 3] - a * x - b * y - c * z) / facing, X = x + far * u, Y = y + far * v, Z = z + far * w;
    met[0] = f;
    met[1] = planes[o + 4] * X + planes[o + 5] * Y + planes[o + 6] * Z + planes[o + 7];
    met[3] = planes[o + 8] * X + planes[o + 9] * Y + planes[o + 10] * Z + planes[o + 11];
    met[2] = 1 - met[1] - met[3];
    return far;
  }
  const inside = () => met[1] >= -1e-3 && met[2] >= -1e-3 && met[3] >= -1e-3;
  // How far it is from a place along a way to the nearest face, or NaN if there is none within `most`. Goes from face to
  // face towards the place until the knit ends, and looks at all of them only where it folds on the way.
  function along(x, y, z, u, v, w, list, most, moved) {
    let f = list.length ? list[0] : -1, far = 0;
    for (let n = 0; n < STEPS; n++) {
      if (f < 0) return NaN;
      far = meet(f, x, y, z, u, v, w);
      if (far !== far) break;
      if (inside()) return abs(far) < most && (!moved || shifted[f]) ? far : NaN;
      f = beside[3 * f + (met[3] <= met[1] && met[3] <= met[2] ? 0 : met[1] <= met[2] ? 1 : 2)];
    }
    let best = most, found = NaN, face = 0, first = 0, second = 0, third = 0;
    for (let n = 0; n < list.length; n++) {
      f = list[n];
      if (moved && !shifted[f]) continue;
      const o = 16 * f, dx = planes[o + 12] - x, dy = planes[o + 13] - y, dz = planes[o + 14] - z, reach = planes[o + 15] + best;
      if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
      far = meet(f, x, y, z, u, v, w);
      if (!(abs(far) < best) || !inside()) continue;
      best = abs(far);
      found = far;
      face = f; first = met[1]; second = met[2]; third = met[3];
    }
    met[0] = face; met[1] = first; met[2] = second; met[3] = third;
    return found;
  }
  // Lift the face that goes under a place until it is over it.
  function raise(x, y, z, u, v, w, list, most, room) {
    const under = room - along(x, y, z, u, v, w, list, most, true);
    if (!(under > 0)) return;
    const all = met[1] ** 2 + met[2] ** 2 + met[3] ** 2;
    for (let k = 0; k < 3; k++) {
      const i = faces[3 * met[0] + k];
      lift[i] = max(lift[i], under * met[k + 1] / all);
    }
  }
  return {
    /** Back on to the knit as it lay, for every stitch that goes somewhere, or a share of the way. */
    settle(scale, share) {
      read('at');
      points.forEach(({ at, to, out }, i) => {
        if (to.distanceToSquared(at) < 1e-12) return;
        const far = along(to.x, to.y, to.z, out.x, out.y, out.z, near[i], .012 * scale, false);
        if (far) to.addScaledVector(out, share * far);
      });
    },
    /** No place of the knit as it lay, which was clear of the skin, may stand out of it now. Also by a share. */
    cover(scale, room, share) {
      read('to');
      lift.fill(0);
      const moved = i => points[i].to.distanceToSquared(points[i].at) > 1e-10 * scale * scale;
      for (let f = 0; f < count; f++) shifted[f] = moved(faces[3 * f]) || moved(faces[3 * f + 1]) || moved(faces[3 * f + 2]) ? 1 : 0;
      points.forEach(({ at, out }, i) => raise(at.x, at.y, at.z, out.x, out.y, out.z, near[i], .004 * scale, room * scale));
      for (const [i, j, parts] of pairs) for (let k = 1; k < parts; k++) {
        const t = k / parts, r = 1 - t, { at: p, out: m } = points[i], { at: q, out: n } = points[j];
        const u = r * m.x + t * n.x, v = r * m.y + t * n.y, w = r * m.z + t * n.z, long = sqrt(u * u + v * v + w * w) || 1;
        raise(r * p.x + t * q.x, r * p.y + t * q.y, r * p.z + t * q.z, u / long, v / long, w / long, near[t < .5 ? i : j], .004 * scale, room * scale);
      }
      points.forEach(({ to, out }, i) => { if (lift[i]) to.addScaledVector(out, share * lift[i]); });
    },
  };
}
