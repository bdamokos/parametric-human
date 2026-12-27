// Earrings. The landmark of an ear socket sits at the front of the lobe's lower
// edge, so each part first measures the lobe and the rim of the ear above it.
// Everything is built for the left ear, with +X out from the head, and
// mirrored for the right one.
import { BufferGeometry, Float32BufferAttribute, MathUtils, Matrix4, Ray, ShapeUtils, SphereGeometry, TorusGeometry, Vector2 } from 'three';
import { contract } from '../contract.mjs';
import { hangs } from './hang.mjs';
import { gold, part, point, sea, tau, tube } from './kit.mjs';

const { skin } = contract.asset.materials, { lerp, smoothstep } = MathUtils;
const measure = (socket, material) => material === skin;
const up = point(0, 1, 0);
// A level direction, `turn` radians from straight ahead towards the side.
const heading = turn => point(Math.sin(turn), 0, Math.cos(turn));
const along = (origin, ...steps) => {
  const p = origin.clone();
  for (let i = 0; i < steps.length; i += 2) p.addScaledVector(steps[i], steps[i + 1]);
  return p;
};
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));

export function measureEar(surfaces, side) {
  const faces = [], ray = new Ray(), hit = point(0, 0, 0), columns = new Map(), column = (y, z) => Math.floor(y / 2) * 4096 + Math.floor(z / 2);
  for (const { vertices, index } of surfaces) {
    const placed = vertices.map(p => point(side * p.x, p.y, p.z));
    for (let k = 0; k < index.length; k += 3) {
      const face = [placed[index[k]], placed[index[k + 1]], placed[index[k + 2]]];
      if (!face.some(p => p.lengthSq() < 75 * 75)) continue;
      const centre = point(0, 0, 0).add(face[0]).add(face[1]).add(face[2]).divideScalar(3);
      const entry = { face, centre, reach: Math.sqrt(Math.max(...face.map(p => p.distanceToSquared(centre)))) + 1e-3 };
      faces.push(entry);
      // Most rays run level from the side. Each meets the faces of one column.
      const [y0, y1, z0, z1] = [[1, Math.min], [1, Math.max], [2, Math.min], [2, Math.max]].map(([axis, most]) => most(...face.map(p => p.getComponent(axis))));
      for (let y = Math.floor(y0 / 2) * 2; y <= y1; y += 2) for (let z = Math.floor(z0 / 2) * 2; z <= z1; z += 2) {
        const key = column(y, z);
        if (!columns.has(key)) columns.set(key, []);
        columns.get(key).push(entry);
      }
    }
  }
  // Distances to the skin along a ray, nearest first.
  function cast(origin, direction, limit = Infinity, among = faces) {
    ray.origin.copy(origin);
    ray.direction.copy(direction);
    const distances = [];
    for (const { face, centre, reach } of among) {
      if (ray.distanceSqToPoint(centre) <= reach * reach && ray.intersectTriangle(...face, false, hit)) distances.push(hit.distanceTo(origin));
    }
    return distances.filter(d => d < limit).sort((a, b) => a - b);
  }
  const inwards = point(-1, 0, 0);
  // The outermost skin at a height and depth, or null beside the head.
  function outer(y, z) {
    const [distance] = cast(point(40, y, z), inwards, 80, columns.get(column(y, z)) ?? []);
    return distance === undefined ? null : 40 - distance;
  }
  // The free edge of the ear at a height. Coming from behind, the outermost
  // skin steps out from the head to the ear there.
  function edge(y) {
    let last = outer(y, -34);
    for (let z = -33.6; z < 8; z += .4) {
      const x = outer(y, z);
      if (x !== null && last !== null && x - last > 4) return point(x, y, z);
      last = x ?? last;
    }
    return point(0, y, -9);
  }
  function normal(y, z) {
    const at = (dy, dz) => outer(y + dy, z + dz) ?? 0;
    return point(2.4, at(-1.2, 0) - at(1.2, 0), at(0, -1.2) - at(0, 1.2)).normalize();
  }
  // Where a piercing goes: `height` above the lower edge of the lobe, `inset`
  // in front of its rear edge.
  function pierce(height, inset) {
    const p = point(0, height, 0);
    for (let pass = 0; pass < 3; pass++) {
      p.z = edge(p.y).z + inset;
      let low = p.y;
      while (low > p.y - 12 && (outer(low - .25, p.z) ?? -Infinity) > (outer(low, p.z) ?? 0) - 4) low -= .25;
      p.y = (low > p.y - 12 ? low : 0) + height;
    }
    p.x = outer(p.y, p.z) ?? 0;
    return p;
  }
  // How far along a path from inside the flesh the last skin is, as a share of
  // the path.
  function leaves(path) {
    let last = 0;
    for (let i = 0; i + 1 < path.length; i++) {
      const step = path[i + 1].clone().sub(path[i]), length = step.length();
      const distances = cast(path[i], step.normalize(), length);
      if (distances.length) last = (i + distances.at(-1) / length) / (path.length - 1);
    }
    return last;
  }
  return { faces, cast, outer, edge, normal, pierce, leaves };
}

