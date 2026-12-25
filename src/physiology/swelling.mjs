// Swollen feet and hands: fluid under the skin of the parts that hang lowest. It
// fills the hollows first, beside the Achilles tendon, round the ankle bones and
// between the knuckles, and then adds a cushion that ends where the skin is tied
// down, before the toes and at the joints of the fingers.
//
// The change is one more identity target, a smooth field in space measured on
// the finest skin. So every level of detail follows it, and shoes, trousers,
// rings and nails sit on the changed skin.
import { Float32BufferAttribute, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { addIdentity, plain } from '../geometry.mjs';
import { finite } from '../math.mjs';

export const SWELLING = 'swelling';
const { abs, atan2, cos, exp, floor, hypot, max, min, PI, sin, sqrt } = Math, mm = .001;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const parts = ['feet', 'hands'];

/** `{ feet, hands }`, each from 0 to 1, or null when neither is swollen. */
export function readSwelling(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected swelling as an object with ' + parts.join(' and '));
  const amounts = { feet: 0, hands: 0 };
  for (const [name, given] of Object.entries(value)) {
    if (!parts.includes(name)) throw new RangeError('Unknown swelling ' + name + ', not one of ' + parts.join(', '));
    if (finite(given, 'swelling.' + name) < 0 || given > 1) throw new RangeError('Expected swelling.' + name + ' from 0 to 1');
    amounts[name] = given;
  }
  return amounts.feet || amounts.hands ? amounts : null;
}

// A table over two coordinates, read as a cubic B-spline, so that the light on
// the skin shows none of its cells. `closed` joins the ends of the first.
function table(columns, rows, values, closed) {
  const column = i => closed ? (i % columns + columns) % columns : max(0, min(columns - 1, i)), row = j => max(0, min(rows - 1, j));
  const weigh = t => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
  return (x, y) => {
    const i = floor(x), j = floor(y), a = weigh(x - i), b = weigh(y - j);
    let sum = 0;
    for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++) sum += a[m] * b[n] * values[row(j + n - 1) * columns + column(i + m - 1)];
    return sum;
  };
}

// Distances along rays to the triangles of `faces`, the furthest or nearest one.
function caster(points, index, box) {
  const faces = [];
  for (let f = 0; f < index.length; f += 3) if ([0, 1, 2].some(k => box(points[3 * index[f + k]], points[3 * index[f + k] + 1], points[3 * index[f + k] + 2]))) faces.push(f);
  const e = new Float64Array(6);
  return (from, way) => {
    let best = -1;
    for (const f of faces) {
      const a = 3 * index[f], b = 3 * index[f + 1], c = 3 * index[f + 2];
      for (let k = 0; k < 3; k++) {
        e[k] = points[b + k] - points[a + k];
        e[3 + k] = points[c + k] - points[a + k];
      }
      const px = way.y * e[5] - way.z * e[4], py = way.z * e[3] - way.x * e[5], pz = way.x * e[4] - way.y * e[3], det = e[0] * px + e[1] * py + e[2] * pz;
      if (det > -1e-14) continue;
      const x = from.x - points[a], y = from.y - points[a + 1], z = from.z - points[a + 2], u = (x * px + y * py + z * pz) / det;
      if (u < 0 || u > 1) continue;
      const qx = y * e[2] - z * e[1], qy = z * e[0] - x * e[2], qz = x * e[1] - y * e[0], v = (way.x * qx + way.y * qy + way.z * qz) / det;
      if (v < 0 || u + v > 1) continue;
      const t = (e[3] * qx + e[4] * qy + e[5] * qz) / det;
      if (t > 0 && (best < 0 || t < best)) best = t;
    }
    return best;
  };
}

