// The dressed wearer as a tailor's form. Layers that go over the clothes are
// cut on it again after every pose, so they lie on what the figure wears
// there and then. All lengths are in metres, in the space of the figure's root.
import { Matrix4, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { RAISED } from '../shared/raised-arm.mjs';
import { plain } from '../geometry.mjs';

const { abs, atan2, ceil, cos, floor, hypot, max, min, sin, PI } = Math;
export const tau = 2 * PI, columns = 180, step = .007;
export const vec = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
export const clamp = (x, a, b) => min(b, max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const TRUNK = 0, LEG = 1, ARM = 2, HAND = 3, REST = 4;
const patterns = [/^(thigh|calf)/, /^(upperarm|lowerarm)/, /^(hand|thumb|index|middle|ring|pinky)/, /^(head|eye|foot|ball|jaw)/];

const isWorn = ({ isSkinnedMesh, material }) => isSkinnedMesh && (material.name === 'Human_skin' || material.name.startsWith('Garment_'));

// The points of a mesh as they are now: the shape at rest and the share of the raised arms.
function raisedPoints(rest, { geometry, morphTargetDictionary: names = {}, morphTargetInfluences: now }) {
  const moves = Object.values(RAISED).flatMap(name => (now?.[names[name]] ? [[now[names[name]], plain(geometry.morphAttributes.position[names[name]])]] : []));
  return moves.length ? rest.map((x, k) => moves.reduce((sum, [share, move]) => sum + share * move[k], x)) : rest;
}
function atRest(mesh) {
  const { geometry, morphTargetDictionary: names = {}, morphTargetInfluences: now = [] } = mesh, raised = Object.values(RAISED).map(name => names[name]);
  return fittedPositions({ geometry, morphTargetInfluences: now.map((share, k) => (raised.includes(k) ? 0 : share)) });
}

// The triangles of the skin and the clothes at a level: what one sees, and as `under` the whole skin, for the gap between a sleeve and a bodice.
function* gather({ bones }, worn) {
  const names = bones.map(bone => bone.name);
  const group = names.map(name => 1 + patterns.findIndex(p => p.test(name))), side = names.map(name => (name.endsWith('_l') ? 1 : name.endsWith('_r') ? -1 : 0));
  const pieces = [];
  const list = worn.flatMap(mesh => { const { index, userData: { fullIndex } } = mesh.geometry; return [[mesh, index, false], ...fullIndex ? [[mesh, fullIndex, true]] : []]; });
  for (const [mesh, index, under] of list) {
    yield;
    const { attributes: { skinIndex, skinWeight, position } } = mesh.geometry, number = new Map(), triangles = [];
    const parts = [], sides = [];
    for (let k = 0; k < index.count; k++) {
      const i = index.getX(k);
      if (!number.has(i)) {
        const share = [0, 0, 0, 0, 0];
        let lean = 0;
        for (let j = 0; j < 4; j++) {
          const w = skinWeight.getComponent(i, j), joint = skinIndex.getComponent(i, j);
          share[group[joint]] += w;
          lean += w * side[joint];
        }
        number.set(i, parts.push(share.indexOf(max(...share))) - 1);
        sides.push(lean);
      }
      triangles.push(number.get(i));
    }
    yield;
    const ids = Uint32Array.from(number.keys()), still = mesh.material.name === 'Human_skin' ? atRest(mesh) : null;
    const joints = new Uint16Array(4 * ids.length), weights = new Float32Array(4 * ids.length);
    ids.forEach((i, k) => {
      for (let j = 0; j < 4; j++) {
        joints[4 * k + j] = skinIndex.getComponent(i, j);
        weights[4 * k + j] = skinWeight.getComponent(i, j);
      }
    });
    pieces.push({ under, ids, corners: Uint32Array.from(ids, (_, k) => k), triangles: Uint32Array.from(triangles), parts: Uint8Array.from(parts), sides: Float32Array.from(sides), joints, weights,
      points: new Float32Array(3 * ids.length), spots: new Float32Array(3 * ids.length), kind: new Uint8Array(ids.length), source: () => raisedPoints(still ?? position.array, mesh) });
  }
  return pieces;
}

// The trunk or an arm of a piece alone: its corners and the triangles between them.
function partOf({ corners, triangles, parts, sides }, name) {
  const way = { l: 1, r: -1 }[name], within = k => (way ? parts[k] === ARM && sides[k] * way > 0 : parts[k] === TRUNK), faces = [];
  for (let k = 0; k < triangles.length; k += 3) if (within(triangles[k]) && within(triangles[k + 1]) && within(triangles[k + 2])) faces.push(triangles[k], triangles[k + 1], triangles[k + 2]);
  return { corners: corners.filter(within), triangles: Uint32Array.from(faces) };
}

// A tube around a centre line that bends in one plane: the trunk and both legs,
// or an arm. A place on it is a column (0 in front, a quarter turn at the left),
// a row counted down from the top and a distance from the centre line. Above the
// first point the rows close in a dome.
export class Tube {
  // `bends` lists { length, angle, pivot }: a straight stretch and the turn at
  // its end, about a point `pivot` in front of the line (behind it for a
  // negative angle). The last stretch only has a length.
  // The dome leans to the joint `towards`, so that its columns meet in the neck and
  // not on the back of somebody who bends forward. It stays upright on somebody upright.
  constructor({ origin, up, front, bends, dome = .17, above = .27, towards }) {
    this.origin = origin;
    this.up = up;
    this.front = front;
    this.left = up.clone().cross(front);
    if (towards) {
      const d = towards.clone().sub(origin), x = d.dot(this.left), z = d.dot(front), across = hypot(x, z), angle = min(.7, atan2(across, d.dot(up)));
      this.lean = angle > .06 && { angle: angle * smooth(angle, .06, .2), x: x / across, z: z / across };
    }
    this.dome = dome;
    this.top = ceil(above / step);
    this.spans = [];
    let y = 0, z = 0, turn = 0, s = 0;
    for (const { length, angle = 0, pivot = .1 } of bends) {
      const d = [-cos(turn), sin(turn)], n = [sin(turn), cos(turn)];
      this.spans.push({ y, z, d, n, s, length });
      s += length;
      y += d[0] * length;
      z += d[1] * length;
      if (angle) {
        const way = Math.sign(angle), centre = [y + way * pivot * n[0], z + way * pivot * n[1]];
        this.spans.push({ centre, turn, angle, way, pivot, s, length: abs(angle) * pivot });
        s += abs(angle) * pivot;
        turn += angle;
        y = centre[0] - way * pivot * sin(turn);
        z = centre[1] - way * pivot * cos(turn);
      }
    }
    this.rows = this.top + ceil(s / step) + 1;
    this.map = new Float32Array(columns * this.rows);
    this.roof = new Float32Array(columns * this.rows).fill(9);
  }
  row(s) { return this.top + s / step; }
  // The row at which the centre line has come down by `depth`. A band
  // round the waist tips forward only so far with the turn at the hips.
  level(depth, band = false) {
    const [first, turn] = this.spans;
    return this.row(depth <= first.length || !turn?.centre ? depth : first.length + turn.pivot * Math.asin(min(band ? .2 : 1, (depth - first.length) / turn.pivot)));
  }
  // [column, row, distance]. `late` looks for the place from the far end, for
  // points past a bend that would also fit before it.
  locate(px, py, pz, late, out) {
    const { origin: o, left, up, front, spans } = this, dx = px - o.x, dy = py - o.y, dz = pz - o.z;
    const x = dx * left.x + dy * left.y + dz * left.z, y = dx * up.x + dy * up.y + dz * up.z, z = dx * front.x + dy * front.y + dz * front.z;
    if (y > 0 && !late) {
      const far = hypot(x, y, z), { lean } = this;
      let across = 0, turn = 0, along = 0, high = y;
      if (lean) {
        along = x * lean.x + z * lean.z;
        // How far it leans depends on the height in the dome, and that on how far it leans.
        for (let pass = 0; pass < 14; pass++) {
          turn = leaning(lean, Math.asin(clamp(high / far, 0, 1)));
          high = y * cos(turn) + along * sin(turn);
        }
        across = along * cos(turn) - y * sin(turn) - along;
      }
      const l = x + across * (lean ? lean.x : 0), k = z + across * (lean ? lean.z : 0);
      out[0] = turnOf(l, k);
      out[1] = this.top - atan2(max(0, high), hypot(l, k)) * this.dome / step;
      out[2] = far;
      return out;
    }
    // Behind a bent knee, thigh and calf meet beyond the pivot. No row goes there.
    let s = 0, across = z, beyond = false;
    for (let count = spans.length, k = 0; k < count; k++) {
      const i = late ? count - 1 - k : k, span = spans[i];
      if (span.centre) {
        const { centre, turn, way, pivot, angle } = span, a = way * (centre[0] - y), b = way * (centre[1] - z);
        // The angle of the plane through the pivot on which the point lies.
        let t = way * (atan2(a, b) - turn);
        t -= tau * Math.round(t / tau);
        const inside = t >= 0 && t <= abs(angle);
        s = span.s + clamp(t, 0, abs(angle)) * pivot;
        across = way * (inside ? pivot - hypot(a, b) : pivot);
        if (inside) break;
        continue;
      }
      const { d, n } = span, t = (y - span.y) * d[0] + (z - span.z) * d[1], bend = spans[i - 1];
      s = span.s + t;
      across = (y - span.y) * n[0] + (z - span.z) * n[1];
      if (late && bend && abs(bend.angle) > .6 && bend.way * across > bend.pivot + (bend.way > 0 ? .12 : 0)) continue;
      beyond = late && t > span.length + .01 && i < count - 1;
      if (late ? t >= 0 || !i : t <= span.length || i === count - 1) break;
    }
    out[0] = turnOf(x, across);
    out[1] = beyond ? -99 : this.top + s / step;
    out[2] = hypot(x, across);
    return out;
  }
  // The foot of the ray at a place, and its direction.
  ray(u, v, foot, way) {
    const a = u / columns * tau, { up, front, left, origin } = this;
    let y = 0, z = 0, turn = 0, e = 0;
    const s = (v - this.top) * step;
    if (s < 0) e = min(-s / this.dome, PI / 2);
    else {
      let span = this.spans[0];
      for (const next of this.spans) if (next.s <= s) span = next;
      const t = s - span.s;
      if (span.centre) {
        turn = span.turn + span.way * t / span.pivot;
        y = span.centre[0] - span.way * span.pivot * sin(turn);
        z = span.centre[1] - span.way * span.pivot * cos(turn);
      } else {
        turn = atan2(span.d[1], -span.d[0]);
        y = span.y + t * span.d[0];
        z = span.z + t * span.d[1];
      }
    }
    const f = cos(a) * cos(e), { lean } = this;
    let l = sin(a) * cos(e), h = sin(e) + f * sin(turn), k = f * cos(turn);
    if (e && lean) {
      const tip = leaning(lean, e), along = l * lean.x + k * lean.z, across = along * cos(tip) + h * sin(tip) - along;
      h = h * cos(tip) - along * sin(tip);
      l += across * lean.x;
      k += across * lean.z;
    }
    foot?.copy(origin).addScaledVector(up, y).addScaledVector(front, z);
    way.set(0, 0, 0).addScaledVector(left, l).addScaledVector(up, h).addScaledVector(front, k);
  }
}
const leaning = ({ angle }, e) => angle * (e / (PI / 2)) ** 2;
const turnOf = (x, z) => (atan2(x, z) / tau + 1) % 1 * columns;

export const wrap = u => ((u % columns) + columns) % columns;

const sines = Float64Array.from({ length: columns }, (_, u) => sin(u / columns * tau)), cosines = Float64Array.from({ length: columns }, (_, u) => cos(u / columns * tau));

// The outline of a row as a taut thread would follow it.
export function tighten(map, row) {
  const at = row * columns, points = [];
  for (let u = 0; u < columns; u++) {
    const r = map[at + u];
    if (r) points.push([r * sines[u], r * cosines[u]]);
  }
  if (points.length < 3) return false;
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = list => {
    const out = [];
    for (const p of list) {
      for (let n = out.length; n > 1; n--) {
        const [ax, az] = out[n - 2], [bx, bz] = out[n - 1];
        if ((bx - ax) * (p[1] - az) - (bz - az) * (p[0] - ax) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  const hull = [...half(points), ...half(points.reverse())], n = hull.length;
  for (let i = 0; i < n; i++) {
    const [ax, az] = hull[i], [bx, bz] = hull[(i + 1) % n];
    // Counterclockwise in (x, z), so the column falls from a to b.
    let ua = atan2(ax, az) / tau * columns, ub = atan2(bx, bz) / tau * columns;
    if (ub > ua) ub -= columns;
    if (ua - ub > columns / 2 + 1) continue;
    const cross = ax * bz - az * bx, ex = bx - ax, ez = bz - az;
    for (let u = ceil(ub); u <= ua; u++) {
      const a = u / columns * tau, d = sin(a) * ez - cos(a) * ex, r = cross / (abs(d) < 1e-9 ? 1e-9 : d);
      const cell = at + wrap(u);
      if (abs(r) < .8) map[cell] = max(map[cell], abs(r));
    }
  }
  return true;
}

// Move a map towards the mean of its neighbours.
function* blur(map, rows, passes, first = 0, last = rows - 1) {
  let from = map, to = new Float32Array(map);
  for (let pass = 0; pass < passes; pass++) {
    for (let v = first; v <= last; v++) {
      const at = v * columns, above = max(first, v - 1) * columns, below = min(last, v + 1) * columns;
      for (let u = 0; u < columns; u++) {
        const l = u ? u - 1 : columns - 1, r = u < columns - 1 ? u + 1 : 0;
        to[at + u] = .25 * from[at + u] + .1875 * (from[at + l] + from[at + r] + from[above + u] + from[below + u]);
      }
    }
    [from, to] = [to, from];
    if (pass % 4 === 3) yield;
  }
  if (from !== map) map.set(from);
  return map;
}
function* spread(map, rows, reach) {
  let from = map;
  for (let pass = 0; pass < reach; pass++) {
    yield;
    const to = new Float32Array(from);
    for (let v = 0; v < rows; v++) for (let u = 0; u < columns; u++) {
      const at = v * columns, above = max(0, v - 1) * columns, below = min(rows - 1, v + 1) * columns;
      let r = from[at + u], other = from[at + (u ? u - 1 : columns - 1)];
      if (other > r) r = other;
      if ((other = from[at + (u < columns - 1 ? u + 1 : 0)]) > r) r = other;
      if ((other = from[above + u]) > r) r = other;
      if ((other = from[below + u]) > r) r = other;
      to[at + u] = r;
    }
    from = to;
  }
  return from;
}

// A cloth on a tube: a distance for every place, with points and normals.
export function* clothOn(tube, map, shape) {
  const cloth = new Cloth(tube, map);
  yield* cloth.lay(shape);
  return cloth;
}
class Cloth {
  constructor(tube, map) {
    const { rows } = tube, n = columns * rows;
    this.tube = tube;
    this.map = map;
    this.rows = rows;
    this.p = new Float32Array(3 * n);
    this.n = new Float32Array(3 * n);
    this.lengths = new Map();
  }
  * lay(shape) {
    const { tube, map, rows, p } = this, foot = vec(), way = vec();
    for (let v = 0; v < rows; v++) for (let u = 0; u < columns; u++) {
      if (!u && v % 64 === 63) yield;
      const k = 3 * (v * columns + u), r = map[v * columns + u];
      tube.ray(u, v, foot, way);
      p[k] = foot.x + r * way.x;
      p[k + 1] = foot.y + r * way.y;
      p[k + 2] = foot.z + r * way.z;
    }
    yield;
    shape?.(p);
    for (let v = 0; v < rows; v++) for (let u = 0; u < columns; u++) {
      if (!u && v % 64 === 63) yield;
      const a = 3 * (v * columns + (u + 1) % columns), b = 3 * (v * columns + (u || columns) - 1), c = 3 * (max(0, v - 1) * columns + u), d = 3 * (min(rows - 1, v + 1) * columns + u);
      const ax = p[a] - p[b], ay = p[a + 1] - p[b + 1], az = p[a + 2] - p[b + 2], bx = p[c] - p[d], by = p[c + 1] - p[d + 1], bz = p[c + 2] - p[d + 2];
      // The columns run to the left and the rows down, so this points outwards.
      let x = by * az - bz * ay, y = bz * ax - bx * az, z = bx * ay - by * ax;
      const l = -(hypot(x, y, z) || 1), k = 3 * (v * columns + u);
      this.n[k] = x / l;
      this.n[k + 1] = y / l;
      this.n[k + 2] = z / l;
    }
    yield;
  }
  read(list, u, v, out) {
    u = wrap(u);
    const i = floor(u) % columns, j = clamp(floor(v), 0, this.rows - 2), s = u - floor(u), t = clamp(v - j, 0, 1), i2 = (i + 1) % columns;
    const a = 3 * (j * columns + i), b = 3 * (j * columns + i2), c = a + 3 * columns, d = b + 3 * columns;
    const wa = (1 - s) * (1 - t), wb = s * (1 - t), wc = (1 - s) * t, wd = s * t;
    return out.set(wa * list[a] + wb * list[b] + wc * list[c] + wd * list[d], wa * list[a + 1] + wb * list[b + 1] + wc * list[c + 1] + wd * list[d + 1], wa * list[a + 2] + wb * list[b + 2] + wc * list[c + 2] + wd * list[d + 2]);
  }
  point(u, v, out = vec()) { return this.read(this.p, u, v, out); }
  normal(u, v, out = vec()) { return this.read(this.n, u, v, out).normalize(); }
  radius(u, v) {
    u = wrap(u);
    const i = floor(u) % columns, j = clamp(floor(v), 0, this.rows - 2), s = u - floor(u), t = clamp(v - j, 0, 1), i2 = (i + 1) % columns, { map } = this;
    return lerp(lerp(map[j * columns + i], map[j * columns + i2], s), lerp(map[(j + 1) * columns + i], map[(j + 1) * columns + i2], s), t);
  }
  // Length along a column from its first row, for every row.
  column(u) {
    u = wrap(Math.round(u));
    if (!this.lengths.has(u)) {
      const line = new Float32Array(this.rows), { p } = this;
      for (let v = 1; v < this.rows; v++) {
        const a = 3 * (v * columns + u), b = a - 3 * columns;
        line[v] = line[v - 1] + hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
      }
      this.lengths.set(u, line);
    }
    return this.lengths.get(u);
  }
  // The row `metres` of cloth further down than `from`.
  below(u, from, metres) {
    const i = floor(u), t = u - i, find = k => {
      const line = this.column(k), a = clamp(floor(from), 0, this.rows - 2), goal = lerp(line[a], line[a + 1], clamp(from - a, 0, 1)) + metres;
      let low = 0, high = this.rows - 1;
      if (goal >= line[high]) return high;
      if (goal <= 0) return 0;
      while (high - low > 1) { const mid = (low + high) >> 1; if (line[mid] <= goal) low = mid; else high = mid; }
      return low + (goal - line[low]) / max(1e-9, line[high] - line[low]);
    };
    return t < 1e-6 ? find(i) : lerp(find(i), find(i + 1), t);
  }
  // The column `metres` of cloth to the left of another in the same row.
  beside(u, v, metres) {
    const way = Math.sign(metres), a = this.point(u, v), b = vec();
    let left = abs(metres);
    for (let k = 0; k < columns; k++) {
      const next = u + way;
      this.point(next, v, b);
      const d = a.distanceTo(b);
      if (d >= left) return u + way * left / d;
      left -= d;
      u = next;
      a.copy(b);
    }
    return u;
  }
}

export class Form {
  constructor(figure) {
    this.figure = figure;
    this.pieces = [];
    // The meshes of each level that is worn over, with their triangles.
    this.levels = [];
    this.palette = figure.skeleton.bones.map(() => new Matrix4());
    this.inverse = new Matrix4();
    this.layers = [];
  }
  // Leave out the faces of the top that a sleeve encloses. They go to the end of
  // the index and are not drawn, but still count when a layer or a fold is
  // measured. Returns a function that brings them back.
  enclose(covered) {
    const undo = [];
    for (const mesh of new Set(this.figure.lod.flat())) if (mesh.isSkinnedMesh && mesh.material.name === 'Garment_top') {
      const { geometry } = mesh, { index, drawRange } = geometry, test = covered(mesh), keep = [], rest = [];
      // Levels of detail may share a geometry.
      if (drawRange.count < index.count) continue;
      for (let k = 0; k < index.count; k += 3) {
        const face = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
        (face.every(test) ? rest : keep).push(...face);
      }
      geometry.setIndex([...keep, ...rest]);
      geometry.setDrawRange(0, keep.length);
      undo.push(() => { geometry.setIndex(index); geometry.setDrawRange(0, Infinity); });
    }
    return () => { for (const back of undo) back(); };
  }
  // Called by every layer before it is fitted in a new pose.
  * enter(layer) {
    if (!this.layers.includes(layer)) this.layers.push(layer);
    else if (layer === this.layers[0]) yield* this.pose();
    return this;
  }
  leave(layer) { this.layers = this.layers.filter(other => other !== layer); }
  // The next layer lies on this one where `inside(column, row)` holds.
  cover({ map }, inside, thick = .0015, tube = this.body) {
    const deep = typeof thick === 'function' ? thick : () => thick;
    for (let v = 0; v < tube.rows; v++) for (let u = 0; u < columns; u++) if (inside(u, v)) {
      const k = v * columns + u, r = map[k] + deep(u, v);
      tube.map[k] = max(tube.map[k], r);
      if (tube.chest) tube.chest[k] = max(tube.chest[k], r);
    }
  }
  // The row of a tool belt, if one is worn. What lies under it is drawn in.
  get belted() {
    const worn = (this.figure.recipe?.accessories ?? []).some(part => (part.id ?? part) === 'utility_belt');
    return worn ? this.belt : undefined;
  }
  get waist() { return min(this.hip - .034, .028 - this.local(this.at.spine_01).y); }
  get belt() { return this.body.level(this.waist, true); }
  // The row where the front of the trunk meets the lap.
  get fold() {
    const { body, hip } = this, foot = vec(), way = vec();
    for (let v = body.top + 20; v < body.rows; v++) {
      body.ray(0, v, foot, way);
      if (this.local(foot.addScaledVector(way, body.map[v * columns])).y < .015 - hip) return v;
    }
    return body.rows - 1;
  }
  joint(name) { return worldPoint(this.figure.bones[name]).applyMatrix4(this.inverse); }
  // Skin the wearer in the present pose.
  * move() {
    const { root, skeleton } = this.figure, { palette, inverse } = this;
    root.updateMatrixWorld(true);
    inverse.copy(root.matrixWorld).invert();
    skeleton.bones.forEach((bone, i) => palette[i].multiplyMatrices(inverse, bone.matrixWorld).multiply(skeleton.boneInverses[i]));
    for (const { ids, joints, weights, points, source } of this.pieces) {
      const from = source();
      yield;
      for (let k = 0; k < ids.length; k++) {
        if (k % 8192 === 8191) yield;
        const i = 3 * ids[k], x = from[i], y = from[i + 1], z = from[i + 2];
        let a = 0, b = 0, c = 0;
        for (let j = 4 * k; j < 4 * k + 4; j++) {
          const w = weights[j];
          if (!w) continue;
          const m = palette[joints[j]].elements;
          a += w * (m[0] * x + m[4] * y + m[8] * z + m[12]);
          b += w * (m[1] * x + m[5] * y + m[9] * z + m[13]);
          c += w * (m[2] * x + m[6] * y + m[10] * z + m[14]);
        }
        points[3 * k] = a;
        points[3 * k + 1] = b;
        points[3 * k + 2] = c;
      }
    }
  }
  * pose() {
    yield* this.move();
    yield;
    // Set by a layer with a collar, which a strap round the neck goes under.
    this.collared = false;
    const { skeleton, bones } = this.figure, { palette } = this;
    this.arms = {};
    const at = this.at = Object.fromEntries(['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r',
      'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r'].map(name => [name, this.joint(name)]));
    const { pelvis } = bones, turn = palette[skeleton.bones.indexOf(pelvis)];
    const origin = at.spine_03.clone().lerp(at.neck_01, .25), hips = at.thigh_l.clone().lerp(at.thigh_r, .5), knees = at.calf_l.clone().lerp(at.calf_r, .5);
    const up = origin.clone().sub(hips).normalize(), front = vec(0, 0, 1).transformDirection(turn);
    front.addScaledVector(up, -front.dot(up)).normalize();
    this.up = up;
    this.front = front;
    this.left = up.clone().cross(front);
    this.raised = Object.fromEntries(['l', 'r'].map(s => [s, smooth(at['lowerarm_' + s].clone().sub(at['upperarm_' + s]).normalize().dot(up), -.45, .1)]));
    // Bend with the thighs, and hang down from the knees.
    const flat = d => atan2(d.dot(front), -d.dot(up)), thigh = flat(knees.clone().sub(hips)), fall = flat(vec(0, -1, 0));
    const drop = origin.clone().sub(hips).dot(up);
    this.hip = drop - .07;
    this.belly = this.reach(origin, up, front, this.hip);
    // Turning from the trunk to the lap cuts the corner at the hips, so the turn
    // begins as far above them as keeps the line inside the thighs.
    const pivot = thigh > 0 ? clamp(this.belly + lerp(.07, .012, smooth(thigh, .3, 1)), .1, .34) : .26, cut = pivot * Math.tan(abs(thigh) / 2), above = clamp(cut + .012, .07, drop - .1), lap = knees.distanceTo(hips);
    // A slight bend turns far behind the knees, outside a skirt.
    const calf = fall - thigh, crook = lerp(.42, .105, smooth(abs(calf), .25, .7));
    this.body = new Tube({ origin, up, front, towards: at.neck_01, bends: [
      { length: drop - above, angle: abs(thigh) < 1e-3 ? 0 : thigh, pivot },
      { length: max(.03, lap - (cut - above) * cos(thigh) - cut - crook * Math.tan(abs(calf) / 2) + .02), angle: abs(calf) < 1e-3 ? 0 : calf, pivot: crook },
      { length: .3 },
    ] });
    // The same map without the sleeves and with gaps, for what passes between
    // an arm and the chest.
    this.body.chest = new Float32Array(this.body.map.length);
    this.flexed = thigh;
    this.neck = this.local(at.neck_01);
    yield* this.fill(this.body, (part, side) => (part === ARM || part === HAND ? 2 : part === REST ? 0 : part === LEG ? 3 : 1));
    this.clearNeck();
    yield* this.bridge(this.body);
    return this;
  }
  // A place as metres to the left, up and to the front of the chest, and back.
  local(p) {
    const d = p.clone().sub(this.body.origin);
    return vec(d.dot(this.body.left), d.dot(this.up), d.dot(this.front));
  }
  world(x, y, z, out = vec()) { return out.copy(this.body.origin).addScaledVector(this.body.left, x).addScaledVector(this.up, y).addScaledVector(this.front, z); }
  // Layers end short of the neck, so its collar must not lift them. Behind, the clothes
  // reach up to the nape before the collar begins.
  clearNeck() {
    const { body: { map, chest, top }, body, neck } = this, foot = vec(), way = vec();
    for (let v = 0; v < top; v++) for (let u = 0; u < columns; u++) {
      const cell = v * columns + u;
      if (!map[cell]) continue;
      body.ray(u, v, foot, way);
      const p = this.local(foot.addScaledVector(way, map[cell]));
      if (hypot(p.x - neck.x, p.z - neck.z) < .078 && p.y > neck.y - .03 + .05 * smooth(neck.z - p.z, .02, .055)) map[cell] = chest[cell] = 0;
    }
  }
  // How far the front of the trunk stands out at a height.
  reach(origin, up, front, crease) {
    let most = 0;
    for (const { points, parts } of this.pieces) for (let k = 0; k < parts.length; k++) if (parts[k] === TRUNK) {
      const x = points[3 * k] - origin.x, y = points[3 * k + 1] - origin.y, z = points[3 * k + 2] - origin.z;
      if (abs(x * up.x + y * up.y + z * up.z + crease) < .025) most = max(most, x * front.x + y * front.y + z * front.z);
    }
    return most;
  }
  // Draw the surface into the map of a tube. `role` tells for a part and a side
  // whether it is left out (0), covered (1 or, past a bend, 3) or lies outside (2).
  // `only` picks a part of the pieces, see partOf.
  * fill(tube, role, { under = false, only } = {}) {
    for (const piece of this.pieces) if (piece.under === under) {
      const { corners, triangles } = only ? piece[only] ??= partOf(piece, only) : piece;
      for (let k = 0; k < corners.length; k += 8192) {
        this.place(tube, role, piece, corners.subarray(k, k + 8192));
        yield;
      }
      for (let k = 0; k < triangles.length; k += 24576) {
        this.draw(tube, piece, triangles.subarray(k, k + 24576));
        yield;
      }
    }
  }
  // Where some corners of a piece are on a tube.
  place(tube, role, { points, parts, sides, spots, kind }, corners) {
    const { map, chest, rows } = tube, out = [0, 0, 0];
    for (let c = 0; c < corners.length; c++) {
      const k = corners[c];
      kind[k] = role(parts[k], sides[k], points[3 * k], points[3 * k + 1], points[3 * k + 2]);
      if (!kind[k]) continue;
      tube.locate(points[3 * k], points[3 * k + 1], points[3 * k + 2], kind[k] === 3, out);
      spots[3 * k] = out[0];
      spots[3 * k + 1] = out[1];
      spots[3 * k + 2] = out[2];
      // Things smaller than a cell, such as the tip of a drawstring.
      if (kind[k] === 2 || !(out[1] >= 0 && out[1] < rows - .5)) continue;
      const cell = Math.round(out[1]) * columns + Math.round(out[0]) % columns;
      map[cell] = max(map[cell], out[2]);
      if (chest) chest[cell] = max(chest[cell], out[2]);
    }
  }
  draw(tube, { points, spots, kind }, triangles) {
    const { map, chest, roof, rows, top } = tube, cap = top - 4, trunk = tube === this.body, { left, origin } = this.body;
    const joints = ['l', 'r'].map(s => this.at['upperarm_' + s]), tips = joints.map(p => abs(p.clone().sub(origin).dot(left)) - .004);
    const beyond = (p, k) => {
      const x = p[3 * k], y = p[3 * k + 1], z = p[3 * k + 2], across = (x - origin.x) * left.x + (y - origin.y) * left.y + (z - origin.z) * left.z, s = +(across < 0), q = joints[s];
      return abs(across) > tips[s] || hypot(x - q.x, y - q.y, z - q.z) > .105 + .025 * this.raised[s ? 'r' : 'l'];
    };
    for (let k = 0; k < triangles.length; k += 3) {
      const i = triangles[k], j = triangles[k + 1], l = triangles[k + 2], a = kind[i], b = kind[j], c = kind[l];
      if (!a || !b || !c) continue;
      const av = spots[3 * i + 1], bv = spots[3 * j + 1], cv = spots[3 * l + 1], low = min(av, bv, cv), high = max(av, bv, cv);
      if (high < 0 || low > rows - 1 || high - low > 14) continue;
      const ar = spots[3 * i + 2], br = spots[3 * j + 2], cr = spots[3 * l + 2], au = spots[3 * i];
      const sleeve = a === 2 || b === 2 || c === 2;
      let cover = sleeve;
      if (cover && trunk && high < cap) {
        // The cloth of a sleeve counts up to the shoulder joint.
        if (beyond(points, i) || beyond(points, j) || beyond(points, l)) continue;
        cover = false;
      }
      let bu = spots[3 * j], cu = spots[3 * l];
      bu -= columns * Math.round((bu - au) / columns);
      cu -= columns * Math.round((cu - au) / columns);
      const area = (bu - au) * (cv - av) - (bv - av) * (cu - au), start = ceil(min(au, bu, cu)), end = floor(max(au, bu, cu));
      if (!area || end - start > 60) continue;
      for (let v = max(0, ceil(low)); v <= min(rows - 1, floor(high)); v++) for (let u = start; u <= end; u++) {
        const s = ((u - au) * (cv - av) - (v - av) * (cu - au)) / area, t = ((bu - au) * (v - av) - (bv - av) * (u - au)) / area;
        if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue;
        const cell = v * columns + (u < 0 ? u + columns : u >= columns ? u - columns : u), r = ar + s * (br - ar) + t * (cr - ar);
        if (cover) { if (r < roof[cell]) roof[cell] = r; } else {
          if (r > map[cell]) map[cell] = r;
          if (chest && !sleeve && r > chest[cell]) chest[cell] = r;
        }
      }
    }
  }
  // Close the armholes and other gaps in the drawing, from side to side if possible.
  * bridge({ map, top, rows }) {
    const wide = new Float32Array(map);
    for (let v = top; v < rows; v++) if (map.subarray(v * columns, (v + 1) * columns).includes(0)) tighten(wide, v);
    yield;
    for (let k = 0; k < map.length; k++) map[k] ||= wide[k];
    for (let pass = 0; pass < 60; pass++) {
      if (pass % 8 === 7) yield;
      const fills = [];
      for (let cell = 0; cell < map.length; cell++) if (!map[cell]) {
        const u = cell % columns, row = cell - u;
        let sum = 0, n = 0;
        for (const k of [row + (u + 1) % columns, row + (u + columns - 1) % columns, cell + columns, cell - columns]) if (map[k]) { sum += map[k]; n++; }
        if (n) fills.push(cell, sum / n);
      }
      if (!fills.length) break;
      for (let k = 0; k < fills.length; k += 2) map[fills[k]] = fills[k + 1];
    }
  }
  // The sleeve side: an arm as a tube of its own.
  * arm(s) {
    if (this.arms[s]) return this.arms[s];
    const { at } = this, way = s === 'l' ? 1 : -1, a = at['upperarm_' + s], b = at['lowerarm_' + s], c = at['hand_' + s];
    const up = a.clone().sub(b).normalize(), fore = c.clone().sub(b), front = fore.clone().addScaledVector(up, -fore.dot(up));
    if (front.length() < .03) front.addScaledVector(this.front.clone().addScaledVector(up, -this.front.dot(up)).normalize(), .06);
    front.normalize();
    const angle = atan2(fore.dot(front), -fore.dot(up)), pivot = .06;
    const shape = { origin: a.clone(), up, front, dome: .07, above: .11, bends: [
      { length: a.distanceTo(b) - pivot * Math.tan(angle / 2), angle, pivot }, { length: fore.length() - pivot * Math.tan(angle / 2) + .02 }] };
    const tube = new Tube(shape), shoulder = new Tube(shape), { left, origin } = this.body, tip = abs(a.clone().sub(origin).dot(left)) - .05;
    const bare = new Tube(shape), own = () => 1;
    yield* this.fill(tube, own, { only: s });
    yield* this.fill(bare, own, { only: s, under: true });
    bare.map.forEach((r, k) => { tube.map[k] ||= r; });
    yield* this.bridge(tube);
    // The cloth of the bodice round the armhole, which a sleeve has to clear.
    yield* this.fill(shoulder, (part, side, x, y, z) => +(way * ((x - origin.x) * left.x + (y - origin.y) * left.y + (z - origin.z) * left.z) > tip && hypot(x - a.x, y - a.y, z - a.z) < .14), { only: 'trunk' });
    tube.shoulder = shoulder.map;
    return this.arms[s] = tube;
  }
}

// Let a cloth hang on a map. `ease` is the room under it, `fall` how fast it may
// draw in on the way down, `taut` whether it spans hollows from side to side and
// `soft` how many times it is smoothed. A string or belt draws it in at the row
// `cinch`. `lift` gives folds, outwards only.
export function* hang(tube, { ease = .004, fall = .25, taut = true, soft = 8, from = 0, to = tube.rows - 1, lift, cinch, clear = .0015, close = true, map: under = tube.map } = {}) {
  const { rows, top, roof } = tube, map = new Float32Array(under.length), foot = vec(), way = vec(), next = vec(), other = vec();
  for (let k = 0; k < map.length; k++) map[k] = under[k] + (under[k] ? ease : 0);
  if (taut) for (let v = top; v < rows; v++) {
    tighten(map, v);
    if (v % 48 === 47) yield;
  }
  yield;
  const tight = cinch === undefined ? null : Float32Array.from(map, (r, k) => r - (under[k] ? ease - clear : 0));
  const inwards = typeof fall === 'function', filled = value => { const list = new Float32Array(map.length); for (let k = 0; k < list.length; k++) list[k] = value(k); return list; };
  // On top of a lap the cloth lies down. Elsewhere it hangs from what is above.
  for (let v = 1; v < rows; v++) {
    tube.ray(0, v, next, way);
    tube.ray(0, v - 1, foot, other);
    const down = v > top ? next.sub(foot).normalize().y : -1, steep = smooth(-down, .35, .9);
    if (v <= top) continue;
    const drawn = tight && abs(v - cinch) < 9;
    for (let u = 0; u < columns; u++) {
      const cell = v * columns + u;
      map[cell] = max(map[cell], map[cell - columns] - lerp(1.6, inwards ? fall(u, v) : fall, steep) * step);
      if (drawn) map[cell] = lerp(tight[cell], map[cell], v < cinch ? smooth(cinch - v, 1, 9) : smooth(v - cinch, 1, 30));
    }
  }
  yield;
  const floorMap = filled(k => max(under[k] + clear, min(map[k], under[k] + ease)));
  yield* blur(map, rows, soft);
  const raise = function* (need, reach = 3) { return yield* blur(yield* spread(need, rows, reach), rows, 4); };
  const lack = yield* raise(filled(k => max(0, floorMap[k] - map[k])));
  for (let k = 0; k < map.length; k++) map[k] += lack[k];
  // The cloth stops at the fold where the body bends.
  for (const { centre, way, pivot, angle, s, length } of tube.spans) if (centre && abs(angle) > .35) {
    for (let v = max(0, floor(top + s / step)); v <= min(rows - 1, ceil(top + (s + length) / step)); v++) for (let u = 0; u < columns; u++) {
      const across = way * cos(u / columns * tau);
      if (across > .05) map[v * columns + u] = min(map[v * columns + u], .985 * pivot / across);
    }
  }
  // No thread of what is below may stand out.
  const thread = yield* spread(under, rows, 1);
  for (let k = 0; k < map.length; k++) if (under[k]) map[k] = max(map[k], thread[k] + clear);
  if (lift) for (let v = 0; v < rows; v++) for (let u = 0; u < columns; u++) map[v * columns + u] += max(0, lift(u, v, map[v * columns + u]));
  yield;
  // Under a hanging arm there is only as much room as the arm leaves.
  if (close) {
    const press = yield* raise(filled(k => max(0, min(.06, map[k] + .002 - roof[k]))), 2);
    const low = yield* blur(Float32Array.from(under), rows, 6), need = yield* raise(filled(k => max(0, under[k] - low[k])), 2);
    for (let k = 0; k < map.length; k++) map[k] = max(map[k] - press[k], min(map[k], max(thread[k], low[k] + need[k]) + clear));
  }
  return map;
}

const forms = new WeakMap();
export const adopt = (figure, form) => forms.set(figure, form);
export const wornBy = figure => forms.get(figure)?.layers ?? [];
// The form of a figure, shared by the layers on it. A layer lies on those that
// were put on before it, and the first of them measures the wearer afresh, on
// the detailed level or on another that is shown.
export function* formOf(figure, level = 0) {
  if (!forms.has(figure)) forms.set(figure, new Form(figure));
  const form = forms.get(figure), worn = figure.lod[level].filter(isWorn), known = form.levels[level];
  if (form.still) return form;
  if (known?.worn.length === worn.length && worn.every((mesh, i) => mesh === known.worn[i])) form.pieces = known.pieces;
  else {
    form.pieces = yield* gather(figure.skeleton, worn);
    form.levels[level] = { worn, pieces: form.pieces };
    yield* form.pose();
  }
  return form;
}
