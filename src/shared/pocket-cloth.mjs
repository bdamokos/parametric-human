// The cloth over a hand in a pocket. A garment says where its pockets are when
// it is cut. The first time a hand goes in, the cloth around the mouth gets a
// finer piece that opens along the mouth, and the shape of the hand is solved
// into it. That shape lives in the pattern, so it follows the shell in every
// pose for the price of adding it.
import { BufferAttribute, BufferGeometry, MathUtils, Matrix4, SkinnedMesh, Vector3 } from 'three';

const { clamp, lerp, smoothstep } = MathUtils;
const { abs, atan2, ceil, cos, floor, hypot, max, min, round, sin } = Math;
const registered = new WeakMap();

// A pocket is described in the bind pose of the cut garment, in metres:
// name, side ('l', 'r', or 'both' for a pouch open on both sides, or a coat
// whose two hands lift the same front; `sewn` along its top, `arched` when
// the hand lies round the belly), slot, level; shells, the pieces of cloth it is cut
// into as { mesh, faces }, where faces is how many entries of the index belong
// to the outer shell and `apart` tells the stitches of a sleeve; axis { x, z },
// an upright line inside the body that the pocket is seen from; mouth, points along the opening of a left
// pocket with the hand coming in from the left; heading, how far the hand
// points towards the front from straight down, in radians; cloth, see below;
// bag, how deep a hand can go; give, how far the cloth behind it gives way in a wide pocket; low, a height the finer piece stays above; ahead, how far it reaches past the mouth towards the front;
// grain, points down the cloth between two folds, where the finer piece ends and which its threads follow;
// seams, lines of points down the cloth, next to each other, along a relief too narrow for the
// finer piece, whose columns then lie on them; lined, whether the bag shows from below;
// inner, the first and last stitches of what is sewn on the piece behind the hand;
// rim, whether the mouth is the edge of the garment, with nothing above it;
// and tucked, the first and last stitches of a flap on the first piece that goes
// in with the hand.
export function declarePocket(figure, pocket) {
  if (!registered.has(figure)) registered.set(figure, []);
  registered.get(figure).push(pocket);
}

// What is sewn on one of the pieces as a mesh of its own goes along with it.
export function trimPockets(figure, slot, level, mesh) {
  for (const pocket of pocketsOf(figure)) if (pocket.slot === slot && pocket.level === level) pocket.shells.push({ mesh, faces: 0 });
}

export const pocketsOf = figure => registered.get(figure) ?? [];

// How the cloth behaves: thickness, how far a bulge spreads before the garment
// pulls it back on the body, how much shorter the mouth stays than the cloth
// below it, and how round its smallest folds are.
const plainCloth = { thickness: .0028, spread: .075, edge: 3, round: .009 };

// The turn around the axis times a fixed radius, and the height: a flat map of
// the cloth. Lengths across the pocket are true at that radius.
const girth = .12;
function chartOf({ axis, side }) {
  const sign = side === 'r' ? -1 : 1;
  return {
    sign,
    to(x, y, z, out) {
      const a = sign * (x - axis.x), b = z - axis.z;
      out[0] = girth * atan2(a, b); out[1] = y; out[2] = hypot(a, b);
      return out;
    },
    out(s, v) { return v.set(sign * sin(s / girth), 0, cos(s / girth)); },
    from(s, y, r, v) { return this.out(s, v).multiplyScalar(r).add(new Vector3(axis.x, y, axis.z)); },
  };
}

// All triangles of a garment, also while a finer piece stands in for some.
const allFaces = ({ userData, index }) => userData.sewnIndex ?? index;

// The outermost shell under each place of the map. Stitches count on from one
// piece of cloth to the next.
function shellMap(shells, chart, box) {
  const step = .012, cols = ceil((box.right - box.left) / step), rows = ceil((box.top - box.low) / step), cells = Array.from({ length: cols * rows }, () => []);
  const total = shells.reduce((sum, { mesh }) => sum + mesh.geometry.attributes.position.count, 0);
  const places = new Float64Array(3 * total).fill(NaN), at = [0, 0, 0], corners = [];
  for (const { mesh, faces, base, apart, pattern: p } of shells) {
    const index = allFaces(mesh.geometry).array;
    const place = i => {
      const k = 3 * (base + i);
      if (Number.isNaN(places[k])) places.set(chart.to(p[3 * i], p[3 * i + 1], p[3 * i + 2], at), k);
      return k;
    };
    for (let k = 0; k < faces; k += 3) {
      if (apart?.(index[k])) continue;
      const a = place(index[k]), b = place(index[k + 1]), c = place(index[k + 2]);
      const s0 = min(places[a], places[b], places[c]), s1 = max(places[a], places[b], places[c]);
      if (s1 - s0 > girth) continue;
      const y0 = min(places[a + 1], places[b + 1], places[c + 1]), y1 = max(places[a + 1], places[b + 1], places[c + 1]);
      if (s1 < box.left || s0 > box.right || y1 < box.low || y0 > box.top) continue;
      for (let i = max(0, floor((s0 - box.left) / step)); i <= min(cols - 1, floor((s1 - box.left) / step)); i++) {
        for (let j = max(0, floor((y0 - box.low) / step)); j <= min(rows - 1, floor((y1 - box.low) / step)); j++) cells[i * rows + j].push(corners.length);
      }
      corners.push([a, b, c]);
    }
  }
  // The three stitches around a place, with their shares and the distance out.
  function find(s, y) {
    const i = clamp(floor((s - box.left) / step), 0, cols - 1), j = clamp(floor((y - box.low) / step), 0, rows - 1);
    let best = null, off = Infinity;
    for (const k of cells[i * rows + j]) {
      const [a, b, c] = corners[k];
      const ux = places[b] - places[a], uy = places[b + 1] - places[a + 1], vx = places[c] - places[a], vy = places[c + 1] - places[a + 1];
      const det = ux * vy - uy * vx;
      if (abs(det) < 1e-12) continue;
      const x = s - places[a], z = y - places[a + 1], v = (x * vy - z * vx) / det, w = (ux * z - uy * x) / det, u = 1 - v - w;
      const outside = max(0, -u, -v, -w);
      if (outside > .02) continue;
      const r = u * places[a + 2] + v * places[b + 2] + w * places[c + 2];
      // Where two stitches of a fold share a place, the outer one shows.
      if (outside < off - 1e-4 || outside < off + 1e-4 && r > best.r) {
        best = { ids: [a / 3, b / 3, c / 3], shares: [u, v, w], r };
        off = outside;
      }
    }
    return best;
  }
  return { find, places };
}

// The signed distance to the mouth, positive on the side the hand comes from,
// and how far along it a place lies. Past its ends the line runs straight on.
// The two mouths of a pouch mirror each other.
function mouthLine(points, pouch) {
  const legs = [], lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const [s, y] = points[i - 1], ds = points[i][0] - s, dy = points[i][1] - y, l = hypot(ds, dy);
    legs.push({ s, y, ds: ds / l, dy: dy / l, l });
    lengths.push(lengths[i - 1] + l);
  }
  const length = lengths.at(-1);
  return { length, at(t) {
    const d = t * length, i = clamp(lengths.findLastIndex(v => v <= d), 0, legs.length - 1), { s, y, ds, dy } = legs[i], u = d - lengths[i];
    return [s + u * ds, y + u * dy];
  }, near(s, y) {
    if (pouch) s = abs(s);
    let best = Infinity, sign = 1, along = 0;
    legs.forEach((leg, i) => {
      const a = (s - leg.s) * leg.ds + (y - leg.y) * leg.dy;
      const u = clamp(a, i ? 0 : -Infinity, i === legs.length - 1 ? Infinity : leg.l);
      const x = s - leg.s - u * leg.ds, z = y - leg.y - u * leg.dy, d = hypot(x, z);
      if (d >= best - 1e-12) return;
      best = d;
      sign = leg.ds * z - leg.dy * x >= 0 ? 1 : -1;
      along = lengths[i] + u;
    });
    return { d: sign * best, along };
  } };
}

