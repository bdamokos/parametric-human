import { Box3, MathUtils, Triangle, Vector3 } from 'three';
import { hideCovered } from '../garment.mjs';
import { worldPoint } from '../math.mjs';

const { lerp, smoothstep, euclideanModulo } = MathUtils;
const tau = 2 * Math.PI;

// A closed cubic B-spline keeps a continuous reflection along the sides,
// over the point and through the seam at the back of the counter.
function contour(controls, angle) {
  const n = controls.length, u = euclideanModulo(angle / tau, 1) * n;
  const i = Math.floor(u), t = u - i, s = 1 - t;
  const a = controls[(i + n - 1) % n], b = controls[i % n];
  const c = controls[(i + 1) % n], d = controls[(i + 2) % n];
  return b.map((v, k) => (a[k] * s ** 3 + v * (4 - 6 * t ** 2 + 3 * t ** 3)
    + c[k] * (4 - 6 * s ** 2 + 3 * s ** 3) + d[k] * t ** 3) / 6);
}

// The ankle stays in place. Pitch the instep gently down to the ball,
// then keep the toe joints level. All distances are measured on the
// fitted, unposed foot, with t running from the heel to the longest toe.
export function pumpLast(figure, points, index, side) {
  const ankle = worldPoint(figure.bones['foot_' + side]), sign = Math.sign(ankle.x);
  const foot = [], bounds = new Box3(), p = new Vector3();
  for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i);
    if (p.y >= ankle.y || p.x * sign <= 0) continue;
    bounds.expandByPoint(p);
    foot.push(p.clone());
  }
  const { min, max } = bounds, length = max.z - min.z;
  const station = z => (z - min.z) / length;
  const forefoot = new Box3(), heel = new Box3();
  let crown = 0;
  for (const q of foot) {
    const t = station(q.z);
    if (t <= .14) heel.expandByPoint(q);
    if (t > .48 && t < .85) forefoot.expandByPoint(q);
    // Measure the sloping dorsum at the throat, bridging sparse rings
    // of vertices on either side of the cut.
    const dz = length * (t - .72);
    crown = Math.max(crown, q.y - min.y + .46 * dz - 24 * dz * dz);
  }
  const ball = forefoot.isEmpty() ? bounds : forefoot;
  const centre = ball.getCenter(new Vector3()).x, rear = heel.getCenter(new Vector3()).x;
  const half = .5 * (ball.max.x - ball.min.x);
  const axis = t => lerp(rear, centre, smoothstep(t, .03, .55));
  const drop = .028, ground = min.y - drop - .005;
  const pitch = t => drop * smoothstep(t, .185, .67);
  const spring = t => .007 * smoothstep(t, .79, 1.16);
  const counter = .76 * (ankle.y - min.y);
  const height = crown + .005;

  // Each pair of points runs from a narrow sole to the turned top line.
  // Keep the outside of the ball full, with more hollow under the arch
  // on the inside. Carry the point slightly towards the big toe.
  function halfPattern(s) {
    const outside = s * sign, tip = -sign * half * .27;
    function width(at) {
      let r = 0;
      for (const q of foot) {
        const dz = (station(q.z) - at) * length;
        r = Math.max(r, s * (q.x - axis(at)) - 11 * dz * dz);
      }
      return r + .004;
    }
    const seat = width(.15), waist = width(.315), flank = width(.45);
    const breadth = half + .004;
    // x, longitudinal station at sole, x, station and height at rim.
    // The last component controls how fast the leather rolls over.
    return [
      [tip, 1.157, -sign * .06 * half, .731, height, 1],
      [tip + .16 * s * half, 1.142, s * .29 * half, .721, height - .0015 - outside * .002, 1],
      [tip + s * half * (.39 + .05 * outside), 1.076,
        s * .63 * half, .696, height - .003 - outside * .0032, .95],
      [s * half * (.67 - .105 * outside), .976, s * .88 * half, .652, height - .005 - outside * .003, .74],
      [s * half * (.9 - .05 * outside), .855, s * .98 * half, .596, .035 - outside * .003, .36],
      [s * (breadth - .005), .732, s * (width(.535) - .001), .525, .029, .10],
      [s * (breadth - .006), .627, s * flank, .448, .027, 0],
      [s * (flank - .003), .51, s * width(.38), .374, .029, 0],
      [s * (waist - .006 + .002 * outside), .37, s * waist, .291, .034, 0],
      [s * (seat - .005), .232, s * width(.21), .205, .041, 0],
      [s * (seat - .004), .135, s * (seat - .002), .126, .048, 0],
      [s * .85 * seat, .055, s * .82 * seat, .056, counter - .003, 0],
      [s * .51 * seat, -.002, s * .47 * seat, .008, counter - .0005, 0],
      [0, -.021, 0, -.009, counter, 0],
    ];
  }
  const controls = [...halfPattern(1), ...halfPattern(-1).slice(1, -1).reverse()];
  const rows = 16;
  // Fit the turned edge to the *surface*, not just its extremal width.
  // A heel can be substantially narrower at the Achilles tendon than
  // at the floor. Keep the adjustment smooth between measuring points.
  const triangles = [];
  function corner(i) {
    const q = new Vector3().fromArray(points, 3 * index[i]);
    q.y -= bend(q.y, q.z);
    return q;
  }
  for (let i = 0; i < index.length; i += 3) {
    const j = 3 * index[i];
    if (points[j] * sign > 0 && points[j + 1] < ankle.y + .04 && station(points[j + 2]) < .88) {
      triangles.push(new Triangle(corner(i), corner(i + 1), corner(i + 2)));
    }
  }
  const shaped = controls.map((control, i) => {
    const [,, x, t, h] = contour(controls, tau * i / controls.length);
    const edge = new Vector3(axis(t) + x, min.y + h - pitch(t), min.z + length * t);
    const closest = new Vector3(), q = new Vector3();
    let distance = Infinity;
    for (const triangle of triangles) {
      triangle.closestPointToPoint(edge, q);
      const gap = q.distanceTo(edge);
      if (gap < distance) {
        distance = gap;
        closest.copy(q);
      }
    }
    const shift = closest.sub(edge).setLength(MathUtils.clamp(distance - .0045, 0, .011));
    return [...control, shift.x, shift.y, shift.z];
  });
  function ring(angle, row) {
    const [x0, t0, x1, t1, h, toe, dx, dy, dz] = contour(shaped, angle);
    const u = row / rows, v = 1 - u;
    const ease = lerp(u * u * (3 - 2 * u), u * u * (1.55 - .55 * u), toe);
    const t = lerp(t0, t1, ease);
    // Convex wall above the pinched waist, easing into a low toe box.
    const swell = Math.sin(Math.PI * u) * (1.24 - .64 * u);
    const x = axis(t) + lerp(x0, x1, ease) + Math.sin(angle) * swell * lerp(.007, .004, toe);
    const z = min.z + length * t - smoothstep(-Math.cos(angle), .64, 1) * .004 * swell;
    const rise = lerp(u, u + .19 * u * v, toe);
    const y = min.y - pitch(t) + lerp(spring(t0), h, rise);
    return new Vector3(x + dx * u * u, y + dy * u * u, z + dz * u * u);
  }
  function depth(x, y, z) {
    if (y >= ankle.y) return 0;
    const t = station(z);
    const back = .027 + (counter - .027) * (1 - smoothstep(t, .025, .36));
    // The opening recedes on either side of the toes. Preserve a little
    // skin past its edge, including on the coarser of the two bodies.
    const front = length * (t - .73 + .096 * ((x - centre) / half) ** 2);
    return Math.max(back - (y - min.y), front) - .007;
  }
  function bend(y, z) {
    return pitch(station(z)) * (1 - smoothstep(y - ankle.y, 0, .051));
  }
  return { sign, rows, ring, station, ground, drop, depth, bend };
}

