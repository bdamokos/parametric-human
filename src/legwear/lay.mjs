// Knit that slides over a bent leg. The leg is round, and the bent calf more so, so a stitch that is moved along the
// skin leaves it, and the flat faces between moved stitches cut across it elsewhere.
const { abs, hypot, max, min, sqrt } = Math;
// How far a stitch slides at most, and so how far beyond a face it can lie that it comes to.
const NEAR = .014;
// How far apart the places on a long edge are that have to stay covered.
const PACE = .007;

/** Lays the stitches of a patch of knit. `points` are { at, to, out }: where each lay, where it goes and which way is
 * out there. `faces` are the triangles between them, by their numbers, and `rest` the place of each in the pattern. */
export function layer(points, faces, rest) {
  const count = faces.length / 3, planes = new Float64Array(17 * count), shifted = new Uint8Array(count), lift = new Float64Array(points.length);
  const centre = k => [0, 1, 2].map(c => (rest[3 * faces[k] + c] + rest[3 * faces[k + 1] + c] + rest[3 * faces[k + 2] + c]) / 3);
  const gap = (i, c) => hypot(rest[3 * i] - c[0], rest[3 * i + 1] - c[1], rest[3 * i + 2] - c[2]);
  const around = points.map(() => []), edges = new Map();
  for (let f = 0; f < count; f++) {
    const c = centre(3 * f), reach = NEAR + max(gap(faces[3 * f], c), gap(faces[3 * f + 1], c), gap(faces[3 * f + 2], c));
    for (let i = 0; i < points.length; i++) {
      const far = gap(i, c);
      if (far < reach) around[i].push([far, f]);
    }
    for (let k = 0; k < 3; k++) {
      const p = faces[3 * f + k], q = faces[3 * f + (k + 1) % 3];
      edges.set(min(p, q) + '/' + max(p, q), [p, q, Math.ceil(hypot(...[0, 1, 2].map(c => rest[3 * p + c] - rest[3 * q + c])) / PACE)]);
    }
  }
  // The nearest first, so that most of the others need no closer look.
  const near = around.map(list => Uint32Array.from(list.sort((a, b) => a[0] - b[0]), ([, f]) => f)), pairs = [...edges.values()], met = new Float64Array(4);

  // The corners of each face where the knit lay (`at`) or where it goes (`to`), with its unit normal, middle and size.
  function read(where) {
    for (let f = 0, o = 0; f < count; f++, o += 17) {
      const p = points[faces[3 * f]][where], q = points[faces[3 * f + 1]][where], r = points[faces[3 * f + 2]][where];
      const ax = q.x - p.x, ay = q.y - p.y, az = q.z - p.z, bx = r.x - p.x, by = r.y - p.y, bz = r.z - p.z;
      const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, size = sqrt(x * x + y * y + z * z) || 1;
      const mx = (p.x + q.x + r.x) / 3, my = (p.y + q.y + r.y) / 3, mz = (p.z + q.z + r.z) / 3;
      planes[o] = x / size; planes[o + 1] = y / size; planes[o + 2] = z / size;
      planes[o + 3] = mx; planes[o + 4] = my; planes[o + 5] = mz; planes[o + 6] = size;
      planes[o + 7] = sqrt(max((p.x - mx) ** 2 + (p.y - my) ** 2 + (p.z - mz) ** 2, (q.x - mx) ** 2 + (q.y - my) ** 2 + (q.z - mz) ** 2, (r.x - mx) ** 2 + (r.y - my) ** 2 + (r.z - mz) ** 2));
      planes[o + 8] = p.x; planes[o + 9] = p.y; planes[o + 10] = p.z;
      planes[o + 11] = q.x; planes[o + 12] = q.y; planes[o + 13] = q.z;
      planes[o + 14] = r.x; planes[o + 15] = r.y; planes[o + 16] = r.z;
    }
  }
  // The share of a face on one side of a place in its plane: the edge from the corner at `s` to that at `t`.
  function side(o, s, t, x, y, z) {
    const sx = planes[s], sy = planes[s + 1], sz = planes[s + 2], ex = planes[t] - sx, ey = planes[t + 1] - sy, ez = planes[t + 2] - sz;
    x -= sx; y -= sy; z -= sz;
    return (planes[o] * (ey * z - ez * y) + planes[o + 1] * (ez * x - ex * z) + planes[o + 2] * (ex * y - ey * x)) / planes[o + 6];
  }
  // How far it is from a place along a way to the nearest face, or NaN if there is none within `most`.
  function along(x, y, z, u, v, w, list, most, moved) {
    let best = most, found = NaN;
    for (let n = 0; n < list.length; n++) {
      const f = list[n], o = 17 * f;
      if (moved && !shifted[f]) continue;
      const dx = planes[o + 3] - x, dy = planes[o + 4] - y, dz = planes[o + 5] - z, reach = planes[o + 7] + best;
      if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
      const a = planes[o], b = planes[o + 1], c = planes[o + 2], facing = a * u + b * v + c * w;
      if (facing <= .3) continue;
      const far = (dx * a + dy * b + dz * c) / facing;
      if (abs(far) >= best) continue;
      const X = x + far * u, Y = y + far * v, Z = z + far * w;
      const third = side(o, o + 8, o + 11, X, Y, Z), first = side(o, o + 11, o + 14, X, Y, Z), second = 1 - first - third;
      if (first < -1e-3 || second < -1e-3 || third < -1e-3) continue;
      best = abs(far);
      found = far;
      met[0] = f; met[1] = first; met[2] = second; met[3] = third;
    }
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
    /** Back on to the knit as it lay, for every stitch that goes somewhere. */
    settle(scale) {
      read('at');
      points.forEach(({ at, to, out }, i) => {
        if (to.distanceToSquared(at) < 1e-12) return;
        const far = along(to.x, to.y, to.z, out.x, out.y, out.z, near[i], .012 * scale, false);
        if (far) to.addScaledVector(out, far);
      });
    },
    /** No place of the knit as it lay, which was clear of the skin, may stand out of it now. */
    cover(scale, room) {
      read('to');
      lift.fill(0);
      const moved = i => points[i].to.distanceToSquared(points[i].at) > 1e-10 * scale * scale;
      for (let f = 0; f < count; f++) shifted[f] = moved(faces[3 * f]) || moved(faces[3 * f + 1]) || moved(faces[3 * f + 2]) ? 1 : 0;
      points.forEach(({ at, out }, i) => raise(at.x, at.y, at.z, out.x, out.y, out.z, near[i], .004 * scale, room * scale));
      for (const [i, j, parts] of pairs) for (let k = 1; k < parts; k++) {
        const t = k / parts, r = 1 - t, { at: p, out: m } = points[i], { at: q, out: n } = points[j];
        const u = r * m.x + t * n.x, v = r * m.y + t * n.y, w = r * m.z + t * n.z, long = hypot(u, v, w) || 1;
        raise(r * p.x + t * q.x, r * p.y + t * q.y, r * p.z + t * q.z, u / long, v / long, w / long, near[t < .5 ? i : j], .004 * scale, room * scale);
      }
      points.forEach(({ to, out }, i) => { if (lift[i]) to.addScaledVector(out, lift[i]); });
    },
  };
}
