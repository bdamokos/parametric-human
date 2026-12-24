// Multisport and running watches with satellite navigation, keyed by library id, and their
// catalog entries. A watch is modelled in wrist axes, in millimetres: X is the
// 3 o'clock direction of the display, Y is 12 o'clock and Z leaves the back of
// the wrist. The display is a picture drawn here, pixel by pixel, so it needs
// no canvas and can be redrawn for another time.
//
// Options: `time` (see `clock` in kit.mjs; the display shows its hours,
// minutes, seconds, weekday and day), `color` for the strap, `metal` for the
// bezel and hardware, `accent`, and `readings` for the other values on the
// display. `setWatchTime(root, time, readings)` changes them later; a reading
// left out keeps its value.
//   multisport_watch  heartRate  beats per minute (58)
//                     steps      steps today (6482)
//                     stepGoal   steps that fill the left gauge (10000)
//                     sunrise    'HH:MM' (07:42)
//                     battery    percent, on the right gauge and the cell (86)
//   running_watch     heartRate  beats per minute (142)
//                     distance   kilometres run this week (42.6)
//                     pace       seconds per kilometre, or 'M:SS' (292)
import {
  BufferGeometry, CatmullRomCurve3, Color, DataTexture, Float32BufferAttribute, LinearFilter,
  LinearMipmapLinearFilter, Matrix4, SRGBColorSpace, Vector3,
} from 'three';
import { clock, part, point, section, tau } from './kit.mjs';

