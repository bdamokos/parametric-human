// One rigid transform and one set of faces for both measurement and playback.
// Quaternion order is xyzw. Positive angles follow the right hand rule.
import {
  DEG,
  add,
  clamp,
  cross,
  distance,
  finite,
  mix,
  mul,
  norm,
  positive,
  rotate,
  sub,
  triple,
  unit,
} from './vectors.mjs';

function quaternion(q = [0, 0, 0, 1]) {
  if (!Array.isArray(q) || q.length !== 4 || ![...q].every(Number.isFinite) || !(Math.hypot(...q) > 1e-10))
    throw TypeError('Expected a nonzero xyzw quaternion');
  const length = Math.hypot(...q);
  return q.map((v) => v / length);
}

export function directionAt({ rotation: q }, v) {
  const twice = mul(cross(q, v), 2);
  return add(v, add(mul(twice, q[3]), cross(q, twice)));
}
export const pointAt = (pose, p) => add(pose.position, directionAt(pose, p));

function segment(a, b) {
  const p = triple(a.position ?? a, 'position'),
    end = triple(b.position ?? b, 'position');
  const q = quaternion(a.rotation),
    r = quaternion(b.rotation);

  // r * inverse(q) gives the axis in world coordinates. atan2 keeps
  // near-identical rotations from creating a phantom rotational load.
  const cos = q.reduce((s, v, i) => s + v * r[i], 0);
  const sign = cos < 0 ? -1 : 1;
  const vector = add(sub(mul(r, q[3]), mul(q, r[3])), cross(q, r));
  const theta = Math.atan2(norm(vector), Math.abs(cos));
  const angle = theta < 1e-10 ? 0 : 2 * theta;
  const travel = distance(p, end);
  if (!angle && !travel) throw RangeError('A path segment must move');
  const weight = (t) => (theta < 1e-7 ? t : Math.sin(theta * t) / Math.sin(theta));
  return {
    angle,
    travel,
    axis: angle ? mul(unit(vector), sign) : null,
    translation: sub(end, p),
    at: (t) => ({
      position: mix(p, end, t),
      angleDeg: null,
      rotation: quaternion(q.map((v, i) => weight(1 - t) * v + sign * weight(t) * r[i])),
    }),
  };
}

export function motionPath(motion) {
  const { type } = motion;
  let edges,
    detents = [];
  if (type === 'hinge' || type === 'rotor') {
    const position = triple(motion.pivot, 'pivot'),
      axis = unit(triple(motion.axis, 'axis'));
    const start = finite(motion.startAngleDeg ?? 0, 'start angle');
    const sweep = finite(motion.endAngleDeg, 'end angle') - start;
    const degrees = positive(Math.abs(sweep), 'angular travel');
    if (type === 'rotor' && motion.stepDeg != null) {
      // An integral number of steps can round just above the integer.
      // An end stop never requires another breakaway.
      const steps = degrees / positive(motion.stepDeg, 'rotor step');
      const count = Math.ceil(steps * (1 - 1e-10));
      if (count > 10000) throw RangeError('Too many detents');
      detents = Array.from({ length: count - 1 }, (_, i) => ((i + 1) * motion.stepDeg) / degrees);
    }
    edges = [
      {
        angle: degrees * DEG,
        travel: 0,
        axis: mul(axis, Math.sign(sweep)),
        translation: [0, 0, 0],
        at(t) {
          const angleDeg = start + t * sweep,
            h = (angleDeg * DEG) / 2;
          return { position: position.slice(), angleDeg, rotation: [...mul(axis, Math.sin(h)), Math.cos(h)] };
        },
      },
    ];
  } else {
    const keys = type === 'linear' ? [motion.start, motion.end] : motion.waypoints;
    if (!['linear', 'waypoints'].includes(type) || !Array.isArray(keys) || keys.length < 2)
      throw RangeError('Expected hinge, rotor, linear or waypoints with at least two transforms');
    edges = keys.slice(1).map((b, i) => segment(keys[i], b));
  }
  function at(t) {
    const u = clamp(finite(t, 'fraction'), 0, 1) * edges.length;
    const i = Math.min(edges.length - 1, Math.floor(u));
    return edges[i].at(u - i);
  }
  return { edges, detents, at };
}

// Triangle list for a closed extrusion. Cylinder faces are tangent to the rail.
export function partVertices(part) {
  const { type = 'box', center = [0, 0, 0], yaw = 0 } = part;
  if (type !== 'box' && part.half != null) throw RangeError('Only boxes take half extents');
  triple(center, 'centre');
  finite(yaw, 'yaw');
  let ring, h;
  if (type === 'box') {
    const [x, y, z] = triple(part.half, 'half extents').map((v) => positive(v, 'half extent'));
    h = y;
    ring = [
      [-x, -z],
      [x, -z],
      [x, z],
      [-x, z],
    ];
  } else {
    if (!['cylinder', 'prism'].includes(type)) throw RangeError('Unknown moving shape');
    const n = part.sides ?? (type === 'prism' ? 3 : 32);
    if (!Number.isInteger(n) || n < 3 || n > 128) throw RangeError('Expected 3–128 sides');
    h = positive(part.height, 'height') / 2;
    const r = positive(part.radius, 'radius') / (type === 'cylinder' ? Math.cos(Math.PI / n) : 1);
    ring = Array.from({ length: n }, (_, i) => {
      const a = ((2 * i + (type === 'cylinder' ? 1 : 0)) * Math.PI) / n;
      return [r * Math.sin(a), -r * Math.cos(a)];
    });
  }
  // A horizontal extrusion uses a proper quarter-turn about Z.
  if (part.horizontal && type === 'box') throw RangeError('horizontal is for extrusions');
  const layer = (y) => ring.map(([x, z]) => add(center, rotate(part.horizontal ? [y, -x, z] : [x, y, z], yaw)));
  const lo = layer(-h),
    hi = layer(h),
    vertices = [];
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    vertices.push(lo[i], hi[i], hi[j], lo[i], hi[j], lo[j]);
    if (i && j) vertices.push(lo[0], lo[i], lo[j], hi[0], hi[j], hi[i]);
  }
  return vertices;
}

export function movingGeometry(parts, transform) {
  return parts.map((part) => ({
    id: part.id,
    solid: true,
    triangles: partVertices(part).flatMap((p) => pointAt(transform, p)),
  }));
}