// Outlines to sweep, as [across, out] pairs: a round wire, flat stock with
// chamfered edges, and the same stock with a channel cut along its outside.
const wire = (d, n = 20) => range(n, i => [Math.cos(tau * i / n) * d / 2, Math.sin(tau * i / n) * d / 2]);
const stock = (w, t, c) => [
  [w / 2, c - t / 2], [w / 2, t / 2 - c], [w / 2 - c, t / 2], [c - w / 2, t / 2],
  [-w / 2, t / 2 - c], [-w / 2, c - t / 2], [c - w / 2, -t / 2], [w / 2 - c, -t / 2],
];
const channel = (w, t, c, gap, floor) =>
  stock(w, t, c).toSpliced(3, 0, [gap / 2, t / 2], [gap / 2 - .08, floor], [.08 - gap / 2, floor], [-gap / 2, t / 2]);

// Sweep an outline along points in a plane with normal `across`. Ends are
// round, flat with a small chamfer, or left open against another piece. `size(i)`
// scales the outline at a point.
function sweep(points, across, shape, { closed = false, end = 'round', size = () => 1 } = {}) {
  const n = points.length, rings = [], half = Math.max(...shape.map(([, b]) => b));
  const ring = (p, forward, scale = 1, shift = 0) => {
    const out = forward.clone().cross(across).normalize(), q = along(p, forward, shift);
    rings.push(shape.map(([a, b]) => along(q, across, a * scale, out, b * scale)));
  };
  const forward = points.map((_, i) => {
    const a = points[closed ? (i + n - 1) % n : Math.max(0, i - 1)], b = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    return b.clone().sub(a).normalize();
  });
  const caps = closed || end === 'open' ? [] : end === 'flat' ? [[1 - .12 / half, .12]]
    : [.2, .55, .8, .95].map(scale => [scale, half * Math.sqrt(1 - scale * scale)]);
  for (const [scale, shift] of caps) ring(points[0], forward[0], scale * size(0), -shift);
  points.forEach((p, i) => ring(p, forward[i], size(i)));
  for (const [scale, shift] of caps.toReversed()) ring(points[n - 1], forward[n - 1], scale * size(n - 1), shift);
  const m = shape.length, indices = [];
  for (let i = 0; i < rings.length - (closed ? 0 : 1); i++) for (let j = 0; j < m; j++) {
    const a = i * m + j, b = i * m + (j + 1) % m, next = ((i + 1) % rings.length - i) * m;
    indices.push(a, b, a + next, b, b + next, a + next);
  }
  // Outlines with a groove are not convex, so triangulate the ends.
  if (caps.length) for (const [a, b, c] of ShapeUtils.triangulateShape(shape.map(([x, y]) => new Vector2(x, y)), [])) {
    const last = (rings.length - 1) * m;
    const turn = (shape[b][0] - shape[a][0]) * (shape[c][1] - shape[a][1]) - (shape[b][1] - shape[a][1]) * (shape[c][0] - shape[a][0]);
    const [p, q] = turn > 0 ? [b, c] : [c, b];
    indices.push(a, q, p, last + a, last + p, last + q);
  }
  return crisp(rings.flat(), indices);
}

// Smooth normals within `limit` radians and separate vertices across sharper
// edges, so that chamfers and facets keep their highlights.
function crisp(points, indices, limit = .5) {
  const name = p => p.toArray().map(v => Math.round(v * 1e4)).join(), around = new Map(), corners = [];
  for (let k = 0; k < indices.length; k += 3) {
    const face = [points[indices[k]], points[indices[k + 1]], points[indices[k + 2]]];
    const area = face[1].clone().sub(face[0]).cross(face[2].clone().sub(face[0])), unit = area.clone().normalize();
    if (area.lengthSq() < 1e-14) continue;
    for (const p of face) {
      const id = name(p);
      if (!around.has(id)) around.set(id, []);
      around.get(id).push({ area, unit });
      corners.push({ p, id, unit });
    }
  }
  const made = new Map(), position = [], normal = [], cosine = Math.cos(limit);
  const index = corners.map(({ p, id, unit }) => {
    const sum = point(0, 0, 0);
    for (const face of around.get(id)) if (face.unit.dot(unit) > cosine) sum.add(face.area);
    sum.normalize();
    const key = id + '/' + sum.toArray().map(v => Math.round(v * 500)).join();
    if (!made.has(key)) {
      made.set(key, made.size);
      position.push(...p.toArray());
      normal.push(...sum.toArray());
    }
    return made.get(key);
  });
  const g = new BufferGeometry().setIndex(index);
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  return g;
}