const { abs, asin, atan2, ceil, cos, exp, floor, hypot, max, min, round, sign, sin, sqrt } = Math;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const clamp = (v, low = 0, high = 1) => min(high, max(low, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (v, from, to) => {
  const t = clamp((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const degrees = tau / 360;
// A point on the dial, clockwise from twelve.
const dial = (angle, r) => [r * sin(angle), r * cos(angle)];

// ------------------------------------------------------------------ shapes

// Triangles with shared corners, split wherever faces meet at more than
// `crease` degrees: chamfers stay crisp and turned surfaces smooth, here and in
// a renderer that rebuilds the normals from the shared corners.
function solid(points, faces, { crease = 34, closed = true, uv } = {}) {
  const a = new Vector3(), b = new Vector3(), normals = [], kept = [], around = points.map(() => []);
  let volume = 0;
  for (const face of faces) {
    const [p, q, r] = face.map(i => points[i]);
    const normal = a.subVectors(q, p).cross(b.subVectors(r, p)).clone(), area = normal.length();
    if (area < 1e-9) continue;
    volume += normal.dot(p);
    for (const i of face) around[i].push(kept.length);
    kept.push(face);
    normals.push(normal.divideScalar(area));
  }
  const positions = [], uvs = [], index = kept.map(() => [0, 0, 0]), limit = cos(crease * degrees);
  around.forEach((touching, id) => {
    const groups = [];
    for (const f of touching) {
      const group = groups.find(g => normals[g[0]].dot(normals[f]) > limit) ?? groups[groups.push([]) - 1];
      group.push(f);
    }
    for (const group of groups) {
      for (const f of group) index[f][kept[f].indexOf(id)] = positions.length / 3;
      positions.push(...points[id].toArray());
      if (uv) uvs.push(...uv(points[id]));
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  if (uv) geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index.flatMap(([p, q, r]) => closed && volume < 0 ? [p, r, q] : [p, q, r]));
  geometry.computeVertexNormals();
  return geometry;
}

// Join rings of equal length. `closed` joins the last ring to the first,
// `wrap` the last point of a ring to its first. Open ends get flat caps.
function loft(rings, { closed = false, wrap = true, ...options } = {}) {
  const n = rings[0].length, points = rings.flat(), faces = [];
  for (let i = 0; i < rings.length - (closed ? 0 : 1); i++) for (let j = 0; j < n - (wrap ? 0 : 1); j++) {
    const next = (i + 1) % rings.length * n, a = i * n + j, b = i * n + (j + 1) % n;
    faces.push([a, next + j, b], [b, next + j, next + (j + 1) % n]);
  }
  if (!closed) for (let j = 1; j < n - 1; j++) {
    const last = (rings.length - 1) * n;
    faces.push([0, j, j + 1], [last, last + j + 1, last + j]);
  }
  return solid(points, faces, options);
}

// A lathe about Z. `profile` lists [radius, z, mark] from axis to axis or, when
// it starts off the axis, around a closed cross-section. `bend` may move a point.
function turn(profile, segments, bend = (x, y, z) => point(x, y, z), options) {
  const rings = range(segments, i => profile.map(([r, z, mark]) => bend(r * cos(tau * i / segments), r * sin(tau * i / segments), z, mark)));
  return loft(rings, { closed: true, wrap: profile[0][0] > 0, ...options });
}

// Carry a flat section along a path that lies in the plane across `axis`.
function sweep(path, outline, axis, send = p => p, options) {
  return loft(path.map((p, i) => {
    const side = path[min(i + 1, path.length - 1)].clone().sub(path[max(i - 1, 0)]).cross(axis).normalize();
    return outline.map(([u, v]) => send(p.clone().addScaledVector(side, u).addScaledVector(axis, v)));
  }), options);
}

// A chamfered rectangle, and a path with its corners cut round.
const slab = (w, h, c) => [[-w / 2 + c, -h / 2], [w / 2 - c, -h / 2], [w / 2, -h / 2 + c], [w / 2, h / 2 - c],
  [w / 2 - c, h / 2], [-w / 2 + c, h / 2], [-w / 2, h / 2 - c], [-w / 2, -h / 2 + c]];
function rounded(corners, radius, steps = 5) {
  return corners.flatMap((p, i) => {
    if (!i || i === corners.length - 1) return [p];
    const from = p.clone().add(corners[i - 1].clone().sub(p).setLength(radius)), to = p.clone().add(corners[i + 1].clone().sub(p).setLength(radius));
    return range(steps + 1, k => {
      const t = k / steps;
      return from.clone().multiplyScalar((1 - t) ** 2).addScaledVector(p, 2 * t * (1 - t)).addScaledVector(to, t * t);
    });
  });
}

// Faces added one by one. `out` is any vector that leaves the surface there.
function builder() {
  const points = [], faces = [], a = new Vector3(), b = new Vector3();
  function face(i, j, k, out) {
    const inward = a.subVectors(points[j], points[i]).cross(b.subVectors(points[k], points[i])).dot(out) < 0;
    faces.push(inward ? [i, k, j] : [i, j, k]);
  }
  return {
    points, face,
    add: p => points.push(p) - 1,
    quad(i, j, k, l, out) {
      face(i, j, k, out);
      face(i, k, l, out);
    },
    shape: options => solid(points, faces, { closed: false, ...options }),
  };
}

// Fill the gap between two loops around one centre. Both list { id, angle }.
function bridge(mesh, outer, inner, out) {
  const sorted = loop => loop.map(({ id, angle }) => ({ id, angle: (angle % tau + tau) % tau })).sort((p, q) => p.angle - q.angle);
  const a = sorted(outer), b = sorted(inner), next = (loop, i) => loop[(i + 1) % loop.length].angle + (i + 1 === loop.length ? tau : 0);
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && (j === b.length || next(a, i) <= next(b, j))) mesh.face(a[i].id, a[++i % a.length].id, b[j % b.length].id, out);
    else mesh.face(b[j].id, b[++j % b.length].id, a[i % a.length].id, out);
  }
}

// A screw head with a hexagonal socket, its top at z = 0: the head, then the
// walls and floor of the socket, which stay in shadow.
function socketHead(r, sides, depth = 1) {
  if (sides < 12) return [turn([[0, -.7], [r, -.7], [r, -.1], [r * .9, 0], [0, 0]], sides)];
  const head = builder(), socket = builder(), up = point(0, 0, 1), key = r * .56;
  const ring = (mesh, n, radius, z) => range(n, k => ({ id: mesh.add(point(radius * cos(tau * k / n), radius * sin(tau * k / n), z)), angle: tau * k / n }));
  const rim = ring(head, sides, r * .9, 0), skirt = ring(head, sides, r, -r * .1), foot = ring(head, sides, r, -.7), mouth = ring(head, 6, key, 0);
  bridge(head, rim, mouth, up);
  for (let k = 0; k < sides; k++) {
    const l = (k + 1) % sides, away = point(cos(tau * (k + .5) / sides), sin(tau * (k + .5) / sides), .3);
    head.quad(rim[k].id, rim[l].id, skirt[l].id, skirt[k].id, away);
    head.quad(skirt[k].id, skirt[l].id, foot[l].id, foot[k].id, away);
  }
  const top = ring(socket, 6, key, 0), floor = ring(socket, 6, key * .8, -depth);
  for (let k = 0; k < 6; k++) {
    const l = (k + 1) % 6;
    socket.quad(top[k].id, top[l].id, floor[l].id, floor[k].id, point(-cos(tau * (k + .5) / 6), -sin(tau * (k + .5) / 6), 0));
    if (k > 0 && k < 5) socket.face(floor[0].id, floor[k].id, floor[l].id, up);
  }
  return [head.shape(), socket.shape()];
}

// ------------------------------------------------------------------ the fit

// Seat a case on the back of the wrist. `yc` is the place of its centre along
// the forearm and `feet(x, y)` the height of its underside above the caseback.
// Returns the wrist-to-socket matrix and the case-to-wrist matrix: the case
// leans with the taper of the forearm and rests on the highest skin below it.
function seat(surfaces, side, yc, edges, feet, clearance) {
  const skin = surfaces.flatMap(({ vertices }) => vertices).filter(p => abs(p.y - yc) < 36)
    .map(p => point(side * (p.y - yc), -p.z, -side * p.x)).filter(p => p.z > 0).concat(edges.flat().filter(p => p.z > 0));
  const crest = edge => max(...edge.map(p => p.z));
  const slope = (crest(edges[2]) - crest(edges[0])) / (edges[2][0].x - edges[0][0].x);
  const x = point(1, 0, slope).normalize(), y = point(0, 1, 0), z = x.clone().cross(y), origin = point(0, 0, crest(edges[1]));
  for (let pass = 0; pass < 3; pass++) {
    let rise = -Infinity;
    for (const p of skin) {
      const d = p.clone().sub(origin), foot = feet(d.dot(x), d.y);
      if (foot !== null) rise = max(rise, d.dot(z) - foot + clearance);
    }
    origin.z += rise / z.z;
  }
  return new Matrix4().makeBasis(x, y, z).setPosition(origin);
}

// The measured wrist under the two edges and the middle of a strap: loops of
// points in wrist axes, `out` millimetres off the skin.
function wristLoops(surfaces, side, yc, reach) {
  const cuts = [-reach, 0, reach].map(x => [x, section(surfaces, yc + side * x, 3, 0)]);
  return out => {
    const [low, middle, high] = cuts.map(([x, outline]) => outline(out).map(p => point(x, -p.z, -side * p.x)));
    // Skin that swells between the edges lifts both of them.
    middle.forEach((p, i) => {
      const a = hypot(low[i].y, low[i].z), b = hypot(high[i].y, high[i].z), swell = max(0, hypot(p.y, p.z) - (a + b) / 2);
      low[i].set(low[i].x, low[i].y * (1 + swell / a), low[i].z * (1 + swell / a));
      high[i].set(high[i].x, high[i].y * (1 + swell / b), high[i].z * (1 + swell / b));
    });
    return [low, middle, high];
  };
}

// A strap pulled taut from the 6 o'clock bar, around the inside of the wrist,
// to the 12 o'clock bar. `bars` gives both ends of each bar. Returns its
// length and `at(s)`: the centre line p, the tangent t, the direction a across
// the strap and the normal n that leaves the wrist.
function strapTrack([low, , high], bars) {
  const turnOf = (o, p, q) => (p.y - o.y) * (q.z - o.z) - (p.z - o.z) * (q.y - o.y), stations = 260;
  const edges = [low, high].map((loop, k) => {
    const [six, twelve] = bars.map(bar => bar[k]);
    const first = loop.indexOf(loop.reduce((p, q) => turnOf(six, p, q) < 0 ? q : p));
    const last = loop.indexOf(loop.reduce((p, q) => turnOf(twelve, p, q) > 0 ? q : p));
    const way = loop.reduce((sum, p, i) => sum + turnOf(point(0, 0, 0), p, loop[(i + 1) % loop.length]), 0) > 0 ? 1 : -1;
    const line = [six];
    for (let i = first; ; i = (i + way + loop.length) % loop.length) {
      line.push(loop[i]);
      if (i === last) break;
    }
    const curve = new CatmullRomCurve3([...line, twelve], false, 'centripetal');
    curve.arcLengthDivisions = 900;
    return curve.getSpacedPoints(stations);
  });
  const frames = range(stations + 1, i => ({ p: edges[0][i].clone().lerp(edges[1][i], .5), a: edges[1][i].clone().sub(edges[0][i]).normalize(), s: 0 }));
  frames.forEach((f, i) => {
    if (i) f.s = frames[i - 1].s + f.p.distanceTo(frames[i - 1].p);
    f.t = frames[min(i + 1, stations)].p.clone().sub(frames[max(i - 1, 0)].p).normalize();
    f.a.addScaledVector(f.t, -f.a.dot(f.t)).normalize();
    f.n = f.t.clone().cross(f.a);
  });
  const length = frames[stations].s;
  function at(s) {
    const guess = clamp(floor(s / length * stations), 0, stations - 1);
    let i = guess;
    while (i > 0 && frames[i].s > s) i--;
    while (i < stations - 1 && frames[i + 1].s < s) i++;
    const f = frames[i], g = frames[i + 1], k = (s - f.s) / (g.s - f.s);
    const blend = key => f[key].clone().lerp(g[key], k);
    return { p: blend('p'), t: blend('t').normalize(), a: blend('a').normalize(), n: blend('n').normalize() };
  }
  return { length, at };
}

// One piece of a strap from `from` to `to` along the track: a flat band with
// rounded edges, `lift(s)` off the track, pierced at `holes`. A narrow strip
// down the middle carries the holes, so the faces around them stay short.
function ribbon(track, { from, to, width, thick, lift = () => 0, holes = [], pitch = 6, bore = 1, cells = 4, sides = 12, corners = 2, chamfer = 0 }) {
  const mesh = builder(), half = thick / 2, step = pitch / cells, anchor = holes.length ? holes[0] - pitch / 2 : from, stations = [from];
  for (let k = ceil((from + 1e-3 - anchor) / step); anchor + k * step < to - 1e-3; k++) stations.push(anchor + k * step);
  stations.push(to);
  const centre = s => {
    const f = track.at(s);
    return f.p.addScaledVector(f.n, lift(s));
  };
  const place = (s, u, h) => {
    const f = track.at(s);
    return mesh.add(f.p.addScaledVector(f.a, u).addScaledVector(f.n, h + lift(s)));
  };
  const loops = stations.map(s => {
    const b = width(s) / 2, rail = min(1.5, b * .45), e = min(.85, half * .7, rail * .9), c = b - rail, w = min(bore + 1.3, c * .6), loop = [[c, half]];
    for (const q of [0, 1, 2, 3]) {
      if (q === 2) loop.push([c, -half], [w, -half], [-w, -half], [-c, -half]);
      const cx = (q < 2 ? 1 : -1) * (b - e), cy = (q % 3 ? -1 : 1) * (half - e);
      for (let k = 0; k <= corners; k++) loop.push([cx + e * cos(tau / 4 * (1 - q - k / corners)), cy + e * sin(tau / 4 * (1 - q - k / corners))]);
    }
    loop.push([-c, half], [-w, half], [w, half]);
    return { w, ids: loop.map(([u, h]) => place(s, u, h)) };
  });
  const m = loops[0].ids.length, under = 2 * corners + 3;
  const find = s => stations.findIndex(v => abs(v - s) < 1e-4);
  const pierced = holes.map(s => ({ s, first: find(s - pitch / 2), last: find(s + pitch / 2) })).filter(cell => cell.first >= 0 && cell.last > cell.first);
  const open = new Set(pierced.flatMap(cell => range(cell.last - cell.first, k => cell.first + k)));
  const patch = (ids, from) => {
    const out = ids.reduce((sum, id) => sum.add(mesh.points[id]), point(0, 0, 0)).divideScalar(ids.length).sub(from);
    if (ids.length === 4) mesh.quad(...ids, out);
    else mesh.face(...ids, out);
  };
  for (let i = 0; i < stations.length - 1; i++) {
    const a = loops[i].ids, b = loops[i + 1].ids, middle = centre((stations[i] + stations[i + 1]) / 2);
    for (let j = 0; j < m; j++) {
      const k = (j + 1) % m;
      if (open.has(i) && (j === m - 2 || j === under + 1)) continue;
      patch([a[j], a[k], b[k], b[j]], middle);
    }
  }
  for (const [i, s, way] of [[0, from, -1], [stations.length - 1, to, 1]]) {
    const out = track.at(s).t.multiplyScalar(way), { ids } = loops[i];
    for (let j = 1; j < m - 1; j++) mesh.face(ids[0], ids[j], ids[j + 1], out);
  }
  for (const { s, first, last } of pierced) {
    const axis = centre(s), normal = track.at(s).n, walls = [];
    for (const face of [1, -1]) {
      const [left, right] = face > 0 ? [m - 2, m - 1] : [under + 2, under + 1];
      const edge = range(last - first + 1, k => first + k).flatMap(i => [[left, -1], [right, 1]].map(([j, u]) =>
        ({ id: loops[i].ids[j], angle: atan2(u * loops[i].w, stations[i] - s) })));
      const ring = (r, h) => range(sides, k => ({ id: place(s + r * cos(tau * k / sides), r * sin(tau * k / sides), face * h), angle: tau * k / sides }));
      const mouth = ring(bore + chamfer, half);
      bridge(mesh, edge, mouth, normal.clone().multiplyScalar(face));
      const throat = chamfer ? ring(bore, half - chamfer) : mouth;
      if (chamfer) for (let k = 0; k < sides; k++) {
        const ids = [mouth[k].id, mouth[(k + 1) % sides].id, throat[(k + 1) % sides].id, throat[k].id];
        mesh.quad(...ids, axis.clone().addScaledVector(normal, face * half).sub(mesh.points[ids[0]]));
      }
      walls.push(throat);
    }
    // The walls face the middle of the hole.
    for (let k = 0; k < sides; k++) {
      const ids = [walls[0][k].id, walls[0][(k + 1) % sides].id, walls[1][(k + 1) % sides].id, walls[1][k].id];
      mesh.quad(...ids, axis.clone().sub(mesh.points[ids[0]].clone().lerp(mesh.points[ids[2]], .5)));
    }
  }
  return mesh.shape();
}

// ------------------------------------------------------------------ pictures

// A square picture, `span` millimetres across with y up. Shapes are given in
// millimetres from its centre and drawn with soft edges.
function picture(size, span) {
  const data = new Uint8Array(4 * size * size).fill(255), k = size / span, px = v => (v / span + .5) * size - .5;
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  // Cover from 0 to 1 for a box of pixels, laid over the picture in `tint`.
  function lay(x0, y0, x1, y1, cover, tint, alpha) {
    const [r, g, b] = rgb(tint), w = x1 - x0 + 1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const c = cover[(y - y0) * w + x - x0] * alpha, i = 4 * (y * size + x);
      if (c <= 0) continue;
      data[i] += (r - data[i]) * c;
      data[i + 1] += (g - data[i + 1]) * c;
      data[i + 2] += (b - data[i + 2]) * c;
    }
  }
  const box = (points, pad) => {
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    return [max(0, floor(min(...xs) - pad)), max(0, floor(min(...ys) - pad)), min(size - 1, ceil(max(...xs) + pad)), min(size - 1, ceil(max(...ys) + pad))];
  };
  return {
    data, size, span,
    paint(tint, inside = () => true) {
      const [r, g, b] = rgb(tint);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (!inside((x + .5) / k - span / 2, (y + .5) / k - span / 2)) continue;
        const i = 4 * (y * size + x);
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
      }
    },
    // Lines of the given width with round ends. A line of one point is a dot.
    stroke(lines, width, tint, alpha = 1) {
      const paths = lines.map(line => line.map(([x, y]) => [px(x), px(y)])), reach = width * k / 2;
      const [x0, y0, x1, y1] = box(paths.flat(), reach + 1), w = x1 - x0 + 1;
      if (x1 < x0 || y1 < y0) return;
      const cover = new Float32Array(w * (y1 - y0 + 1));
      for (const path of paths) for (let n = 0; n < max(1, path.length - 1); n++) {
        const [ax, ay] = path[n], [bx, by] = path[min(n + 1, path.length - 1)], dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
        const [u0, v0, u1, v1] = box([path[n], [bx, by]], reach + 1);
        for (let y = max(v0, y0); y <= min(v1, y1); y++) for (let x = max(u0, x0); x <= min(u1, x1); x++) {
          const t = length ? clamp(((x - ax) * dx + (y - ay) * dy) / length) : 0;
          const c = reach + .5 - hypot(x - ax - t * dx, y - ay - t * dy), i = (y - y0) * w + x - x0;
          if (c > cover[i]) cover[i] = min(c, 1);
        }
      }
      lay(x0, y0, x1, y1, cover, tint, alpha);
    },
    // A filled outline.
    fill(outline, tint, alpha = 1) {
      const path = outline.map(([x, y]) => [px(x), px(y)]), [x0, y0, x1, y1] = box(path, 1), w = x1 - x0 + 1;
      if (x1 < x0 || y1 < y0) return;
      const cover = new Float32Array(w * (y1 - y0 + 1));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        let inside = false, near = Infinity;
        for (let n = 0; n < path.length; n++) {
          const [ax, ay] = path[n], [bx, by] = path[(n + 1) % path.length], dx = bx - ax, dy = by - ay;
          if ((ay > y) !== (by > y) && x < ax + (y - ay) / dy * dx) inside = !inside;
          const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1));
          near = min(near, hypot(x - ax - t * dx, y - ay - t * dy));
        }
        cover[(y - y0) * w + x - x0] = clamp(.5 + (inside ? near : -near));
      }
      lay(x0, y0, x1, y1, cover, tint, alpha);
    },
  };
}