// hideCovered owns a new position buffer when tuck is supplied. Pitch
// only that copy, keeping the base asset and fullPosition untouched for
// other fittings. Transform the skin normal by the same local slope.
export function fitFoot(mesh, points, lasts) {
  const last = i => lasts[points[3 * i] > 0 ? 0 : 1];
  const depth = i => last(i).depth(points[3 * i], points[3 * i + 1], points[3 * i + 2]);
  const undo = hideCovered(mesh, i => depth(i) > 0, { tuck: i => Math.min(.006, depth(i) * .5) });
  const { position, normal } = mesh.geometry.attributes;
  const normals = normal.clone(), n = new Vector3(), e = .0001;
  for (let i = 0; i < position.count; i++) {
    const y = points[3 * i + 1], z = points[3 * i + 2], { bend } = last(i);
    const dy = bend(y, z);
    if (!dy) continue;
    position.setY(i, position.getY(i) - dy);
    n.fromBufferAttribute(normal, i);
    n.y /= 1 - (bend(y + e, z) - bend(y - e, z)) / (2 * e);
    n.z += n.y * (bend(y, z + e) - bend(y, z - e)) / (2 * e);
    normals.setXYZ(i, ...n.normalize().toArray());
  }
  mesh.geometry.setAttribute('normal', normals);
  return undo;
}
