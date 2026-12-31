// The way a ring takes: out of its hole, round the flesh and into it again. Near a
// hole the wire bends and goes straight into the skin, so that its end is never seen
// and no part of it runs along just under the surface. In millimetres of the frame of
// the piece.
import { BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, Triangle, Vector3 } from 'three';
import { smooth } from '../skin/chart.mjs';

const { atan2, cos, hypot, max, min, PI, sin } = Math;
const STEP = PI / 36, SIDES = 14;
/** How far the middle of a wire stays from the skin beside its hole. */
export const clearOf = gauge => gauge / 2 + .15;

/**
 * Tells of a point in millimetres of `frame` how far it lies outside the skin of
 * `faces` (`d`, below 0 inside), the way out (`out`) and the `face` nearest to it.
 */
export function skinField(faces, frame) {
  const back = frame.clone().invert(), local = faces.map(face => {
    const corners = face.corners.map(corner => corner.clone().applyMatrix4(back).multiplyScalar(1000)), centre = corners[0].clone().add(corners[1]).add(corners[2]).divideScalar(3);
    return { face, corners, centre, normal: face.normal.clone().transformDirection(back), reach: max(...corners.map(corner => corner.distanceTo(centre))) + 1e-3 };
  });
  const triangle = new Triangle(), close = new Vector3(), away = new Vector3();
  return p => {
    let least = Infinity, side = 0, found = null;
    const at = new Vector3();
    for (const one of local) {
      if (one.centre.distanceTo(p) - one.reach > least) continue;
      triangle.set(...one.corners).closestPointToPoint(p, close);
      const d = close.distanceTo(p), s = away.subVectors(p, close).dot(one.normal);
      // At an edge the face that is seen more squarely tells the side.
      if (d > least + 1e-4 || (d > least - 1e-4 && Math.abs(s) <= Math.abs(side))) continue;
      least = min(least, d);
      side = s;
      found = one;
      at.copy(close);
    }
    const sign = side < 0 ? -1 : 1, out = p.clone().sub(at).multiplyScalar(sign);
    return { d: sign * least, at, out: out.lengthSq() > 1e-4 ? out.normalize() : found?.normal.clone() ?? out, face: found?.face };
  };
}

/** A place on a ring, by its angle from the far end. It goes up to the side of `lead`. */
export const onRing = ({ centre, way, lead, radius }, angle) => centre.clone().addScaledVector(way, radius * cos(angle)).addScaledVector(lead, radius * sin(angle));

/** A ring that hangs from one hole at `at`, with its middle on the side of `way`, and leaves the hole along `lead`. */
export function ringFrom(at, way, lead, radius) {
  const w = way.clone().normalize(), l = lead.clone().addScaledVector(w, -lead.dot(w)).normalize();
  return { pivot: at.clone(), centre: at.clone().addScaledVector(w, radius), way: w, lead: l, across: l.clone().cross(w), radius, from: PI, to: -PI };
}

/** A ring through two holes, with its middle on the side of `towards`. */
export function ringThrough(first, second, towards, radius) {
  const chord = first.clone().sub(second), half = min(chord.length() / 2, radius * .97), lead = chord.normalize(), pivot = first.clone().lerp(second, .5);
  const way = towards.clone().addScaledVector(lead, -towards.dot(lead)).normalize(), rise = Math.sqrt(radius * radius - half * half), from = PI - atan2(half, rise);
  return { pivot, centre: pivot.clone().addScaledVector(way, rise), way, lead, across: lead.clone().cross(way), radius, from, to: -from };
}

/** Where the free part of a ring is, away from its holes. */
export function* freePart(ring, thick, step = PI / 14, last = -5 * PI / 12) {
  const near = 1.3 * thick / ring.radius + .1;
  // The side that goes back into the flesh is free only at first.
  for (let angle = ring.from - near; angle > max(ring.to + near, last); angle -= step) yield onRing(ring, angle);
}

