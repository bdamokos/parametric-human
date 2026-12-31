// Clothes that hang from the hips as coarse nets. A net is sewn to the waist and
// falls over the posed legs, over the nets below it and on to the floor. The
// drawn cloth rides on it with its own pleats, pockets and hems.
import { Matrix4, Vector3 } from 'three';
import { asCut, wornLevels } from '../shared/cloth.mjs';
import { weightOf } from '../shared/gravity.mjs';

const { abs, atan2, sqrt, min, max, exp, floor, ceil, round, PI } = Math;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const ease = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// The net: threads round the hips, and metres between its rows.
export const AROUND = 96, ROW = .02;
// Room between the body and a net, between a net and the floor, and between two nets.
export const ROOM = .008, OVER = .004, BETWEEN = .002;
// How often the threads are pulled straight in a small step. The air slows cloth, and
// far more where that moves flat against it, by the square of its speed.
const PULLS = 8, DRAG = 5, FLAG = 12;
// How much of its hold on the waistband a thigh gives up.
const LETS = .85;
// Room between the cloth and a hand that passes, and how near cloth counts for it.
// How much of a step aside takes it out of the cloth, at least.
const AIR = .006, BESIDE = .14, SLANT = .4;
// How far below the seam a lap still folds the cloth, in nodes, and how far above it,
// in metres.
const BELOW = 4 * AROUND, RIM = .2;
// How deep in a leg cloth may be for a last touch, in metres, and how often the way out
// of a fold is evened out in time.
const TOUCH = [.02, .04], SLIPS = 2;
const LEG_GRIP = .1, FLOOR_GRIP = .35;
// How deep in the cloth below a net still knows the way out, and how far beside it.
const CAUGHT = .07, OFF = .022;
// How far from the middle of a hand cloth goes down with it.
const REACH = .16;
// How steeply cloth comes up beside a hand that presses it down, and how near it is
// right under it.
const SLOPE = 1.2, UNDER = .009, MORE = .008;
// How little cloth beside a hand faces away from the leg.
const HANGS = .1;
// How high cloth is that lies on the floor, how near a hand that lies on it, and how
// flat its weight presses that.
const FLOOR = .05, BED = .012, FLAT = .0025;
// How high over a hand cloth is that this presses down, or else that falls on it.
const LAID = .03, TENT = .12;
// How far drawn cloth may stick out through what lies on it.
const THROUGH = .03;
// How often folds are ironed out that lie under another net.
const IRON = 8;
// How often cloth that cuts a corner is taken out of a leg.
const CLEAR = 3;

// What is left of pleats and folds, out of the net and into it, where it lies on
// something, for a press of 1, and between that and a hand, for one of 2.
const proudAt = press => (1 - .5 * min(1, press)) * (1 - .7 * max(0, press - 1)), deepAt = press => (1 - .8 * min(1, press)) * (1 - .7 * max(0, press - 1));

const wrap = i => (i % AROUND + AROUND) % AROUND;

// A seat is a box: { x, z } its middle, `wide` and `deep` its size, `top` its height
// and `yaw` where its front faces. Its edges are round by this radius, in metres.
const EDGE = .02, SAT = .05;
export function seatBox({ x = 0, z = 0, wide, deep, top, yaw = 0 }) {
  const s = Math.sin(yaw), c = Math.cos(yaw), W = wide / 2 - EDGE, D = deep / 2 - EDGE, T = top - EDGE, out = { x: 0, y: 0, z: 0, depth: 0 };
  return {
    // The way out for a point that is in the box or nearer to it than `room`.
    against(X, Y, Z, room) {
      const a = X - x, b = Z - z, u = c * a - s * b, v = s * a + c * b, du = abs(u) - W, dv = abs(v) - D, dy = Y - T, far = EDGE + room;
      if (du >= far || dv >= far || dy >= far) return null;
      let nu = max(0, du), nv = max(0, dv), ny = max(0, dy);
      const l = sqrt(nu * nu + nv * nv + ny * ny);
      if (l >= far) return null;
      if (l) { out.depth = far - l; nu /= l; nv /= l; ny /= l; }
      else {
        // Right inside: by the nearest face.
        const most = max(du, dv, dy);
        out.depth = far - most; nu = +(du === most); nv = +(dv === most && !nu); ny = +!(nu || nv);
      }
      nu *= u < 0 ? -1 : 1; nv *= v < 0 ? -1 : 1;
      out.x = c * nu + s * nv; out.y = ny; out.z = c * nv - s * nu;
      return out;
    },
    // How high the ground is under a place: the seat, going over to the floor beside it.
    ground(X, Z, floorY) { const a = X - x, b = Z - z; return floorY + (top - floorY) * ease(min(wide / 2 - abs(c * a - s * b), deep / 2 - abs(s * a + c * b)), -.06, .06); },
    // Whether a point lies on it.
    under(X, Y, Z) { const a = X - x, b = Z - z; return Y < top + SAT && Y > top - SAT && abs(c * a - s * b) < wide / 2 && abs(s * a + c * b) < deep / 2; },
  };
}

// Where the net runs in columns: once round, with a border so that no lookup has
// to turn round the back. A vent ends the cloth. On both of its sides the columns
// go on for two more, straight ahead below its upper end.
function columnsOf(breaks) {
  const list = [], at = new Int32Array(AROUND), real = i => { at[i] = list.length; list.push({ node: i }); };
  if (!breaks.length) {
    list.push({ node: AROUND - 2 }, { node: AROUND - 1 });
    for (let i = 0; i < AROUND; i++) real(i);
    list.push({ node: 0 }, { node: 1 });
  } else breaks.forEach(({ i: from, row }, b) => {
    const next = breaks[(b + 1) % breaks.length], until = next.i > from ? next.i : next.i + AROUND;
    for (const n of [2, 1]) list.push({ node: wrap(from + 1 - n), a: wrap(from + 1), b: wrap(from + 2), n, row });
    for (let i = from + 1; i <= until; i++) real(wrap(i));
    for (const n of [1, 2]) list.push({ node: wrap(until + n), a: wrap(until), b: wrap(until - 1), n, row: next.row });
  });
  return { list, at, wide: list.length };
}

// Each node is a plane fitted to the cloth round it, so the net runs through
// the middle of pleats and folds and still ends right at the hem. A node with all
// of that on one side is not tilted further than `EVEN` lets it.
const EVEN = .01;
function weave(count, rows, u, v, apart) {
  const near = Array.from({ length: (rows + 1) * AROUND }, () => []);
  for (let n = 0; n < count; n++) for (let j = max(0, ceil(v[n] - 2)); j <= min(rows, v[n] + 2); j++) for (let i = ceil(u[n] - 2); i <= u[n] + 2; i++) {
    if (apart(n, i, j)) continue;
    const x = u[n] - i, y = v[n] - j;
    near[j * AROUND + wrap(i)].push([n, x, y, exp(-(x * x + y * y))]);
  }
  const start = new Uint32Array(near.length + 1), ids = [], weights = [];
  near.forEach((found, k) => {
    let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0;
    for (const [, x, y, w] of found) { a += w; b += w * x; c += w * y; d += w * x * x; e += w * x * y; f += w * y * y; }
    d += EVEN * a; f += EVEN * a;
    // First row of the inverse of the normal matrix: the value at the node itself.
    const p = d * f - e * e, q = c * e - b * f, r = b * e - c * d, det = a * p + b * q + c * r;
    for (const [n, x, y, w] of found) { ids.push(n); weights.push(w * (p + q * x + r * y) / det); }
    start[k + 1] = ids.length;
  });
  return { start, ids: Uint32Array.from(ids), weights: Float32Array.from(weights) };
}

function gather({ start, ids, weights }, from, out) {
  for (let k = 0; k + 1 < start.length; k++) {
    let x = 0, y = 0, z = 0;
    for (let m = start[k]; m < start[k + 1]; m++) {
      const w = weights[m], n = 3 * ids[m];
      x += w * from[n]; y += w * from[n + 1]; z += w * from[n + 2];
    }
    out[3 * k] = x; out[3 * k + 1] = y; out[3 * k + 2] = z;
  }
  return out;
}

const cubic = (n, f) => n === 0 ? (1 - f) ** 3 / 6 : n === 1 ? (3 * f * f * f - 6 * f * f + 4) / 6 : n === 2 ? (1 + 3 * f + 3 * f * f - 3 * f * f * f) / 6 : f * f * f / 6;