// Letters and figures drawn with one stroke on a grid six wide and ten high.
// Runs of points are separated by semicolons. `@x,y,r,from,to` is an arc in degrees.
function arcOf(x, y, r, from, to) {
  const n = ceil(abs(to - from) / 9);
  return range(n + 1, i => [x + r * cos(mix(from, to, i / n) * degrees), y + r * sin(mix(from, to, i / n) * degrees)]);
}
const glyphs = Object.fromEntries(Object.entries({
  0: '@3,7,3,0,180;0,7 0,3;@3,3,3,180,360;6,3 6,7', 1: '1.4,7.8 3.8,10 3.8,0', 2: '@3,7.1,2.9,170,-40;5.22,5.24 0,0 6,0',
  3: '@3,7.55,2.45,150,-90;@3,2.55,2.55,90,-150', 4: '4.6,0 4.6,10 0,3 6,3', 5: '5.4,10 1.2,10 .9,5.5;@2.9,3.1,3.12,129.8,-145',
  6: '@3,2.9,2.9,0,360;.44,4.26 3.9,10', 7: '0,10 6,10 2.2,0', 8: '@3,7.55,2.45,0,360;@3,2.55,2.55,0,360', 9: '@3,7.1,2.9,0,360;5.56,5.74 2.1,0',
  A: '0,0 3,10 6,0;1.2,4 4.8,4', B: '0,0 0,10 3.4,10;@3.4,7.6,2.4,90,-90;0,5.2 3.4,5.2;@3.3,2.6,2.6,90,-90;3.3,0 0,0',
  C: '@3,7,3,20,180;0,7 0,3;@3,3,3,180,340', D: '0,0 0,10 2.6,10;@2.6,6.6,3.4,90,0;6,6.6 6,3.4;@2.6,3.4,3.4,0,-90;2.6,0 0,0',
  E: '6,0 0,0 0,10 6,10;0,5.2 4.6,5.2', F: '0,0 0,10 6,10;0,5.2 4.6,5.2', G: '@3,7,3,25,180;0,7 0,3;@3,3,3,180,360;6,3 6,4.8 3.4,4.8', H: '0,0 0,10;6,0 6,10;0,5.2 6,5.2',
  I: '0,0 0,10', K: '0,0 0,10;6,10 0,4;2.2,6.2 6,0', L: '0,10 0,0 5.6,0', M: '0,0 0,10 3.5,3.5 7,10 7,0', N: '0,0 0,10 6,0 6,10',
  O: '@3,7,3,0,180;0,7 0,3;@3,3,3,180,360;6,3 6,7', P: '0,0 0,10 3.3,10;@3.3,7.3,2.7,90,-90;3.3,4.6 0,4.6',
  R: '0,0 0,10 3.3,10;@3.3,7.3,2.7,90,-90;3.3,4.6 0,4.6;2.8,4.6 6,0', S: '@3,7.6,2.4,30,270;@3,2.6,2.6,90,-150', T: '0,10 6,10;3,10 3,0',
  U: '0,10 0,3;@3,3,3,180,360;6,3 6,10', W: '0,10 1.8,0 4,7.5 6.2,0 8,10', ':': '0,2.6 0,2.6;0,7.4 0,7.4', '·': '0,5 0,5', '.': '0,.3 0,.3',
  '/': '0,0 4,10', '%': '0,0 6,10;@1.3,8.5,1.3,0,360;@4.7,1.5,1.3,0,360',
}).map(([key, text]) => {
  const lines = text.split(';').map(run => run[0] === '@' ? arcOf(...run.slice(1).split(',').map(Number)) : run.split(' ').map(pair => pair.split(',').map(Number)));
  return [key, { lines, width: /\d/.test(key) ? 6 : max(...lines.flat().map(p => p[0])) }];
}));
glyphs[' '] = { lines: [], width: 3 };