// Put a shape that faces +Z at `origin`, facing `front`.
export function framed(origin, front, above = up) {
  const x = above.clone().cross(front).normalize(), y = front.clone().cross(x);
  return new Matrix4().makeBasis(x, y, front).setPosition(origin);
}
export const place = (shape, origin, front, above) => shape.applyMatrix4(framed(origin, front, above));
export const ball = (p, r, n = 18) => new SphereGeometry(r, n, Math.ceil(n * .7)).translate(p.x, p.y, p.z);
// Turned parts: [radius, height] pairs from the foot to the top, along +Z.
export function turned(outline, n = 40) {
  const points = outline.flatMap(([r, h]) => range(n, i => point(r * Math.cos(tau * i / n), r * Math.sin(tau * i / n), h))), indices = [];
  for (let i = 0; i + 1 < outline.length; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n;
    indices.push(a, b, a + n, b, b + n, a + n);
  }
  return crisp(points, indices);
}

// Smooth points through a few corners of a curve.
function smooth(corners, steps = 8) {
  const at = i => corners[Math.min(corners.length - 1, Math.max(0, i))], points = [];
  for (let i = 0; i + 1 < corners.length; i++) for (let k = 0; k < steps; k++) {
    const t = k / steps, p = point(0, 0, 0);
    [-t + 2 * t * t - t ** 3, 2 - 5 * t * t + 3 * t ** 3, t + 4 * t * t - 3 * t ** 3, t ** 3 - t * t]
      .forEach((w, j) => p.addScaledVector(at(i + j - 1), w / 2));
    points.push(p);
  }
  return [...points, at(corners.length).clone()];
}

// An earring gets the measured ear and a `finish` that mirrors for the right.
const earring = (id, make) => part(id, ['ear_l', 'ear_r'], ({ surfaces, side, finish, figure, socket, ...rest }) => make({
  ...rest, ear: measureEar(surfaces, side),
  // Let meshes hang from `pivot`. Places and lengths are in millimetres of the
  // left ear. The solver knows what goes through the lobe at rest. Right at
  // the hole the flesh gives way.
  hang(meshes, { pivot, axis, middle, length, radius = 0, thickness = 0, reach = 0, flesh = 4, ...spec }) {
    if (figure.meta.stage !== 'adult') return null;
    const there = p => point(side * p.x, p.y, p.z), hole = there(pivot).multiplyScalar(.001);
    const lobe = p => p.distanceTo(hole) < .001 * flesh;
    return hangs(figure, { socket, meshes, pivot: hole, middle: middle && there(middle).multiplyScalar(.001), axis: axis && there(axis), length: length * .001, radius: radius * .001, thickness: thickness * .001,
      contact: reach ? { reach: reach * .001, skip: lobe } : undefined, near: .0065, ...spec });
  },
  finish(name, color, shapes, ...look) {
    if (side < 0) for (const { index, attributes: { position, normal } } of shapes) {
      for (const { array } of [position, normal]) for (let i = 0; i < array.length; i += 3) array[i] *= -1;
      for (let k = 0; k < index.array.length; k += 3) [index.array[k], index.array[k + 1]] = [index.array[k + 1], index.array[k]];
    }
    return finish(name, color, shapes, ...look);
  },
}), { measure });