// The lower leg and the foot. `at` gives the place of a joint on this figure.
function* leg(at, side, points, index, amount) {
  const ankle = at('foot_' + side), knee = at('calf_' + side), ball = at('ball_' + side), long = knee.distanceTo(ankle), unit = long / .41 * mm;
  let sole = Infinity;
  for (let i = 0; i < points.length; i += 3) if (points[i] * ankle.x > 0) sole = min(sole, points[i + 1]);
  const up = knee.clone().sub(ankle).normalize(), front = new Vector3(0, 0, 1).addScaledVector(up, -up.z).normalize(), across = up.clone().cross(front);
  const near = caster(points, index, (x, y) => x * ankle.x > 0 && y > sole + .2 * (ankle.y - sole) && y < ankle.y + .85 * long);
  const N = 36, ROWS = 28, LOW = -42 * unit, HIGH = .78 * long, step = (HIGH - LOW) / (ROWS - 1), radius = new Float64Array(N), fill = new Float64Array(N * ROWS);
  const from = new Vector3(), way = new Vector3();
  for (let j = 0; j < ROWS; j++) {
    yield;
    const s = LOW + j * step;
    from.copy(ankle).addScaledVector(up, s);
    for (let i = 0; i < N; i++) {
      const turn = 2 * PI * i / N;
      way.copy(front).multiplyScalar(cos(turn)).addScaledVector(across, sin(turn));
      radius[i] = near(from, way);
    }
    const middle = [...radius].filter(r => r > 0).sort((a, b) => a - b)[N >> 2] ?? 0;
    for (let i = 0; i < N; i++) if (radius[i] < 0 || radius[i] > 1.7 * middle) radius[i] = 1.7 * middle;
    // How far the skin lies below a tape that is pulled round it.
    for (let i = 0; i < N; i++) {
      let out = radius[i];
      for (let a = 1; a < 12; a++) for (let b = 1; b < 12 && a + b < 17; b++) {
        const p = 2 * PI * a / N, q = 2 * PI * b / N, r = radius[(i - a + N) % N], t = radius[(i + b) % N];
        out = max(out, r * t * sin(p + q) / (r * sin(p) + t * sin(q)));
      }
      fill[j * N + i] = out - radius[i];
    }
  }
  const hollow = table(N, ROWS, fill, true), body = ball.clone().sub(ankle), reach = hypot(body.x, body.z), ahead = new Vector3(body.x, 0, body.z).divideScalar(reach), beside = new Vector3(ahead.z, 0, -ahead.x);
  const p = new Vector3();
  return (x, y, z, out) => {
    if (x * ankle.x <= 0 || y > ankle.y + .85 * long) return;
    p.set(x - ankle.x, y - ankle.y, z - ankle.z);
    const s = p.dot(up), a = p.dot(ahead) / reach, c = p.dot(beside), high = y - sole;
    const u = p.dot(front), v = p.dot(across), r = hypot(u, v) + 1e-6, turn = atan2(v, u);
    // Round the leg. In front it hands over to the back of the foot.
    const forward = smooth(.25, .8, u / r) * smooth(18 * unit, -12 * unit, s), held = smooth(-66 * unit, 4 * unit, s) * (1 - forward);
    if (held > 0) {
      const wide = 9 * unit * smooth(.82 * long, .02 * long, s) ** 1.1 + .8 * unit * smooth(.8 * long, .5 * long, s) * smooth(.02 * long, .3 * long, s);
      // Fullest just over the ankle, where the leg is otherwise at its thinnest.
      const round = 4.5 * unit * exp(-(((s - 45 * unit) / (38 * unit)) ** 2));
      const k = held * amount * (wide + round + 1.1 * hollow((turn / (2 * PI) + 1) * N % N, (s - LOW) / step));
      out.addScaledVector(front, k * u / r).addScaledVector(across, k * v / r);
    }
    // The cushion on the foot, which stops short of the toes.
    const cushion = smooth(-.35, .3, a) * smooth(1.06, .5, a) * smooth(34 * unit, -18 * unit, s);
    const core = (1 - min(1, max(0, a))) * .5 * (ankle.y - sole) + min(1, max(0, a)) * .4 * (ball.y - sole), rise = max(0, high - core), size = sqrt(rise * rise + c * c + (9 * unit) ** 2);
    const above = smooth(7 * unit, 32 * unit, high + 14 * unit * smooth(.5, 1, a)) * smooth(3 * unit, 11 * unit, high);
    let k = amount * cushion * above * 16 * unit;
    out.y += k * rise / size;
    out.addScaledVector(beside, .75 * k * c / size);
    // The toes grow upwards only, so none meets its neighbour.
    k = amount * smooth(1.1, 1.24, a) * (1 - .55 * smooth(1.3, 1.36, a) * smooth(1.44, 1.38, a));
    if (k) out.y += k * .24 * max(0, high - 3 * unit);
  };
}