// Write `text` with its baseline at (x, y). `align` is -1 to start there, 0 to
// centre and 1 to end there. `slant` leans the letters and `turned` turns the
// line about (x, y).
function write(art, text, x, y, height, { tint, weight = height * .12, align = -1, track = 2.4, slant = 0, turned = 0, alpha = 1 }) {
  const marks = [...text].map(mark => glyphs[mark] ?? glyphs[' ']), scale = height / 10, lines = [];
  let cursor = -(marks.reduce((sum, mark) => sum + mark.width, 0) + track * (marks.length - 1)) * (align + 1) / 2;
  for (const mark of marks) {
    for (const line of mark.lines) lines.push(line.map(([u, v]) => {
      const p = (cursor + u + slant * v) * scale, q = v * scale;
      return [x + p * cos(turned) - q * sin(turned), y + p * sin(turned) + q * cos(turned)];
    }));
    cursor += mark.width + track;
  }
  art.stroke(lines, weight, tint, alpha);
}

// Write around a bezel, centred on the clock angle `at`. The letters stand
// with their heads out above the 3 to 9 o'clock line and heads in below it.
function writeAround(art, text, radius, at, height, options) {
  const out = cos(at) > -.2 ? 1 : -1, marks = [...text], scale = height / 10, track = options.track ?? 2.4;
  const widths = marks.map(mark => glyphs[mark].width), total = widths.reduce((sum, w) => sum + w, 0) + track * (marks.length - 1);
  let cursor = -total / 2;
  marks.forEach((mark, i) => {
    const angle = at + out * (cursor + widths[i] / 2) * scale / radius, [x, y] = dial(angle, radius - out * height / 2);
    write(art, mark, x, y, height, { ...options, align: 0, turned: (out > 0 ? 0 : tau / 2) - angle });
    cursor += widths[i] + track;
  });
}