// Where a line down the cloth is at a height.
function lineDown(points, chart) {
  const line = points.map(p => [...chart.to(...p, [0, 0, 0])].slice(0, 2)).sort((a, b) => a[1] - b[1]);
  return y => {
    const i = clamp(line.findLastIndex(p => p[1] <= y), 0, line.length - 2), [a, b] = [line[i], line[i + 1]];
    return lerp(a[0], b[0], clamp((y - a[1]) / (b[1] - a[1]), 0, 1));
  };
}

// Cut a square net along the mouth. Corners close to it move on to it. Some
// columns can lie on seams, with even ones on both sides of them.
function cutNet(box, step, line, slant, seams) {
  const half = (box.low + box.top) / 2, wide = (a, b) => max(1, round((b - a) / step));
  const before = seams.length ? wide(box.left, seams[0](half)) : 0, after = seams.length ? wide(seams.at(-1)(half), box.right) : 0;
  const cols = seams.length ? before + seams.length - 1 + after : round((box.right - box.left) / step), rows = round((box.top - box.low) / step);
  function column(i, y) {
    const left = box.left + slant(y), right = box.right + slant(y);
    if (!seams.length) return lerp(left, right, i / cols);
    if (i < before) return lerp(left, seams[0](y), i / before);
    return i > cols - after ? lerp(right, seams.at(-1)(y), (cols - i) / after) : seams[i - before](y);
  }
  const nodes = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    let y = lerp(box.low, box.top, j / rows), s = column(i, y);
    const edge = !i || !j || i === cols || j === rows;
    let { d, along } = line.near(s, y);
    if (!edge && abs(d) < .22 * step) {
      const h = 1e-5, a = (line.near(s + h, y).d - d) / h, b = (line.near(s, y + h).d - d) / h;
      if (seams.length && i >= before && i <= cols - after && abs(b) > .3) { y -= d / b; s = column(i, y); } else { s -= d * a; y -= d * b; }
      d = 0;
    }
    nodes.push({ s, y, d, along, edge });
  }
  const sides = [1, -1].map(side => ({ side, points: [], faces: [], ids: new Map() }));
  const point = (part, key, make) => {
    if (!part.ids.has(key)) { part.ids.set(key, part.points.length); part.points.push(make()); }
    return part.ids.get(key);
  };
  function cut(ids) {
    for (const part of sides) {
      const ring = [];
      ids.forEach((a, n) => {
        const b = ids[(n + 1) % 3], p = nodes[a], q = nodes[b], d = part.side * p.d, e = part.side * q.d;
        if (d >= 0) ring.push(point(part, a, () => p));
        if (d > 0 && e < 0 || d < 0 && e > 0) ring.push(point(part, a < b ? a + '_' + b : b + '_' + a, () => {
          const t = d / (d - e);
          return { s: lerp(p.s, q.s, t), y: lerp(p.y, q.y, t), d: 0, along: lerp(p.along, q.along, t), edge: p.edge && q.edge };
        }));
      });
      if (!ids.some(i => part.side * nodes[i].d > 0)) continue;
      for (let n = 2; n < ring.length; n++) part.faces.push(ring[0], ring[n - 1], ring[n]);
    }
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
    if (i + j & 1) { cut([a, b, c]); cut([b, d, c]); } else { cut([a, b, d]); cut([a, d, c]); }
  }
  return sides;
}

// Neighbours of every point of a net, in one flat list.
function links({ points, faces }) {
  const next = points.map(() => new Set());
  for (let k = 0; k < faces.length; k += 3) for (let n = 0; n < 3; n++) {
    next[faces[k + n]].add(faces[k + (n + 1) % 3]);
    next[faces[k + (n + 1) % 3]].add(faces[k + n]);
  }
  const start = new Uint32Array(points.length + 1);
  next.forEach((set, i) => { start[i + 1] = start[i] + set.size; });
  return { start, ends: Uint32Array.from(next.flatMap(set => [...set])) };
}

// How many steps every point lies from the border of a net. The mouth is no
// border, there the other half goes on.
function fromBorder({ points, faces, net: { start, ends } }) {
  const sides = new Map(), steps = new Uint8Array(points.length).fill(255), key = (a, b) => a < b ? a + '_' + b : b + '_' + a;
  for (let k = 0; k < faces.length; k += 3) for (let n = 0; n < 3; n++) {
    const id = key(faces[k + n], faces[k + (n + 1) % 3]);
    sides.set(id, (sides.get(id) ?? 0) + 1);
  }
  let next = [];
  for (const [id, count] of sides) if (count === 1) {
    const [a, b] = id.split('_').map(Number);
    if (points[a].d || points[b].d) next.push(a, b);
  }
  for (let step = 0; next.length; step++) {
    const now = [...new Set(next)].filter(i => steps[i] === 255);
    next = [];
    for (const i of now) { steps[i] = step; for (let k = start[i]; k < start[i + 1]; k++) next.push(ends[k]); }
  }
  return steps;
}

// Taut cloth drawn over an obstacle, as a height over the shell: the least
// stretched sheet that stays above it. `floors` holds the least height of each
// point. Pulled harder than by 1.6 the narrow triangles along the mouth swing.
function drawTaut({ sheet: { loose, start, ends, share }, held }, floors, height, passes) {
  for (let i = 0; i < height.length; i++) height[i] = held[i] ? 0 : max(0, floors[i]);
  for (let pass = 0; pass < passes; pass++) {
    let most = 0;
    for (let n = 0, count = loose.length; n < count; n++) {
      const m = pass & 1 ? count - 1 - n : n, i = loose[m], was = height[i];
      let sum = 0;
      for (let k = start[m]; k < start[m + 1]; k++) sum += share[k] * height[ends[k]];
      const taut = was + 1.6 * (sum - was), h = taut > floors[i] ? taut : floors[i], move = h > was ? h - was : was - h;
      height[i] = h;
      if (move > most) most = move;
    }
    if (most < 1e-5) return;
  }
}

// What each point of a sheet that is not sewn down takes from its neighbours.
// `pull` draws it back to the shell.
function sheetOf({ net: { start, ends }, held }, weights, pull) {
  const loose = [], first = [0], to = [], share = [];
  held.forEach((sewn, i) => {
    if (sewn) return;
    let all = pull;
    for (let k = start[i]; k < start[i + 1]; k++) all += weights[k];
    for (let k = start[i]; k < start[i + 1]; k++) if (!held[ends[k]]) { to.push(ends[k]); share.push(weights[k] / all); }
    loose.push(i);
    first.push(to.length);
  });
  return { loose: Uint32Array.from(loose), start: Uint32Array.from(first), ends: Uint32Array.from(to), share: Float64Array.from(share) };
}

