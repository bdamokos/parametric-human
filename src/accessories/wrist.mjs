// Bracelets and watches. Each one is modelled in a wrist frame whose X axis is
// the 3 o'clock direction of a dial, Y is 12 o'clock and Z leaves the back of
// the wrist. Straps and links are drawn flat and bent onto the measured skin.
import {
  BufferGeometry, CatmullRomCurve3, Color, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter,
  MathUtils, Matrix4, RepeatWrapping, SphereGeometry, Vector3,
} from 'three';
import { generator } from '../strands.mjs';
import { made } from '../shared/pose-grid.mjs';
import { clock, count, gold, part, point, sea, section, tau, tube, turning } from './kit.mjs';

const { abs, cos, hypot, max, min, round, sin, sqrt } = Math, { clamp, lerp, smoothstep } = MathUtils;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const shade = (color, lightness, saturation = 0) => new Color(color).offsetHSL(0, saturation, lightness);

// Triangles with shared corners, split wherever two faces meet at more than
// `crease` degrees, so chamfers stay crisp and curves stay smooth.
function solid(points, faces, { crease = 32, uv, closed = true } = {}) {
  const normals = [], around = points.map(() => []), a = new Vector3(), b = new Vector3();
  let volume = 0;
  for (const [i, [p, q, r]] of faces.entries()) {
    a.subVectors(points[q], points[p]);
    b.subVectors(points[r], points[p]);
    normals.push(a.cross(b).clone().normalize());
    volume += normals[i].dot(points[p]) * a.length();
    for (const id of faces[i]) around[id].push(i);
  }
  const positions = [], uvs = [], index = faces.map(() => []), limit = cos(crease * tau / 360);
  for (const [id, touching] of around.entries()) {
    const left = new Set(touching);
    while (left.size) {
      const group = [left.values().next().value];
      left.delete(group[0]);
      for (const i of group) for (const j of left) if (normals[i].dot(normals[j]) > limit) {
        group.push(j);
        left.delete(j);
      }
      for (const i of group) faces[i].forEach((v, k) => { if (v === id) index[i][k] = positions.length / 3; });
      positions.push(...points[id].toArray());
      if (uv) uvs.push(...uv[id]);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  if (uv) geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index.flatMap(([p, q, r]) => closed && volume < 0 ? [p, r, q] : [p, q, r]));
  geometry.computeVertexNormals();
  return geometry;
}

// Join rings of equal length. Open sweeps end in flat caps.
function sweep(rings, { closed = false, ...options } = {}) {
  const n = rings[0].length, points = rings.flat(), faces = [];
  for (let i = 0; i < rings.length - (closed ? 0 : 1); i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n, next = (i + 1) % rings.length * n;
    faces.push([a, next + j, b], [b, next + j, next + (j + 1) % n]);
  }
  if (!closed) for (let j = 1; j < n - 1; j++) {
    const last = (rings.length - 1) * n;
    faces.push([0, j, j + 1], [last, last + j + 1, last + j]);
  }
  return solid(points, faces, options);
}

// A lathe about Z. `profile` lists [radius, z] around a closed cross-section,
// or from axis to axis. `flute` pulls in every other column, as on a crown.
function turn(profile, segments = 64, flute = 0) {
  const rings = range(segments, i => profile.map(([r, z]) => {
    const radius = r * (1 - flute * (i % 2));
    return point(radius * cos(tau * i / segments), radius * sin(tau * i / segments), z);
  }));
  return sweep(rings, { closed: true });
}

const plate = (half, low, high, c = .25) => [
  [-half + c, low], [half - c, low], [half, low + c], [half, high - c],
  [half - c, high], [-half + c, high], [-half, high - c], [-half, low + c],
];
const block = (length, width, low, high, c = .25) => sweep([
  [-length / 2, c], [-length / 2 + c, 0], [length / 2 - c, 0], [length / 2, c],
].map(([x, inset]) => plate(width / 2 - inset, low + inset, high - inset, c).map(([y, z]) => point(x, y, z))));

// A padded strap: flat against the skin, rounded at the edges, fuller in the middle.
function padded(half, thickness, crown = .25) {
  const r = thickness * .42, outline = [];
  for (const [side, from] of [[1, -.25], [1, 0], [-1, .25], [-1, .5]]) for (let k = 0; k < 3; k++) {
    const angle = tau * (from + k / 8);
    outline.push([side * (half - r) + r * cos(angle), (sin(angle) < 0 || (k === 0 && from === 0) || (k === 2 && from === .5) ? r : thickness - r) + r * sin(angle)]);
  }
  outline.splice(6, 0, ...[.6, .2, -.2, -.6].map(k => [k * half, thickness + crown * (1 - k * k)]));
  return outline;
}

// Measure the taper of the wrist. `support(i, y)` is the reach of the skin in
// direction i, counted from 12 o'clock over the back of the wrist.
function* measure(surfaces, side) {
  const first = -42, step = 4, rows = [];
  for (let k = 0; k < 15; k++) {
    yield;
    const outline = section(surfaces, first + k * step, 2, 0)();
    const reach = range(count, i => max(...outline.map(p => -p.z * cos(tau * i / count) - side * p.x * sin(tau * i / count))));
    rows.push(reach.map((r, i) => (reach[(i + count - 1) % count] + 2 * r + reach[(i + 1) % count]) / 4));
  }
  const support = (i, y) => {
    const k = clamp((y - first) / step, 0, rows.length - 1.001), row = Math.floor(k);
    return lerp(rows[row][i], rows[row + 1][i], k - row);
  };
  // A cone around a band of skin: the reach at its centre and its slope.
  const cone = (i, y, width) => {
    const slope = (support(i, y + width / 2) - support(i, y - width / 2)) / width;
    return { slope, reach: max(...range(5, k => (k / 4 - .5) * width).map(d => support(i, y + d) - slope * d)) };
  };
  return { support, cone };
}

// A path around the wrist. In flat coordinates x runs along it, y across it
// and z away from the skin. `slope(normal, s)` leans y with the taper.
function track(points, closed, slope = () => point(0, 0, 0)) {
  const curve = new CatmullRomCurve3(points, closed, 'centripetal');
  curve.arcLengthDivisions = 600;
  const length = curve.getLength(), steps = 320;
  const stations = range(steps + 1, i => {
    const t = curve.getTangentAt(i / steps), n = t.clone().cross(point(1, 0, 0)).normalize();
    const u = point(1, 0, 0).add(slope(n, length * i / steps));
    u.addScaledVector(t, -u.dot(t)).normalize();
    return { p: curve.getPointAt(i / steps), t, u, n: t.clone().cross(u) };
  });
  function at(s) {
    const k = (closed ? MathUtils.euclideanModulo(s / length, 1) : clamp(s / length, 0, 1)) * steps;
    const i = min(Math.floor(k), steps - 1), a = stations[i], b = stations[i + 1];
    const mix = key => a[key].clone().lerp(b[key], k - i);
    return { p: mix('p'), t: mix('t').normalize(), u: mix('u').normalize(), n: mix('n').normalize() };
  }
  const map = ({ x, y, z }) => {
    const f = at(x);
    return f.p.addScaledVector(f.u, y).addScaledVector(f.n, z);
  };
  return {
    length, at, map,
    // Curve a flat shape with the path, or set it down rigidly at one place.
    bend(shape) {
      const { position } = shape.attributes, p = new Vector3();
      for (let i = 0; i < position.count; i++) position.setXYZ(i, ...map(p.fromBufferAttribute(position, i)).toArray());
      shape.computeVertexNormals();
      return shape;
    },
    seat(shape, s, z = 0, y = 0) {
      const f = at(s);
      return shape.applyMatrix4(new Matrix4().makeBasis(f.t, f.u, f.n).setPosition(map(point(s, y, z))));
    },
    // A band with the cross-section `profile(s)` between two places.
    ribbon(profile, from = 0, to = length, pitch = 1.5, { uv, ...options } = {}) {
      const whole = closed && to - from >= length, n = max(2, Math.ceil((to - from) / pitch));
      const stops = range(whole ? n : n + 1, i => from + (to - from) * i / n);
      const rings = stops.map(s => profile(s).map(([y, z]) => point(s, y, z)));
      const coordinates = uv && rings.flat().map(({ x, y, z }) => [x / uv, (y + z) / uv]);
      return sweep(rings.map(ring => ring.map(map)), { closed: whole, uv: coordinates, ...options });
    },
  };
}

// A loop at `y` whose low side hangs `tilt` nearer the hand, with `slack`
// opposite the `rest` angle where it lies on the skin. Angles are in turns.
function loop({ support, cone }, side, { y, width, clearance, slack = 0, rest = .25, tilt = 0 }) {
  const angle = i => tau * i / count;
  const fits = range(count, i => {
    const away = (1 - cos(angle(i) - tau * rest)) / 2, height = y + tilt * (away - .5);
    const { reach, slope } = cone(i, height, width);
    return { reach: reach + clearance + slack * away, slope, height };
  });
  const points = fits.map(({ reach, height }, i) => {
    const j = (i + 1) % count, det = sin(angle(1)), b = fits[j].reach;
    return point(side * (height + fits[j].height) / 2,
      (reach * sin(angle(j)) - b * sin(angle(i))) / det, (b * cos(angle(i)) - reach * cos(angle(j))) / det);
  });
  const slope = n => {
    const k = MathUtils.euclideanModulo(Math.atan2(n.z, n.y) / tau, 1) * count, i = Math.floor(k) % count;
    return n.clone().multiplyScalar(side * lerp(fits[i].slope, fits[(i + 1) % count].slope, k % 1));
  };
  return { points, slope, path: () => track(points, true, slope) };
}

// An accessory for either wrist. `make` works in wrist axes and `finish` puts
// its shapes in the frame of the socket.
const worn = (id, make, options) => part(id, ['wrist_l', 'wrist_r'], function* ({ surfaces, side, color, options, finish }) {
  const place = new Matrix4().makeBasis(point(0, side, 0), point(0, 0, -1), point(-side, 0, 0));
  yield* made(make({ side, color, options, place, skin: yield* measure(surfaces, side),
    finish: (name, tint, shapes, ...rest) => finish(name, tint, shapes.map(shape => shape.applyMatrix4(place)), ...rest) }));
}, { options });

// A tileable greyscale swatch from a height function of u and v.
function* swatch(name, size, value) {
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    if (!(i % 16384)) yield;
    const v = 255 * clamp(value((i % size) / size, Math.floor(i / size) / size), 0, 1);
    pixels.set([v, v, v, 255], 4 * i);
  }
  const map = new DataTexture(pixels, size, size);
  Object.assign(map, { name, wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter,
    minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return map;
}
// Distances to the nearest two of n x n scattered points, in cell widths. The
// pattern repeats every unit.
function cells(n, seed) {
  const random = generator(seed), seeds = range(n * n, () => [random(), random()]), wrap = i => MathUtils.euclideanModulo(i, n);
  return (u, v) => {
    const x = u * n, y = v * n, column = Math.floor(x), row = Math.floor(y);
    let first = 9, second = 9;
    for (let i = column - 1; i <= column + 1; i++) for (let j = row - 1; j <= row + 1; j++) {
      const [a, b] = seeds[wrap(j) * n + wrap(i)], d = hypot(x - i - a, y - j - b);
      if (d < first) [first, second] = [d, first];
      else if (d < second) second = d;
    }
    return [first, second];
  };
}
// Calf leather: fine pebbles, with softer creases running through them.
function grain() {
  const pebbles = cells(34, 41), creases = cells(7, 23);
  return swatch('Leather', 256, (u, v) => {
    const [a, b] = pebbles(u, v), [c, d] = creases(u, v);
    return .7 + .22 * smoothstep(b - a, 0, .3) + .08 * smoothstep(d - c, 0, .12);
  });
}

// Flat coordinates to lay a swatch on a shape.
function planar(shape, size = 14) {
  const { position } = shape.attributes;
  shape.setAttribute('uv', new Float32BufferAttribute(range(position.count, i => [position.getX(i) / size, position.getY(i) / size]).flat(), 2));
  return shape;
}

// ---------------------------------------------------------------- bracelets

// A round brilliant with its girdle at z = 0.
function brilliant(r) {
  const ring = (n, radius, z, phase = 0) => range(n, i => point(radius * r * cos(tau * (i + phase) / n), radius * r * sin(tau * (i + phase) / n), z * r));
  const points = [...ring(8, .56, .34), ...ring(8, .8, .2, .5), ...ring(16, 1, 0), point(0, 0, -.84 * r)], faces = [];
  for (let k = 0; k < 8; k++) {
    const next = (k + 1) % 8, kite = 8 + k, before = 8 + (k + 7) % 8, g = j => 16 + (2 * k + j) % 16;
    if (k > 0 && k < 7) faces.push([0, k, k + 1]);
    faces.push([k, kite, next], [k, before, g(0)], [k, g(0), kite], [kite, g(0), g(1)], [kite, g(1), g(2)], [32, g(1), g(0)], [32, g(2), g(1)]);
  }
  return solid(points, faces, { crease: 6 });
}

function tennis({ skin, side, color = '#dfe3e7', finish }) {
  const r = 1.42, path = loop(skin, side, { y: -10, width: 4, clearance: 2.5, slack: 3.2, rest: .2, tilt: 7 }).path();
  const clasp = path.length * .72, room = 8, stones = round((path.length - room) / 3.14), pitch = (path.length - room) / stones;
  const stone = brilliant(r), basket = turn([[0, -1.8], [.8, -1.8], [1.34, -.3], [1.2, -.3], [0, -1.5]], 12);
  // Each claw rises outside the girdle and folds over the crown.
  const claw = sweep([[.95, -1.5, .2], [1.46, -.1, .24], [1.5, .28, .24], [1.22, .56, .2], [1.08, .56, .08]].map(([x, z, w]) =>
    range(5, i => point(x + w * cos(tau * i / 5), w * sin(tau * i / 5), z + .3 * w * cos(tau * i / 5)))), { crease: 60 });
  const bar = block(pitch - 1.7, .9, -1.55, -.85, .15);
  const settings = [], gems = [];
  for (let i = 0; i < stones; i++) {
    const s = clasp + room / 2 + (i + .5) * pitch;
    gems.push(path.seat(stone.clone(), s));
    settings.push(path.seat(basket.clone(), s));
    for (let k = 0; k < 4; k++) settings.push(path.seat(claw.clone().rotateZ(tau * (k + .5) / 4), s));
    if (i) settings.push(path.seat(bar.clone(), s - pitch / 2));
  }
  // A box clasp with its push tab and a wire safety catch.
  settings.push(path.seat(block(6.4, 3, -1.75, .25, .3), clasp), path.seat(block(1.4, 1.1, .2, .62, .15), clasp + 1.7));
  for (const s of [-1, 1]) settings.push(path.seat(block(1.6, .9, -1.5, -.8, .15), clasp + s * 3.9));
  settings.push(path.seat(tube([point(-2.6, -1.5, -.6), point(-2.4, -2.1, -.5), point(0, -2.25, -.4), point(2.4, -2.1, -.5), point(2.6, -1.5, -.6)], .24), clasp));
  finish('setting', color, settings, .95, .2);
  finish('stones', '#f4f8fb', gems, .05, .04, { kind: 'gem' });
}

// An oval ring of wire lying in the flat plane.
const link = (length, width, wire, steps = 20, sides = 7) => {
  const straight = (length - width) / 2, r = (width - wire) / 2;
  return sweep(range(steps, i => {
    const a = tau * (i + .5) / steps, c = point(r * cos(a) + straight * Math.sign(cos(a)), r * sin(a), 0);
    return range(sides, j => {
      const b = tau * j / sides, out = wire / 2 * cos(b);
      return c.clone().add(point(out * cos(a), out * sin(a), wire / 2 * sin(b)));
    });
  }), { closed: true, crease: 70 });
};

function chain({ skin, side, color = '#dcbd86', finish }) {
  const wire = 1.05, long = 6.2, wide = 4.5, hand = side;
  const path = loop(skin, side, { y: -13, width: 5, clearance: 2.55, slack: 3.4, rest: .25, tilt: 7 }).path();
  const clasp = path.length * .62, room = 12.6;
  const amount = 2 * round((path.length - room) / (long - 2 * wire - .1) / 2) + 1, pitch = (path.length - room) / amount;
  const shapes = range(amount, i => path.seat(link(long, wide, wire).rotateX(tau / 8 * (i % 2 ? 1 : -1)), clasp + room / 2 + (i + .5) * pitch));
  // The lobster clasp: a hooked body, a sprung lever with its thumb catch and
  // the swivel ring that joins it to the last link.
  const hook = [[-3.1, 0, 1.15], [-2.2, 1.25, 1.05], [.2, 2, .9], [2.5, 1.75, .8], [4, .5, .72], [3.9, -.9, .62], [3, -1.75, .5]];
  const gate = [[-2.9, -.5, .95], [-1.6, -1.55, .8], [.6, -2, .62], [2.7, -1.75, .45]];
  const limb = (spine, crease = 60) => {
    const curve = new CatmullRomCurve3(spine.map(([x, y]) => point(x, y, 0)));
    return sweep(range(17, i => {
      const t = i / 16, p = curve.getPoint(t), d = curve.getTangent(t), k = min(Math.floor(t * (spine.length - 1)), spine.length - 2);
      const r = lerp(spine[k][2], spine[k + 1][2], t * (spine.length - 1) - k);
      return range(9, j => p.clone().add(point(-d.y * r * cos(tau * j / 9), d.x * r * cos(tau * j / 9), 1.12 * r * sin(tau * j / 9))));
    }), { crease });
  };
  shapes.push(...[limb(hook), limb(gate), new SphereGeometry(.62, 12, 8).scale(1.3, 1, 1).translate(-.6, -2.75, 0),
    turn([[0, -.9], [.8, -.9], [.95, -.7], [.95, .7], [.8, .9], [0, .9]], 16).rotateY(tau / 4).translate(-3.9, 0, 0),
    link(3, 3, .75, 16).rotateX(tau / 4).translate(-5.4, 0, 0)].map(shape => path.seat(shape, clasp, .1)));
  shapes.push(path.seat(link(4.2, 4.2, .9, 20).rotateX(tau / 14), clasp + 5.2));
  // The extender hangs from the ring towards the hand, on the skin.
  const start = path.at(clasp + 5.2), angle = Math.atan2(start.n.z, start.n.y), index = MathUtils.euclideanModulo(round(angle / tau * count), count);
  const tangent = start.p.y * -sin(angle) + start.p.z * cos(angle), y0 = hand * start.p.x, height = start.p.dot(point(0, cos(angle), sin(angle)));
  const drop = d => {
    const y = y0 + 2 + d, rest = max(skin.support(index, y), skin.support(index, y + 2)) + 1.75, reach = lerp(max(height, rest), rest, smoothstep(d, -1, 11));
    return point(hand * y, reach * cos(angle) - tangent * sin(angle), reach * sin(angle) + tangent * cos(angle));
  };
  const hang = (shape, d) => {
    const p = drop(d), t = drop(d + 1).sub(drop(d - 1)).normalize(), n = point(0, cos(angle), sin(angle)).addScaledVector(t, -t.y * cos(angle) - t.z * sin(angle)).normalize();
    return shape.applyMatrix4(new Matrix4().makeBasis(t, n.clone().cross(t), n).setPosition(p));
  };
  for (let i = 0; i < 5; i++) shapes.push(hang(link(3.5, 3.1, .7, 16, 6).rotateX(tau / 8 * (i % 2 ? 1 : -1)), .55 + i * 2.15));
  shapes.push(hang(link(1.9, 1.9, .45, 14, 6).rotateX(tau / 4), 10.9),
    hang(turn([[0, -.35], [1.75, -.35], [1.95, -.2], [1.95, .2], [1.75, .35], [0, .35]], 40).scale(1.35, 1, 1), 14.2));
  finish('links', color, shapes, .95, .2);
}

function cuff({ skin, side, color = '#cfd3d7', finish }) {
  const width = 11, { path: wrap } = loop(skin, side, { y: -13, width, clearance: .95, slack: .9, rest: .25 }), path = wrap();
  // The opening faces the inside of the wrist. Round the ends like a tongue.
  const open = path.length * .75, from = open + 13, to = open - 13 + path.length, length = to - from;
  const dents = cells(10, 77), tile = 38, steps = 250, across = 18;
  const top = (s, y) => {
    const [a] = dents(s / tile, y / tile);
    return 1.5 - .3 * max(0, 1 - (a / .62) ** 2);
  };
  const half = s => {
    const d = min(s - from, to - s), r = width / 2;
    return d < r ? lerp(1.2, r, sqrt(max(0, 1 - (1 - d / r) ** 2))) : r;
  };
  const rings = range(steps + 1, i => {
    // Crowd the stations at the rounded ends.
    const t = i / steps, s = from + length * (t - .12 * sin(tau * t) / tau * 2), h = half(s);
    const edge = [[h - .3, 0], [h, .3], [h, .95]], face = range(across + 1, k => (1 - 2 * k / across) * (h - .28));
    return [...edge, ...face.map(y => [y, top(s, y)]), ...edge.toReversed().map(([y, z]) => [-y, z])].map(([y, z]) => path.map(point(s, y, z)));
  });
  finish('band', color, [sweep(rings, { crease: 50 })], .95, .26);
}

// Engine-turned waves, seen through the enamel laid over them.
const guilloche = () => swatch('Guilloche', 128, (u, v) =>
  .84 + .16 * abs(sin(tau * (4 * v + .22 * sin(tau * 2 * u)))) * abs(cos(tau * (4 * v - .22 * sin(tau * 2 * u)))));

// A hinged cuff: two rigid halves with rolled rims around a sunk enamel field,
// a pinned hinge on one side of the wrist and a box catch on the other.
function* enamelled({ skin, side, color = sea, finish }) {
  const width = 10, h = width / 2, floor = 1.15;
  const path = loop(skin, side, { y: -9, width, clearance: 1.3, slack: .8, rest: .25 }).path(), half = path.length / 2;
  const rim = [[h - .35, 0], [h, .35], [h, 1.6], [h - .12, 1.95], [h - .42, 2.15], [h - .75, 2.1], [h - .98, 1.85], [h - 1.05, 1.55]];
  const mirrored = outline => [...outline, ...outline.toReversed().map(([y, z]) => [-y, z])];
  const channel = mirrored([...rim, [h - 1.05, floor]]), closed = mirrored(rim);
  // The field is slightly domed and stands just below the rims.
  const field = mirrored([[h - 1.07, floor - .1], [h - 1.07, 1.62], [h - 1.5, 1.74], [h - 2.6, 1.84], [.9, 1.88]]);
  const metal = [], enamel = [], end = 1.5;
  for (const [from, to] of [[1.25, half - .07], [half + .07, 2 * half - 1.25]]) {
    metal.push(path.ribbon(() => channel, from + end, to - end, 1.6), path.ribbon(() => closed, from, from + end, .8), path.ribbon(() => closed, to - end, to, .8));
    enamel.push(path.ribbon(() => field, from + end - .05, to - end + .05, 1.6, { uv: 5 }));
  }
  // Five knuckles on a pin with riveted heads.
  for (let i = -2; i <= 2; i++) {
    const knuckle = turn([[0, -.9], [.98, -.9], [1.12, -.76], [1.12, .76], [.98, .9], [0, .9]], 28).rotateX(tau / 4);
    metal.push(path.seat(knuckle, 0, 1.15, i * 1.9), path.seat(block(1.9, 1.7, .35, 1.6, .2), i % 2 ? .95 : -.95, 0, i * 1.9));
  }
  for (const v of [-1, 1]) metal.push(path.seat(turn([[0, -.3], [.62, -.3], [.62, .05], [.45, .25], [0, .32]], 20).rotateX(-v * tau / 4), 0, 1.15, v * 4.95));
  // The catch: a thumb piece on the edge and a wire safety over the seam.
  metal.push(path.seat(block(2.6, .9, .55, 1.65, .2), half + 1.9, 0, h + .3),
    path.seat(tube([point(-2.4, -h + .2, 1.1), point(-2.2, -h - .75, 1.15), point(0, -h - .95, 1.2), point(2.2, -h - .75, 1.15), point(2.4, -h + .2, 1.1)], .28), half));
  finish('cuff', gold, metal, .95, .18);
  finish('enamel', color, enamel, .1, .14, { kind: 'enamel', uv: true, map: yield* guilloche() });
}

function* beads({ skin, side, color = '#43484c', finish }) {
  const path = loop(skin, side, { y: -11, width: 6, clearance: 4.5, slack: 1.6, rest: .25, tilt: 4 }).path();
  const amount = round(path.length / 8.35), pitch = path.length / amount, r = pitch * .47, random = generator(63);
  const mouth = .16 * tau / 4, stones = [], metalwork = [];
  const bead = new SphereGeometry(r, 26, 14, 0, tau, mouth, tau / 2 - 2 * mouth).rotateZ(tau / 4);
  const [x, hole] = [r * cos(mouth), r * sin(mouth)];
  const collar = planar(turn([[hole, x], [hole, x - .1], [.5, x - .8], [.5, x - .5], [hole - .25, x - .06]], 13).rotateY(tau / 4));
  // Polished stone: cloudy bands crossed by a few pale veins.
  const wave = (u, v) => sin(tau * (2 * v + .35 * sin(tau * (u + .2)) + .2 * sin(tau * (3 * u + v)))) * .5 + .5, flaws = cells(5, 19);
  const map = yield* swatch('Stone', 128, (u, v) => {
    const [a, b] = flaws(u, v);
    return .56 + .26 * wave(u, v) + .18 * (1 - smoothstep(b - a, 0, .1));
  });
  const washer = turn([[.5, -.4], [2.1, -.4], [2.45, -.15], [2.45, .15], [2.1, .4], [.5, .4]], 28).rotateY(tau / 4);
  for (let i = 0; i < amount; i++) {
    const s = (i + .5) * pitch, feature = i === round(amount * .16);
    // Shift and turn the swatch so that no two beads match.
    const turned = bead.clone().rotateX(tau * random()), { uv } = turned.attributes, [u, v] = [random(), random()];
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) + u, uv.getY(k) + v);
    if (feature) metalwork.push(path.seat(turn(range(19, k => {
      const a = tau * (k / 36 - .25), groove = abs(abs(sin(a)) - .3) < .05 ? .95 : 1;
      return [max(.0, r * cos(a) * groove), r * sin(a)];
    }), 36).rotateY(tau / 4), s));
    else stones.push(...[turned, collar.clone(), collar.clone().rotateZ(tau / 2)].map(shape => path.seat(shape, s)));
    if (feature) for (const d of [-.5, .5]) metalwork.push(path.seat(washer.clone(), s + d * pitch));
  }
  finish('beads', color, stones, .02, .2, { uv: true, map });
  finish('accent', '#cfd3d7', metalwork, .95, .22);
  finish('elastic', shade(color, -.14), [path.ribbon(() => range(6, i => [.5 * cos(tau * i / 6), .5 * sin(tau * i / 6)]), 0, path.length, 2)], 0, .8);
}