const two = value => String(value).padStart(2, '0');
const date = time => ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][time.weekday] + ' ' + two(time.day);
const sweepOf = (r, from, to) => range(33, i => dial(mix(from, to, i / 32) * degrees, r));
const roundBox = (x0, y0, x1, y1, r) => [[x1 - r, y1 - r, 0], [x0 + r, y1 - r, 90], [x0 + r, y0 + r, 180], [x1 - r, y0 + r, 270]]
  .flatMap(([x, y, from]) => arcOf(x, y, r, from, from + 90));
const looped = outline => [...outline, outline[0]];
const heart = (x, y, size) => range(40, i => {
  const t = tau * i / 40;
  return [x + size / 32 * 16 * sin(t) ** 3, y + size / 32 * (13 * cos(t) - 5 * cos(2 * t) - 2 * cos(3 * t) - cos(4 * t))];
});
const paper = '#e9ebe4', grey = '#8f948e', faint = '#2b2e2c';

// The face of the multisport watch: a reflective display with a minute track,
// two gauges and data fields around the time. `still` draws what never changes
// and `moving` what follows the clock and the readings.
const fieldFace = {
  readings: { heartRate: 58, steps: 6482, stepGoal: 10000, sunrise: '07:42', battery: 86 },
  still(art, accent) {
    art.paint('#050505');
    art.paint('#101211', (x, y) => hypot(x, y) < 16.5);
    for (let i = 0; i < 60; i++) art.stroke([[dial(tau * i / 60, i % 5 ? 15.45 : 15), dial(tau * i / 60, 16)]], i % 5 ? .13 : .26, i % 5 ? grey : paper);
    for (const from of [48, 228]) art.stroke([sweepOf(13.7, from, from + 84)], .95, faint);
    art.fill(heart(-7.75, 9.85, 2), accent);
    write(art, 'STEPS', -9, -5.3, .95, { tint: grey, weight: .14 });
    write(art, 'SUNRISE', 1.5, -5.3, .95, { tint: grey, weight: .14 });
    art.stroke([looped(roundBox(-3.6, -12.75, -.5, -11.1, .3)), [[-.15, -12.2], [-.15, -11.65]]], .15, paper);
  },
  moving(art, time, { heartRate, steps, stepGoal, sunrise, battery }, accent) {
    const charge = clamp(battery / 100), walked = clamp(steps / stepGoal);
    write(art, two(time.hours) + ':' + two(time.minutes), 0, -2.55, 7.4, { tint: paper, weight: .92, track: 1.9, align: 0 });
    write(art, date(time), 8.9, 8.85, 1.7, { tint: paper, weight: .22, align: 1 });
    art.stroke([[dial(time.second, 14.6)]], .62, accent);
    write(art, String(round(heartRate)), -6.2, 8.8, 2.1, { tint: paper, weight: .27 });
    write(art, String(round(steps)), -9, -8.35, 2.1, { tint: paper, weight: .27 });
    write(art, String(sunrise), 1.5, -8.35, 2.1, { tint: paper, weight: .27 });
    write(art, round(100 * charge) + '%', .5, -12.65, 1.45, { tint: paper, weight: .19 });
    if (walked > .01) art.stroke([sweepOf(13.7, 228, 228 + walked * 84)], .95, accent);
    if (charge > .01) {
      art.stroke([sweepOf(13.7, 132, 132 - charge * 84)], .95, paper);
      art.fill([[-3.3, -12.45], [-3.3 + 2.5 * charge, -12.45], [-3.3 + 2.5 * charge, -11.4], [-3.3, -11.4]], paper);
    }
  },
};

// The face of the running watch: a lit display with a leaning time, the date
// above it and two training fields below. The rim fills with the seconds.
const paceFace = {
  readings: { heartRate: 142, distance: 42.6, pace: 292 },
  still(art, accent) {
    art.paint('#000000');
    art.stroke([sweepOf(14.25, 0, 360)], .8, '#1d2023');
    art.stroke([[[-2.4, 6.75], [2.4, 6.75]]], .16, accent);
    write(art, 'WEEK', -8.2, -5.5, .95, { tint: grey, weight: .14 });
    write(art, 'KM', -1.65, -8.6, .95, { tint: accent, weight: .15 });
    write(art, 'PACE', 2.2, -5.5, .95, { tint: grey, weight: .14 });
    art.fill(heart(-2.6, -11.35, 1.5), accent);
  },
  moving(art, time, { heartRate, distance, pace }, accent) {
    art.stroke([sweepOf(14.25, 0, time.second / degrees)], .8, accent);
    write(art, two(time.hours) + ':' + two(time.minutes), -.45, -2.2, 7.3, { tint: '#ffffff', weight: 1.08, track: 1.75, align: 0, slant: .12 });
    write(art, date(time), 0, 7.6, 2, { tint: '#ffffff', weight: .26, align: 0 });
    write(art, distance < 99.95 ? distance.toFixed(1) : String(round(distance)), -2.75, -8.6, 2.15, { tint: '#ffffff', weight: .29, align: 1 });
    write(art, typeof pace === 'number' ? floor(pace / 60) + ':' + two(round(pace % 60)) : pace, 2.2, -8.6, 2.15, { tint: '#ffffff', weight: .29 });
    write(art, String(round(heartRate)), -1.2, -12.1, 1.5, { tint: '#ffffff', weight: .2 });
  },
};