// A ring that hangs in an upright plane from the piercing. Angles run from the
// top, forwards when positive.
function hoop(ear, { radius, turn, height = 5.6, inset = 5.6, depth = 1.9 }) {
  const forward = heading(turn), across = heading(turn + tau / 4), top = ear.pierce(height, inset);
  top.x -= depth;
  const out = angle => along(point(0, 0, 0), up, Math.cos(angle), forward, Math.sin(angle));
  const at = (angle, side = 0, lift = 0) => along(top, up, -radius, out(angle), radius + lift, across, side);
  // Where the middle of the wire goes through the skin, in front and behind, and
  // the way out of the lobe there.
  const [front, back] = [1, -1].map(sign => {
    const p = at(sign * 1.9 * ear.leaves(range(39, i => at(sign * 1.9 * i / 38)))), way = forward.clone().multiplyScalar(sign);
    const near = ear.normal(p.y, p.z).multiplyScalar(sign);
    return { p, way: way.lerp(near, near.dot(way) > 0 ? .5 : 0).normalize() };
  });
  return {
    across, at, out, top, front, back, middle: along(top, up, -radius),
    // The thin end of the wire, from the bar at angle `from` in front to `to` behind,
    // with a tight bend at each hole.
    post: (from, to) => smooth([at(from + .6 / radius), at(from), along(front.p, front.way, .45), along(front.p, front.way, -.9), along(back.p, back.way, -.9), along(back.p, back.way, .45), at(to), at(to - .6 / radius)], 6),
    // The holes, a little wider than the wire and in the shade.
    holes: () => [front, back].map(({ p, way }) => place(new SphereGeometry(.78, 24, 6, 0, tau, 0, .5 * Math.PI).rotateX(.5 * Math.PI).scale(1, 1.15, .09), along(p, way, -.01), way)),
    arc: (from, to, steps = 72) => range(steps + 1, i => at(from + (to - from) * i / steps)),
    // The angle at which a bar of this section is out of the flesh.
    free: (sign, w = 0, t = w) => Math.max(...[[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0]].map(([a, b]) =>
      1.9 * ear.leaves(range(39, i => at(sign * 1.9 * i / 38, a * w / 2, b * t / 2))))),
  };
}

const polish = [.95, .2];
// The holes stay in the lobe while the ring turns.
const hole = ring => ['#3a1712', ring.holes(), 0, .9];

// A round brilliant with a girdle of radius 1 at height 0, in flat facets.
export function brilliant() {
  const on = (r, h, step) => point(r * Math.cos(tau * step / 16), r * Math.sin(tau * step / 16), h);
  const table = k => on(.56, .34, 2 * k), star = k => on(.8, .21, 2 * k + 1), crown = k => on(1, .025, k);
  const girdle = k => on(1, -.025, k), main = k => on(.24, -.49, 2 * k), tip = point(0, 0, -.62), facets = [];
  for (let k = 0; k < 8; k++) {
    facets.push([point(0, 0, .34), table(k), table(k + 1)], [table(k), star(k), table(k + 1)],
      [table(k), crown(2 * k), star(k)], [table(k), star(k - 1), crown(2 * k)],
      [star(k), crown(2 * k), crown(2 * k + 1)], [star(k), crown(2 * k + 1), crown(2 * k + 2)],
      [main(k), girdle(2 * k + 1), girdle(2 * k)], [main(k), main(k + 1), girdle(2 * k + 1)],
      [main(k + 1), girdle(2 * k + 2), girdle(2 * k + 1)], [tip, main(k + 1), main(k)]);
    for (const j of [2 * k, 2 * k + 1]) facets.push([girdle(j), girdle(j + 1), crown(j + 1)], [girdle(j), crown(j + 1), crown(j)]);
  }
  return crisp(facets.flat(), range(3 * facets.length, i => i), .02);
}
// Some metalness stands in for the light that the back facets throw back.
const clear = '#f7fafc', gem = [.5, .03, { kind: 'gem' }];

// `color` is the metal. A hinged hoop with a row of stones in a bright-cut
// channel, held by shared beads.
function huggie({ ear, color = gold, finish, hang }) {
  const radius = 5.6, width = 2.7, thick = 1.7, r = .86, pitch = .1 + 2 * r;
  const ring = hoop(ear, { radius, turn: .62 }), mm = 1 / (radius + thick / 2);
  const front = ring.free(1, width, thick) + .8 / radius, back = -ring.free(-1, width, thick) - .8 / radius;
  const hinge = -2.3, plain = stock(width, thick, .22), seat = thick / 2 - .02;
  const start = front + .45 * mm, stones = range(Math.floor((2.75 - start) / (pitch * mm)), k => start + (k + .5) * pitch * mm);
  const stop = start + stones.length * pitch * mm, sheet = { end: 'flat' };
  const metal = [
    sweep(ring.arc(front, start, 3), ring.across, plain, sheet),
    sweep(ring.arc(start, stop, 48), ring.across, channel(width, thick, .22, 2 * r + .02, .24), { end: 'open' }),
    sweep(ring.arc(stop, tau + hinge - .1, 30), ring.across, plain, sheet),
    sweep(ring.arc(hinge + .1, back, 30), ring.across, plain, sheet),
  ];
  // The hinge: a knuckle in three parts around a pin.
  for (const [a, b] of [[-1.28, -.5], [-.44, .44], [.5, 1.28]]) {
    metal.push(sweep([ring.at(hinge, a), ring.at(hinge, b)], ring.out(hinge), wire(1.45, 28), sheet));
  }
  metal.push(sweep([ring.at(hinge, -1.4), ring.at(hinge, 1.4)], ring.out(hinge), wire(.5)));
  // Two beads between neighbouring stones, and at both ends of the row.
  for (let k = 0; k <= stones.length; k++) for (const side of [-.6, .6]) {
    metal.push(ball(ring.at(start + k * pitch * mm, side, seat + .06), .2, 12));
  }
  const hoops = finish('hoop', color, metal, ...polish);
  const row = finish('stones', clear, stones.map(angle => place(brilliant().scale(r, r, r), ring.at(angle, 0, seat), ring.out(angle), ring.across)), ...gem);
  const post = finish('post', color, [sweep(ring.post(front + .04, back - .04), ring.across, wire(.8))], ...polish);
  finish('hole', ...hole(ring));
  // The lobe fills most of the ring and stops it early.
  hang([hoops, row, post], { pivot: ring.front.p, middle: ring.middle, axis: ring.across, shape: 'ring', length: radius, radius, thickness: thick / 2, reach: 26,
    limits: { along: 40 * tau / 360, across: 15 * tau / 360 }, damping: .25 });
}