// ------------------------------------------------------------------ watches

// Printed and applied marks, turned clockwise from 12 o'clock.
const dialled = (shape, turnOf12, radius = 0) => shape.translate(0, radius, 0).rotateZ(-tau * turnOf12);
const baton = (width, length, z, h = .3, c = .08) => block(width, length, z, z + h, c);
const marker = (width, length, z, h = .42) => {
  const x = width / 2, y = length / 2, ridge = y - x;
  return solid([[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, h * .45], [x, -y, h * .45], [x, y, h * .45], [-x, y, h * .45], [0, -ridge, h], [0, ridge, h]]
    .map(([a, b, c]) => point(a, b, z + c)), [[0, 2, 1], [0, 3, 2], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
    [4, 5, 8], [5, 6, 9], [5, 9, 8], [6, 7, 9], [7, 4, 8], [7, 8, 9]], { crease: 8 });
};
const print = (width, length, z) => solid([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => point(x * width / 2, y * length / 2, z)),
  [[0, 1, 2], [0, 2, 3]], { closed: false });
// A faceted hand with a ridge down the middle.
const dauphine = (length, tail, half, z, h) => solid(
  [point(0, length, z), point(-half, tail * .35, z), point(0, -tail, z), point(half, tail * .35, z), point(0, tail * .35, z + h)],
  [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [0, 2, 1], [0, 3, 2]], { crease: 5 });