// Take the last roughness out of a drawn sheet. It may give way by a hair.
// Points of the mouth follow only each other.
function iron({ net: { start, ends }, points, held }, floors, height, passes, give) {
  const next = new Float32Array(height.length);
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < height.length; i++) {
      let sum = 0, count = 0;
      for (let k = start[i]; k < start[i + 1]; k++) if (points[i].d || !points[ends[k]].d) { sum += height[ends[k]]; count++; }
      next[i] = held[i] || !count ? height[i] : max(floors[i] - give, lerp(height[i], sum / count, .5));
    }
    height.set(next);
  }
}

// The furthest and the nearest skin of the hand from the axis, on the map.
const pixel = .0025;
function handField(box, ball) {
  // The caps of a small ball: cloth cannot fold sharper than that.
  const caps = [], far = ceil(ball / pixel);
  for (let i = -far; i <= far; i++) for (let j = -far; j <= far; j++) {
    const d = pixel * hypot(i, j);
    if (d <= ball) caps.push([i, j, Math.sqrt(ball * ball - d * d) - ball]);
  }
  const cols = ceil((box.right - box.left) / pixel) + 1, rows = ceil((box.top - box.low) / pixel) + 1;
  const outer = new Float32Array(cols * rows), inner = new Float32Array(cols * rows), rounded = new Float32Array(cols * rows);
  return {
    clear() { outer.fill(-Infinity); inner.fill(Infinity); },
    draw(places, faces) {
      for (const [a, b, c] of faces) {
        const x0 = (places[3 * a] - box.left) / pixel, y0 = (places[3 * a + 1] - box.low) / pixel, r0 = places[3 * a + 2];
        const x1 = (places[3 * b] - box.left) / pixel, y1 = (places[3 * b + 1] - box.low) / pixel, r1 = places[3 * b + 2];
        const x2 = (places[3 * c] - box.left) / pixel, y2 = (places[3 * c + 1] - box.low) / pixel, r2 = places[3 * c + 2];
        const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
        const left = max(0, ceil(min(x0, x1, x2) - .5)), right = min(cols - 1, floor(max(x0, x1, x2) + .5));
        const low = max(0, ceil(min(y0, y1, y2) - .5)), top = min(rows - 1, floor(max(y0, y1, y2) + .5));
        for (let i = left; i <= right; i++) for (let j = low; j <= top; j++) {
          let v = 1 / 3, w = 1 / 3;
          if (abs(det) > 1e-9) {
            v = ((i - x0) * (y2 - y0) - (x2 - x0) * (j - y0)) / det;
            w = ((x1 - x0) * (j - y0) - (i - x0) * (y1 - y0)) / det;
            if (v < -.3 || w < -.3 || v + w > 1.3) continue;
          }
          const r = clamp(r0 + v * (r1 - r0) + w * (r2 - r0), min(r0, r1, r2), max(r0, r1, r2)), k = i * rows + j;
          if (r > outer[k]) outer[k] = r;
          if (r < inner[k]) inner[k] = r;
        }
      }
    },
    round() {
      rounded.fill(-Infinity);
      for (let i = far; i < cols - far; i++) for (let j = far; j < rows - far; j++) {
        const r = outer[i * rows + j];
        if (r > 0) for (const [a, b, drop] of caps) {
          const k = (i + a) * rows + j + b;
          if (r + drop > rounded[k]) rounded[k] = r + drop;
        }
      }
      // The skin is a mesh too. Take its corners off.
      for (let pass = 0; pass < 2; pass++) {
        outer.set(rounded);
        for (let i = 1; i < cols - 1; i++) for (let j = 1; j < rows - 1; j++) {
          const k = i * rows + j, sum = outer[k] + outer[k - 1] + outer[k + 1] + outer[k - rows] + outer[k + rows];
          if (Number.isFinite(sum)) rounded[k] = sum / 5;
        }
      }
    },
    far(s, y) {
      const a = (s - box.left) / pixel, b = (y - box.low) / pixel, i = floor(a), j = floor(b);
      if (i < 0 || j < 0 || i >= cols - 1 || j >= rows - 1) return -Infinity;
      const k = i * rows + j, u = a - i, v = b - j;
      const all = (1 - u) * ((1 - v) * rounded[k] + v * rounded[k + 1]) + u * ((1 - v) * rounded[k + rows] + v * rounded[k + rows + 1]);
      return Number.isFinite(all) ? all : max(rounded[k], rounded[k + 1], rounded[k + rows], rounded[k + rows + 1]);
    },
    near(s, y) { return gather(inner, s, y, min, Infinity); },
  };
  function gather(field, s, y, pick, none) {
    const i = floor((s - box.left) / pixel), j = floor((y - box.low) / pixel);
    if (i < 0 || j < 0 || i >= cols - 1 || j >= rows - 1) return none;
    const k = i * rows + j;
    return pick(field[k], field[k + 1], field[k + rows], field[k + rows + 1]);
  }
}

// Leave the triangles that the finer pieces cover out of the shell. Two pockets
// can share one shell, so each names its own.
const thinned = new WeakMap();
function leaveOut({ geometry }, faces, on) {
  let state = thinned.get(geometry);
  if (!state) thinned.set(geometry, state = { full: allFaces(geometry), parts: new Set(), ready: new Map() });
  if (on) state.parts.add(faces); else state.parts.delete(faces);
  if (!state.parts.size) {
    delete geometry.userData.sewnIndex;
    return geometry.setIndex(state.full);
  }
  geometry.userData.sewnIndex = state.full;
  const all = [...state.parts];
  let made = [...state.ready].find(([list]) => list.length === all.length && all.every(part => list.includes(part)))?.[1];
  if (!made) {
    const gone = new Set(all.flat()), { array } = state.full, left = [];
    for (let k = 0; k < array.length; k += 3) if (!gone.has(k)) left.push(array[k], array[k + 1], array[k + 2]);
    state.ready.set(all, made = new BufferAttribute(array.constructor.from(left), 1));
  }
  geometry.setIndex(made);
}

export function faceNormals(points, faces, count) {
  const out = new Float32Array(3 * count);
  for (let k = 0; k < faces.length; k += 3) {
    const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const i of [a, b, c]) { out[i] += x; out[i + 1] += y; out[i + 2] += z; }
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = hypot(out[i], out[i + 1], out[i + 2]) || 1;
    out[i] /= l; out[i + 1] /= l; out[i + 2] /= l;
  }
  return out;
}

// Whether a stitch is in a list of ranges, first and last in turn.
const among = (ranges = [], i) => ranges.some((start, k) => !(k & 1) && i >= start && i < ranges[k + 1]);