const hash = i => {
  const v = sin(i * 127.1) * 43758.5453;
  return v - floor(v);
};
const grain = v => mix(hash(floor(v)), hash(floor(v) + 1), v - floor(v)) * 2 - 1;
const drawn = new Map();
const keep = (key, make) => drawn.get(key) ?? drawn.set(key, make()).get(key);
function texture(data, size, colour) {
  const map = new DataTexture(data, size, size);
  if (colour) map.colorSpace = SRGBColorSpace;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

// Maps for the top of a bezel, `span` millimetres across. `legends` draws
// what is cut or printed there, white on black. A metal bezel is brushed in
// circles and its legends are engraved and filled with dark paint: colour,
// normal and roughness maps. A printed bezel takes a colour map alone.
function bezelMaps(key, size, span, legends, metal) {
  const { colour, normal, rough } = keep(key, () => {
    const art = picture(size, span);
    art.paint('#000000');
    legends(art);
    const colour = new Uint8Array(4 * size * size).fill(255);
    if (!metal) {
      for (let i = 0; i < size * size; i++) colour.fill(round(mix(26, 212, art.data[4 * i] / 255)), 4 * i, 4 * i + 3);
      return { colour };
    }
    const height = new Float32Array(size * size), normal = new Uint8Array(4 * size * size).fill(255), rough = new Uint8Array(4 * size * size).fill(255);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, cut = art.data[4 * i] / 255, r = hypot(x - size / 2, y - size / 2), turn = atan2(y - size / 2, x - size / 2);
      // Short strokes of the brush, each a few degrees long.
      const stroke = (turn / tau + .5) * 96, cell = floor(stroke), streak = c => grain(r * .83 + 57.3 * (c % 96));
      const groove = mix(streak(cell), streak(cell + 1), stroke - cell);
      height[i] = -.07 * cut + .0028 * groove;
      colour.fill(round(mix(255 * (.94 + .06 * groove), 30, cut)), 4 * i, 4 * i + 3);
      rough.fill(round(255 * mix(.33 + .07 * groove, .62, cut)), 4 * i, 4 * i + 3);
    }
    const pixel = span / size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, dx = (height[y * size + min(x + 1, size - 1)] - height[y * size + max(x - 1, 0)]) / (2 * pixel);
      const dy = (height[min(y + 1, size - 1) * size + x] - height[max(y - 1, 0) * size + x]) / (2 * pixel), length = hypot(dx, dy, 1);
      normal.set([round(127.5 - 127.5 * dx / length), round(127.5 - 127.5 * dy / length), round(127.5 + 127.5 / length)], 4 * i);
    }
    return { colour, normal, rough };
  });
  return { map: texture(colour, size, true), ...(metal ? { normalMap: texture(normal, size), roughnessMap: texture(rough, size) } : {}) };
}

// ------------------------------------------------------------------ watches

const pushers = [[60, 'START·STOP'], [120, 'BACK·LAP'], [240, 'DOWN'], [270, 'UP·MENU'], [300, 'LIGHT']];
const screws = [30, 90, 150, 210, 330];

// The rugged watch is 47 mm of fibre-reinforced polymer under a brushed metal
// bezel held by five screws. The running watch is 43 mm, slim and all polymer
// with a printed bezel and a lit display.
const designs = {
  multisport_watch: {
    radius: 23.5, flank: 10.3, notch: 6.6, bore: 17.9, centre: -23, bar: [22.8, 3.3], barrel: 2.3, strap: [22, 20, 2.6], gap: 11.4,
    lugs: [[14.5, 9.6, 1.6, 16.9], [18.5, 9.5, 1.2, 16.8], [21.5, 8.6, .9, 16.5], [24, 6.9, .9, 16.1], [25.6, 5.3, 1, 15.7], [26.3, 4.3, 1.5, 15.3]],
    pitch: 6.6, hole: 1.15, face: fieldFace, colours: { strap: '#1b1c1e', case: '#131416', metal: '#9a958b', accent: '#e2722e' },
  },
  running_watch: {
    radius: 21.6, flank: 8.4, notch: 5.5, bore: 16.65, centre: -22, bar: [21.2, 2.9], barrel: 2, strap: [20, 18, 2.2], gap: 10.4,
    lugs: [[13, 7.7, 1.5, 14.7], [17.5, 7.6, 1.1, 14.6], [20.5, 6.7, .9, 14.2], [22.8, 5.1, .9, 13.8], [24.2, 3.9, 1, 13.4], [24.8, 3.1, 1.4, 13.1]],
    pitch: 5.4, hole: 1.25, face: paceFace, slim: true, colours: { strap: '#33353a', case: '#1c1d20', metal: '#3a3b3f', accent: '#2fa594' },
  },
};