// How deep the flesh is below a place on the skin, up to `most`.
function depthAt(field, at, into, most = 2.4) {
  for (let deep = .4; deep <= 2 * most; deep += .2) if (field(at.clone().addScaledVector(into, deep)).d > 0) return max(.35, .55 * deep);
  return most;
}
// The way into the flesh at a place on the skin, within 50 degrees of straight in. Where
// a thin rim curls, straight in would soon come out again. The wire comes along `travel`, and
// a bend of more than 50 degrees would pinch it.
function inwards(field, at, out, travel) {
  const straight = out.clone().negate(), side = new Vector3(Math.abs(out.y) < .8 ? 0 : 1, Math.abs(out.y) < .8 ? 1 : 0, 0).cross(out).normalize(), other = out.clone().cross(side);
  const deep = way => min(1.6, -field(at.clone().addScaledVector(way, 1)).d) + min(1.6, -field(at.clone().addScaledVector(way, 1.8)).d);
  let best = straight, most = deep(straight);
  if (most > 1.8) return best;
  for (const lean of [.35, .85]) for (let k = 0; k < 8; k++) {
    const angle = k * PI / 4, way = straight.clone().multiplyScalar(cos(lean)).addScaledVector(side, sin(lean) * cos(angle)).addScaledVector(other, sin(lean) * sin(angle)), now = deep(way);
    if (way.dot(travel) < .6) continue;
    if (now > most + .1) [best, most] = [way, now];
  }
  return best;
}
// Straight into the skin at `at`, from the surface down.
const dive = (at, into, deep) => [0, .35, .7, 1].map(share => at.clone().addScaledVector(into, share * deep));

/**
 * The line of the wire as { points, holes }, from inside the flesh round to inside the
 * flesh. `normal` is the way out of the skin at the first hole. A ring in `hidden` holes
 * keeps its circle. `holes` are the places where the line goes through the skin, as
 * { at, out, face, dark, sign }: `dark` ones lie in the shade of a nostril, and from one
 * with `sign` 1 the line goes on outside.
 */
export function ringPath({ field, ring, thick, first, second, hidden = false, dark = false }) {
  const clear = clearOf(thick), line = [], holes = [];
  if (hidden) {
    for (let angle = PI - .01; angle >= .01 - PI; angle -= STEP) line.push(onRing(ring, angle));
    // From the far end the first skin on either side is what can be seen.
    const middle = line.length >> 1, ends = [0, line.length - 1];
    for (const step of [-1, 1]) for (let i = middle; line[i]; i += step) {
      const { d, at, out, face } = field(line[i]);
      if (d >= 0) continue;
      holes.push({ at, out, face, dark, sign: -step });
      ends[step < 0 ? 0 : 1] = min(line.length - 1, max(0, i + step * Math.ceil(2.6 / STEP / ring.radius)));
      break;
    }
    return { points: line.slice(ends[0], ends[1] + 1), holes };
  }
  // Between the nostrils both ends stop in the middle of the wall, where they stay in the
  // flesh when a smile pulls it aside.
  const wall = second?.shared && first.at.distanceTo(second.at) / 2, across = wall && second.at.clone().sub(first.at).normalize();
  const O = first.at, into = across || inwards(field, O, first.normal, O.clone().sub(onRing(ring, ring.from - .9 * thick / ring.radius)).normalize());
  line.push(...dive(O, into, wall || (second?.open && !second.thin ? 2 : depthAt(field, O, into))).reverse());
  holes.push({ at: O, out: first.normal, face: first.face, dark: false, sign: 1 });
  const stop = second?.open ? second.at : null;
  let entry = null;
  for (let angle = ring.from - .9 * thick / ring.radius; angle > ring.to; angle -= STEP) {
    const p = onRing(ring, angle);
    if (stop && angle < 0 && p.distanceTo(stop) < .9 * thick) break;
    const { d, at, out, face } = field(p);
    if (d < clear) {
      // On its way back it goes in where it first comes to the skin.
      if (!stop && angle < -PI / 4) {
        entry = { at, out, face, dark };
        break;
      }
      p.addScaledVector(out, min(1.5, clear - d));
    }
    line.push(p);
  }
  if (stop) entry = { at: stop, out: second.normal, face: second.face, dark: false };
  if (entry) {
    const last = line.at(-1);
    // The hole lies ahead of the wire and not beside it.
    if (!stop) {
      const ahead = field(last.clone().add(last.clone().sub(line.at(-2)).setLength(.6 * thick)));
      if (ahead.face && ahead.at.distanceTo(entry.at) < 2 * thick) Object.assign(entry, { at: ahead.at, out: ahead.out, face: ahead.face });
    }
    while (line.length > 8 && line.at(-1).distanceTo(entry.at) < .7 * thick) line.pop();
    const back = across ? across.clone().negate() : inwards(field, entry.at, entry.out, last.clone().sub(line.at(-3)).normalize());
    line.push(...dive(entry.at, back, wall || (stop && !second.thin ? 2 : depthAt(field, entry.at, back))));
    holes.push({ ...entry, sign: -1 });
  }
  return { points: rounded(line, holes, thick), holes };
}