// The back of the hand and the fingers.
function* hand(at, side, points, index, amount) {
  const wrist = at('hand_' + side), names = ['index', 'middle', 'ring', 'pinky'], knuckles = names.map(name => at(name + '_01_' + side)), unit = wrist.distanceTo(knuckles[1]) / .095 * mm;
  const along = knuckles[1].clone().add(knuckles[2]).multiplyScalar(.5).sub(wrist), long = along.length();
  along.divideScalar(long);
  const across = knuckles[0].clone().sub(knuckles[3]).addScaledVector(along, -knuckles[0].clone().sub(knuckles[3]).dot(along)), wide = across.length();
  across.divideScalar(wide);
  const back = across.clone().cross(along).multiplyScalar(side === 'l' ? 1 : -1), middle = wrist.clone().addScaledVector(across, knuckles[0].clone().add(knuckles[3]).multiplyScalar(.5).sub(wrist).dot(across));
  // Heights over the plane of the bones, and how deep each place lies between its neighbours.
  const COLUMNS = 27, ROWS = 22, x0 = -.82 * wide, y0 = -.35 * long, dx = 1.64 * wide / (COLUMNS - 1), dy = 1.55 * long / (ROWS - 1), high = new Float64Array(COLUMNS), fill = new Float64Array(COLUMNS * ROWS);
  const near = caster(points, index, (x, y, z) => hypot(x - middle.x, y - middle.y, z - middle.z) < 1.7 * long), from = new Vector3();
  for (let j = 0; j < ROWS; j++) {
    yield;
    for (let i = 0; i < COLUMNS; i++) high[i] = near(from.copy(middle).addScaledVector(across, x0 + i * dx).addScaledVector(along, y0 + j * dy), back);
    for (let i = 0; i < COLUMNS; i++) {
      if (high[i] <= 0) continue;
      let out = high[i];
      for (let a = 1; a < 7; a++) for (let b = 1; b < 7; b++) if (i >= a && i + b < COLUMNS && high[i - a] > 0 && high[i + b] > 0) out = max(out, (high[i - a] * b + high[i + b] * a) / (a + b));
      fill[j * COLUMNS + i] = min(5 * unit, out - high[i]);
    }
  }
  const hollow = table(COLUMNS, ROWS, fill, false);
  // Each finger as a line of bones. The last one reaches into the tip.
  const lines = ['thumb', ...names].map(name => {
    const joints = [1, 2, 3].map(k => at(`${name}_0${k}_${side}`)), end = joints[2].clone().sub(joints[1]);
    joints.push(joints[2].clone().addScaledVector(end, name === 'thumb' ? .85 : .95));
    return { joints, thumb: name === 'thumb' };
  });
  const p = new Vector3(), q = new Vector3(), axis = new Vector3(), best = new Vector3();
  return (x, y, z, out) => {
    p.set(x - middle.x, y - middle.y, z - middle.z);
    if (p.lengthSq() > (3.2 * long) ** 2) return;
    const u = p.dot(across), v = p.dot(along), h = p.dot(back);
    const lifted = smooth(-1 * unit, 8 * unit, h), sides = smooth(.86 * wide, .3 * wide, abs(u)), t = v / long;
    if (lifted * sides > 0 && t > -.75 && t < 1.32) {
      const cushion = smooth(-.75, .3, t) * smooth(1.32, .85, t);
      out.addScaledVector(back, amount * lifted * sides * (10 * unit * cushion + 1.1 * smooth(-.35, 0, t) * smooth(1.2, 1, t) * hollow((u - x0) / dx, (v - y0) / dy)));
    }
    let least = Infinity, second = Infinity, share = 0;
    for (const { joints, thumb } of lines) {
      let mine = Infinity, here = 0;
      for (let k = 0; k < 3; k++) {
        axis.subVectors(joints[k + 1], joints[k]);
        q.set(x, y, z).sub(joints[k]);
        const size = axis.length(), s = q.dot(axis) / size / size, held = max(0, min(1, s));
        q.addScaledVector(axis, -held);
        const d = q.length();
        if (d >= mine) continue;
        mine = d;
        // The skin is tied down at the joints and at the pad of the tip.
        const start = k ? smooth(-.02, .3, held) : thumb ? .5 * smooth(.35, 1, held) : smooth(0, .34, held), stop = k < 2 ? smooth(1.02, .7, held) : 0;
        here = k < 2 ? .5 * start * min(1, stop + (k || !thumb ? 0 : 1)) + .5 * (k ? 1 : start) : lerp(.5, .18, smooth(.1, .8, held));
        if (d < least) best.copy(q);
      }
      if (mine < least) [second, least, share] = [least, mine, here];
      else second = min(second, mine);
    }
    if (least > 17 * unit || !share) return;
    // Halfway to the next finger nothing moves, so that they never meet.
    const k = amount * share * .27 * smooth(17 * unit, 13 * unit, least) * smooth(1.5 * unit, 11 * unit, second - least);
    out.addScaledVector(best, k);
  };
}
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Give a figure in its bind pose swollen feet and hands. Returns the metadata with
 * one more identity target, whose weight is one, or null without swelling.
 */