// A smooth surface through the net. `out` and `down` are its directions.
function surface(rows, { list, at, wide }) {
  const size = wide * (rows + 3), p = new Float32Array(3 * size), out = new Float32Array(3 * size), down = new Float32Array(3 * size);
  const foot = new Float64Array(6), row = 3 * wide;
  return { p, out, down, of: n => 3 * ((floor(n / AROUND) + 1) * wide + at[n % AROUND]),
  // Where it runs beside the node at `k`: on the inner side of a bend.
  mid(k, to) {
    for (let e = 0; e < 3; e++) {
      to[e] = 0;
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) to[e] += (i ? 1 : 4) * (j ? 1 : 4) / 36 * p[k + j * row + 3 * i + e];
    }
    return to;
  },
  // The place on it that is nearest to a point beside the node at `k`, and the way
  // out there. The first row begins it, the last one ends it.
  near(k, [x, y, z]) {
    foot.fill(0);
    let r = 0, s = 0, t = 0, a = 0, b = 0, c = 0;
    for (let e = 0; e < 3; e++) {
      const U = (p[k + 3 + e] - p[k - 3 + e]) / 2, V = (p[k + row + e] - p[k - row + e]) / 2;
      let mid = 0;
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) mid += (i ? 1 : 4) * (j ? 1 : 4) / 36 * p[k + j * row + 3 * i + e];
      const off = (e ? e > 1 ? z : y : x) - mid;
      r += U * U; s += U * V; t += V * V; a += off * U; b += off * V;
    }
    c = r * t - s * s + 1e-18;
    const u = clamp((a * t - b * s) / c, -1, 1), v = clamp((b * r - a * s) / c, k < 2 * row ? 0 : -1, k >= (rows + 1) * row ? 0 : 1), i = u > 0 ? 0 : -1, j = v > 0 || k < 2 * row ? 0 : -1, f = u - i, g = v - j, base = k + 3 * i + row * j;
    for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++) {
      const w = cubic(m, g) * cubic(n, f), q = base + (m - 1) * row + 3 * (n - 1);
      foot[0] += w * p[q]; foot[1] += w * p[q + 1]; foot[2] += w * p[q + 2];
    }
    for (let m = 0; m < 2; m++) for (let n = 0; n < 2; n++) { const w = (m ? g : 1 - g) * (n ? f : 1 - f), q = base + m * row + 3 * n; foot[3] += w * out[q]; foot[4] += w * out[q + 1]; foot[5] += w * out[q + 2]; }
    const l = 1 / (sqrt(foot[3] ** 2 + foot[4] ** 2 + foot[5] ** 2) + 1e-9);
    foot[3] *= l; foot[4] *= l; foot[5] *= l;
    return foot;
  },
  fit(nodes, stride = 3) {
    for (let c = 0; c < wide; c++) {
      const { node, a, b, n, row = Infinity } = list[c];
      for (let j = 0; j <= rows; j++) {
        const k = 3 * ((j + 1) * wide + c), first = stride * j * AROUND;
        if (j < row) for (let e = 0; e < 3; e++) p[k + e] = nodes[first + stride * node + e];
        else for (let e = 0; e < 3; e++) p[k + e] = (1 + n) * nodes[first + stride * a + e] - n * nodes[first + stride * b + e];
      }
    }
    const last = (rows + 1) * row;
    for (let k = 0; k < row; k++) {
      p[k] = 2 * p[k + row] - p[k + 2 * row];
      p[last + row + k] = 2 * p[last + k] - p[last - row + k];
    }
    for (let j = 1; j <= rows + 1; j++) for (let i = 1; i < wide - 1; i++) {
      const k = 3 * (j * wide + i);
      const dx = p[k + row] - p[k - row], dy = p[k + row + 1] - p[k - row + 1], dz = p[k + row + 2] - p[k - row + 2];
      const ax = p[k + 3] - p[k - 3], ay = p[k + 4] - p[k - 2], az = p[k + 5] - p[k - 1];
      const x = dy * az - dz * ay, y = dz * ax - dx * az, z = dx * ay - dy * ax, r = 1 / (sqrt(x * x + y * y + z * z) + 1e-9), s = 1 / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
      out[k] = r * x; out[k + 1] = r * y; out[k + 2] = r * z;
      down[k] = s * dx; down[k + 1] = s * dy; down[k + 2] = s * dz;
    }
  } };
}

// One drawn mesh: where on the net each vertex lies, and how far off it.
const at = new Float64Array(12);
function rider(mesh, { cloth, belt, centre }, { wide, at: column }, rows, place, rest, scale, [from, to]) {
  const count = cloth.length, base = new Uint32Array(count), cells = new Uint32Array(4 * count), next = new Uint32Array(count), taps = new Float32Array(8 * count), offset = new Float32Array(3 * count), normals = new Float32Array(3 * count), own = new Float32Array(count);
  const ids = Uint32Array.from(cloth, ({ id }) => id), full = Float32Array.from(asCut(mesh) ?? mesh.geometry.attributes.position.array);
  // Place and axes of the surface under a vertex.
  function under({ p, out, down }, n) {
    const b = base[n], t = 8 * n;
    let x = 0, y = 0, z = 0;
    for (let r = 0, k = 3 * b; r < 4; r++, k += 3 * wide) {
      const v = taps[t + 4 + r], a = v * taps[t], c = v * taps[t + 1], d = v * taps[t + 2], e = v * taps[t + 3];
      x += a * p[k] + c * p[k + 3] + d * p[k + 6] + e * p[k + 9];
      y += a * p[k + 1] + c * p[k + 4] + d * p[k + 7] + e * p[k + 10];
      z += a * p[k + 2] + c * p[k + 5] + d * p[k + 8] + e * p[k + 11];
    }
    const k = 3 * (b + wide + 1), q = k + 3 * wide, fu = share[2 * n], fv = share[2 * n + 1], a = (1 - fu) * (1 - fv), c = fu * (1 - fv), d = (1 - fu) * fv, e = fu * fv;
    let nx = a * out[k] + c * out[k + 3] + d * out[q] + e * out[q + 3], ny = a * out[k + 1] + c * out[k + 4] + d * out[q + 1] + e * out[q + 4], nz = a * out[k + 2] + c * out[k + 5] + d * out[q + 2] + e * out[q + 5];
    let dx = a * down[k] + c * down[k + 3] + d * down[q] + e * down[q + 3], dy = a * down[k + 1] + c * down[k + 4] + d * down[q + 1] + e * down[q + 4], dz = a * down[k + 2] + c * down[k + 5] + d * down[q + 2] + e * down[q + 5];
    let r = 1 / (sqrt(nx * nx + ny * ny + nz * nz) + 1e-9);
    nx *= r; ny *= r; nz *= r;
    const along = dx * nx + dy * ny + dz * nz;
    dx -= along * nx; dy -= along * ny; dz -= along * nz;
    r = 1 / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
    dx *= r; dy *= r; dz *= r;
    at[0] = x; at[1] = y; at[2] = z;
    at[3] = ny * dz - nz * dy; at[4] = nz * dx - nx * dz; at[5] = nx * dy - ny * dx;
    at[6] = dx; at[7] = dy; at[8] = dz; at[9] = nx; at[10] = ny; at[11] = nz;
  }
  const share = new Float32Array(2 * count), spline = (f, o) => { const g = 1 - f; taps[o] = g * g * g / 6; taps[o + 1] = (3 * f * f * f - 6 * f * f + 4) / 6; taps[o + 2] = (3 * g * g * g - 6 * g * g + 4) / 6; taps[o + 3] = f * f * f / 6; };
  // Normals of the cloth laid out in the frame that the pattern is drawn in.
  const flat = new Float32Array(full.length), light = new Float32Array(full.length), { index } = mesh.geometry;
  for (let i = 0; i < full.length; i += 3) { flat[i] = full[i]; flat[i + 1] = full[i + 1] - belt; flat[i + 2] = full[i + 2] - centre; }
  for (const { id, x, d, z } of cloth) { flat[3 * id] = x; flat[3 * id + 1] = -d; flat[3 * id + 2] = z; }
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let k = 0; k < index.count; k += 3) {
    const tri = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
    a.fromArray(flat, 3 * tri[0]); b.fromArray(flat, 3 * tri[1]).sub(a); c.fromArray(flat, 3 * tri[2]).sub(a); b.cross(c);
    for (const i of tri) { light[3 * i] += b.x; light[3 * i + 1] += b.y; light[3 * i + 2] += b.z; }
  }
  cloth.forEach((stitch, n) => {
    const { u, v, side } = place(stitch), j = min(rows - 1, floor(v));
    // Past the edge of a vent a stitch keeps its distance from there.
    const i = side ? side.right ? max(side.i, floor(u)) : min(side.i, floor(u)) : floor(u), f = clamp(u - i, 0, 1), edge = side && i === side.i;
    base[n] = j * wide + (edge && side.right ? column[wrap(i + 1)] - 2 : column[wrap(i)] - 1);
    // The nodes round it, on its own side of a vent.
    const near = edge ? side.right ? i + 1 : i : f > .5 ? i + 1 : i, other = edge ? near : i;
    cells.set([j * AROUND + wrap(other), j * AROUND + wrap(near), min(rows, j + 1) * AROUND + wrap(other), min(rows, j + 1) * AROUND + wrap(near)], 4 * n);
    next[n] = j * AROUND + wrap(edge ? near : i + 1);
    spline(f, 8 * n); spline(v - j, 8 * n + 4);
    share[2 * n] = f; share[2 * n + 1] = v - j;
    own[n] = ease(stitch.d, from, to);
    under(rest, n);
    a.set(stitch.x - at[0], -stitch.d - at[1], stitch.z - at[2]);
    b.fromArray(light, 3 * stitch.id).normalize();
    for (let e = 0; e < 3; e++) {
      offset[3 * n + e] = scale * (a.x * at[3 + 3 * e] + a.y * at[4 + 3 * e] + a.z * at[5 + 3 * e]);
      normals[3 * n + e] = b.x * at[3 + 3 * e] + b.y * at[4 + 3 * e] + b.z * at[5 + 3 * e];
    }
  });
  for (let i = 0; i < light.length; i += 3) a.fromArray(light, i).normalize().toArray(light, i);
  const mine = new Set(ids);
  return { mesh, full, light, ids, above: [...new Set(index.array)].filter(id => !mine.has(id)), count, base, cells, next, share, own, offset, normals, under, copy: {}, band: [] };
}