// The same line with its corners at the holes bent round, so that the wire isn't pinched.
function rounded(line, holes, thick) {
  const curve = new CatmullRomCurve3(line, false, 'centripetal'), n = Math.ceil(curve.getLength() / (.25 * thick));
  let points = curve.getSpacedPoints(n);
  for (let k = 0; k < 6; k++) points = points.map((p, i) => i && i < n && holes.some(({ at }) => at.distanceTo(p) < 1.3 * thick) ? points[i - 1].clone().add(points[i + 1]).multiplyScalar(.25).addScaledVector(p, .5) : p);
  return points;
}

/**
 * The same for a ring on the edge of a lip, in the plane x = 0 with its hole at the
 * origin and z out of it. `y` and `z` are the line of the lip from the hole over its
 * `edge` and down behind it. The ring has its `turn` from createHug.
 */
export function lipPath({ y, z }, edge, radius, turn, thick) {
  const clear = clearOf(thick), n = y.length, way = new Float64Array(n);
  for (let k = 1; k < n; k++) way[k] = way[k - 1] + hypot(y[k] - y[k - 1], z[k] - z[k - 1]);
  const near = (py, pz) => {
    let best = { far: Infinity };
    for (let k = 0; k + 1 < n; k++) {
      const uy = y[k + 1] - y[k], uz = z[k + 1] - z[k], long = uy * uy + uz * uz;
      if (long < 1e-10) continue;
      const t = min(1, max(0, ((py - y[k]) * uy + (pz - z[k]) * uz) / long)), cy = y[k] + t * uy, cz = z[k] + t * uz, far = hypot(py - cy, pz - cz);
      const l = Math.sqrt(long), ny = -uz / l, nz = uy / l;
      if (far < best.far) best = { far, cy, cz, ny, nz, way: way[k] + t * l, side: (py - cy) * ny + (pz - cz) * nz };
    }
    return best;
  };
  // A place on the lip by its way from the hole, `off` out of it.
  const on = (s, off) => {
    let k = 0;
    while (k + 2 < n && way[k + 1] < s) k++;
    const long = max(1e-6, way[k + 1] - way[k]), t = min(1, max(0, (s - way[k]) / long)), a = max(0, k - 1), b = min(n - 1, k + 2), l = hypot(y[b] - y[a], z[b] - z[a]) || 1;
    return [y[k] + t * (y[k + 1] - y[k]) - off * (z[b] - z[a]) / l, z[k] + t * (z[k + 1] - z[k]) + off * (y[b] - y[a]) / l];
  };
  const line = [[0, -2.2], [0, -1.4], [0, -.7], [0, 0]], cy = radius * sin(turn), cz = radius * cos(turn), over = way[edge] + .6;
  let last = 0;
  for (let s = .9 * thick / radius; s < 1.5 * PI; s += STEP) {
    const p = [cy - radius * sin(turn + s), cz - radius * cos(turn + s)], q = near(...p);
    if (q.way > over && q.way > last) break;
    last = q.way;
    const off = Math.sign(q.side) * q.far;
    if (off < clear) [p[0], p[1]] = [q.cy + clear * q.ny, q.cz + clear * q.nz];
    line.push(p);
  }
  // Where the lip pushes the wire out, it still bends evenly, and stays clear.
  for (let pass = 0; pass < 3; pass++) for (let i = 5; i < line.length - 1; i++) {
    const p = line[i] = [0, 1].map(k => .5 * line[i][k] + .25 * (line[i - 1][k] + line[i + 1][k])), q = near(...p);
    if (Math.sign(q.side) * q.far < clear) line[i] = [q.cy + clear * q.ny, q.cz + clear * q.nz];
  }
  // Behind the edge it follows the lip closely and goes into it, before the teeth.
  const end = way[n - 1], at = min(over, end);
  line.push(on(at + .2, clear), on(min(end, at + .8), .6 * clear), on(min(end, at + 1.3), -.2));
  // On to the middle of the flesh between the edge and the first hole.
  const [ey, ez] = line.at(-1), ky = .5 * y[edge] - ey, kz = .5 * (z[edge] - 2.4) - ez, long = max(1e-6, hypot(ky, kz));
  for (const share of [.33, .67, 1]) line.push([ey + ky / long * share * min(1.8, long), ez + kz / long * share * min(1.8, long)]);
  return line.map(([y, z]) => new Vector3(0, y, z));
}