// `color` is the metal. A slim hoop of bevelled stock. The post is soldered into
// the front end, passes through the lobe and drops into a slot behind it, where
// a wire keeper on two pins closes over it.
function hoopLarge({ ear, color = gold, finish, hang }) {
  const radius = 22.5, ring = hoop(ear, { radius, turn: .42 }), mm = 1 / radius, width = 1.4, thick = 1.6;
  const front = ring.free(1, width, thick) + .8 * mm, back = -ring.free(-1, 2.7) - .8 * mm, seat = back - 1.1 * mm, pivot = seat - 6 * mm;
  const bar = stock(width, thick, .22), slot = channel(width, thick, .22, .94, -.45), side = width / 2 + .2;
  const keeper = smooth([
    ring.at(pivot, side), ring.at(pivot + 2 * mm, side), ring.at(seat - 1.2 * mm, side), ring.at(seat - .1 * mm, side - .03, .5),
    ring.at(seat + .05 * mm, .5, .98), ring.at(seat + .05 * mm, -.5, .98), ring.at(seat - .1 * mm, .03 - side, .5),
    ring.at(seat - 1.2 * mm, -side), ring.at(pivot + 2 * mm, -side), ring.at(pivot, -side),
  ], 2);
  const step = (tau + seat - 2 * mm - front) / 150, bow = ring.arc(front, tau + seat - 2 * mm, 150);
  const wires = finish('hoop', color, [
    // The stock is drawn out thin towards the lobe.
    sweep(bow, ring.across, bar, { end: 'flat', size: i => lerp(.62, 1, smoothstep(i * step * radius, 0, 3.2)) }),
    sweep(ring.arc(seat - 2 * mm, seat + .5 * mm, 4), ring.across, slot, { end: 'flat' }),
    tube(keeper, .2), ball(keeper[0], .34), ball(keeper.at(-1), .34),
    ...[-1, 1].map(s => sweep([ring.at(pivot, s * .4), ring.at(pivot, s * (side + .24))], ring.out(pivot), wire(.72), { end: 'flat' })),
  ], ...polish);
  const post = finish('post', color, [sweep(ring.post(front + .5 * mm, seat - 1.6 * mm), ring.across, wire(.8))], ...polish);
  finish('hole', ...hole(ring));
  // The lobe gives way to so thin a wire, and stops it in the end. The ring tips
  // far out over the neck.
  hang([wires, post], { pivot: ring.front.p, middle: ring.middle, axis: ring.across, shape: 'ring', length: radius, radius, thickness: thick / 2, reach: 75, flesh: 9, near: .01,
    limits: { along: 75 * tau / 360, across: 75 * tau / 360 }, damping: .12 });
}