// Measure the place for a case of radius `r` and send its shapes there.
function seatCase(skin, side, y, r) {
  const { reach, slope } = skin.cone(count / 4, y, 2 * r), x = point(1, 0, side * slope).normalize(), up = point(0, 1, 0);
  const base = reach + .7, matrix = new Matrix4().makeBasis(x, up, x.clone().cross(up)).setPosition(side * y, 0, base);
  return { base, slope: side * slope, matrix, set: shapes => shapes.map(shape => shape.applyMatrix4(matrix)) };
}

// The line of a strap pulled taut from the 6 o'clock bar, around the inside of
// the wrist to the 12 o'clock bar. `bar` is [distance from the centre, height].
function strapPath(skin, side, y, width, seat, [reach, height], clearance = 1.75) {
  const { points, slope } = loop(skin, side, { y, width, clearance });
  const x = side * y, start = point(x, -reach, seat.base + height), end = point(x, reach, seat.base + height);
  const turnOf = (a, b, c) => (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y);
  const palm = points.filter(p => p.z < start.z);
  const left = palm.reduce((a, b) => turnOf(start, a, b) < 0 ? b : a), right = palm.reduce((a, b) => turnOf(end, a, b) > 0 ? b : a);
  const first = points.indexOf(left), last = points.indexOf(right), around = [];
  for (let i = first; ; i = (i + 1) % count) {
    around.push(points[i]);
    if (i === last) break;
  }
  const run = (a, b) => range(4, k => a.clone().lerp(b, (k + (a === start ? 0 : 1)) / 4));
  let total = 0;
  // The ends fold round the bars and close the gap beside the case.
  const tuck = p => p.clone().add(point(0, -1.6 * Math.sign(p.y), .5));
  const line = [tuck(start), ...run(start, left), ...around, ...run(right, end), tuck(end)];
  line.forEach((p, i) => { if (i) total += p.distanceTo(line[i - 1]); });
  return track(line, false, (n, s) => slope(n).lerp(point(0, 0, seat.slope), 1 - smoothstep(min(s, total - s), 2, 16)));
}