const tangent = new Vector3(), side = new Vector3(), other = new Vector3();
/**
 * A round wire along a line of points, with colours that darken it where light doesn't
 * reach: just at a hole and further into a nostril. `into` is a wire of as many points to
 * write over.
 */
export function wireAlong(points, thick, holes = [], count = 0, into) {
  const curve = new CatmullRomCurve3(points, false, 'centripetal'), n = count || Math.max(96, points.length - 1), places = Array.from({ length: n + 1 }, (_, i) => curve.getPoint(i / n));
  const row = SIDES + 1, position = into?.position ?? new Float32Array(3 * row * (n + 1)), normal = into?.normal ?? new Float32Array(3 * row * (n + 1)), color = into?.color ?? new Float32Array(3 * row * (n + 1)).fill(1);
  const ways = [0];
  for (let i = 1; i <= n; i++) ways.push(ways[i - 1] + places[i].distanceTo(places[i - 1]));
  // Where along the line each hole is, and which side of it lies in the flesh.
  const marks = holes.map(({ at, dark, sign }) => {
    let best = 0;
    places.forEach((p, i) => { if (p.distanceTo(at) < places[best].distanceTo(at)) best = i; });
    return { way: ways[best], sign, reach: dark ? 3.2 : 1.3 * thick, least: dark ? .02 : .3 };
  });
  for (let i = 0; i <= n; i++) {
    tangent.subVectors(places[min(n, i + 1)], places[max(0, i - 1)]).normalize();
    if (!i) side.set(Math.abs(tangent.x) < .8 ? 1 : 0, Math.abs(tangent.x) < .8 ? 0 : 1, 0);
    side.addScaledVector(tangent, -side.dot(tangent)).normalize();
    other.crossVectors(tangent, side);
    let light = 1;
    for (const { way, sign, reach, least } of marks) light = min(light, least + (1 - least) * smooth(0, reach, sign * (ways[i] - way)));
    for (let k = 0; k <= SIDES; k++) {
      const o = 3 * (i * row + k), c = cos(2 * PI * k / SIDES), s = sin(2 * PI * k / SIDES);
      for (let a = 0; a < 3; a++) {
        const v = c * side.getComponent(a) + s * other.getComponent(a);
        normal[o + a] = v;
        position[o + a] = places[i].getComponent(a) + v * thick / 2;
        color[o + a] = light;
      }
    }
  }
  return { position, normal, color, n };
}

/** The shape of a wire from wireAlong. */
export function wireShape({ position, normal, color, n }) {
  const row = SIDES + 1, index = [];
  for (let i = 0; i < n; i++) for (let k = 0; k < SIDES; k++) {
    const a = i * row + k, b = a + row;
    index.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const shape = new BufferGeometry().setIndex(index);
  for (const [name, values] of Object.entries({ position, normal, color })) shape.setAttribute(name, new Float32BufferAttribute(values, 3));
  return shape;
}