// `color` is the pearl. It is drilled and glued on the peg of a small cup,
// which hangs from a hook wire by a jump ring.
function pearlDrop({ ear, color = '#e6d5c3', finish, hang }) {
  const turn = .62, forward = heading(turn), across = heading(turn + tau / 4), hole = ear.pierce(5.6, 5.6);
  hole.x -= 1.8;
  // Keep the wire in front of the whole lobe, not only of the piercing.
  const f = 1 + Math.max(...range(9, i => 12 * ear.leaves(range(2, k => along(hole, up, -5.6 * i / 8, forward, 12 * k)))));
  const b = 1 + 12 * ear.leaves([hole, along(hole, forward, -12)]);
  const at = (s, y) => along(hole, forward, s, up, y);
  // The front end of the wire turns back on itself into an open eye.
  const eye = at(f + .25, -5.5), curl = range(15, i => {
    const a = -2.6 + i * .3;
    return along(eye, forward, .72 * Math.sin(a), up, -.72 * Math.cos(a));
  });
  const hook = [...curl, ...smooth([
    at(f + 1, -4.3), at(f + .95, -2.4), at(f - .2, -.35), at(f - 1.9, .75), at(.1, 1.1),
    at(-b + 1, .4), at(-b - .6, -1.6), at(-b - 1.2, -4.6), at(-b - 1.3, -8.4), at(-b - 1.9, -11.4),
  ])];
  const r = 3.6, link = along(eye, up, -1.27), top = along(link, up, -1.27), centre = along(top, up, -r - .72);
  // The cup follows the pearl, with a rolled edge and an eyelet on top.
  const shell = (out, angles) => angles.map(a => [(r + out) * Math.sin(a), (r + out) * Math.cos(a)]);
  const spread = .46, inner = shell(.03, range(7, i => .02 + (spread - .02) * i / 6)), outer = shell(.2, range(9, i => spread * (1 - i / 8) + .16 * i / 8));
  const lip = [[.17, spread + .035], [.23, spread + .03], [.27, spread]].map(([out, a]) => shell(out, [a])[0]);
  const cup = turned([...inner, ...lip, ...outer, [.46, r + .42], [.3, r + .5]], 48);
  // The link turns in the eye with the cup and the pearl.
  const wires = finish('hook', gold, [sweep(hook, across, wire(.76))], ...polish);
  const cap = finish('cap', gold, [
    place(new TorusGeometry(.72, .19, 12, 36), link, forward),
    place(new TorusGeometry(.52, .2, 12, 32), top, across),
    place(cup, centre, up, forward),
  ], ...polish);
  // Nacre: a body that is never quite round, with faint rose and green overtones.
  const body = new SphereGeometry(r, 64, 44), { position } = body.attributes, tints = [];
  for (let i = 0; i < position.count; i++) {
    const n = point(0, 0, 0).fromBufferAttribute(position, i).divideScalar(r);
    const drift = Math.sin(3.1 * n.x + 1.7 * n.y + 4) * Math.cos(2.3 * n.z - 2.9 * n.y), ring = Math.sin(21 * n.y + 2 * drift);
    const p = n.clone().multiplyScalar(r * (1 - .004 + .004 * drift + .0012 * ring));
    position.setXYZ(i, p.x, p.y, p.z);
    tints.push(.95 + .05 * drift, .93 - .035 * drift + .008 * ring, .93 + .015 * ring - .035 * n.y);
  }
  body.computeVertexNormals();
  body.setAttribute('color', new Float32BufferAttribute(tints, 3));
  const drop = finish('pearl', color, [body.translate(...centre)], .34, .3, { kind: 'pearl', colors: true });
  const give = 30 * tau / 360;
  const held = hang([wires], { pivot: hole, axis: across, length: 6, limits: { along: give, across: give }, damping: .3 });
  if (held) hang([cap, drop], { parent: held, pivot: eye, axis: across, length: eye.y - centre.y, radius: r, reach: 40, damping: .2 });
}

// A post from `start` back through the lobe, and the friction nut behind it:
// a small plate with two scrolls.
function backing(ear, start, turn = .42) {
  const front = heading(turn), sideways = up.clone().cross(front);
  // The plate has to lie flat behind all of the flesh that it covers.
  const depth = Math.max(...range(9, i => {
    const r = i ? 1.6 : 0, p = along(start, front, -1, sideways, r * Math.cos(tau * i / 8), up, r * Math.sin(tau * i / 8));
    return 1 + 11 * ear.leaves([p, along(p, front, -11)]);
  }));
  const seat = along(start, front, -depth - .6);
  return {
    post: [sweep([start, along(seat, front, -2)], up, wire(.8))],
    nut: [
      place(turned([[0, -.2], [1.3, -.2], [1.45, -.08], [1.45, .08], [1.3, .2], [0, .2]]), seat, front),
      ...[-1, 1].map(s => place(new TorusGeometry(.58, .22, 8, 20), along(seat, front, -.75, sideways, s * .7), up, front)),
    ],
  };
}

// The foot of a setting of this radius, clear of the fullest skin under it.
function perch(ear, p, front, radius) {
  const a = up.clone().cross(front).normalize(), b = front.clone().cross(a);
  const lift = Math.max(0, ...range(12, j => {
    const q = along(p, a, radius * Math.cos(tau * j / 12), b, radius * Math.sin(tau * j / 12), front, 12);
    return 12 - (ear.cast(q, front.clone().negate(), 16)[0] ?? 12);
  }));
  return along(p, front, lift + .5);
}