const point = [0, 0, 0], way = [0, 0, 0, 0], place = new Vector3(), blend = new Matrix4(), back = new Matrix4();

// `panels` are the meshes of one garment as { mesh, level, cloth, belt, centre },
// with { id, a, d, x, z } for each stitch of the cloth: the angle round the hips
// from the front, the depth below the belt, and where that is. The net runs from
// the depth `top` to the hem, its first rows down to `sewn` hang on the pelvis, and
// between the depths `own` the drawn cloth goes over to it. `vents` are { a, start },
// and `sideOf` may tell on which side of one a stitch is. `turned` is the angle of a
// place above the net. `below` are the nets that
// it lies on, and `sewnOn` the meshes as { mesh, level } that it goes on into
// above.
export function createNet(human, body, floorY, { panels, sewnOn = [], top, length: given, sewn: sewnTo, own, vents = [], sideOf, turned = (x, d, z) => atan2(x, z), lets = false, lifts = true, below = [], threads: threadsOf, bend = [0, 0] }) {
  const chair = body.seat, sat = (x, y, z) => y < floorY + .05 || Boolean(chair?.under(x, y, z)), { skeleton } = human, weight = weightOf(human), worn = wornLevels.get(skeleton), scale = skeleton.getBoneByName('pelvis').getWorldScale(new Vector3()).y, main = panels.find(p => p.level === 0) ?? panels[0], { cloth, belt } = main;
  // Vents fall between two threads.
  const turn = vents.length ? .5 : 0, net = a => { const u = ((a / (2 * PI) + .5) * AROUND - turn) % AROUND; return u < 0 ? u + AROUND : u; };
  const length = given ?? cloth.reduce((most, { d }) => max(most, d), 0), rows = ceil((length - top) / ROW), count = (rows + 1) * AROUND, high = (length - top) / rows;
  const breaks = vents.map(({ a, start }) => ({ a, start, i: wrap(round(net(a) - .5)), row: start < top ? 0 : max(2, ceil((start - top) / high)) })).sort((a, b) => a.i - b.i), columns = columnsOf(breaks);
  // On which side of a vent a stitch is, if it is near one.
  function near(stitch) {
    const u = net(stitch.a);
    for (const vent of breaks) {
      let from = u - vent.i - .5;
      from -= AROUND * round(from / AROUND);
      const side = sideOf?.(stitch, vent) || (from < 0 ? -1 : 1);
      if (abs(from) < 5 && stitch.d >= vent.start - .001) return { i: vent.i, row: vent.row, right: side > 0, u: vent.i + .5 + from };
    }
    return null;
  }
  // The last row follows the hem, which may be cut in a curve.
  const hem = new Float32Array(AROUND), sides = cloth.map(near);
  cloth.forEach(({ a, d }, n) => { const s = sides[n], u = s ? s.u : net(a); for (let i = floor(u) - 1; i < floor(u) + 3; i++) if (!s || (i > s.i) === s.right) hem[wrap(i)] = max(hem[wrap(i)], d); });
  function spot(stitch, side = near(stitch)) {
    const u = side ? side.u : net(stitch.a), i = floor(u), f = u - i, a = hem[wrap(i)], b = hem[wrap(i + 1)];
    const low = !side ? a * (1 - f) + b * f : side.right ? i <= side.i ? hem[wrap(side.i + 1)] : a * (1 - f) + b * f : i >= side.i ? hem[wrap(side.i)] : a * (1 - f) + b * f;
    return { u, v: clamp((stitch.d - top) / (low - top), 0, 1) * rows, side };
  }
  const spots = cloth.map((stitch, n) => spot(stitch, sides[n])), u = Float32Array.from(spots, ({ u }) => u), v = Float32Array.from(spots, ({ v }) => v);
  const map = weave(cloth.length, rows, u, v, (n, i, j) => { const s = sides[n]; return s && j >= s.row && (i > s.i) !== s.right; });
  const rest = gather(map, Float32Array.from(cloth.flatMap(({ x, d, z }) => [x, -d, z])), new Float32Array(3 * count));
  const plain = surface(rows, columns), posed = surface(rows, columns);
  plain.fit(rest);
  const riders = worn.quietly(() => panels.map(p => ({ level: p.level, ...rider(p.mesh, p, columns, rows, spot, plain, scale, own) })));

  // Between which threads of the net a vertex right above it is. Cuffs hang there too.
  const arms = Uint8Array.from(skeleton.bones, ({ name }) => /arm|hand/.test(name));
  const edgeOf = (mesh, full, ids) => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    return Array.from(ids, id => { 
      const x = full[3 * id], u = net(turned(x, belt - full[3 * id + 1], full[3 * id + 2] - main.centre)), i = floor(u), split = breaks.some(vent => !vent.row && vent.i === wrap(i));
      return { id, a: wrap(i), b: wrap(i + 1), f: split ? x < 0 ? 0 : 1 : u - i };
    })
      .filter(({ id }) => full[3 * id + 1] < belt + RIM && ![0, 1, 2, 3].some(k => arms[skinIndex.getComponent(id, k)] && skinWeight.getComponent(id, k)));
  };
  for (const rider of riders) rider.edge = edgeOf(rider.mesh, rider.full, rider.above);
  const rims = worn.quietly(() => sewnOn.map(({ mesh, level }) => {
    const full = asCut(mesh) ?? mesh.geometry.attributes.position.array;
    return { mesh, level, copy: {}, edge: edgeOf(mesh, full, Uint32Array.from({ length: full.length / 3 }, (_, id) => id)) };
  }));

  // A waistband belongs to the pelvis. A thigh that comes up right to it takes
  // hardly any of it along, or the band would fold over itself in front of the hip.
  const thighs = Uint8Array.from(skeleton.bones, ({ name }) => /^thigh/.test(name)), hips = skeleton.bones.findIndex(({ name }) => name === 'pelvis');
  const keeps = d => lets ? 1 - LETS * (1 - ease(d, .10, .14)) : 1;
  // What of a mesh is waistband, with how much a thigh may still move it.
  if (lets) for (const rider of riders) {
    const { position, skinIndex, skinWeight } = rider.mesh.geometry.attributes, depth = new Map(panels.find(p => p.mesh === rider.mesh).cloth.map(({ id, d }) => [id, d]));
    for (let id = 0; id < position.count; id++) {
      const by = keeps(depth.get(id) ?? belt - rider.full[3 * id + 1]);
      if (by < 1 && [0, 1, 2, 3].some(k => thighs[skinIndex.getComponent(id, k)] && skinWeight.getComponent(id, k))) rider.band.push([id, by]);
    }
  }

  // How deep folds and pleats go inwards at a node, how far out, and how much cloth they hold.
  const deep = new Float32Array(count), proud = new Float32Array(count), rough = new Float32Array(count);
  {
    const { offset } = riders.find(r => r.mesh === main.mesh), sum = new Float32Array(count), n = new Float32Array(count);
    cloth.forEach((_, k) => {
      const node = min(rows, floor(v[k] + .5)) * AROUND + wrap(floor(u[k] + .5)), o = offset[3 * k + 2];
      deep[node] = max(deep[node], -o); proud[node] = max(proud[node], o); sum[node] += o * o; n[node]++;
    });
    for (let k = 0; k < count; k++) rough[k] = sqrt(sum[k] / max(1, n[k]));
  }
  const held = min(rows - 2, max(1, floor((sewnTo - top) / high))), sewn = (held + 1) * AROUND;
  // Whether a vent lies between two columns of a row.
  const parted = (i, di, j) => breaks.some(({ i: b, row }) => j >= row && wrap(b - min(i, i + di)) < abs(di));

  // The cut is measured on a figure of ordinary height, the threads on this one.
  const far = (a, b) => scale * sqrt((rest[3 * a] - rest[3 * b]) ** 2 + (rest[3 * a + 1] - rest[3 * b + 1]) ** 2 + (rest[3 * a + 2] - rest[3 * b + 2]) ** 2);
  // `threads` lays the threads of each node, from one place beside it to another:
  // how much longer and shorter one may get, and how hard it is pulled back from there.
  const ends = [], sizes = [], pull = [], push = [];
  const lay = threadsOf({ rows, held, high, rest, rough });
  for (let j = 0; j <= rows; j++) for (let i = 0; i < AROUND; i++) lay(j * AROUND + i, j, i, (di, dj, ei, ej, give, least, tight, loose) => {
    if (max(j + dj, j + ej) > rows || parted(i + min(di, ei), abs(ei - di), j + max(dj, ej))) return;
    const a = (j + dj) * AROUND + wrap(i + di), b = (j + ej) * AROUND + wrap(i + ei), r = far(a, b);
    ends.push(a, b); sizes.push(r * give, r * least); pull.push(tight); push.push(loose);
  });
  const E = Uint32Array.from(ends, k => 3 * k), S = Float32Array.from(sizes), tight = Float32Array.from(pull), loose = Float32Array.from(push), threads = tight.length;
  // How far down its thread a node hangs from the last row that is sewn.
  const hangs = new Float32Array(count);
  for (let k = sewn; k < count; k++) hangs[k] = hangs[k - AROUND] + 1.015 * far(k, k - AROUND);

  const p = new Float64Array(3 * count), old = new Float64Array(3 * count), speed = new Float64Array(3 * count), pin = new Float64Array(3 * sewn), from = pin.slice(), press = new Float32Array(count), touch = new Uint8Array(count), under = new Uint8Array(count);
  const points = new Float32Array(3 * cloth.length), whole = new Float32Array(3 * count);
  // How many threads the widest faces of the drawn cloth reach to both sides, by level.
  const broad = riders.reduce((all, { mesh, ids, cells, share, level }) => {
    const { array } = mesh.geometry.index, u = new Map(Array.from(ids, (id, n) => [id, cells[4 * n] % AROUND + share[2 * n]]));
    for (let k = 0; k < array.length; k++) {
      const a = u.get(array[k]), b = u.get(array[k % 3 < 2 ? k + 1 : k - 2]);
      if (a >= 0 && b >= 0) all[level] = max(all[level] ?? 1, ceil((AROUND / 2 - abs(abs(a - b) - AROUND / 2)) / 2));
    }
    return all;
  }, []), aside = new Float32Array(4 * count), squeezed = new Uint8Array(count), other = [0, 0, 0];
  // In the fold between trunk and thigh the waist holds the cloth, not the leg.
  const free = Float32Array.from({ length: rows + 1 }, (_, j) => .08 + .92 * ease(top + j * high, sewnTo + .015, sewnTo + .165));

  // The skin matrix of a vertex, with `by` as the share its thighs keep.
  const palette = skeleton.bones.map(() => new Matrix4());
  function weigh(sum, { skinIndex, skinWeight }, id, by) {
    let spare = 0;
    sum.fill(0);
    for (let k = 0; k < 4; k++) {
      const i = skinIndex.getComponent(id, k);
      let w = skinWeight.getComponent(id, k);
      if (thighs[i]) { spare += w * (1 - by); w *= by; }
      if (w) for (let e = 0; e < 16; e++) sum[e] += w * palette[i].elements[e];
    }
    if (spare) for (let e = 0; e < 16; e++) sum[e] += spare * palette[hips].elements[e];
  }
  function readPalette(mesh) { skeleton.bones.forEach((bone, i) => palette[i].multiplyMatrices(bone.matrixWorld, mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix)); }
  // The nodes as the drawn cloth stands now, or as its cut hangs on the joints.
  function skinned(array, upTo) {
    const { mesh } = main;
    readPalette(mesh);
    cloth.forEach(({ id, d }, n) => {
      if (d > upTo) return;
      weigh(blend.elements, mesh.geometry.attributes, id, keeps(d));
      place.fromArray(array, 3 * id).applyMatrix4(blend).toArray(points, 3 * n);
    });
    return gather(map, points, whole);
  }
  const cut = riders.find(r => r.mesh === main.mesh).full, upTo = top + (held + 3) * high;

  // On straight legs the cloth goes back to its cut, flare and all, so that a
  // movement can begin and end with it as it hangs in any other pose.
  const hung = new Float32Array(3 * count);
  let upright = 0;

  function straighten(back) {
    const fixed = 3 * sewn;
    for (let m = 0; m < threads; m++) {
      const t = back ? threads - 1 - m : m, a = E[2 * t], b = E[2 * t + 1], wa = a < fixed ? 0 : 1, wb = b < fixed ? 0 : 1;
      if (!(wa + wb)) continue;
      const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], r2 = x * x + y * y + z * z, most = S[2 * t], least = S[2 * t + 1];
      if (r2 <= most * most && r2 >= least * least) continue;
      const r = sqrt(r2) + 1e-9, g = (r > most ? tight[t] * (r - most) : loose[t] * (r - least)) / (r * (wa + wb));
      p[a] += wa * g * x; p[a + 1] += wa * g * y; p[a + 2] += wa * g * z;
      p[b] -= wb * g * x; p[b + 1] -= wb * g * y; p[b + 2] -= wb * g * z;
    }
    // Nothing gets further from the waist than its thread is long.
    for (let k = sewn; k < count; k++) {
      const a = 3 * (held * AROUND + k % AROUND), b = 3 * k, most = hangs[k], x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], r2 = x * x + y * y + z * z;
      if (r2 > most * most) { const g = most / sqrt(r2); p[b] = p[a] + g * x; p[b + 1] = p[a + 1] + g * y; p[b + 2] = p[a + 2] + g * z; }
    }
  }

  // Cloth on a seat resists being bent, down its threads and round them: a node goes
  // towards the middle of its neighbours, as far as it is more bent there than it is cut.
  const triples = [], cuts = [];
  if (chair) for (const [stiff, di, dj] of [[bend[0], 0, 1], [bend[1], 1, 0]]) if (stiff) for (let j = dj ? 1 : held + 1; j <= rows - dj; j++) for (let i = 0; i < AROUND; i++) {
    if (di && parted(i - 1, 2, j)) continue;
    const n = j * AROUND + i, a = di ? j * AROUND + wrap(i - 1) : n - AROUND, b = di ? j * AROUND + wrap(i + 1) : n + AROUND, own = [0, 1, 2].map(e => (rest[3 * a + e] + rest[3 * b + e]) / 2 - rest[3 * n + e]);
    if (b < sewn) continue;
    const wa = a < sewn ? 0 : .5, wm = n < sewn ? 0 : 1, wb = b < sewn ? 0 : .5, by = stiff / (wa / 2 + wm + wb / 2);
    triples.push(3 * a, 3 * n, 3 * b); cuts.push(wa * by, wm * by, wb * by, scale * sqrt(own[0] ** 2 + own[1] ** 2 + own[2] ** 2));
  }
  const T = Uint32Array.from(triples), C = Float32Array.from(cuts), bends = T.length / 3;
  function unbend() {
    for (let t = 0; t < bends; t++) {
      const a = T[3 * t], m = T[3 * t + 1], b = T[3 * t + 2], own = C[4 * t + 3], x = (p[a] + p[b]) / 2 - p[m], y = (p[a + 1] + p[b + 1]) / 2 - p[m + 1], z = (p[a + 2] + p[b + 2]) / 2 - p[m + 2], r2 = x * x + y * y + z * z;
      if (r2 <= own * own) continue;
      const more = 1 - own / sqrt(r2), ga = C[4 * t] * more, gm = C[4 * t + 1] * more, gb = C[4 * t + 2] * more;
      p[m] += gm * x; p[m + 1] += gm * y; p[m + 2] += gm * z;
      p[a] -= ga * x; p[a + 1] -= ga * y; p[a + 2] -= ga * z;
      p[b] -= gb * x; p[b + 1] -= gb * y; p[b + 2] -= gb * z;
    }
  }

  function contact() {
    for (let n = sewn; n < count; n++) {
      const k = 3 * n, met = body.against(p[k], p[k + 1], p[k + 2], ROOM + .25 * deep[n]), give = free[floor(n / AROUND)];
      if (met.count) touch[n] = 1;
      for (let h = 0; h < met.count; h++) {
        const { x, y, z, depth, shut, carry } = met[h], out = min(depth, .03) * give;
        // Nor does a seat push aside what it sits on.
        if (shut || y < -.3 && sat(p[k], p[k + 1], p[k + 2])) continue;
        p[k] += out * x; p[k + 1] += out * y; p[k + 2] += out * z;
        rub(k, x, y, z, LEG_GRIP * out, carry);
      }
      const under = floorY + OVER + .15 * deep[n] - p[k + 1];
      if (under > 0) {
        p[k + 1] += under;
        touch[n] = 1;
        rub(k, 0, 1, 0, FLOOR_GRIP * under, null);
      }
      const on = chair?.against(p[k], p[k + 1], p[k + 2], OVER + .15 * deep[n]);
      if (on) {
        const { x, y, z, depth } = on;
        p[k] += depth * x; p[k + 1] += depth * y; p[k + 2] += depth * z;
        touch[n] = 1;
        rub(k, x, y, z, FLOOR_GRIP * depth, null);
      }
    }
  }
  // Cloth that lies on something goes with it until it is pulled hard enough.
  function rub(k, x, y, z, grip, carry) {
    let a = old[k], b = old[k + 1], c = old[k + 2];
    if (carry) [a, b, c] = [carry[0] * a + carry[1] * b + carry[2] * c + carry[9], carry[3] * a + carry[4] * b + carry[5] * c + carry[10], carry[6] * a + carry[7] * b + carry[8] * c + carry[11]];
    slide(k, x, y, z, grip, a, b, c);
  }
  function slide(k, x, y, z, grip, a, b, c) {
    a = p[k] - a; b = p[k + 1] - b; c = p[k + 2] - c;
    const n = a * x + b * y + c * z;
    a -= n * x; b -= n * y; c -= n * z;
    const slid = sqrt(a * a + b * b + c * c), hold = slid > grip ? grip / slid : 1;
    p[k] -= hold * a; p[k + 1] -= hold * b; p[k + 2] -= hold * c;
  }

  // ---- The nets below this one. Each node knows the one it lies on.

  const beneath = below.map(inner => ({ inner, hint: Int32Array.from({ length: count }, (_, n) => {
    const j = floor(n / AROUND), i = (n % AROUND + turn - inner.turn + AROUND) % AROUND;
    return min(inner.rows, max(0, round((inner.belt - belt + top + j * high - inner.top) / inner.high))) * AROUND + wrap(round(i));
  }) }));
  const homes = beneath.map(({ hint }) => hint.slice());
  // And the nodes of the nets above this one which each of its own nodes lies under.
  const above = [], over = beneath.map(({ inner }) => { const covers = new Int32Array(inner.count); inner.above.push({ get net() { return cloths; }, covers }); return { covers }; });
  // The nearest node of another net: from its place on the pattern in a wide
  // circle, or in small steps from the last one.
  function seek({ rows }, q, stride, x, y, z, home, wide) {
    let best = home, least = Infinity;
    const look = m => { const a = q[stride * m] - x, b = q[stride * m + 1] - y, c = q[stride * m + 2] - z, r = a * a + b * b + c * c; if (r < least) { least = r; best = m; } };
    if (wide) {
      const j = floor(home / AROUND), i = home % AROUND;
      for (let dj = -8; dj <= 8; dj += 2) if (j + dj >= 0 && j + dj <= rows) for (let di = -16; di <= 16; di += 2) look((j + dj) * AROUND + wrap(i + di));
    } else look(home);
    for (let moved = 0; moved < 8; moved++) {
      const from = best, j = floor(from / AROUND), i = from % AROUND, l = i ? from - 1 : from + AROUND - 1, r = i < AROUND - 1 ? from + 1 : from - AROUND + 1;
      look(l); look(r);
      if (j) { look(from - AROUND); look(l - AROUND); look(r - AROUND); }
      if (j < rows) { look(from + AROUND); look(l + AROUND); look(r + AROUND); }
      if (best === from) break;
    }
    return best;
  }
  const lies = { x: 0, y: 0, z: 0, off: 0 };
  // How far out a point is from another net at one of its nodes, and the way out there.
  function outOf({ rows, normalAt }, q, stride, m, x, y, z) {
    const [nx, ny, nz] = normalAt(q, stride, m), dx = x - q[stride * m], dy = y - q[stride * m + 1], dz = z - q[stride * m + 2], off = dx * nx + dy * ny + dz * nz;
    if (off < -CAUGHT || dx * dx + dy * dy + dz * dz - off * off > OFF * OFF) return null;
    lies.x = nx; lies.y = ny; lies.z = nz; lies.off = off;
    return lies;
  }
  function lieOn(first) {
    for (const [b, { inner, hint }] of beneath.entries()) {
      const { p: q, old: was, proud: high, under } = inner;
      if (first) under.fill(0);
      for (let n = sewn; n < count; n++) {
        const k = 3 * n, m = hint[n] = seek(inner, q, 3, p[k], p[k + 1], p[k + 2], first ? homes[b][n] : hint[n], first), on = outOf(inner, q, 3, m, p[k], p[k + 1], p[k + 2]);
        if (!on) continue;
        const { x, y, z, off } = on, depth = BETWEEN + .6 * high[m] + .4 * deep[n] - off;
        if (depth <= 0) continue;
        const out = min(depth, .03);
        p[k] += out * x; p[k + 1] += out * y; p[k + 2] += out * z;
        touch[n] = under[m] = 1;
        slide(k, x, y, z, LEG_GRIP * out, old[k] + q[3 * m] - was[3 * m], old[k + 1] + q[3 * m + 1] - was[3 * m + 1], old[k + 2] + q[3 * m + 2] - was[3 * m + 2]);
      }
    }
  }
  const normal = [0, 0, 0];
  function normalAt(q, stride, m) {
    const j = floor(m / AROUND), i = m % AROUND, l = stride * (parted(i, -1, j) ? m : j * AROUND + wrap(i - 1)), r = stride * (parted(i, 1, j) ? m : j * AROUND + wrap(i + 1)), a = stride * (j ? m - AROUND : m), b = stride * (j < rows ? m + AROUND : m);
    const dx = q[b] - q[a], dy = q[b + 1] - q[a + 1], dz = q[b + 2] - q[a + 2], ax = q[r] - q[l], ay = q[r + 1] - q[l + 1], az = q[r + 2] - q[l + 2];
    const x = dy * az - dz * ay, y = dz * ax - dx * az, z = dx * ay - dy * ax, s = 1 / (sqrt(x * x + y * y + z * z) + 1e-12);
    normal[0] = s * x; normal[1] = s * y; normal[2] = s * z;
    return normal;
  }

  // ---- What is drawn: the net between two moments, and the hands on it

  const nodes = new Float32Array(4 * count);
  // Where the net is folded tighter than its nodes can follow, it is smoothed a
  // little and pleats lie flat, or they would stick out through each other. Under
  // another net nobody sees its folds, and they give way altogether.
  const tightness = new Float32Array(count), before = new Float32Array(4 * count);
  function crumple() {
    tightness.fill(0);
    const under = above.reduce((most, { net }) => max(most, net.belt - belt + net.length), -Infinity);
    smooth(rows, () => .6, .5);
    for (let pass = 0; pass < IRON && above.length; pass++) {
      posed.fit(nodes, 4);
      smooth(min(rows - 1, floor((under - top) / high)), j => ease(under - top - j * high, .03, .09), 0);
    }
  }
  // With what is beside a node counting for so much, and else what is above and below it.
  function smooth(until, share, aside) {
    const { out, of } = posed;
    before.set(nodes);
    for (let j = held + 1; j <= until; j++) for (let i = 0, by = share(j); i < AROUND; i++) {
      const n = j * AROUND + i, k = 4 * n, low = j < rows, l = parted(i, -1, j) ? n : j * AROUND + wrap(i - 1), r = parted(i, 1, j) ? n : j * AROUND + wrap(i + 1), a = n - AROUND, b = low ? n + AROUND : n, o = of(n);
      let least = 1;
      for (const m of [l, r, a, b]) { const q = of(m); least = min(least, out[o] * out[q] + out[o + 1] * out[q + 1] + out[o + 2] * out[q + 2]); }
      const fold = ease(1 - least, .25, .9);
      tightness[n] = max(tightness[n], fold);
      if (fold && low && l !== n && r !== n) for (let e = 0; e < 3; e++) nodes[k + e] += by * fold * (aside * (before[4 * l + e] + before[4 * r + e]) / 2 + (1 - aside) * (before[4 * a + e] + before[4 * b + e]) / 2 - before[k + e]);
    }
  }

  // How thick it is under a hand.
  const thick = n => BETWEEN + deepAt(2) * deep[n] + proudAt(2) * proud[n];

  let kept = [];
  function undo() {
    if (!kept.length) return;
    worn.quietly(() => { for (const { position, normal, copy } of kept) { position.array.set(copy.P); normal.array.set(copy.N); position.needsUpdate = normal.needsUpdate = true; } });
    kept = [];
  }

  // How deep in a hand a place on the cloth is, that faces along x, y, z there. It
  // gets out straight down, or into the cloth where that turns away on the side of
  // the leg: `way`, with how much of it counts.
  let hands = [], legs = null;
  function depthIn({ points, centre, to, share, most }, X, Y, Z, x, y, z, under, way) {
    if ((X - centre.x) ** 2 + (Y - centre.y) ** 2 + (Z - centre.z) ** 2 > REACH ** 2) return -1;
    const inwards = -(x * to.x + y * to.y + z * to.z), off = (X - centre.x) * x + (Y - centre.y) * y + (Z - centre.z) * z, hangs = inwards < HANGS;
    let dx = to.x - x, dy = to.y - y, dz = to.z - z, deepest = -1, far = 0;
    // Cloth that hangs beside a hand gets out on the side where most of that is not.
    if (hangs) { const s = off < 0 ? -1 : 1; dx = s * x; dy = s * y; dz = s * z; }
    const l = 1 / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
    dx *= l; dy *= l; dz *= l;
    for (let q = 0; q < points.length; q += 3) {
      const a = points[q] - X, b = points[q + 1] - Y, c = points[q + 2] - Z, t = a * dx + b * dy + c * dz;
      if (t <= deepest) continue;
      const depth = t - SLOPE * max(0, sqrt(max(0, a * a + b * b + c * c - t * t)) - under);
      if (depth > deepest) { deepest = depth; far = t; }
    }
    way[0] = dx; way[1] = dy; way[2] = dz; way[3] = share * (hangs ? ease(HANGS - inwards, 0, .15) * ease(abs(off), 0, .012) : ease(inwards, HANGS, .3)) * (1 - ease(far, most, 2 * most));
    return deepest;
  }

  // But not into the legs that it lies on.
  function outside(legs, room) {
    const met = legs.against(point[0], point[1], point[2], room, true);
    for (let h = 0; h < met.count; h++) if (met[h].leg && !met[h].shut) { point[0] += met[h].depth * met[h].x; point[1] += met[h].depth * met[h].y; point[2] += met[h].depth * met[h].z; }
  }

  // ---- The fold of the lap. The belt holds the cloth right below it in the thigh.

  // In front that comes out between the thigh and the belly, elsewhere on its own
  // side. The place alone tells which, so that all layers go the same way. How far
  // each of the upper nodes goes is part of a snapshot, and shows the way to all that
  // is sewn to them.
  const folds = sewn + BELOW, lifted = new Float32Array(3 * folds), raised = new Float32Array(3 * folds), room = (below.length ? 2 : .5) * ROOM;
  const waist = new Vector3(), seat = new Vector3(), upwards = new Vector3(), leftwards = new Vector3(), forwards = new Vector3(), [spine, ...roots] = ['spine_02', 'thigh_l', 'thigh_r'].map(name => skeleton.getBoneByName(name));
  function deepest(legs) {
    const met = legs.against(point[0], point[1], point[2], room, true);
    let most = null;
    for (let h = 0; h < met.count; h++) if (met[h].leg && !(met[h].depth <= most?.depth)) most = met[h];
    return most?.depth > 1e-5 ? most : null;
  }
  function fold() {
    leftwards.setFromMatrixPosition(roots[0].matrixWorld); waist.setFromMatrixPosition(roots[1].matrixWorld);
    seat.addVectors(leftwards, waist).multiplyScalar(.5); leftwards.sub(waist).normalize();
    upwards.setFromMatrixPosition(spine.matrixWorld).sub(seat).normalize();
    forwards.crossVectors(leftwards, upwards).normalize();
    for (let n = 0; n < folds; n++) {
      const X = p[3 * n], Y = p[3 * n + 1], Z = p[3 * n + 2];
      point[0] = X; point[1] = Y; point[2] = Z;
      waist.fromArray(point).sub(seat);
      const front = 1 - ease(abs(atan2(waist.dot(leftwards), waist.dot(forwards))), 1.1, 1.9);
      for (let pass = 0, met; pass < 12 && (met = deepest(body)); pass++) {
        const { x, y, z, depth, rod: { is } } = met, along = upwards.x * is[4] + upwards.y * is[5] + upwards.z * is[6], side = 1 - front * sqrt(max(0, 1 - along * along));
        // Up, straight out of the leg.
        place.set(side * x + front * (upwards.x - along * is[4]), side * y + front * (upwards.y - along * is[5]), side * z + front * (upwards.z - along * is[6])).normalize();
        const by = min(.03, depth / max(.25, place.x * x + place.y * y + place.z * z));
        point[0] += by * place.x; point[1] += by * place.y; point[2] += by * place.z;
      }
      lifted[3 * n] = point[0] - X; lifted[3 * n + 1] = point[1] - Y; lifted[3 * n + 2] = point[2] - Z;
    }
  }
  // Moves `point` the way of x, y, z as far as it is still in a leg as that is drawn,
  // and what is left a little in there straight out.
  function slipOut(x, y, z) {
    let met = deepest(legs);
    if (!met) return false;
    const long = sqrt(x * x + y * y + z * z);
    for (let far = 0; met && far < long - 1e-4; met = deepest(legs)) {
      const by = min(.03, long - far, 1e-4 + met.depth / max(.25, (x * met.x + y * met.y + z * met.z) / long));
      far += by;
      point[0] += by * x / long; point[1] += by * y / long; point[2] += by * z / long;
    }
    const by = met ? 1 - ease(met.depth, ...TOUCH) : 0;
    for (let pass = 0; by && met && pass < 3; pass++, met = deepest(legs)) { point[0] += by * met.depth * met.x; point[1] += by * met.depth * met.y; point[2] += by * met.depth * met.z; }
    return true;
  }

  const cloths = {
    main, belt, top, length, rows, count, high, held, sewn, turn, rest, scale, p, old, speed, press, touch, under, deep, proud, nodes, posed, normalAt, riders, tightness, free, above, end: Uint8Array.from({ length: count }, (_, n) => { const j = floor(n / AROUND); return j === rows || parted(n % AROUND, 1, j) || parted(n % AROUND, -1, j) ? 1 : 0; }),
    meshes: new Set(riders.map(({ mesh }) => mesh)),
    // What of a mesh the net moves.
    moves: mesh => { const { ids, own } = riders.find(rider => rider.mesh === mesh); return new Set(ids.filter((_, n) => own[n])); },
    begin() {
      const now = worn.quietly(() => skinned(main.mesh.geometry.attributes.position.array, Infinity));
      p.set(now); old.set(now); speed.fill(0); press.fill(0); under.fill(0); lifted.fill(0);
      pin.set(skinned(cut, upTo).subarray(0, pin.length)); from.set(pin);
    },
    // Where the waist is by now, on legs as straight as this.
    aim(straight) {
      upright = straight;
      const now = skinned(cut, upright ? Infinity : upTo);
      from.set(pin); pin.set(now.subarray(0, pin.length));
      if (upright) hung.set(now);
    },
    step(dt, u, first, sweep) {
      const stay = exp(-DRAG * dt);
      for (let k = 0; k < 3 * sewn; k++) { old[k] = p[k]; p[k] = from[k] + (pin[k] - from[k]) * u; }
      for (let k = 3 * sewn; k < 3 * count; k += 3) {
        const [x, y, z] = normalAt(p, 3, k / 3), flat = speed[k] * x + speed[k + 1] * y + speed[k + 2] * z, less = flat * (exp(-FLAG * abs(flat) * dt) - 1);
        speed[k] = stay * (speed[k] + less * x); speed[k + 1] = stay * (speed[k + 1] + less * y) - weight * dt; speed[k + 2] = stay * (speed[k + 2] + less * z);
      }
      for (let k = 3 * sewn; k < 3 * count; k++) { old[k] = p[k]; p[k] += dt * speed[k]; }
      sweep?.(dt);
      const home = 1 - exp(-6 * upright * dt);
      if (home) for (let k = 3 * sewn; k < 3 * count; k++) p[k] += home * (hung[k] - p[k]);
      touch.fill(0);
      for (let n = 0; n < PULLS; n++) {
        straighten(n % 2);
        if (bends) unbend();
        if (n % 2 || n === PULLS - 1) { contact(); lieOn(first && n === 1); }
      }
      for (let k = 3 * sewn; k < 3 * count; k++) speed[k] = clamp((p[k] - old[k]) / dt, -3, 3);
      for (let k = 0; k < count; k++) press[k] += (max(touch[k], under[k]) - press[k]) * .12;
    },
    // The nodes as they lie now, in the frame of the hips on the floor.
    size: 4 * count + 3 * folds,
    take({ x, z, c, s }, more = 0) {
      const shot = new Float32Array(4 * count + 3 * folds + more);
      for (let n = 0; n < count; n++) {
        const X = p[3 * n] - x, Z = p[3 * n + 2] - z;
        shot[4 * n] = c * X + s * Z; shot[4 * n + 1] = p[3 * n + 1] - floorY; shot[4 * n + 2] = c * Z - s * X; shot[4 * n + 3] = press[n];
      }
      for (let k = 0, o = 4 * count; k < 3 * folds; k += 3) { shot[o + k] = c * lifted[k] + s * lifted[k + 2]; shot[o + k + 1] = lifted[k + 1]; shot[o + k + 2] = c * lifted[k + 2] - s * lifted[k]; }
      return shot;
    },
    fold,
    // Cloth slips out of a fold and into it in a few snapshots, not all at once.
    slip(shots) {
      for (let k = 4 * count; k < 4 * count + 3 * folds; k++) {
        for (let pass = 0; pass < SLIPS; pass++) {
          const was = shots.map(shot => shot[k]), last = was.length - 1;
          for (let i = 1; i < last; i++) shots[i][k] = (was[max(0, i - 2)] + 4 * was[i - 1] + 6 * was[i] + 4 * was[i + 1] + was[min(last, i + 2)]) / 16;
        }
      }
    },
    // The net at `u` of the way from one snapshot to the next.
    spread({ x, z, c, s }, a, b, u) {
      for (let k = 0; k < 4 * count; k += 4) {
        const X = a[k] + (b[k] - a[k]) * u, Z = a[k + 2] + (b[k + 2] - a[k + 2]) * u;
        nodes[k] = x + c * X - s * Z; nodes[k + 1] = floorY + a[k + 1] + (b[k + 1] - a[k + 1]) * u; nodes[k + 2] = z + s * X + c * Z; nodes[k + 3] = a[k + 3] + (b[k + 3] - a[k + 3]) * u;
      }
      for (let n = 0; n < folds; n++) {
        const k = 4 * count + 3 * n, X = a[k] + (b[k] - a[k]) * u, Z = a[k + 2] + (b[k + 2] - a[k + 2]) * u;
        nodes[4 * n] += raised[3 * n] = c * X - s * Z; nodes[4 * n + 1] += raised[3 * n + 1] = a[k + 1] + (b[k + 1] - a[k + 1]) * u; nodes[4 * n + 2] += raised[3 * n + 2] = s * X + c * Z;
      }
      posed.fit(nodes, 4);
      hands = []; squeezed.fill(0);
    },
    mix: (a, b, by) => a.map((v, k) => v + (b[k] - v) * by),
    // How thick the cloth is so far below the waist, pressed flat on a leg.
    thickAt(depth) {
      const j = round((depth - top) / high);
      let sum = 0;
      if (j <= rows) for (let i = 0, n = max(held, j) * AROUND; i < AROUND; i++, n++) sum += thick(n) + (below.length ? 0 : .5 * ROOM - BETWEEN);
      return sum / AROUND;
    },
    // How many points of a hand on the floor it falls over, if that goes aside so far.
    falls(points, x, z) {
      return points.reduce((sum, q) => {
        for (let n = sewn; n < count; n++) {
          const high = nodes[4 * n + 1] - q.y;
          if (high > LAID && high < TENT && (q.x + x - nodes[4 * n]) ** 2 + (q.z + z - nodes[4 * n + 2]) ** 2 < BED * BED) return sum + 1;
        }
        return sum;
      }, 0);
    },
    // How thick it is under a hand that leans on the floor, if it lies there.
    bed(points) {
      let most = 0;
      for (let n = sewn; n < count; n++) if (nodes[4 * n + 1] < floorY + FLOOR) for (let q = 0; q < points.length; q++) {
        if ((points[q].x - nodes[4 * n]) ** 2 + (points[q].z - nodes[4 * n + 2]) ** 2 > BED * BED) continue;
        most = min(FLAT, max(most, thick(n) + OVER - BETWEEN));
        break;
      }
      return most;
    },
    // Goes down with a hand that lies on it, with its `points` all over it, in the
    // direction `to` and as far as `most`, by a `share`. It stays `above` what is
    // between them and out of the legs.
    pressed(hand) {
      const { out, of } = posed, { above, legs } = hand, way = [0, 0, 0, 0];
      let thickest = 0;
      for (let n = sewn; n < count; n++) {
        const k = 4 * n, o = of(n), deepest = depthIn(hand, nodes[k], nodes[k + 1], nodes[k + 2], out[o], out[o + 1], out[o + 2], UNDER, way);
        if (deepest < -.02) continue;
        nodes[k + 3] = max(nodes[k + 3], 2 - 2 * ease(-deepest, 0, .02));
        thickest = max(thickest, thick(n));
        const by = (deepest + above + proudAt(2) * proud[n]) * way[3];
        if (!(by > 0)) continue;
        squeezed[n] = 1;
        for (let e = 0; e < 3; e++) point[e] = nodes[k + e] + by * way[e];
        outside(legs, .5 * ROOM + deepAt(2) * deep[n]);
        nodes[k] = point[0]; nodes[k + 1] = max(floorY + OVER, point[1]); nodes[k + 2] = point[2];
      }
      if (thickest) hands.push(hand);
      return thickest;
    },
    // Between two moments cloth may have come through what it lies on: the body, as
    // it is drawn, and the nets below.
    settle(drawn) {
      if (drawn) legs = drawn;
      for (const { covers: cover } of over) cover.fill(-1);
      for (let n = 0; n < count; n++) {
        const k = 4 * n, give = free[floor(n / AROUND)];
        if (drawn && n >= sewn) {
          const met = drawn.against(nodes[k], nodes[k + 1], nodes[k + 2], .5 * ROOM + .25 * deep[n], true);
          for (let h = 0; h < met.count; h++) {
            const { x, y, z, depth, shut } = met[h], out = min(depth, .03) * give;
            if (shut || y < -.3 && sat(nodes[k], nodes[k + 1], nodes[k + 2])) continue;
            nodes[k] += out * x; nodes[k + 1] += out * y; nodes[k + 2] += out * z;
          }
        }
        for (const [b, { inner }] of beneath.entries()) {
          const m = seek(inner, inner.nodes, 4, nodes[k], nodes[k + 1], nodes[k + 2], homes[b][n], true), on = outOf(inner, inner.nodes, 4, m, nodes[k], nodes[k + 1], nodes[k + 2]);
          if (!on) continue;
          over[b].covers[m] = n;
          const depth = BETWEEN + inner.proud[m] * proudAt(inner.nodes[4 * m + 3]) * (1 - .85 * inner.tightness[m]) + .4 * deep[n] - on.off;
          if (depth > 0) { nodes[k] += depth * on.x; nodes[k + 1] += depth * on.y; nodes[k + 2] += depth * on.z; }
        }
        nodes[k + 1] = max(floorY + OVER, nodes[k + 1]);
        const held = chair?.against(nodes[k], nodes[k + 1], nodes[k + 2], OVER);
        if (held) { nodes[k] += held.depth * held.x; nodes[k + 1] += held.depth * held.y; nodes[k + 2] += held.depth * held.z; }
      }
      // A node that none of them lies on right there has what lies on the next one.
      for (const [b, { covers: cover }] of over.entries()) {
        const { rows: last } = beneath[b].inner;
        for (let pass = 0; pass < 2; pass++) {
          const lone = cover.slice();
          for (let m = 0; m < cover.length; m++) if (cover[m] < 0) {
            const j = floor(m / AROUND), i = m % AROUND;
            cover[m] = max(lone[j * AROUND + wrap(i - 1)], lone[j * AROUND + wrap(i + 1)], j ? lone[m - AROUND] : -1, j < last ? lone[m + AROUND] : -1);
          }
        }
      }
    },
    crumple,
    // The surface cuts the corners of its nodes over a knee, and the wide faces of a
    // pleat those of the surface. Where that takes them into a leg as it is drawn, the
    // nodes round there go out as far.
    // Or only those that a hand has moved.
    clear(drawn, level, moved = false) {
      const wide = broad[level] ?? 1;
      for (let pass = 0; pass < CLEAR; pass++) {
        aside.fill(0);
        for (let n = sewn; n < count; n++) if (!moved || squeezed[n]) for (const reach of [0, wide]) {
          const j = floor(n / AROUND), i = n % AROUND, l = j * AROUND + wrap(i - reach), r = j * AROUND + wrap(i + reach);
          if (reach && (parted(i, reach, j) || parted(i, -reach, j))) continue;
          posed.mid(posed.of(l), point);
          if (reach) { posed.mid(posed.of(r), other); for (let e = 0; e < 3; e++) point[e] = (point[e] + other[e]) / 2; }
          const met = drawn.against(point[0], point[1], point[2], .4 * ROOM + .25 * deep[n], true);
          for (let h = 0; h < met.count; h++) {
            const { x, y, z, depth, shut, leg } = met[h], out = min(depth, .02) * free[j];
            if (shut || !leg || y < -.3 && sat(nodes[4 * n], nodes[4 * n + 1], nodes[4 * n + 2])) continue;
            for (let m = -reach; m <= reach; m++) {
              const k = 4 * (j * AROUND + wrap(i + m));
              if (out > aside[k + 3]) { aside[k] = out * x; aside[k + 1] = out * y; aside[k + 2] = out * z; aside[k + 3] = out; }
            }
          }
          // Nor does the surface cut the edges of the seat.
          const on = !moved && chair?.against(point[0], point[1], point[2], OVER + .25 * deep[n]);
          if (on) for (let m = -reach; m <= reach; m++) {
            const k = 4 * (j * AROUND + wrap(i + m));
            if (on.depth > aside[k + 3]) { aside[k] = on.depth * on.x; aside[k + 1] = on.depth * on.y; aside[k + 2] = on.depth * on.z; aside[k + 3] = on.depth; }
          }
        }
        for (let k = 0; k < 4 * count; k += 4) for (let e = 0; e < 3; e++) nodes[k + e] += aside[k + e];
        posed.fit(nodes, 4);
      }
    },
    // The way out for what has come through the cloth, for the deepest of some
    // points, or along `aside` for all of them. Only what has cloth right beside
    // it can be in there.
    wayOut(points, aside) {
      const way = new Vector3(), { out, of } = posed;
      let least = AIR, far = 0;
      for (const q of points) {
        let near = BESIDE ** 2, node = -1;
        for (let n = 0; n < count; n++) {
          const x = q.x - nodes[4 * n], y = q.y - nodes[4 * n + 1], z = q.z - nodes[4 * n + 2], r = x * x + y * y + z * z;
          if (r < near) { near = r; node = n; }
        }
        if (node < 0) continue;
        // Along `aside` it goes beyond the cloth, whichever face that turns to it.
        const o = of(node), onto = aside ? aside.x * out[o] + aside.y * out[o + 1] + aside.z * out[o + 2] : 1, face = onto < 0 ? -1 : 1, off = face * ((q.x - nodes[4 * node]) * out[o] + (q.y - nodes[4 * node + 1]) * out[o + 1] + (q.z - nodes[4 * node + 2]) * out[o + 2]) - (face < 0 ? deep : proud)[node];
        if (off >= AIR || near - (off + (face < 0 ? deep : proud)[node]) ** 2 >= .0006) continue;
        if (aside) far = max(far, (AIR - off) / max(SLANT, abs(onto)));
        else if (off < least) { least = off; way.set(out[o], out[o + 1], out[o + 2]).multiplyScalar(AIR - off); }
      }
      return aside ? way.copy(aside).multiplyScalar(far) : way;
    },
    wear(level) {
      for (const rider of riders) if (rider.level === level) put(rider);
      for (const rim of rims) if (rim.level === level) { keep(rim); lift(rim); }
    },
    undo,
  };
  return cloths;

  // Keeps a drawn point under the nets that lie on this one. Pleats and folds are
  // finer than a net, and the cloth above presses them flat.
  function tuck(point, a, b, c, d) {
    for (const { net, covers } of above) {
      let m = -1;
      for (const own of [a, b, c, d]) if (covers[own] >= 0) m = covers[own];
      if (m < 0) continue;
      const { nodes: q, posed, deep, tightness, end } = net;
      m = seek(net, q, 4, point[0], point[1], point[2], m, false);
      const [x, y, z, nx, ny, nz] = posed.near(posed.of(m), point), X = point[0] - x, Y = point[1] - y, Z = point[2] - z, off = X * nx + Y * ny + Z * nz, beside = sqrt(max(0, X * X + Y * Y + Z * Z - off * off));
      // Where that cloth is folded back on itself, only the layers that lie the same way count.
      if (nx * at[9] + ny * at[10] + nz * at[11] < -.3) continue;
      const by = off + BETWEEN + deep[m] * deepAt(q[4 * m + 3]) * (1 - .85 * tightness[m]);
      if (by <= 0 || off > THROUGH) continue;
      // Right beside its hem or a vent the cloth comes up again.
      const part = end[m] ? by * (1 - ease(beside, .004, OFF)) : by;
      point[0] -= part * nx; point[1] -= part * ny; point[2] -= part * nz;
    }
  }

  // To `undo` what is drawn.
  function keep({ mesh, copy }) {
    const { position, normal } = mesh.geometry.attributes, P = position.array, N = normal.array;
    copy.P ??= P.slice(); copy.N ??= N.slice();
    copy.P.set(P); copy.N.set(N);
    kept.push({ position, normal, copy });
    position.needsUpdate = normal.needsUpdate = true;
    readPalette(mesh);
  }
  // What is above the net goes the way of its first row, unless that would take it
  // through what is worn over it.
  function lift({ mesh, edge }) {
    if (!lifts) return;
    const { attributes } = mesh.geometry, P = attributes.position.array;
    for (const { id, a, b, f } of edge) {
      const [x, y, z] = [0, 1, 2].map(e => (1 - f) * raised[3 * a + e] + f * raised[3 * b + e]);
      if (!(abs(x) + abs(y) + abs(z) > 1e-5)) continue;
      weigh(blend.elements, attributes, id, 1);
      place.fromArray(P, 3 * id).applyMatrix4(blend).toArray(point);
      if (slipOut(x, y, z)) place.fromArray(point).applyMatrix4(back.copy(blend).invert()).toArray(P, 3 * id);
    }
  }

  // Write a mesh on the posed net, back through its own joints.
  function put(rider) {
    const { mesh, ids, count, cells, next, share: spots, own, offset, normals, under, band, full, light } = rider;
    const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, P = position.array, N = normal.array, J = skinIndex.array, W = skinWeight.array;
    keep(rider);
    // The band hangs as it is cut, whatever a lap has made of it.
    if (lets) { P.set(full); N.set(light); }
    for (const [id, by] of band) {
      weigh(blend.elements, mesh.geometry.attributes, id, 1);
      back.copy(blend).invert();
      weigh(blend.elements, mesh.geometry.attributes, id, by);
      place.fromArray(P, 3 * id).applyMatrix4(blend).applyMatrix4(back).toArray(P, 3 * id);
      place.fromArray(N, 3 * id).transformDirection(blend).transformDirection(back).toArray(N, 3 * id);
    }
    lift(rider);
    const bones = palette.map(m => m.elements), low = floorY + .0045;
    for (let n = 0; n < count; n++) {
      const part = own[n];
      if (!part) continue;
      under(posed, n);
      const a_ = cells[4 * n], b_ = cells[4 * n + 1], c_ = cells[4 * n + 2], d_ = cells[4 * n + 3];
      const lies = max(nodes[4 * a_ + 3], nodes[4 * b_ + 3], nodes[4 * c_ + 3], nodes[4 * d_ + 3]), crushed = max(tightness[a_], tightness[b_], tightness[c_], tightness[d_]);
      // Where cloth lies on something its folds are pressed flat.
      const o = 3 * n, a = offset[o] * (1 - .8 * crushed), d = offset[o + 1] * (1 - .8 * crushed), e = offset[o + 2] * (1 - .85 * crushed) * (offset[o + 2] < 0 ? deepAt(lies) : proudAt(lies));
      let x = at[0] + a * at[3] + d * at[6] + e * at[9], z = at[2] + a * at[5] + d * at[8] + e * at[11], y = at[1] + a * at[4] + d * at[7] + e * at[10];
      if (above.length) { point[0] = x; point[1] = y; point[2] = z; tuck(point, a_, b_, c_, d_); [x, y, z] = point; }
      // Between the nodes of the net fingers would still reach through. Only by a
      // little: a hand that is deeper is in the leg, and cloth pushed after it would
      // open over the knee.
      for (const hand of hands) {
        const by = min(MORE, (depthIn(hand, x, y, z, at[9], at[10], at[11], .5 * UNDER, way) + hand.above) * way[3]);
        if (!(by > 0)) continue;
        point[0] = x + by * way[0]; point[1] = y + by * way[1]; point[2] = z + by * way[2];
        outside(hand.legs, .5 * ROOM);
        [x, y, z] = point;
      }
      if (y < low) { const deep = low - y; y = low - .0035 * deep / (deep + .0035); }
      const onSeat = chair?.against(x, y, z, .007);
      if (onSeat) { const by = onSeat.depth - .0035 * onSeat.depth / (onSeat.depth + .0035); x += by * onSeat.x; y += by * onSeat.y; z += by * onSeat.z; }
      let m0 = 0, m1 = 0, m2 = 0, m4 = 0, m5 = 0, m6 = 0, m8 = 0, m9 = 0, ma = 0, mc = 0, md = 0, me = 0;
      const id = ids[n];
      for (let k = 4 * id; k < 4 * id + 4; k++) {
        const w = W[k];
        if (!w) continue;
        const m = bones[J[k]];
        m0 += w * m[0]; m1 += w * m[1]; m2 += w * m[2]; m4 += w * m[4]; m5 += w * m[5]; m6 += w * m[6];
        m8 += w * m[8]; m9 += w * m[9]; ma += w * m[10]; mc += w * m[12]; md += w * m[13]; me += w * m[14];
      }
      // Where the lap folds, the belt holds what is right below it in the thigh.
      let share = part;
      const k = 3 * id;
      if (legs && a_ < folds) {
        const X = P[k], Y = P[k + 1], Z = P[k + 2], left = 1 - part, fu = spots[2 * n], fv = spots[2 * n + 1], b = next[n], way = e => (1 - fv) * ((1 - fu) * raised[3 * a_ + e] + fu * raised[3 * b + e]) + (c_ < folds ? fv * ((1 - fu) * raised[3 * c_ + e] + fu * raised[3 * (b + AROUND) + e]) : 0);
        point[0] = part * x + left * (m0 * X + m4 * Y + m8 * Z + mc); point[1] = part * y + left * (m1 * X + m5 * Y + m9 * Z + md); point[2] = part * z + left * (m2 * X + m6 * Y + ma * Z + me);
        slipOut(way(0), way(1), way(2));
        [x, y, z] = point;
        share = 1;
      }
      // They then no longer shade it as they do where it hangs.
      const flat = max(.85 * crushed, .5 * min(1.6, lies)), na = normals[o] * (1 - flat), nd = normals[o + 1] * (1 - flat), ne = normals[o + 2] + flat * ((normals[o + 2] < 0 ? -1 : 1) - normals[o + 2]);
      const X = na * at[3] + nd * at[6] + ne * at[9], Y = na * at[4] + nd * at[7] + ne * at[10], Z = na * at[5] + nd * at[8] + ne * at[11];
      const c0 = m5 * ma - m6 * m9, c1 = m6 * m8 - m4 * ma, c2 = m4 * m9 - m5 * m8;
      let det = m0 * c0 + m1 * c1 + m2 * c2;
      // Two legs far apart can cancel each other out.
      if (abs(det) < 1e-5) det = det < 0 ? -1e-5 : 1e-5;
      const c3 = m2 * m9 - m1 * ma, c4 = m0 * ma - m2 * m8, c5 = m1 * m8 - m0 * m9, c6 = m1 * m6 - m2 * m5, c7 = m2 * m4 - m0 * m6, c8 = m0 * m5 - m1 * m4;
      const qx = x - mc, qy = y - md, qz = z - me, f = share / det, keep = 1 - part;
      P[k] = (1 - share) * P[k] + f * (c0 * qx + c1 * qy + c2 * qz);
      P[k + 1] = (1 - share) * P[k + 1] + f * (c3 * qx + c4 * qy + c5 * qz);
      P[k + 2] = (1 - share) * P[k + 2] + f * (c6 * qx + c7 * qy + c8 * qz);
      const sign = det < 0 ? -1 : 1;
      let nx = sign * (c0 * X + c1 * Y + c2 * Z), ny = sign * (c3 * X + c4 * Y + c5 * Z), nz = sign * (c6 * X + c7 * Y + c8 * Z);
      const s = part / (sqrt(nx * nx + ny * ny + nz * nz) + 1e-12);
      N[k] = keep * N[k] + s * nx; N[k + 1] = keep * N[k + 1] + s * ny; N[k + 2] = keep * N[k + 2] + s * nz;
    }
  }
}