export function* applySwelling({ root, bones, meshes }, meta, identity, amounts, own) {
  if (!amounts) return null;
  const skins = meshes.filter(mesh => mesh.material.name === contract.asset.materials.skin);
  root.updateMatrixWorld(true);
  const at = name => {
    const p = new Vector3().setFromMatrixPosition(bones[name].matrixWorld);
    for (const [target, offsets] of Object.entries(meta.jointOffsets)) if (identity[target] && offsets[name]) p.addScaledVector(new Vector3().fromArray(offsets[name]), identity[target]);
    return p;
  };
  const shaped = skins.map(mesh => {
    const { attributes, morphAttributes } = mesh.geometry, active = Object.entries(mesh.morphTargetDictionary ?? {}).filter(([name]) => identity[name]).map(([name, k]) => [k, identity[name]]);
    const now = kind => {
      const out = Float64Array.from(plain(attributes[kind]));
      for (const [k, w] of active) if (morphAttributes[kind]?.[k]) plain(morphAttributes[kind][k]).forEach((by, i) => { out[i] += w * by; });
      return out;
    };
    return { mesh, points: now('position'), normals: now('normal') };
  });
  yield;
  // The finest skin is measured, and all levels take the field from it.
  const { points, mesh: { geometry: { index } } } = shaped.reduce((a, b) => b.points.length > a.points.length ? b : a), corners = plain(index), fields = [];
  for (const side of ['l', 'r']) {
    if (amounts.feet) fields.push(yield* leg(at, side, points, corners, amounts.feet));
    if (amounts.hands) fields.push(yield* hand(at, side, points, corners, amounts.hands));
  }
  const field = (x, y, z, out) => {
    out.set(0, 0, 0);
    for (const add of fields) add(x, y, z, out);
    return out;
  };
  const d = new Vector3(), n = new Vector3(), along = new Vector3(), across = new Vector3(), ahead = new Vector3(), turned = new Vector3(), step = 2e-4;
  for (const { mesh, points, normals } of shaped) {
    const moved = new Float32Array(points.length), tilt = new Float32Array(points.length);
    for (let i = 0; i < points.length; i += 3) {
      if (i % 3000 === 0) yield;
      const x = points[i], y = points[i + 1], z = points[i + 2];
      if (field(x, y, z, d).lengthSq() < 1e-14) continue;
      d.toArray(moved, i);
      n.fromArray(normals, i);
      const size = n.length();
      if (abs(n.y) < .7 * size) along.set(n.z, 0, -n.x).normalize();
      else along.set(0, -n.z, n.y).normalize();
      across.crossVectors(n, along).divideScalar(size);
      along.add(field(x + step * along.x, y + step * along.y, z + step * along.z, ahead).sub(d).divideScalar(step));
      across.add(field(x + step * across.x, y + step * across.y, z + step * across.z, ahead).sub(d).divideScalar(step));
      turned.crossVectors(along, across).setLength(size).sub(n).toArray(tilt, i);
    }
    addIdentity(mesh, SWELLING, new Float32BufferAttribute(moved, 3), new Float32BufferAttribute(tilt, 3), own);
  }
  return {
    ...meta,
    targets: { ...meta.targets, identity: [...meta.targets.identity, SWELLING] },
    jointOffsets: { ...meta.jointOffsets, [SWELLING]: {} },
    statureOffsets: { ...meta.statureOffsets, [SWELLING]: 0 },
  };
}