// `color` is the stone. A brilliant in a bezel, with the metal burnished over
// its girdle, on a post with a friction nut.
function stud({ ear, color = sea, finish }) {
  const r = 2.2, girdle = r * .62 + .28, hole = ear.pierce(5.4, 5.8), front = ear.normal(hole.y, hole.z);
  const foot = perch(ear, hole, front, r * .8), { post, nut } = backing(ear, foot, .62);
  const cup = turned([
    [0, 0], [r * .56, 0], [r * .64, .08], [r + .12, girdle - .42], [r + .2, girdle - .2], [r + .2, girdle + .08], [r + .13, girdle + .19],
    [r + .02, girdle + .25], [r * .94, girdle + .21], [r * .97, girdle - .08], [r * .6, .16], [0, .16],
  ], 56);
  finish('setting', gold, [place(cup, foot, front), ...post, ...nut], ...polish);
  finish('stone', color, [place(brilliant().scale(r, r, r), along(foot, front, girdle), front)], ...gem);
}

// `color` is the metal. A domed band with a beaded line along each edge.
function earCuff({ ear, color = '#dcd8d1', finish }) {
  const height = 25, width = 3.2, thick = 1;
  const rim = ear.edge(height), tangent = ear.edge(height + 3).sub(ear.edge(height - 3)).normalize();
  // Look along the rim: `out` points away from the ear, `face` to the side.
  const out = point(0, 0, -1).addScaledVector(tangent, tangent.z).normalize(), face = out.clone().cross(tangent).normalize();
  if (face.x < 0) face.negate();
  const samples = [];
  for (const { face: [a, b, c] } of ear.faces) for (const [p, q] of [[a, b], [b, c], [c, a]]) for (let k = 0; k < 6; k++) {
    const d = p.clone().lerp(q, k / 6).sub(rim);
    if (Math.abs(d.dot(tangent)) < width / 2 + .4) samples.push([d.dot(out), d.dot(face)]);
  }
  // The smallest round band over the outer 4 mm of the rim.
  const flange = samples.filter(([o, f]) => o > -3.6 && f > -8 && f < 5);
  let best = { radius: flange.length ? Infinity : 3.6, o: -2, f: -2 };
  if (flange.length) for (let o = -4.5; o <= 0; o += .25) for (let f = -6; f <= 2; f += .25) {
    const radius = Math.max(...flange.map(([a, b]) => Math.hypot(a - o, b - f)));
    if (radius < best.radius) best = { radius, o, f };
  }
  const centre = along(rim, out, best.o, face, best.f), radius = best.radius + .3 + thick / 2;
  const at = angle => along(centre, out, radius * Math.cos(angle), face, radius * Math.sin(angle));
  // Close the band as far as the skin allows on the front and at the back.
  const reach = sign => {
    const near = [];
    for (let a = 0; a < 2.5; a += .05) {
      const p = at(sign * a), d = p.clone().sub(rim), o = d.dot(out), f = d.dot(face);
      if (samples.some(([x, y]) => Math.hypot(x - o, y - f) < thick / 2 + .2)) break;
      near.push(a);
    }
    return Math.max(near.at(-1) ?? 0, .6);
  };
  const from = -reach(-1), to = reach(1), arc = (a, b, n) => range(n + 1, i => at(a + (b - a) * i / n)), mm = 1 / (radius + thick / 2);
  const grains = Math.round((to - from - .8 * mm) / (.42 * mm)), w = width / 2, t = thick / 2;
  // A shallow groove beside each edge holds the beading.
  const section = [[w, .18 - t], [w, t - .16], [w - .14, t], [w - .24, t], [w - .34, t - .14], [w - .68, t - .14], [w - .78, t - .02], [.62, t + .12], [.36, t + .25],
    [.12, t + .31], [-.12, t + .31], [-.36, t + .25], [-.62, t + .12], [.78 - w, t - .02], [.68 - w, t - .14], [.34 - w, t - .14], [.24 - w, t], [.14 - w, t], [-w, t - .16], [-w, .18 - t], [.18 - w, -t], [w - .18, -t]];
  const beads = range(2 * grains + 2, i => {
    const a = from + .4 * mm + (to - from - .8 * mm) * (i >> 1) / grains;
    const p = along(at(a), out, (t - .06) * Math.cos(a), face, (t - .06) * Math.sin(a), tangent, (i % 2 ? 1 : -1) * (w - .51));
    return ball(p, .22, 10);
  });
  finish('cuff', color, [sweep(arc(from, to, 56), out.clone().cross(face), section, { end: 'flat' }), ...beads], .95, .26);
}