// One pocket at one level of detail: its finer piece of cloth and the shape a
// hand gives it.
export function pocketCloth(figure, pocket, cut) {
  const { level, lining, tucked, inner, give = Infinity } = pocket, chart = chartOf(pocket);
  let total = 0;
  const shells = pocket.shells.map(({ mesh, faces, apart }) => {
    const { attributes } = mesh.geometry, base = total, pattern = cut.get(mesh) ?? attributes.position.array.slice();
    total += attributes.position.count;
    return { mesh, faces, apart, base, attributes, pattern };
  });
  const shellOf = id => shells.findLast(({ base }) => id >= base), of = (id, name, c) => {
    const { base, attributes } = shellOf(id);
    return attributes[name].getComponent(id - base, c);
  };
  const cloth = { ...plainCloth, ...pocket.cloth }, step = level ? .0095 : .0046, turn = [0, 0, 0];
  const mouth = pocket.mouth.map(p => [...chart.to(...p, turn)].slice(0, 2)), both = pocket.side === 'both', line = mouthLine(mouth, both);
  const middle = line.at(.5), { heading } = pocket, reach = pocket.reach ?? .24, wide = pocket.wide ?? .09;
  const tip = [middle[0] - reach * sin(heading), middle[1] - reach * cos(heading)];
  // A pouch on the outside is sewn down along its top.
  const sewn = pocket.sewn ? max(...mouth.map(m => m[1])) : Infinity;
  const right = max(tip[0], ...mouth.map(m => m[0])) + wide;
  const box = {
    left: both ? -right : min(tip[0], ...mouth.map(m => m[0])) - (pocket.ahead ?? wide), right,
    low: max(tip[1] - .05, pocket.low ?? -Infinity), top: min(max(...mouth.map(m => m[1])) + (pocket.sewn ? .032 : .05), pocket.top ?? Infinity),
  };
  const grain = pocket.grain && lineDown(pocket.grain, chart), upright = grain?.(pocket.grain[pocket.grain.length >> 1][1]);
  const slant = y => grain ? grain(y) - upright : 0;
  if (grain) box.left = max(box.left, upright);
  const seams = (pocket.seams ?? []).map(points => lineDown(points, chart)).sort((a, b) => a(middle[1]) - b(middle[1]));
  const askew = max(0, ...(pocket.grain ?? []).map(p => abs(slant(p[1])))), all = { ...box, left: box.left - askew, right: box.right + askew };
  const shell = shellMap(shells, chart, all), [behind, front] = cutNet(box, step, line, slant, seams);

  // The blend of joints that carries a place on the shell.
  function blendOf({ ids, shares }) {
    const mix = new Map();
    ids.forEach((id, k) => {
      for (let j = 0; j < 4; j++) {
        const share = shares[k] * of(id, 'skinWeight', j), bone = of(id, 'skinIndex', j);
        if (share > 0) mix.set(bone, (mix.get(bone) ?? 0) + share);
      }
    });
    return [...mix];
  }

  // Tie every point of the net to the shell. Points past its edge drop out.
  for (const part of [behind, front]) {
    part.hits = part.points.map(({ s, y }) => shell.find(s, y));
    const keep = [];
    for (let k = 0; k < part.faces.length; k += 3) {
      const face = part.faces.slice(k, k + 3);
      if (face.every(i => part.hits[i])) keep.push(...face);
    }
    part.faces = keep;
    part.net = links(part);
    part.inward = fromBorder(part);
    // Sewn all round, and beside the two ends of the mouth. The cut edge of a
    // coat stays free.
    part.held = Uint8Array.from(part.points, (p, i) => +(p.edge || !part.hits[i] || p.y > sewn || !p.d && (p.along < .003 || p.along > line.length - .003)));
    const { start, ends } = part.net, weights = new Float32Array(ends.length);
    part.points.forEach((p, i) => {
      for (let k = start[i]; k < start[i + 1]; k++) {
        const q = part.points[ends[k]];
        weights[k] = (step / max(.3 * step, hypot(p.s - q.s, p.y - q.y))) ** 2 * (!p.d && !q.d ? cloth.edge * 4 : 1);
      }
    });
    part.sheet = sheetOf(part, weights, 4 * (step / cloth.spread) ** 2);
  }

  // The drawn piece: the front with its turned edge, and what lies behind the
  // hand, which runs on down into the bag.
  const vertices = [], index = [];
  const add = (part, list, make, flip) => {
    const ids = new Map();
    for (let k = 0; k < list.length; k += 3) {
      const face = [0, 1, 2].map(n => {
        const i = list[k + n];
        if (!ids.has(i)) ids.set(i, vertices.push({ part, i, ...make(part.points[i]) }) - 1);
        return ids.get(i);
      });
      if (flip) face.reverse();
      index.push(...face);
    }
    return ids;
  };
  const flip = chart.sign < 0, facing = .017;
  const outer = add(front, front.faces, () => ({ tone: 1, inset: 0 }), flip);
  const strip = [];
  for (let k = 0; k < front.faces.length; k += 3) if ([0, 1, 2].every(n => { const q = front.points[front.faces[k + n]]; return q.d > -facing && q.along > -step && q.along < line.length + step; })) strip.push(...front.faces.slice(k, k + 3));
  const open = p => smoothstep(min(p.along, line.length - p.along), 0, .012);
  const turned = add(front, strip, p => ({ tone: lerp(.62, .34, smoothstep(-p.d, 0, .012)), inset: lerp(.0008, .0016, open(p)), back: true }), !flip);
  // Close the turned edge.
  const rim = [];
  for (let k = 0; k < front.faces.length; k += 3) for (let n = 0; n < 3; n++) {
    const a = front.faces[k + n], b = front.faces[k + (n + 1) % 3];
    if (!front.points[a].d && !front.points[b].d && turned.has(a) && turned.has(b)) rim.push([a, b]);
  }
  for (const [a, b] of rim) {
    const quad = [outer.get(b), outer.get(a), turned.get(b), turned.get(a)];
    index.push(...(flip ? [quad[0], quad[2], quad[1], quad[1], quad[2], quad[3]] : [quad[0], quad[1], quad[2], quad[1], quad[3], quad[2]]));
  }
  const hind = add(behind, behind.faces, () => ({ tone: 1, inset: 0 }), flip);
  // The bag behind the hand, in the dark.
  const bag = [];
  // Inside a jacket all of it shows, down to a little above the hem.
  const beyond = pocket.lined ? .04 : 2.5 * step, down = pocket.lined ? .17 : pocket.arched ? .12 : .04;
  const near = front.points.map((p, i) => p.d > -down && p.along > -beyond && p.along < line.length + beyond && !(pocket.lined && front.inward[i] * step < .007));
  for (let k = 0; k < front.faces.length; k += 3) if ([0, 1, 2].every(n => near[front.faces[k + n]])) bag.push(...front.faces.slice(k, k + 3));
  // Round its border the bag of a jacket is sewn to the front.
  const closed = front.points.map((p, i) => pocket.lined && near[i] ? 1 - smoothstep(min(front.inward[i] * step - .007, p.d + down, p.along + beyond, line.length + beyond - p.along), 0, .03) : 0);
  const sack = add(front, bag, p => ({ tone: lerp(.5, .16, smoothstep(-p.d, 0, .02) * (pocket.lined ? 1 - smoothstep(-p.d, .03, .07) : 1)) * (pocket.lined ? 1.5 : 1), inset: .0004 + .0028 * smoothstep(-p.d, 0, .006) + (pocket.arched ? 0 : .011) * smoothstep(-p.d, .010, .034), lined: true }), flip);
  // From below one can see into a jacket, so a wall shuts the bag all round.
  if (pocket.lined) {
    const sides = new Map(), hem = new Map();
    const seam = i => hem.get(i) ?? hem.set(i, vertices.push({ part: front, i, tone: .62, inset: .0008, back: true }) - 1).get(i);
    for (let k = 0; k < bag.length; k += 3) for (let n = 0; n < 3; n++) {
      const a = bag[k + n], b = bag[k + (n + 1) % 3];
      if (!sides.delete(b + '_' + a)) sides.set(a + '_' + b, [a, b]);
    }
    for (const [a, b] of sides.values()) if (max(front.points[a].d, front.points[b].d) < -.01) {
      const quad = [sack.get(a), sack.get(b), seam(a), seam(b)];
      index.push(...(flip ? [quad[0], quad[2], quad[1], quad[1], quad[2], quad[3]] : [quad[0], quad[1], quad[2], quad[1], quad[3], quad[2]]));
    }
  }

  const count = vertices.length, points = new Float32Array(3 * count), lit = new Float32Array(3 * count);
  const offset = new Float32Array(3 * count), tilt = new Float32Array(3 * count), corners = new Uint32Array(3 * count), shares = new Float32Array(3 * count);
  const colors = new Float32Array(3 * count), coords = new Float32Array(2 * count), joints = new Uint16Array(4 * count), weights = new Float32Array(4 * count);
  const from = new Uint8Array(count);
  vertices.forEach(({ part, i, tone, lined }, v) => {
    const { ids, shares: w } = part.hits[i], { base } = shellOf(ids[0]);
    from[v] = shells.findIndex(s => s.base === base);
    ids.forEach((id, k) => {
      corners[3 * v + k] = 3 * (id - base);
      shares[3 * v + k] = w[k];
      for (let c = 0; c < 3; c++) colors[3 * v + c] += w[k] * of(id, 'color', c) * tone;
      for (let c = 0; c < 2; c++) coords[2 * v + c] += w[k] * of(id, 'uv', c);
    });
    if (lined && lining) lining.clone().multiplyScalar(tone).toArray(colors, 3 * v);
    const top = blendOf(part.hits[i]).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((t, [, share]) => t + share, 0);
    top.forEach(([bone, share], j) => { joints[4 * v + j] = bone; weights[4 * v + j] = share / sum; });
  });
  const piece = new BufferGeometry();
  piece.setAttribute('position', new BufferAttribute(points, 3));
  piece.setAttribute('normal', new BufferAttribute(lit, 3));
  piece.setAttribute('color', new BufferAttribute(colors, 3));
  piece.setAttribute('uv', new BufferAttribute(coords, 2));
  piece.setAttribute('skinIndex', new BufferAttribute(joints, 4));
  piece.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  if (shells[0].attributes.uv2) piece.setAttribute('uv2', new BufferAttribute(Float32Array.from({ length: 2 * count }, (_, i) => i & 1 ? .5 : .25), 2));
  piece.setIndex(index);
  const patch = new SkinnedMesh(piece, shells[0].mesh.material);
  patch.name = 'Pocket_' + pocket.name + '_' + pocket.side;
  patch.castShadow = patch.receiveShadow = true;
  patch.frustumCulled = false;
  patch.visible = false;

  // Stitches of the shell and of what is sewn on it move with the piece. The
  // shell itself goes a little deeper, out of sight.
  const { places } = shell, riders = [];
  const reachS = [box.left + 1.2 * step, box.right - 1.2 * step], reachY = [box.low + 1.2 * step, box.top - 1.2 * step];
  shells.forEach(({ mesh, faces, apart, base, pattern: p }, m) => {
    const sewn = new Set(allFaces(mesh.geometry).array.subarray(0, faces));
    for (let i = 0; i < p.length / 3; i++) {
      if (apart?.(i)) continue;
      const id = base + i, own = sewn.has(i);
      if (!own) places.set(chart.to(p[3 * i], p[3 * i + 1], p[3 * i + 2], turn), 3 * id);
      const s = places[3 * id], y = places[3 * id + 1];
      if (!(s - slant(y) > reachS[0] && s - slant(y) < reachS[1] && y > reachY[0] && y < reachY[1])) continue;
      // A thing on the far side of the body has the same place on the map.
      const hit = shell.find(s, y);
      if (!hit || abs(places[3 * id + 2] - hit.r) > .03) continue;
      riders.push({ i, m, own, flap: !m && among(tucked, i), hidden: false, part: !pocket.rim && line.near(s, y).d > (own ? 0 : .0045) ? behind : front, sunk: !m && among(inner, i) && line.near(s, y).d < .0045, s, y });
    }
  });
  // Where each rider sits on the net.
  const bins = new Map();
  for (const part of [behind, front]) {
    const cells = new Map();
    for (let k = 0; k < part.faces.length; k += 3) {
      const face = [part.faces[k], part.faces[k + 1], part.faces[k + 2]], ps = face.map(i => part.points[i]);
      for (let i = floor(min(...ps.map(p => p.s)) / step); i <= floor(max(...ps.map(p => p.s)) / step); i++) {
        for (let j = floor(min(...ps.map(p => p.y)) / step); j <= floor(max(...ps.map(p => p.y)) / step); j++) {
          const key = i + '_' + j;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(face);
        }
      }
    }
    bins.set(part, cells);
  }
  const span = new Uint32Array(3 * riders.length), mix = new Float32Array(3 * riders.length);
  riders.forEach(({ part, s, y }, n) => {
    let off = Infinity;
    for (const ds of [0, -1, 1]) for (const dy of [0, -1, 1]) for (const face of bins.get(part).get((floor(s / step) + ds) + '_' + (floor(y / step) + dy)) ?? []) {
      const [a, b, c] = face.map(i => part.points[i]), det = (b.s - a.s) * (c.y - a.y) - (b.y - a.y) * (c.s - a.s);
      if (abs(det) < 1e-12) continue;
      const v = ((s - a.s) * (c.y - a.y) - (y - a.y) * (c.s - a.s)) / det, w = ((b.s - a.s) * (y - a.y) - (b.y - a.y) * (s - a.s)) / det;
      const out = max(0, v + w - 1, -v, -w);
      if (out >= off) continue;
      const share = [1 - v - w, v, w].map(x => clamp(x, 0, 1)), sum = share[0] + share[1] + share[2];
      off = out;
      span.set(face, 3 * n);
      mix.set(share.map(x => x / sum), 3 * n);
      if (!out) return;
    }
  });

  // Only what lies well inside the finer piece leaves the shell.
  const covered = shells.map(({ mesh, faces }, m) => {
    const gone = new Set(), { array } = allFaces(mesh.geometry), list = [];
    riders.forEach((rider, n) => {
      if (rider.m !== m || !rider.own || [0, 1, 2].some(k => rider.part.inward[span[3 * n + k]] < 2)) return;
      rider.hidden = true;
      gone.add(rider.i);
    });
    for (let k = 0; k < faces; k += 3) if ([0, 1, 2].every(n => gone.has(array[k + n]))) list.push(k);
    return list;
  });

  const field = handField(all, cloth.round), v = new Vector3(), out = new Vector3();
  const radii = [behind, front].map(part => Float32Array.from(part.hits, hit => hit?.r ?? 0));
  const heights = [behind, front].map(part => new Float32Array(part.points.length)), hollow = new Float32Array(front.points.length);
  // Places where the cloth lies on the hand, spread over it. The cloth is sewn
  // to the thigh and the hand is not, so in another pose these move with the
  // hand and take the cloth between them and the seams along.
  const grips = [], gripsAt = .012;
  // The last place of these stays zero, for what does not move.
  const cover = new Float32Array(front.points.length), still = 3 * front.points.length, drift = new Float32Array(still + 3);
  const reached = .022, need = new Float32Array(front.points.length), lift = new Float32Array(front.points.length);
  let tips = [], blends, led = new Uint32Array(0), leads = new Uint8Array(0), leadShares = new Float32Array(0);
  function grip(hands, floors, height) {
    grips.length = 0;
    const touch = [];
    front.points.forEach((q, i) => { if (front.hits[i] && floors[i] > 0 && height[i] < floors[i] + 5e-4) touch.push(i); });
    const gap = new Float64Array(touch.length).fill(Infinity), S = Float64Array.from(touch, i => front.points[i].s), Y = Float64Array.from(touch, i => front.points[i].y);
    for (let next = 0; touch.length && grips.length < 90;) {
      const s = S[next], y = Y[next];
      grips.push({ i: touch[next], s, y });
      let far = 0;
      for (let k = 0; k < gap.length; k++) {
        const d = (S[k] - s) ** 2 + (Y[k] - y) ** 2;
        if (d < gap[k]) gap[k] = d;
        if (gap[k] > gap[far]) far = k;
      }
      if (gap[far] < gripsAt ** 2) break;
      next = far;
    }
    if (!hands.length) grips.length = 0;
    for (const g of grips) {
      const r = radii[1][g.i] + height[g.i], { ids, shares: w } = front.hits[g.i], { base, attributes } = shellOf(ids[0]);
      let best = Infinity;
      for (const { placed, skin, live } of hands) for (let k = 0; k < placed.length; k += 3) {
        const d = (placed[k] - g.s) ** 2 + (placed[k + 1] - g.y) ** 2 + (placed[k + 2] - r) ** 2;
        if (d < best) { best = d; g.live = live; g.on = skin; g.skin = k / 3; }
      }
      const skin = g.on;
      chart.from(g.s, g.y, r, v);
      g.off = [v.x - skin[3 * g.skin], v.y - skin[3 * g.skin + 1], v.z - skin[3 * g.skin + 2]];
      Object.assign(g, { ids: ids.map(id => 3 * (id - base)), w, position: attributes.position, blend: blendOf(front.hits[g.i]), move: [0, 0, 0] });
    }
    const on = new Float32Array(floors.length);
    for (const i of touch) on[i] = 1;
    drawTaut(front, on, cover, level ? 30 : 45);
    const near = [], ids = [], parts = [];
    const four = [0, 0, 0, 0], gaps = [0, 0, 0, 0], pulls = [0, 0, 0, 0];
    cover.forEach((c, i) => {
      if (c < .01 || !grips.length) return;
      // The four nearest, from the nearest on.
      const { s, y } = front.points[i];
      four.fill(0);
      gaps.fill(Infinity);
      grips.forEach((g, k) => {
        const d = (g.s - s) ** 2 + (g.y - y) ** 2;
        if (d >= gaps[3]) return;
        let n = 3;
        for (; n && d < gaps[n - 1]; n--) { gaps[n] = gaps[n - 1]; four[n] = four[n - 1]; }
        gaps[n] = d;
        four[n] = k;
      });
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += pulls[k] = Math.exp((gaps[0] - gaps[k]) / gripsAt ** 2);
      near.push(3 * i);
      for (let k = 0; k < 4; k++) { ids.push(four[k]); parts.push(c * pulls[k] / sum); }
    });
    drift.fill(0);
    led = Uint32Array.from(near); leads = Uint8Array.from(ids); leadShares = Float32Array.from(parts);
    // What of the hand lies against the cloth, below the mouth.
    const outermost = new Map();
    for (const { placed, live, faces } of hands) for (const skin of new Set(faces.flat())) {
      const [s, y, r] = placed.subarray(3 * skin, 3 * skin + 3), deep = -line.near(s, y).d, key = floor(s / .005) + '_' + floor(y / .005);
      if (deep > .03 && r > field.far(s, y) - .008 && !(outermost.get(key)?.r > r)) outermost.set(key, { r, live, skin, sunk: .03 * (1 - smoothstep(deep, .03, .06)) });
    }
    tips = [...outermost.values()];
    if (blends) return;
    const all = front.hits.map((hit, i) => hit && !front.held[i] && front.points[i].d < -.02 ? blendOf(hit) : []), first = [0];
    for (const list of all) first.push(first.at(-1) + list.length);
    blends = { first, joints: Uint16Array.from(all.flat(), ([bone]) => bone), parts: Float32Array.from(all.flat(), ([, share]) => share) };
  }

  const blended = new Matrix4(), local = new Matrix4();
  // How far each grip has gone from the cloth in the pose of the figure.
  function follow() {
    const { bones, boneInverses } = figure.skeleton, ready = new Map(), facing = new Vector3(), up = new Vector3();
    const moved = bone => ready.get(bone) ?? ready.set(bone, new Matrix4().multiplyMatrices(bones[bone].matrixWorld, boneInverses[bone]).elements).get(bone);
    for (const g of grips) {
      const e = blended.elements.fill(0), { ids, w, position: { array: p } } = g;
      for (const [bone, share] of g.blend) {
        const m = moved(bone);
        for (let k = 0; k < 16; k++) e[k] += share * m[k];
      }
      g.live(g.skin, v).applyMatrix4(blended.invert());
      chart.out(g.s, out);
      const h = heights[1][g.i];
      for (let c = 0; c < 3; c++) {
        g.move[c] = v.getComponent(c) + g.off[c] - h * out.getComponent(c) - w[0] * p[ids[0] + c] - w[1] * p[ids[1] + c] - w[2] * p[ids[2] + c];
      }
      // What moves most gets a little more room.
      const room = min(.0025, .12 * hypot(...g.move));
      for (let c = 0; c < 3; c++) g.move[c] += room * out.getComponent(c);
      facing.add(out.transformDirection(blended.invert()));
      up.add(v.set(0, 1, 0).transformDirection(blended));
    }
    for (let n = 0; n < led.length; n++) {
      let x = 0, y = 0, z = 0;
      for (let k = 4 * n; k < 4 * n + 4; k++) { const w = leadShares[k], { move } = grips[leads[k]]; x += w * move[0]; y += w * move[1]; z += w * move[2]; }
      const i = led[n];
      drift[i] = x; drift[i + 1] = y; drift[i + 2] = z;
    }
    if (tips.length) clear(facing, up, moved);
  }

  // When the thigh turns under the hand, the cloth slides over the fingers and
  // they come to lie under a part that was not raised for them. Raise it there
  // as well. `facing` and `up` are the ways the cloth looks and runs, `moved` is
  // the turn of a bone.
  function clear(facing, up, moved) {
    const home = blended.copy(figure.root.matrixWorld).invert(), turns = [];
    facing.transformDirection(home);
    const across = up.transformDirection(home).cross(facing).normalize().clone();
    up.crossVectors(facing, across);
    const near = new Map(), key = (i, j) => 4096 * i + j;
    for (const tip of tips) {
      tip.live(tip.skin, v).applyMatrix4(home);
      tip.x = v.dot(across); tip.y = v.dot(up); tip.z = v.dot(facing) - tip.sunk;
      const a = floor(tip.x / reached), b = floor(tip.y / reached);
      for (let i = a - 1; i < a + 2; i++) for (let j = b - 1; j < b + 2; j++) {
        const id = key(i, j), cell = near.get(id);
        if (!cell) near.set(id, { top: tip.z, list: [tip] });
        else { cell.list.push(tip); if (tip.z > cell.top) cell.top = tip.z; }
      }
    }
    need.fill(0);
    let short = 0;
    const { first, joints, parts } = blends, room = level ? .0025 : .0015;
    const turn = bone => {
      const { elements: e } = local.fromArray(moved(bone)).premultiply(home);
      return turns[bone] = [across, up, facing].flatMap(a => [0, 4, 8, 12].map(c => a.x * e[c] + a.y * e[c + 1] + a.z * e[c + 2]));
    };
    for (const n of led) {
      const i = n / 3;
      if (first[i] === first[i + 1]) continue;
      const { ids, shares: w } = front.hits[i], { base, attributes: { position: { array: p } } } = shellOf(ids[0]);
      const a = 3 * (ids[0] - base), b = 3 * (ids[1] - base), c = 3 * (ids[2] - base), h = heights[1][i];
      chart.out(front.points[i].s, out);
      const px = w[0] * p[a] + w[1] * p[b] + w[2] * p[c] + h * out.x + drift[n], py = w[0] * p[a + 1] + w[1] * p[b + 1] + w[2] * p[c + 1] + drift[n + 1], pz = w[0] * p[a + 2] + w[1] * p[b + 2] + w[2] * p[c + 2] + h * out.z + drift[n + 2];
      let x = 0, y = 0, z = 0, lean = 0;
      for (let k = first[i]; k < first[i + 1]; k++) {
        const m = turns[joints[k]] ?? turn(joints[k]), share = parts[k];
        x += share * (m[0] * px + m[1] * py + m[2] * pz + m[3]);
        y += share * (m[4] * px + m[5] * py + m[6] * pz + m[7]);
        z += share * (m[8] * px + m[9] * py + m[10] * pz + m[11]);
        lean += share * (m[8] * out.x + m[10] * out.z);
      }
      const cell = near.get(key(floor(x / reached), floor(y / reached)));
      z -= room;
      if (!cell || cell.top <= z) continue;
      let most = 0;
      for (const tip of cell.list) {
        // Under a small ball that rolls over the hand.
        const d = (tip.x - x) ** 2 + (tip.y - y) ** 2, gap = tip.z - z - d / (2 * cloth.round);
        if (gap <= 0 || d >= reached * reached) continue;
        // What lies far below is not over the hand but beside it.
        const h = gap * (1 - smoothstep(gap, .025, .06)) * (1 - smoothstep(Math.sqrt(d), .004, reached));
        if (h > most) most = h;
      }
      need[i] = most / max(.5, lean) * smoothstep(-front.points[i].d, .02, .05);
      if (need[i] > short) short = need[i];
    }
    if (short) {
      drawTaut(front, need, lift, 8);
      for (const n of led) {
        const h = lift[n / 3];
        chart.out(front.points[n / 3].s, out);
        drift[n] += h * out.x; drift[n + 2] += h * out.z;
      }
    }
  }

  // The border of the piece goes in under the shell, the rest lies on it.
  const tuck = ({ inward }, i) => [-.0016, -.0006][inward[i]] ?? .0004;

  // Which corner of which net a drawn point is, and how far it moves out.
  const node = Uint32Array.from(vertices, ({ part, i }) => part === front ? 3 * i : still);
  const pushed = new Uint32Array(3 * count);
  {
    const at = shells.map(() => new Map());
    riders.forEach(({ i, m }, n) => at[m].set(3 * i, 3 * n));
    corners.forEach((id, k) => { pushed[k] = at[from[floor(k / 3)]].get(id) ?? 3 * riders.length; });
  }
  const rise = new Float32Array(3 * riders.length), moves = new Float32Array(3 * riders.length + 3), lean = new Float32Array(3 * riders.length + 3), long = new Float32Array(riders.length + 1).fill(1);

  // Shape the cloth over the hands in it: the points and faces of their skin in
  // the bind pose of the garment, and the corners of the triangles of the arm
  // above. `live` gives the place of one point of that skin in the present pose.
  function shape(hands) {
    const place = list => {
      const placed = new Float64Array(list.length);
      for (let i = 0; i < list.length; i += 3) placed.set(chart.to(list[i], list[i + 1], list[i + 2], turn), i);
      return placed;
    };
    const inside = hands.map(({ points: skin, live, faces }) => ({ skin, live, faces, placed: place(skin) }));
    field.clear();
    hands.forEach(({ faces, arm }, n) => {
      field.draw(inside[n].placed, faces);
      field.draw(place(arm), Array.from({ length: arm.length / 9 }, (_, i) => [3 * i, 3 * i + 1, 3 * i + 2]));
    });
    field.round();
    [behind, front].forEach((part, n) => {
      const floors = new Float32Array(part.points.length), radius = radii[n], height = heights[n];
      part.points.forEach(({ s, y }, i) => {
        // What lies behind the hand gives way inwards instead.
        const r = n ? field.far(s, y) : field.near(s, y);
        floors[i] = n ? max(0, r + cloth.thickness - radius[i]) : clamp(radius[i] - r + .0015, 0, give);
        if (!Number.isFinite(floors[i])) floors[i] = 0;
      });
      drawTaut(part, floors, height, level ? 40 : 60);
      iron(part, floors, height, level ? 2 : 9, .5 * cloth.thickness);
      if (n) grip(inside.filter(hand => hand.live), floors, height);
      else for (let i = 0; i < height.length; i++) height[i] = -height[i];
    });
    // The bag passes behind the hand as well.
    drawTaut(front, Float32Array.from(front.points, ({ s, y }, i) => {
      const deep = radii[1][i] - field.near(s, y) + .0015;
      return Number.isFinite(deep) ? clamp(deep, 0, pocket.lined ? Infinity : give) : 0;
    }), hollow, level ? 30 : 40);
    // How far out the bag lies, always behind the hand.
    const deep = front.points.map(({ s, y }, i) => {
      const h = heights[1][i], low = min(0, h) - hollow[i];
      if (!closed[i]) return low;
      let room = h - .004;
      for (let k = 0; k < 9; k++) {
        const r = k ? field.near(s + .01 * cos(k * Math.PI / 4), y + .01 * sin(k * Math.PI / 4)) : field.near(s, y);
        if (Number.isFinite(r)) room = min(room, r - radii[1][i] - .0015);
      }
      return lerp(low, max(low, room), closed[i]);
    });
    // The piece in the pattern, against the shell it is tied to.
    riders.forEach(({ own, hidden, flap, sunk, part, s, y }, n) => {
      const height = heights[part === front ? 1 : 0];
      let h = 0;
      for (let k = 0; k < 3; k++) h += mix[3 * n + k] * height[span[3 * n + k]];
      // Coarser trims cut the corner of a bulge, but not along the mouth.
      h += own ? hidden ? -.0012 : 0 : h > 0 ? .06 * h * smoothstep(abs(line.near(s, y).d), .003, .012) : -.005 * min(1, -h / .003);
      // The finer piece spans the pleats that a strap dips into.
      if (!own) h += pocket.trims ?? 0;
      if (flap) h -= .016;
      if (sunk) h = -.02;
      chart.out(s, v).multiplyScalar(h).toArray(rise, 3 * n);
    });
    const bent = new Float32Array(3 * count), base = new Float32Array(3 * count);
    vertices.forEach(({ part, i, inset, lined }, k) => {
      const { s } = part.points[i], h = (lined ? deep[i] : heights[part === front ? 1 : 0][i]) + tuck(part, i);
      const rest = shells[from[k]].pattern;
      chart.out(s, v);
      for (let c = 0; c < 3; c++) {
        let at = 0;
        for (let j = 0; j < 3; j++) at += shares[3 * k + j] * rest[corners[3 * k + j] + c];
        base[3 * k + c] = at;
        offset[3 * k + c] = (h - inset) * v.getComponent(c);
        // The turn under the border is too small to shade.
        bent[3 * k + c] = at + (h - tuck(part, i) - inset) * v.getComponent(c);
      }
    });
    const before = faceNormals(base, index, count), after = faceNormals(bent, index, count);
    // The turned edge faces the hand.
    vertices.forEach(({ back }, k) => { for (let c = 0; c < 3; c++) tilt[3 * k + c] = after[3 * k + c] - (back ? 0 : before[3 * k + c]); });
    // Trims turn with the cloth below them, and so does the shell round it.
    lean.fill(0);
    riders.forEach(({ own, hidden, part }, n) => {
      if (hidden) return;
      const ids = part === front ? outer : hind;
      for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) lean[3 * n + c] += mix[3 * n + k] * (tilt[3 * ids.get(span[3 * n + k]) + c] ?? 0);
      if (own) return;
      const far = .55 / max(.55, hypot(lean[3 * n], lean[3 * n + 1], lean[3 * n + 2]));
      for (let c = 0; c < 3; c++) lean[3 * n + c] *= far;
    });
  }

  // How far out the front lies at a place of the map, over the hand.
  function over(s, y) {
    let best = null, off = 1e-3;
    for (const face of bins.get(front).get(floor(s / step) + '_' + floor(y / step)) ?? []) {
      const [a, b, c] = face.map(i => front.points[i]), det = (b.s - a.s) * (c.y - a.y) - (b.y - a.y) * (c.s - a.s);
      if (abs(det) < 1e-12) continue;
      const v = ((s - a.s) * (c.y - a.y) - (y - a.y) * (c.s - a.s)) / det, w = ((b.s - a.s) * (y - a.y) - (b.y - a.y) * (s - a.s)) / det;
      const beyond = max(0, v + w - 1, -v, -w), at = i => radii[1][face[i]] + heights[1][face[i]];
      if (beyond < off) { off = beyond; best = (1 - v - w) * at(0) + v * at(1) + w * at(2); }
    }
    return best;
  }

  // The solvers can put other arrays in place.
  const arrays = (name = 'position') => shells.map(({ attributes }) => attributes[name].array);
  const touch = name => { for (const { attributes } of shells) attributes[name].needsUpdate = true; };
  let laid = false, shownNow = false;
  const saved = new Float32Array(3 * riders.length), shaded = new Float32Array(3 * riders.length), at = Uint32Array.from(riders, r => 3 * r.i), on = Uint8Array.from(riders, r => r.m), leading = Uint8Array.from(riders, r => +(r.part === front && !r.sunk));
  const back = Uint8Array.from(vertices, v => +!v.back), follows = Uint8Array.from(vertices, v => +(!v.lined || !!pocket.lined));
  function attach() {
    if (patch.parent) return;
    figure.root.add(patch);
    patch.bind(figure.skeleton, new Matrix4());
    patch.updateMatrixWorld(true);
  }
  return {
    pocket, patch, chart, line, shape, front: grain && box.left, over, find: shell.find, blendOf,
    // Push the shell and its trims out in the pattern, before other clothes
    // are laid over them.
    lay() {
      if (laid) return;
      laid = true;
      follow();
      const all = arrays();
      for (let n = 0; n < at.length; n++) {
        const p = all[on[n]], k = 3 * n, i = at[n];
        let x = rise[k], y = rise[k + 1], z = rise[k + 2];
        if (leading[n]) {
          const a = 3 * span[k], b = 3 * span[k + 1], c = 3 * span[k + 2], u = mix[k], v = mix[k + 1], w = mix[k + 2];
          x += u * drift[a] + v * drift[b] + w * drift[c];
          y += u * drift[a + 1] + v * drift[b + 1] + w * drift[c + 1];
          z += u * drift[a + 2] + v * drift[b + 2] + w * drift[c + 2];
        }
        moves[k] = x; moves[k + 1] = y; moves[k + 2] = z;
        saved[k] = p[i]; saved[k + 1] = p[i + 1]; saved[k + 2] = p[i + 2];
        p[i] += x; p[i + 1] += y; p[i + 2] += z;
      }
      const lights = arrays('normal');
      for (let n = 0; n < at.length; n++) {
        const l = lights[on[n]], i = at[n], k = 3 * n;
        shaded[k] = l[i]; shaded[k + 1] = l[i + 1]; shaded[k + 2] = l[i + 2];
        const x = l[i] + lean[k], y = l[i + 1] + lean[k + 1], z = l[i + 2] + lean[k + 2], length = Math.sqrt(x * x + y * y + z * z) || 1, d = 1 / length;
        long[n] = length;
        l[i] = d * x; l[i + 1] = d * y; l[i + 2] = d * z;
      }
      touch('position');
      touch('normal');
    },
    // Draw the finer piece over the shell as it lies now.
    show() {
      attach();
      const all = arrays(), lights = arrays('normal');
      for (let k = 0; k < 3 * count; k += 3) {
        const p = all[from[k / 3]], n = lights[from[k / 3]];
        const a = corners[k], b = corners[k + 1], c = corners[k + 2], u = shares[k], v = shares[k + 1], w = shares[k + 2];
        const f = pushed[k], g = pushed[k + 1], h = pushed[k + 2], i = k / 3, d = follows[i] ? node[i] : still;
        points[k] = u * (p[a] - moves[f]) + v * (p[b] - moves[g]) + w * (p[c] - moves[h]) + offset[k] + drift[d];
        points[k + 1] = u * (p[a + 1] - moves[f + 1]) + v * (p[b + 1] - moves[g + 1]) + w * (p[c + 1] - moves[h + 1]) + offset[k + 1] + drift[d + 1];
        points[k + 2] = u * (p[a + 2] - moves[f + 2]) + v * (p[b + 2] - moves[g + 2]) + w * (p[c + 2] - moves[h + 2]) + offset[k + 2] + drift[d + 2];
        // As the shell lay before it was turned with this piece.
        const o = back[i], U = u * long[f / 3], V = v * long[g / 3], W = w * long[h / 3];
        const x = o * (U * n[a] + V * n[b] + W * n[c] - u * lean[f] - v * lean[g] - w * lean[h]) + tilt[k], y = o * (U * n[a + 1] + V * n[b + 1] + W * n[c + 1] - u * lean[f + 1] - v * lean[g + 1] - w * lean[h + 1]) + tilt[k + 1], z = o * (U * n[a + 2] + V * n[b + 2] + W * n[c + 2] - u * lean[f + 2] - v * lean[g + 2] - w * lean[h + 2]) + tilt[k + 2];
        const l = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
        lit[k] = l * x; lit[k + 1] = l * y; lit[k + 2] = l * z;
      }
      piece.attributes.position.needsUpdate = piece.attributes.normal.needsUpdate = true;
      if (shownNow) return;
      shownNow = true;
      // Whoever reads the level that is not on display leaves it out of sight.
      patch.visible = figure.lod[level].some(mesh => mesh.visible && !figure.lod[1 - level].includes(mesh));
      figure.lod[level].push(patch);
      shells.forEach(({ mesh }, m) => { if (covered[m].length) leaveOut(mesh, covered[m], true); });
    },
    hide() {
      if (!shownNow) return;
      shownNow = patch.visible = false;
      const list = figure.lod[level], at = list.indexOf(patch);
      if (at >= 0) list.splice(at, 1);
      shells.forEach(({ mesh }, m) => { if (covered[m].length) leaveOut(mesh, covered[m], false); });
    },
    lift() {
      if (!laid) return;
      laid = false;
      const all = arrays();
      for (let n = at.length - 1; n >= 0; n--) for (let c = 0; c < 3; c++) all[on[n]][at[n] + c] = saved[3 * n + c];
      const lights = arrays('normal');
      for (let n = at.length - 1; n >= 0; n--) for (let c = 0; c < 3; c++) lights[on[n]][at[n] + c] = shaded[3 * n + c];
      touch('position');
      touch('normal');
    },
    dispose() {
      this.hide();
      this.lift();
      patch.removeFromParent();
      piece.dispose();
    },
  };
}