// Curved lugs between the case band and the spring bars.
function lugs(gap, width, inner, [reach, height], top) {
  const stations = [[inner, top, top - 3.2], [inner + (reach - inner) * .45, top - .35, height - .9], [reach - .4, lerp(top, height + 1.6, .62), height - 1.5],
    [reach + 1.1, height + 1.25, height - 1.4], [reach + 1.75, height + .2, height - .9]];
  const spine = new CatmullRomCurve3(stations.map(([y, a, b]) => point(y, a, b)));
  const shape = sweep(range(11, i => {
    const p = spine.getPoint(i / 10), w = width * (1 - .18 * i / 10);
    return plate(w / 2, min(p.z, p.y - .5), p.y, .32).map(([x, z]) => point(x, p.x, z));
  }), { crease: 28 });
  return [-1, 1].flatMap(v => [-1, 1].map(u => {
    const one = shape.clone().translate(u * (gap + width) / 2, 0, 0);
    return v > 0 ? one : one.rotateZ(tau / 2);
  }));
}

// A buckled strap. The 6 o'clock piece runs under the far bar of the buckle,
// up through the frame, and over the other piece inside two keepers.
function buckled(path, { width, end, thick, thin, crown, hole = .85, tail = 27 }) {
  const { length } = path, centre = length * .5, bar = centre + 3.4, far = centre - 4.4;
  const half = s => lerp(width, end, smoothstep(min(s, length - s), 4, length * .34)) / 2;
  const depth = s => lerp(thick, thin, smoothstep(min(s, length - s), 5, length * .3));
  const lift = s => (thin + .35) * smoothstep(s, far + .6, bar + .6), tip = bar + tail;
  const taper = s => s > tip - 8 ? half(s) * sqrt(max(.02, 1 - ((s - tip + 8) / 8) ** 2.4)) : half(min(s, centre));
  const long = s => padded(max(taper(s), 1), depth(min(s, centre)), crown).map(([y, z]) => [y, z + lift(s)]);
  const short = s => padded(half(s), depth(s), crown);
  const hoop = (s, wide) => {
    const w = end / 2 + .35, low = -.45, high = 2 * thin + .35 + crown + .3, wall = .8;
    const outline = range(28, i => {
      const a = tau * (i / 28 - .25), sx = Math.sign(cos(a)) * abs(cos(a)) ** .32, sy = Math.sign(sin(a)) * abs(sin(a)) ** .42;
      return [w * sx, (low + high) / 2 + (high - low) / 2 * sy, sx, sy];
    });
    let run = 0;
    const along = outline.map(([y, z], i) => run += i ? hypot(y - outline[i - 1][0], z - outline[i - 1][1]) : 0);
    const cut = [[-wide / 2, .12], [-wide / 2 + .35, wall], [wide / 2 - .35, wall], [wide / 2, .12], [wide / 2, 0], [-wide / 2, 0]];
    return path.bend(sweep(outline.map(([y, z, ny, nz]) => cut.map(([x, out]) => point(s + x, y + ny * out, z + nz * min(out, z < 0 ? .25 : out)))),
      { closed: true, uv: along.flatMap(v => cut.map(([x, out]) => [(x + out) / 24, v / 24])) }));
  };
  const frameHalf = end / 2 + 1.15, level = s => lerp(thin + 1.15, thin * .55, (s - far) / (bar - far));
  const frame = range(48, i => {
    const a = tau * i / 48, sx = Math.sign(cos(a)) * abs(cos(a)) ** .3, sy = Math.sign(sin(a)) * abs(sin(a)) ** .3;
    return point((far + bar) / 2 + (bar - far) / 2 * sx, frameHalf * sy, 0);
  });
  const buckle = path.bend(sweep(frame.map((p, i) => {
    const t = frame[(i + 1) % 48].clone().sub(frame[(i + 47) % 48]).normalize(), wide = p.x < far + 1 ? 1.05 : .72;
    return range(8, j => point(p.x + t.y * wide * cos(tau * j / 8), p.y - t.x * wide * cos(tau * j / 8), level(p.x) + .68 * sin(tau * j / 8)));
  }), { closed: true, crease: 60 }));
  const holes = range(5, i => bar - 1.2 + (i - 2) * 6).filter(s => s < tip - 6);
  const pin = bar - 1.2, topOf = s => lift(s) + depth(min(s, centre)) + crown;
  const tongue = path.bend(sweep(range(9, i => {
    const t = i / 8, s = lerp(pin + .5, far - 1.1, t), z = lerp(topOf(pin) + .25, level(far) + .95, t) - .5 * t ** 8;
    return range(7, j => point(s, .62 * cos(tau * j / 7), z + .42 * sin(tau * j / 7)));
  }), { crease: 70 }));
  return { pieces: { long: [0, tip, long], short: [bar - .6, length, short] }, buckle, tongue, hoop, bar, tip, half, depth, lift, taper, centre, crown,
    holes: holes.filter(s => abs(s - pin) > 1).map(s => path.bend(turn([[0, -.1], [hole, -.1], [hole, .05], [0, .05]], 14).translate(s, 0, topOf(s)))) };
}