// `color` is the stones.
function earClimber({ ear, color = clear, finish }) {
  const sizes = [1.45, 1.35, 1.25, 1.15, 1.05, .95, .85], hole = ear.pierce(4.2, 7.7);
  // Sweep round from the middle of the lobe, then follow the rim upwards.
  const track = range(64, i => {
    const y = hole.y + i * .4, z = ear.edge(y).z + 3.3 + 4.4 * Math.exp(-i / 9);
    return point(ear.outer(y, z) ?? 0, y, z);
  });
  // Facet edges of the skin must not shake the line.
  for (let pass = 0; pass < 12; pass++) for (let i = 1; i + 1 < track.length; i++) {
    track[i].lerp(track[i - 1].clone().add(track[i + 1]).multiplyScalar(.5), .5);
  }
  const seats = [];
  let i = 0, walked = 0, wanted = 0;
  for (const [k, r] of sizes.entries()) {
    if (k) wanted += sizes[k - 1] + r + .55;
    while (walked < wanted && i + 2 < track.length) walked += track[i].distanceTo(track[++i]);
    const p = track[i], front = ear.normal(p.y, p.z);
    front.add(ear.normal(p.y + 2, p.z)).add(ear.normal(p.y - 1, p.z)).normalize();
    const a = up.clone().cross(front).normalize(), b = front.clone().cross(a);
    seats.push({ r, front, a, b, p: perch(ear, p, front, r + .45) });
  }
  const metal = [], stones = [];
  for (const { r, front, a, b, p } of seats) {
    const girdle = along(p, front, r * .62 + .22);
    // An open cup, so that light comes back through the stone.
    metal.push(place(turned([[0, 0], [r * .7, 0], [r + .13, r * .56], [r + .13, r * .66], [r + .06, r * .72], [r - .04, r * .62], [r * .6, .1], [0, .1]]), p, front));
    for (let j = 0; j < 4; j++) {
      const angle = tau * (j + .5) / 4, rim = along(girdle, a, (r + .02) * Math.cos(angle), b, (r + .02) * Math.sin(angle));
      metal.push(sweep([along(rim, front, -.35), along(rim, front, r * .16)], along(point(0, 0, 0), a, -Math.sin(angle), b, Math.cos(angle)), wire(.34, 12)),
        ball(along(rim, front, r * .18), .2, 12));
    }
    stones.push(place(brilliant().scale(r, r, r), girdle, front));
  }
  // Short links between the cups, from wall to wall.
  for (let k = 0; k + 1 < seats.length; k++) {
    const a = seats[k], b = seats[k + 1], from = along(a.p, a.front, a.r * .34), to = along(b.p, b.front, b.r * .34);
    const step = to.clone().sub(from).normalize();
    metal.push(sweep([along(from, step, a.r * .8), along(to, step, -b.r * .8)], a.front.clone().cross(step).normalize(), wire(.7)));
  }
  const { post, nut } = backing(ear, seats[1].p, .62);
  finish('setting', gold, metal, ...polish);
  finish('stones', color, stones, ...gem);
  finish('post', gold, post, ...polish);
  finish('nut', gold, nut, ...polish);
}

export const parts = Object.fromEntries(Object.entries({
  hoop_large: hoopLarge, huggie, pearl_drop: pearlDrop, ear_cuff: earCuff, ear_climber: earClimber,
}).map(([id, make]) => [id, earring(id, make)]));
// This family's version of a part that `classic.mjs` also has.
export const classics = { stud: earring('stud', stud) };

const close = { at: 'ear_l', offset: [0, .012, 0], az: 68, height: .085 };
const pair = id => ({ at: 'ear_l', offset: [-.03, 0, .02], az: 32, height: .2, wear: [{ id, socket: 'ear_r' }] });
const entry = (id, label, family, shot, ...more) => ({ id, label, group: 'ears', family, shot, shots: [shot, ...more] });
export const catalog = [
  entry('stud', 'Gem stud', 'female', close, pair('stud')),
  entry('hoop_large', 'Slim hoop', 'female', { ...close, offset: [0, -.008, 0], height: .12 }, pair('hoop_large')),
  entry('huggie', 'Pavé huggie', 'female', { ...close, az: 60 }),
  entry('pearl_drop', 'Pearl drop', 'female', close, pair('pearl_drop')),
  entry('ear_cuff', 'Beaded ear cuff', 'male', { ...close, offset: [0, .02, 0], az: 82, hair: { id: 'short', color: '#2e211c' } }),
  entry('ear_climber', 'Stone climber', 'female', close),
];