function sportWatch(id) {
  const design = designs[id], { radius: R, flank, bore, bar, face, slim } = design, [wide, narrow, thick] = design.strap;
  const lugOut = y => mix(design.lugs[0][3], design.lugs.at(-1)[3], ease(y, design.lugs[0][0], design.lugs.at(-1)[0]));
  // The underside: a sensor window, the caseback, then the flare and the lugs.
  const feet = (x, y) => hypot(x, y) < 10 ? -.9 : hypot(x, y) < R - 2.6 ? 0 : abs(x) < R && abs(y) < bar[0] + 5 ? .9 : null;
  return ({ surfaces, side, options, finish, figure }) => {
    const level = ['simple', 'fitted', 'fine'].indexOf(figure.detail.trim), around = [40, 80, 224][level], fine = [8, 16, 40][level];
    const tones = { ...design.colours };
    for (const [tone, key] of [['strap', 'color'], ['metal', 'metal'], ['accent', 'accent']]) if (options[key]) tones[tone] = options[key];
    const toSocket = new Matrix4().makeBasis(point(0, side, 0), point(0, 0, -1), point(-side, 0, 0)).setPosition(0, design.centre, 0);
    const wrist = wristLoops(surfaces, side, design.centre, wide / 2 - 1.5);
    const stand = seat(surfaces, side, design.centre, wrist(0), feet, .55);
    const shapes = { case: [], metal: [], strap: [], accent: [], sensor: [], shadow: [] };
    const fasten = ([head, socket], to) => {
      shapes.metal.push(head.applyMatrix4(to));
      if (socket) shapes.shadow.push(socket.applyMatrix4(to));
    };

    // The case: a bowl that flares from the caseback to an upright flank, cut
    // away between the lugs for the ends of the strap.
    const step = tau / around, gap = R * sin(step * ceil(asin(design.gap / R) / step - 1e-6)), wall = bar[0] - design.barrel - .35;
    shapes.case.push(turn([[0, .3], [R - 4.3, .3], [R - 2.6, 1, 1], [R - .5, 3.1, 1], [R - .12, 3.6, 1], [R, 4.2, 1], [R, 4.75, 1], [R - .22, 4.9, 1], [R, 5.05, 1], [R, design.notch, 1],
      [R, design.notch], [R, flank - .35], [R - .35, flank], [0, flank]], around,
    (x, y, z, low) => point(x, low && abs(x) < gap + 1e-6 && abs(y) > wall ? sign(y) * wall : y, z)));
    const spine = new CatmullRomCurve3(design.lugs.map(([y, top, foot]) => point(y, top, foot)), false, 'centripetal'), ribs = [6, 12, 28][level];
    for (const u of [-1, 1]) for (const v of [-1, 1]) shapes.case.push(loft(range(ribs + 1, i => {
      const { x: y, y: top, z: foot } = spine.getPoint(i / ribs), out = lugOut(y), c = min(.35, (top - foot) / 4);
      return [[design.gap, foot + c], [design.gap, top - c], [design.gap + c, top], [out - .9, top], [out, top - .9], [out, foot + c], [out - c, foot], [design.gap + c, foot]]
        .map(([x, h]) => point(u * x, v * y, h));
    })));
    shapes.metal.push(turn([[0, 0], [R - 4.8, 0], [R - 4.6, .3], [0, .3]], around));
    if (level) shapes.sensor.push(turn([[0, -.9], [7.6, -.9], [9.4, 0], [0, 0]], around / 2));

    // The bezel. Its sloping top is a draw of its own for the legends.
    const lip = slim ? [[R - .3, 0], [R, .3], [R, .9], [R - .7, 1.5], [bore + .25, 1.9], [bore, 1.75]]
      : [[R - .4, 0], [R, .4], [R, 1.3], [R - .5, 1.95], [bore + .45, 2.6], [bore + .05, 2.42], [bore, 2.25]];
    const [outer, inner] = lip.slice(3, 5).map(([r, z]) => [r, z + flank]), ring = (outer[0] + inner[0]) / 2;
    shapes[slim ? 'case' : 'metal'].push(turn([[bore + .3, flank], ...lip.map(([r, z], i) => [r, z + flank - (i === 3 || i === 4 ? .04 : 0)]), [bore, flank]], around));
    const bezel = loft(range(around, i => [outer, inner].map(([r, z]) => point(r * sin(tau * i / around), r * cos(tau * i / around), z))),
      { closed: true, wrap: false, uv: p => [p.x / (2 * R) + .5, p.y / (2 * R) + .5] });
    const legends = art => {
      for (const [at, text] of pushers) writeAround(art, text, ring, at * degrees, slim ? 1.05 : 1.2, { tint: '#ffffff', weight: slim ? .15 : .17, track: 2.8 });
      // Each screw sits in a counterbore, and its socket is in shadow.
      if (!slim) for (const at of screws) {
        const around = (n, r) => range(n, i => dial(at * degrees + tau * (i + .5) / n, r).map((v, k) => v + dial(at * degrees, ring)[k]));
        art.stroke([looped(around(24, 1.43))], .2, '#ffffff');
        art.fill(around(6, .73), '#ffffff');
      }
    };
    if (!slim) for (const at of screws) {
      const out = point(...dial(at * degrees, 1), 0), across = point(out.y, -out.x, 0), tilt = atan2(inner[1] - outer[1], outer[0] - inner[0]);
      const normal = point(0, 0, cos(tilt)).addScaledVector(out, sin(tilt));
      shapes.metal.push(socketHead(1.3, fine)[0].applyMatrix4(new Matrix4().makeBasis(across, normal.clone().cross(across), normal)
        .setPosition(out.multiplyScalar(ring).setZ((outer[1] + inner[1]) / 2 + .03))));
    }
    // The glass lies just under the inner edge of the bezel. On the slim case
    // it is the display itself; on the other a crystal covers the display.
    const glass = flank + (slim ? 1.65 : 2), window = bore - .05, panel = slim ? glass : glass - 1.3;
    const pane = turn([[0, flank], [window, flank], [window, panel - .12], [window - .12, panel], [0, panel]], around, undefined,
      { uv: p => [p.x / (2 * window) + .5, p.y / (2 * window) + .5] });
    const crystal = slim ? [] : [turn([[0, glass - 1.2], [window, glass - 1.2], [window, glass - .15], [window - .15, glass], [0, glass]], around)];

    // Pushers leave the flank through raised guards; on the slim case they are
    // low ovals of the case polymer, the start button on a coloured collar.
    for (const [at] of pushers) {
      const out = point(...dial(at * degrees, 1), 0), to = new Matrix4().makeBasis(point(0, 0, 1), point(out.y, -out.x, 0), out).setPosition(0, 0, slim ? 5.3 : 6.75);
      if (slim) {
        const oval = shape => shape.scale(1, 1.9, 1).applyMatrix4(to);
        shapes.case.push(oval(turn([[0, R - 1], [1.5, R - 1], [1.5, R + .7], [1.2, R + 1.05], [0, R + 1.12]], fine * 2)));
        if (at === 60) shapes.accent.push(oval(turn([[1.5, R - .5], [1.78, R - .5], [1.78, R + .1], [1.5, R + .1]], fine * 2)));
      } else {
        shapes.case.push(turn([[0, R - 3], [3.2, R - 3], [3.2, R + .25], [2.9, R + .72], [2.55, R + .72], [2.55, R + .2], [0, R + .2]], fine * 2).applyMatrix4(to));
        // The start button stands in a metal collar.
        if (at === 60) shapes.metal.push(turn([[2.5, R + .5], [3.25, R + .5], [3.25, R + .8], [3.05, R + 1], [2.5, R + 1]], fine * 2).applyMatrix4(to));
        shapes.metal.push(turn([[0, R - .5], [2.25, R - .5], [2.25, R + 1.05], [2.1, R + 1.15], [2.1, R + 1.35], [2.25, R + 1.45], [2.25, R + 1.95],
          [1.95, R + 2.4], [0, R + 2.5]], fine * 2).applyMatrix4(to));
      }
    }

    // Screw bars cross the lugs, and each end of the strap wraps one.
    for (const v of [-1, 1]) {
      const span = design.gap + 1, half = design.gap - .12, r = design.barrel;
      shapes.metal.push(turn([[0, -span], [.9, -span], [.9, span], [0, span]], fine).rotateY(tau / 4).translate(0, v * bar[0], bar[1]));
      for (const u of [-1, 1]) fasten(socketHead(1.1, fine), new Matrix4().makeRotationY(u * tau / 4).setPosition(u * (lugOut(bar[0]) + .12), v * bar[0], bar[1]));
      shapes.strap.push(turn([[0, -half], [r - .3, -half], [r, -half + .3], [r, half - .3], [r - .3, half], [0, half]], fine * 2).rotateY(tau / 4).translate(0, v * bar[0], bar[1]));
      // The knob of the quick-release bar, under the strap.
      if (level) shapes.metal.push(turn([[0, -.5], [.55, -.5], [.55, 0], [0, 0]], fine).translate(-v * 4.5, v * bar[0], bar[1] - r + .12));
    }
    for (const shape of [...Object.values(shapes).flat(), bezel, pane, ...crystal]) shape.applyMatrix4(stand);

    // The strap: the 12 o'clock piece ends in the buckle; the 6 o'clock piece
    // passes through it and lies over the first, held by two keepers.
    const ends = [-1, 1].map(v => [-1, 1].map(u => point(u * (wide / 2 - 1.5), v * bar[0], bar[1]).applyMatrix4(stand)));
    const track = strapTrack(wrist(.7 + thick / 2), ends), { length } = track, buckle = length * .56, tip = min(length - 14, buckle + .3 * length);
    const widthAt = s => mix(wide, narrow, ease(min(s, length - s), 3, 42));
    const over = thick + .25, lift = s => over * ease(s, buckle - 9, buckle - 1) + .75 * exp(-(((s - buckle) / 3) ** 2));
    const detail = { thick, pitch: design.pitch, bore: design.hole, cells: [2, 4, 8][level], sides: [0, 12, 28][level], corners: [1, 2, 4][level],
      chamfer: level === 2 ? .22 : 0 };
    const holes = (first, from, to) => level ? range(60, k => first + (k - 30) * design.pitch).filter(s => s > from && s < to) : [];
    shapes.strap.push(ribbon(track, { ...detail, from: 0, to: tip, lift, width: s => widthAt(s) * sqrt(1 - .92 * clamp((s - tip + 7) / 7) ** 2),
      holes: holes(buckle - 5, slim ? 7 : 24, tip - 6) }));
    shapes.strap.push(ribbon(track, { ...detail, from: buckle, to: length, width: widthAt, holes: slim ? holes(length - 9, tip + 5, length - 6) : [] }));
    const flat = at => (x, u, h) => {
      const f = track.at(at + x);
      return f.p.addScaledVector(f.a, u).addScaledVector(f.n, h);
    };
    const bends = [2, 4, 8][level];
    const keeper = at => {
      const b = widthAt(at) / 2 + .8, top = over + thick / 2 + .75, send = flat(at);
      return sweep(rounded([[-b, -thick / 2], [-b, top], [b, top], [b, -thick / 2]].map(([u, h]) => point(0, u, h)), 1.5, bends),
        slab(1.3, 4.4, .3), point(1, 0, 0), p => send(p.x, p.y, p.z));
    };
    shapes.strap.push(keeper(buckle + 7.5));
    shapes[slim ? 'accent' : 'strap'].push(keeper(tip - 10));
    // The buckle: a bar through the end of the strap, a frame that swings on
    // it and lies over the incoming strap, and the tang through one hole.
    const at = flat(buckle), b = widthAt(buckle) / 2, rise = .45, far = thick / 2 + .75, frame = x => rise - (far - rise) * x / 12;
    const send = p => at(p.x, p.y, p.z), reach = b + 2.6, pivot = (x, y, z) => at(x, z, y + rise);
    shapes.metal.push(sweep(rounded([[.7, -1], [-12, -1], [-12, 1], [.7, 1]].map(([x, u]) => point(x, u * (b + 1.4), frame(x))), 2.4, bends),
      slab(1.5, 1.2, .25), point((far - rise) / 12, 0, 1).normalize(), send));
    shapes.metal.push(turn([[0, -reach], [.9, -reach], [1.05, -reach + .15], [1.05, -reach + .5], [.7, -reach + .5], [.7, reach - .5], [1.05, reach - .5],
      [1.05, reach - .15], [.9, reach], [0, reach]], fine, pivot));
    shapes.metal.push(turn([[0, -1.1], [1.25, -1.1], [1.25, 1.1], [0, 1.1]], fine, pivot));
    shapes.metal.push(sweep([[0, 1.3], [-2, 1.45], [-5, thick / 2 + 1.1], [-9, frame(-9) + 1.2], [-12.5, frame(-12) + 1.25]].map(([x, h]) => point(x, 0, h)),
      slab(1, 1.7, .3), point(0, 1, 0), send));
    for (const u of [-1, 1]) shapes.strap.push(turn([[0, 1.5], [1.7, 1.5], [1.7, b - .2], [0, b - .2]], fine, (x, y, z) => at(x, u * z, y + rise)));

    for (const shape of [...Object.values(shapes).flat(), bezel, pane, ...crystal]) shape.applyMatrix4(toSocket);
    finish('case', tones.case, shapes.case, .04, .4);
    finish('metal', tones.metal, shapes.metal, .92, .3);
    finish('strap', tones.strap, shapes.strap, 0, slim ? .74 : .86);
    if (shapes.accent.length) finish('accent', tones.accent, shapes.accent, 0, .6);
    if (shapes.sensor.length) finish('sensor', '#08090a', shapes.sensor, 0, .12, { kind: 'enamel' });
    if (shapes.shadow.length) finish('sockets', '#050505', shapes.shadow, 0, .9);
    if (!level) finish('bezel', slim ? tones.case : tones.metal, [bezel], slim ? 0 : .92, .34);
    else if (slim) finish('bezel', '#ffffff', [bezel], 0, .24, { uv: true, ...bezelMaps(id, 1024, 2 * R, legends, false) });
    else finish('bezel', tones.metal, [bezel], .92, 1, { uv: true, ...bezelMaps(id, 1024, 2 * R, legends, true) });

    // The display keeps its fixed picture and draws the time over it.
    const size = level === 2 ? 1024 : 768, accent = '#' + new Color(tones.accent).offsetHSL(0, .05, slim ? .1 : 0).getHexString();
    const still = keep([id, size, accent].join(), () => {
      const art = picture(size, 2 * window);
      face.still(art, accent);
      return art.data;
    });
    const art = picture(size, 2 * window), map = texture(art.data, size, true);
    let readings = { ...face.readings, ...options.readings };
    const show = (time, next) => {
      readings = { ...readings, ...next };
      art.data.set(still);
      face.moving(art, time, readings, accent);
      map.needsUpdate = true;
    };
    show(clock(options.time));
    const display = slim ? finish('screen', '#ffffff', [pane], 0, .08, { kind: 'screen', uv: true, map }) : finish('display', '#ffffff', [pane], 0, .42, { uv: true, map });
    display.userData.setTime = show;
    if (slim) {
      // The same picture glows.
      display.material.emissiveMap = map;
      display.material.emissive.set('#ffffff');
    } else finish('crystal', '#f3f7fa', crystal, 0, .03, { kind: 'lens', transparent: true, opacity: .1 });
  };
}

export const parts = Object.fromEntries(Object.keys(designs).map(id => [id, part(id, ['wrist_l', 'wrist_r'], sportWatch(id), { options: ['metal', 'accent', 'time', 'readings'] })]));
// The left forearm held out with 12 o'clock up, as one reads a watch.
const reading = { surfaceY: 0, joints: {
  shoulder_l: { raise: 100, twist: -134 }, elbow_l: { flex: 10 }, shoulder_r: { abduct: 12 }, elbow_r: { flex: 7 },
} };
// A view straight onto the display, then one across the flank and the strap.
const shots = (offset, az, el) => {
  const front = { at: 'wrist_l', pose: reading, offset, az, el, height: .064 };
  return { shot: front, shots: [front, { ...front, az: az - 40, el: 12, height: .078 }] };
};
export const catalog = [
  { id: 'multisport_watch', label: 'Multisport GPS watch', group: 'wrist', family: 'male', ...shots([-.0301, .0142, -.026], -88.5, 24.9) },
  { id: 'running_watch', label: 'Running GPS watch', group: 'wrist', family: 'female', ...shots([-.0259, .0147, -.025], -91, 28.9) },
];