// Saddle stitches along both edges of each piece.
function stitches(path, { half, depth, lift, taper, centre, tip, length = path.length }) {
  const stitch = sweep([[-.95, .07], [-.6, .2], [.6, .2], [.95, .07]].map(([x, r]) => range(5, j => point(x, r * 1.1 * cos(tau * j / 5), r * sin(tau * j / 5)))), { crease: 70 });
  const row = (from, to, edge, height) => {
    const n = round((to - from) / 2.7);
    return range(n, i => from + (to - from) * (i + .5) / n).flatMap(s => [-1, 1].map(u =>
      path.bend(stitch.clone().rotateZ(u * Math.atan(edge(s + 1) - edge(s - 1)) / 2).translate(s, u * (edge(s) - 1.75), height(s)))));
  };
  return [...row(3.5, tip - 7, taper, s => depth(min(s, centre)) + lift(s) + .02), ...row(tip + 2, length - 3.5, half, s => depth(s) + .02)];
}

function crystal(finish, set, radius, low, edge, dome) {
  const profile = [[0, low], [radius - .05, low], [radius, edge - .25], [radius - .3, edge],
    ...range(8, i => [(radius - .3) * cos(tau * (i + 1) / 32), edge + dome * sin(tau * (i + 1) / 32)])];
  profile.at(-1)[0] = 0;
  const glass = finish('crystal', '#ffffff', set([turn(profile, 112)]), 0, .03, { kind: 'lens', transparent: true, opacity: .12, depthWrite: false });
  // The dial underneath would otherwise lie in the shadow of its own window.
  glass.castShadow = false;
}
const face = (radius, z) => turn([[0, z - .4], [radius, z - .4], [radius, z], [0, z]], 112);

function* dress({ skin, side, color = '#5f3421', options, place, finish }) {
  const y = -16, bar = [20.6, -.9], seat = seatCase(skin, side, y, 18.4), { set } = seat;
  const path = strapPath(skin, side, y, 18, seat, [bar[0], bar[1] - 1.5]);
  const strap = buckled(path, { width: 17.6, end: 15.6, thick: 2.9, thin: 1.75, crown: .3 });
  const leather = Object.values(strap.pieces).map(([from, to, profile]) => path.ribbon(profile, from, to, 1.4, { uv: 24, crease: 70 }));
  leather.push(strap.hoop(strap.bar + 7.5, 4), strap.hoop(strap.bar + 17, 4));
  yield;
  const map = yield* grain();
  yield;
  const hide = finish('strap', color, leather, 0, .62, { kind: 'leather', uv: true, map, bumpScale: .00012 });
  // One texture serves both slots, so only `map` is handed over for disposal.
  hide.material.bumpMap = map;
  finish('stitching', shade(color, .26, -.22), stitches(path, strap), 0, .75, { kind: 'fabric' });
  finish('holes', '#1d120c', strap.holes, 0, .9, { kind: 'leather' });
  yield;

  const onion = turn([[0, 0], [1, 0], [1, .5], [1.9, .7], [2.6, 1.5], [2.7, 2.3], [2.2, 3.2], [1.2, 3.8], [0, 4]], 36, .085);
  const bodywork = [
    turn([[0, 0], [15.4, 0], [16.4, .5], [17.8, 1.7], [18.4, 2.5], [18.4, 4.5], [18.1, 4.8], [17.5, 4.8], [17.5, 5.2], [17.1, 5.9], [16.5, 6.1], [16, 5.6], [16, 4.7], [0, 4.7]], 144),
    ...lugs(17.9, 2.1, 14.6, bar, 4.3),
    onion.rotateY(tau / 4).translate(18.2, 0, 3.5),
    ...[-1, 1].map(v => turn([[0, -9.6], [.6, -9.6], [.6, 9.6], [0, 9.6]], 10).rotateY(tau / 4).translate(0, v * bar[0], bar[1])),
  ];
  finish('case', gold, [...set(bodywork), strap.buckle, strap.tongue], .95, .19);
  const sunk = turn([[0, 4.9], [3.3, 4.9], [3.3, 5.02], [3.1, 5.06], ...range(17, i => [3.02 - i * .17, i % 2 ? 4.985 : 5.015]), [0, 5]], 56).translate(0, -7.2, 0);
  finish('dial', '#f3ecdd', set([face(16.05, 4.95), sunk, turn([[16.05, 4.9], [16.05, 5.9], [15.75, 5.9], [15.25, 4.9]], 96)]), .05, .45);
  // Slim applied batons, doubled at 12, over a printed minute track.
  const applied = range(12, i => i).flatMap(i => i ? [dialled(marker(.72, i % 3 ? 3 : 3.9, 4.95), i / 12, i % 3 ? 12 : 11.6)]
    : [-.6, .6].map(x => dialled(marker(.72, 3.9, 4.95).translate(x, 0, 0), 0, 11.6)));
  finish('indices', '#c79a55', set([...applied, turn([[0, 5.3], [.75, 5.3], [.75, 6.2], [.5, 6.35], [0, 6.35]], 32)]), .9, .2);
  // Each hand is a draw of its own, so the watch can be set.
  const now = clock(options.time), frame = place.clone().multiply(seat.matrix), axis = point(0, 0, 1).transformDirection(frame);
  for (const [key, shape, tint, centre] of [['hour', dauphine(8.6, 2.2, 1.05, 5.36, .3), '#c79a55', 0],
    ['minute', dauphine(13, 2.6, .85, 5.72, .28), '#c79a55', 0], ['second', dauphine(2.5, .9, .2, 5.09, .07), '#2c3f63', -7.2]]) {
    const hand = finish(key, tint, set([shape.rotateZ(-now[key]).translate(0, centre, 0)]), .9, .2);
    turning(hand, key, point(0, centre, 0).applyMatrix4(frame).multiplyScalar(.001), axis, now[key]);
  }
  finish('print', '#3a3029', set([...range(60, i => dialled(print(i % 5 ? .12 : .24, i % 5 ? .6 : .8, 5.01), i / 60, 14.4)),
    ...range(12, i => dialled(print(i % 3 ? .1 : .18, i % 3 ? .4 : .6, 5.07), i / 12, 2.75).translate(0, -7.2, 0))]), 0, .6);
  crystal(finish, set, 16, 4.8, 6.1, 1.5);
}

export const parts = {
  tennis_bracelet: worn('tennis_bracelet', tennis), chain_bracelet: worn('chain_bracelet', chain),
  cuff_bracelet: worn('cuff_bracelet', cuff), beaded_bracelet: worn('beaded_bracelet', beads), dress_watch: worn('dress_watch', dress, ['time', 'readings']),
};
// New builds of original parts, under the ids they have always had.
export const classics = { bracelet: worn('bracelet', enamelled) };
// The left forearm held out with 12 o'clock up, as one reads a watch.
const reading = { surfaceY: 0, joints: {
  shoulder_l: { raise: 70, abduct: 60, twist: -90 }, elbow_l: { flex: 40 }, shoulder_r: { abduct: 12 }, elbow_r: { flex: 7 },
} };
const dial = { at: 'wrist_l', pose: reading, offset: [-.023, .017, -.007], az: -86, el: 26, height: .07 };
const buckle = { at: 'wrist_l', pose: reading, offset: [.02, .01, -.012], az: 96, el: -14, height: .075 };
const watch = { shot: dial, shots: [dial, buckle] };
const back = { at: 'wrist_l', offset: [.012, .011, .003], az: 64, el: 14, height: .068 };
const clasp = { at: 'wrist_l', pose: reading, offset: [.016, 0, -.012], az: 92, el: -32, height: .068 };
const bracelet = { shot: back, shots: [back, clasp] };
export const catalog = [
  { id: 'bracelet', label: 'Enamel cuff', group: 'wrist', family: 'female', ...bracelet },
  { id: 'tennis_bracelet', label: 'Tennis bracelet', group: 'wrist', family: 'female', ...bracelet },
  { id: 'chain_bracelet', label: 'Cable chain bracelet', group: 'wrist', family: 'female', ...bracelet },
  { id: 'cuff_bracelet', label: 'Hammered cuff', group: 'wrist', family: 'female', ...bracelet },
  { id: 'beaded_bracelet', label: 'Stone bead bracelet', group: 'wrist', family: 'male', ...bracelet },
  { id: 'dress_watch', label: 'Dress watch', group: 'wrist', family: 'male', ...watch },
];
