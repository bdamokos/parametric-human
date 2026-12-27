// A sewn garment is simulated once, on the plain body. This moves it to where
// it would hang on a figure with another build, age or proportions, once, when
// the figure is made.
// Cloth spans the hollows of a body. So the garment first follows the convex
// outline around the trunk and around each arm, and moves with the skin only on
// the shoulders and round the neck, where it lies on it. Then a coarse net of
// the cloth is drawn into place: its threads get the length that the pattern
// cut for this body would give them, and it stays off the skin.
import { MathUtils, Matrix4, Vector3 } from 'three';
import { contract } from '../../contract.mjs';
import { fittedPositions } from '../../garment.mjs';
import { bump, hemDrop } from '../maternity.mjs';

const { smoothstep, clamp, mapLinear } = MathUtils;
const { min, max, abs, sqrt, hypot, floor, ceil, round, sin, cos, PI } = Math;

// Joints of the bind pose on the plain body and on this figure.
function jointsOf({ skeleton, meta }, { morphTargetDictionary: names, morphTargetInfluences: weights }) {
  const was = {}, now = {};
  skeleton.bones.forEach(({ name }, i) => {
    now[name] = new Vector3().setFromMatrixPosition(new Matrix4().copy(skeleton.boneInverses[i]).invert());
    was[name] = now[name].clone();
    for (const [target, offsets] of Object.entries(meta.jointOffsets)) {
      const weight = weights[names[target]];
      if (weight && offsets[name]) was[name].addScaledVector(new Vector3().fromArray(offsets[name]), -weight);
    }
  });
  return { was, now };
}

// How far the body reaches in each direction, for each height along it. Points
// come as [across, across, height].
const pitch = .02, turns = 48, ways = Float64Array.from({ length: 2 * turns }, (_, k) => (k % 2 ? cos : sin)(2 * PI * (k >> 1) / turns));
function outline(points, low, pitch, rows, thick) {
  const reach = new Float64Array(rows * turns).fill(-Infinity), full = r => reach[r * turns] > -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], y = points[i + 1], h = (points[i + 2] - low) / pitch, last = min(rows - 1, floor(h + thick / pitch));
    for (let r = max(0, ceil(h - thick / pitch)); r <= last; r++) for (let k = 0, o = r * turns; k < turns; k++, o++) {
      const d = x * ways[2 * k] + y * ways[2 * k + 1];
      if (d > reach[o]) reach[o] = d;
    }
  }
  // Beyond the end of the body the last row goes on.
  const known = Array.from({ length: rows }, (_, r) => r).filter(full);
  for (let r = 0; r < rows; r++) if (!full(r)) {
    const near = known.reduce((a, b) => abs(b - r) < abs(a - r) ? b : a);
    reach.copyWithin(r * turns, near * turns, (near + 1) * turns);
  }
  return reach;
}

// Evens an outline out: two passes over the heights, three over the directions.
function even(table, rows) {
  let now = table;
  for (let pass = 0; pass < 5; pass++) {
    const next = new Float64Array(now.length);
    for (let r = 0; r < rows; r++) for (let k = 0; k < turns; k++) {
      const [a, b] = pass < 2 ? [max(0, r - 1) * turns + k, min(rows - 1, r + 1) * turns + k] : [r * turns + (k + 1) % turns, r * turns + (k + turns - 1) % turns];
      next[r * turns + k] = .5 * now[r * turns + k] + .25 * (now[a] + now[b]);
    }
    now = next;
  }
  return now;
}

// The radius of a circle as long as the outline at that height.
function radius(table, r) {
  let sum = 0;
  for (let k = r * turns; k < (r + 1) * turns; k++) sum += table[k];
  return sum / turns;
}

// How a point beside the outline moves when `before` becomes `after`: as the
// place on the outline nearest to it, which touches the same tangent on both.
function tube(before, after, low, pitch, rows) {
  const loose = .02, from = new Float64Array(2 * rows * turns), by = new Float64Array(from.length);
  const touch = (table, r, k) => {
    const o = r * turns, h = table[o + k] + loose, slope = (table[o + (k + 1) % turns] - table[o + (k + turns - 1) % turns]) * turns / (4 * PI);
    return [h * ways[2 * k] + slope * ways[2 * k + 1], h * ways[2 * k + 1] - slope * ways[2 * k]];
  };
  for (let r = 0; r < rows; r++) for (let k = 0; k < turns; k++) {
    const a = touch(before, r, k), b = touch(after, r, k), o = 2 * (r * turns + k);
    for (let c = 0; c < 2; c++) { from[o + c] = a[c]; by[o + c] = b[c] - a[c]; }
  }
  return (x, y, height) => {
    const f = clamp((height - low) / pitch, 0, rows - 1.001), first = floor(f), out = [0, 0];
    for (const [r, share] of [[first, 1 - f + first], [first + 1, f - first]]) {
      let best = Infinity, u = 0, v = 0;
      for (let k = 0; k < turns; k++) {
        const i = 2 * (r * turns + k), j = 2 * (r * turns + (k + 1) % turns), ex = from[j] - from[i], ey = from[j + 1] - from[i + 1], dx = x - from[i], dy = y - from[i + 1];
        const t = clamp((dx * ex + dy * ey) / (ex * ex + ey * ey || 1), 0, 1), far = (t * ex - dx) ** 2 + (t * ey - dy) ** 2;
        if (far >= best) continue;
        best = far;
        u = by[i] + t * (by[j] - by[i]);
        v = by[i + 1] + t * (by[j + 1] - by[i + 1]);
      }
      out[0] += share * u;
      out[1] += share * v;
    }
    return out;
  };
}

// A shirt is cut as wide as the chest from the armpits to the waist, and widens
// to the hips where they are wider. So a belly takes up room in the cloth and
// does not make it wider. Measured standing, as the pattern was.
const ease = { chest: .12, hips: .07, cuff: .036, least: .006, belly: .05 };
function measure(standing, ids, { upperarm_l: shoulder, pelvis, spine_01: loins }) {
  const points = [], low = pelvis.y - .2, rows = floor((shoulder.y - .07 - low) / pitch);
  for (const i of ids) points.push(standing[3 * i], standing[3 * i + 2], standing[3 * i + 1]);
  const table = outline(points, low, pitch, rows, .5 * pitch);
  let chest = 0, hips = 0;
  for (let r = 0; r < rows; r++) {
    const y = low + r * pitch, girth = 2 * PI * radius(table, r);
    if (y > shoulder.y - .17 && y < shoulder.y - .09) chest = max(chest, girth);
    if (y < loins.y) hips = max(hips, girth);
  }
  const body = chest + ease.chest;
  // The armhole runs from the shoulder seam to the side seam.
  return { body, chest, hips, hem: max(body, hips + ease.hips), long: shoulder.y - pelvis.y, hole: hypot(body / 4 - abs(shoulder.x) - .012, .15) };
}

// The trunk. Heights follow the spine. `drop` is the extra length of the front
// of a shirt cut for a belly, which also gets as wide as the belly is.
function trunk({ trunk: ids, was, now }, joints, cut, drop) {
  const spine = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'clavicle_l'].map(name => [joints.was[name].y, joints.now[name].y - joints.was[name].y]);
  const rise = y => {
    const k = spine.findIndex(([height]) => y < height);
    return k < 0 ? spine.at(-1)[1] : k ? mapLinear(y, spine[k - 1][0], spine[k][0], spine[k - 1][1], spine[k][1]) : spine[0][1];
  };
  const back = y => {
    let v = y;
    for (let k = 0; k < 6; k++) v = y - rise(v);
    return v;
  };
  const top = joints.was.upperarm_l.y, low = joints.was.pelvis.y - .14, rows = ceil((top + .04 - low) / pitch);
  const table = (points, height) => {
    const list = [];
    for (const i of ids) list.push(points[3 * i], points[3 * i + 2], height(points[3 * i + 1]));
    return even(outline(list, low, pitch, rows, .015), rows);
  };
  const before = table(was, y => y), after = table(now, back);
  // From a full chest the front falls on almost straight. It does not follow the
  // body in below.
  const chest = joints.was.spine_02.y + .04, sag = 1 - .5 * pitch;
  for (let k = 0; k < turns; k++) {
    const share = smoothstep(ways[2 * k + 1], .1, .6);
    for (let r = rows - 1, out = 0; share && r >= 0; r--) {
      const o = r * turns + k, y = low + r * pitch, more = after[o] - before[o];
      out = max(out * sag, y > chest ? more * (1 - smoothstep(y, top - .1, top - .02)) : 0);
      if (y < top - .1) after[o] += share * max(0, out - more);
    }
  }
  const width = ({ body, hem }, y) => body + (hem - body) * (1 - smoothstep(y, joints.was.pelvis.y - .05, joints.was.spine_02.y + .04));
  // Over a belly the cloth widens with it and falls almost straight from there.
  const belly = new Float64Array(rows);
  if (drop) for (let r = rows - 1; r >= 0; r--) {
    const y = low + r * pitch, far = 1 - smoothstep(y, joints.was.spine_03.y - .02, top - .05);
    belly[r] = max(far * (2 * PI * radius(after, r) + ease.belly - width(cut.now, y)), (belly[r + 1] ?? 0) - .5 * pitch, 0);
  }
  const wider = y => {
    const f = clamp((y - low) / pitch, 0, rows - 1.001), r = floor(f);
    return width(cut.now, y) + MathUtils.lerp(belly[r], belly[r + 1], f - r);
  };
  // Below the chest the cloth gets wider by as much as the pattern does.
  for (let r = 0; r < rows; r++) {
    const y = low + r * pitch, old = width(cut.was, y) / (2 * PI), wide = wider(y) / (2 * PI), body = radius(after, r), room = max(ease.least, old - radius(before, r));
    const more = (1 - smoothstep(y, top - .12, top - .05)) * (max(wide - old + radius(before, r), body + ease.least - room) - body);
    for (let k = r * turns; k < (r + 1) * turns; k++) after[k] += more;
  }
  // A shirt gets no longer for fuller hips or a fuller chest, so more of its
  // length goes round them and into folds over the hips, and the hem ends
  // higher. How much was measured on shirts simulated for such bodies.
  const hips = cut.now.hips - cut.was.hips, bust = cut.now.chest - cut.was.chest, waist = joints.was.spine_02.y + .06, hip = joints.was.pelvis.y - .02, middle = joints.was.pelvis.z;
  const lift = (y, z) => {
    const front = smoothstep(z - middle, -.08, .12);
    return (1 - smoothstep(y, hip, waist)) * (.17 * hips + front * (.2 * bust - .08 * hips - drop));
  };
  const aside = tube(before, after, low, pitch, rows);
  return {
    lift,
    girth: y => wider(y) / width(cut.was, y),
    move(x, y, z) {
      const [u, w] = aside(x, z, y);
      return [u, rise(y) + lift(y, z), w];
    },
  };
}

// An arm, along the bones from shoulder to wrist.
function limb({ arm, was, now }, joints, side) {
  const read = set => {
    const [shoulder, elbow, hand] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => set[name + side]), bones = [elbow.clone().sub(shoulder), hand.clone().sub(elbow)];
    return { shoulder, elbow, lengths: bones.map(v => v.length()), frame: bones.map(v => {
      const along = v.normalize(), across = new Vector3(0, 0, 1).addScaledVector(along, -along.z).normalize();
      return [across, along.clone().cross(across), along];
    }) };
  };
  const old = read(joints.was), own = read(joints.now), d = new Vector3();
  // Place beside the bones, and along them: 0 at the shoulder, 1 at the elbow,
  // 2 at the wrist. Also how far each of the two bones has a say.
  function into({ elbow, lengths, frame }, x, y, z) {
    d.set(x, y, z).sub(elbow);
    const [a, b] = frame.map(axes => axes.map(axis => d.dot(axis))), lower = smoothstep(a[2] + b[2], -.06, .06), upper = 1 - lower;
    return { at: [upper * a[0] + lower * b[0], upper * a[1] + lower * b[1], 1 + upper * a[2] / lengths[0] + lower * b[2] / lengths[1]], parts: [[upper, a], [lower, b]] };
  }
  const step = .06, rows = 40, low = -.2, table = (points, axes) => {
    const list = [];
    for (const i of arm[side]) list.push(...into(axes, points[3 * i], points[3 * i + 1], points[3 * i + 2]).at);
    return even(outline(list, low, step, rows, step), rows);
  };
  const before = table(was, old), after = table(now, own), aside = tube(before, after, low, step, rows), wrist = floor((1.9 - low) / step), whole = ({ lengths }) => lengths[0] + lengths[1];
  const cuff = (2 * PI * radius(after, wrist) + ease.cuff) / (2 * PI * radius(before, wrist) + ease.cuff);
  return {
    move(x, y, z) {
      const { at, parts } = into(old, x, y, z), [u, v] = aside(...at);
      d.copy(own.elbow);
      parts.forEach(([share, [a, b, c]], k) => {
        d.addScaledVector(own.frame[k][0], share * (a + u)).addScaledVector(own.frame[k][1], share * (b + v)).addScaledVector(own.frame[k][2], share * c * own.lengths[k] / old.lengths[k]);
      });
      return [d.x - x, d.y - y, d.z - z];
    },
    // The length a thread of the sleeve gets: along the arm as the arm, across
    // it as the armhole at the top and as the cuff at the end.
    thread(x, y, z, u, v, w, hole) {
      const { at: [, , at] } = into(old, x, y, z), along = d.set(u, v, w).dot(old.frame[at > 1 ? 1 : 0][2]), across = sqrt(max(0, d.lengthSq() - along * along));
      return hypot(along * whole(own) / whole(old), across * (hole + (1 - hole) * smoothstep(at, 0, 1.4) + (cuff - 1) * smoothstep(at, 1.6, 1.85)));
    },
  };
}

// The skin of the trunk with the arms at the sides, as the body stood when its
// clothes were cut. The arms of the bind pose stand off and widen the armpits.
const lowered = { axis: new Vector3(.25, .19, .95).normalize(), angle: .555 };
function standing(points, ids, { upperarm_l, upperarm_r }, { skeleton: { bones } }, { skinIndex, skinWeight }) {
  const out = new Float32Array(points.length), v = new Vector3(), axis = new Vector3(), part = bones.map(({ name }) => /^upperarm_half/.test(name) ? .5 : +/^(upper|lower)arm/.test(name));
  for (const i of ids) {
    let share = 0;
    for (let k = 0; k < 4; k++) share += skinWeight.getComponent(i, k) * part[skinIndex.getComponent(i, k)];
    v.fromArray(points, 3 * i);
    if (share) {
      const shoulder = v.x > 0 === upperarm_l.x > 0 ? upperarm_l : upperarm_r, sign = Math.sign(shoulder.x);
      axis.copy(lowered.axis).multiply({ x: 1, y: -sign, z: -sign });
      v.sub(shoulder).applyAxisAngle(axis, share * lowered.angle).add(shoulder);
    }
    v.toArray(out, 3 * i);
  }
  return out;
}

// One point for each cube of this size.
function thin(points, ids, size) {
  const taken = new Map(), at = v => round(v / size) + 512;
  for (const i of ids) {
    const key = at(points[3 * i]) + 1024 * (at(points[3 * i + 1]) + 1024 * at(points[3 * i + 2]));
    if (!taken.has(key)) taken.set(key, i);
  }
  return [...taken.values()];
}

// Points sorted into a box of cubes. The search visits those within a cube's
// size of a place: which one, how far off along each axis, and the square of
// the distance.
function sorted(points, ids, size) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const i of ids) for (let c = 0; c < 3; c++) {
    low[c] = min(low[c], points[3 * i + c]);
    high[c] = max(high[c], points[3 * i + c]);
  }
  const [a, b, c] = low, [nx, ny, nz] = high.map((v, k) => floor((v - low[k]) / size) + 1), start = new Int32Array(nx * ny * nz + 1), own = new Int32Array(ids.length), order = new Int32Array(ids.length), place = new Float64Array(3 * ids.length);
  ids.forEach((i, k) => {
    own[k] = floor((points[3 * i] - a) / size) + nx * (floor((points[3 * i + 1] - b) / size) + ny * floor((points[3 * i + 2] - c) / size));
    start[own[k]]++;
  });
  for (let s = 0, sum = 0; s < start.length; s++) start[s] = sum += start[s];
  for (let k = ids.length; k--;) {
    const o = --start[own[k]];
    order[o] = ids[k];
    for (let c = 0; c < 3; c++) place[3 * o + c] = points[3 * ids[k] + c];
  }
  return (x, y, z, visit) => {
    const X = floor((x - a) / size), Y = floor((y - b) / size), Z = floor((z - c) / size), from = max(0, X - 1), to = min(nx - 1, X + 1);
    if (from > to) return;
    for (let k = max(0, Z - 1); k <= min(nz - 1, Z + 1); k++) for (let j = max(0, Y - 1); j <= min(ny - 1, Y + 1); j++) {
      const row = nx * (j + ny * k);
      for (let o = start[row + from]; o < start[row + to + 1]; o++) {
        const dx = place[3 * o] - x, dy = place[3 * o + 1] - y, dz = place[3 * o + 2] - z, d = dx * dx + dy * dy + dz * dz;
        if (d < size * size) visit(order[o], dx, dy, dz, d);
      }
    }
  };
}

// The cloth as a net with a node about every 25 mm. `sides` tells the
// sleeves (1, 2) from the body of the garment (0), however close they hang.
const grid = .025;
function net({ position, normal, inset }, cloth, triangles, sides) {
  const cells = new Map(), node = new Int32Array(cloth), side = [], count = [], sum = [], facing = [], neck = [], at = v => round(v / grid) + 256;
  for (let i = 0; i < cloth; i++) {
    const q = 3 * i, key = 6 * (at(position[q]) + 512 * (at(position[q + 1]) + 512 * at(position[q + 2]))) + 2 * sides[i] + (normal[q + 2] > 0 ? 1 : 0);
    let k = cells.get(key);
    if (k === undefined) {
      cells.set(key, k = side.length);
      side.push(sides[i]); count.push(0); sum.push(0, 0, 0); facing.push(0, 0, 0); neck.push(Infinity);
    }
    node[i] = k;
    count[k]++;
    neck[k] = min(neck[k], inset[q]);
    for (let c = 0; c < 3; c++) { sum[3 * k + c] += position[q + c]; facing[3 * k + c] += normal[q + c]; }
  }
  const size = side.length, place = Float64Array.from(sum, (v, c) => v / count[floor(c / 3)]), seen = new Set(), links = [];
  for (let k = 0; k < triangles.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = node[triangles[k + j]], b = node[triangles[k + (j + 1) % 3]], key = min(a, b) * size + max(a, b);
    if (a === b || seen.has(key)) continue;
    seen.add(key);
    links.push(a, b);
  }
  // The way out, evened so that it does not follow single folds.
  let out = unit(Float64Array.from(facing));
  for (let pass = 0; pass < 4; pass++) {
    const next = out.slice();
    for (let e = 0; e < links.length; e += 2) for (let c = 0; c < 3; c++) {
      next[3 * links[e] + c] += out[3 * links[e + 1] + c];
      next[3 * links[e + 1] + c] += out[3 * links[e] + c];
    }
    out = unit(next);
  }
  // The collar is stiff: it only moves as a whole, with the neck.
  return { size, side, place, out, links: Int32Array.from(links), free: Float64Array.from(neck, v => smoothstep(v, .035, .07)) };
}
function unit(list) {
  for (let i = 0; i < list.length; i += 3) {
    const l = hypot(list[i], list[i + 1], list[i + 2]) || 1;
    for (let c = i; c < i + 3; c++) list[c] /= l;
  }
  return list;
}

// Draws the net from `goal` into place. `rest` is the length of every link.
const gap = { skin: .004, trousers: .022, belt: .029 }, look = .035, ball = 1 / (2 * .05), sweeps = 40;
function settle({ size, side, place, out, links, free }, goal, rest, skin, belt) {
  const q = goal.slice(), least = new Float64Array(size), own = new Float64Array(size), degree = new Float64Array(size), mean = new Float64Array(3 * size);
  const near = [skin.trunk, skin.arm.l, skin.arm.r].map(ids => [skin.was, skin.now].map(points => sorted(points, ids, look)));
  // How far the skin reaches out over a node, felt with a ball.
  function support(k, from, when) {
    const u = out[3 * k], v = out[3 * k + 1], w = out[3 * k + 2];
    let top = -look;
    near[side[k]][when](from[3 * k], from[3 * k + 1], from[3 * k + 2], (_, dx, dy, dz, d) => {
      const far = dx * u + dy * v + dz * w, height = far - ball * (d - far * far);
      if (height > top) top = height;
    });
    return top;
  }
  const height = k => q[3 * k] * out[3 * k] + q[3 * k + 1] * out[3 * k + 1] + q[3 * k + 2] * out[3 * k + 2];
  // From the waistband down there has to be room for trousers, and the most for
  // the loops of a belt.
  const room = y => y < belt ? mapLinear(smoothstep(y, belt - .07, belt - .035), 0, 1, gap.trousers, gap.belt) : mapLinear(smoothstep(y, belt + .02, belt + .07), 0, 1, gap.belt, gap.skin);
  // Cloth may lie as close as it did on the plain body, and else as the gap.
  // Over a belt it keeps the gap, give or take a little.
  for (let k = 0; k < size; k++) {
    const least = side[k] ? gap.skin : room(place[3 * k + 1]);
    own[k] = clamp(support(k, place, 0), -least, least > gap.trousers ? .004 - least : Infinity);
  }
  for (const k of links) degree[k]++;
  for (let sweep = 0; sweep < sweeps; sweep++) {
    if (sweep % 10 === 0) for (let k = 0; k < size; k++) least[k] = height(k) + support(k, q, 1) - own[k];
    for (let e = 0; e < rest.length; e++) {
      const a = links[2 * e], b = links[2 * e + 1], s = free[a], t = free[b], i = 3 * a, j = 3 * b;
      if (!(s + t)) continue;
      const x = q[j] - q[i], y = q[j + 1] - q[i + 1], z = q[j + 2] - q[i + 2], l = sqrt(x * x + y * y + z * z) || 1, far = l - rest[e];
      // Cloth gives way to a push sooner than to a pull.
      const by = (far > 0 ? .5 : .25) * far / l / (s + t);
      q[i] += s * by * x; q[i + 1] += s * by * y; q[i + 2] += s * by * z;
      q[j] -= t * by * x; q[j + 1] -= t * by * y; q[j + 2] -= t * by * z;
    }
    // Neighbours move alike, so the folds stay as they were.
    mean.fill(0);
    for (let e = 0; e < links.length; e += 2) {
      const i = 3 * links[e], j = 3 * links[e + 1];
      for (let c = 0; c < 3; c++) { mean[i + c] += q[j + c] - place[j + c]; mean[j + c] += q[i + c] - place[i + c]; }
    }
    for (let k = 0; k < size; k++) {
      if (degree[k]) for (let c = 3 * k; c < 3 * k + 3; c++) q[c] += .15 * (mean[c] / degree[k] - q[c] + place[c]);
      const short = least[k] - height(k);
      if (short > 0) for (let c = 0; c < 3; c++) q[3 * k + c] += short * out[3 * k + c];
    }
  }
  return q;
}

// Normals turn as the triangles around each point do.
function turned(before, after, index, normal) {
  const facing = points => {
    const sums = new Float64Array(points.length);
    for (let k = 0; k < index.length; k += 3) {
      const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2], ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2], vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      sums[a] += x; sums[a + 1] += y; sums[a + 2] += z;
      sums[b] += x; sums[b + 1] += y; sums[b + 2] += z;
      sums[c] += x; sums[c + 1] += y; sums[c + 2] += z;
    }
    return unit(sums);
  };
  const old = facing(before), own = facing(after);
  return unit(Float32Array.from(normal, (v, c) => v + own[c] - old[c]));
}

// The skin by joint, so that a sleeve asks its own arm and the body of
// the garment the trunk, down to the thighs. A point of the skin every 9 mm.
const limbs = [[/^head/, 4], [/^(upper|lower)arm.*_l(_|$)/, 1], [/^(upper|lower)arm.*_r(_|$)/, 2], [/^(hand|thumb|index|middle|ring|pinky|wrist|jaw|eye|tongue|calf|foot|ball|toe)/, 3]];
function regions({ skeleton: { bones } }, { skinIndex, skinWeight }, points, nape) {
  const of = bones.map(({ name }) => limbs.find(([test]) => test.test(name))?.[1] ?? 0), lists = [[], [], []];
  for (let i = 0; i < skinIndex.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
    const own = of[skinIndex.getComponent(i, best)];
    // At the back the collar reaches up to skin that turns with the head.
    if (own < 3) lists[own].push(i);
    else if (own === 4 && points[3 * i + 1] < nape.y + .09 && points[3 * i + 2] < nape.z) lists[0].push(i);
  }
  const [trunk, l, r] = lists.map(ids => thin(points, ids, .009));
  return { trunk, arm: { l, r } };
}

// The garment as it would hang on this figure: `rest` and `restNormal` anew.
// Goes on step by step, as the figure is dressed. `roomy` cuts it for a belly.
export function* refit(figure, garment, roomy) {
  const { rest: position, restNormal: normal, inset, index, seam, parts, cloth } = garment;
  const body = figure.lod[0].find(m => m.material.name === contract.asset.materials.skin), { geometry: { attributes, userData } } = body, joints = jointsOf(figure, body);
  const was = (userData.fullPosition ?? attributes.position).array, skin = { was, now: fittedPositions(body), ...regions(figure, attributes, was, joints.was.neck_01) };
  const cut = Object.fromEntries(['was', 'now'].map(when => [when, measure(standing(skin[when], skin.trunk, joints[when], figure, attributes), skin.trunk, joints[when])]));
  yield;
  const chest = trunk(skin, joints, cut, roomy ? hemDrop(figure) : 0), arms = [null, limb(skin, joints, 'l'), limb(skin, joints, 'r')], hole = cut.now.hole / cut.was.hole, long = cut.now.long / cut.was.long;

  const left = joints.was.upperarm_l.x > 0, count = position.length / 3, sides = Uint8Array.from(seam, (s, i) => s <= 0 ? 0 : position[3 * i] > 0 === left ? 1 : 2);
  const [{ start, count: length }] = parts, triangles = index.subarray(start, start + length);
  const weave = net({ position, normal, inset }, cloth, triangles, sides), { size, place, side, links, out } = weave, along = new Float64Array(size), many = new Float64Array(size);
  // The distance of a node from the armhole, as the mean of its points nearby.
  const nodes = [...along.keys()], around = sorted(place, nodes, 1.75 * grid);
  for (let i = 0; i < cloth; i += 3) around(position[3 * i], position[3 * i + 1], position[3 * i + 2], (k, x, y, z, d) => {
    if (d > grid * grid || side[k] !== sides[i]) return;
    along[k] += seam[i] * 1e-4;
    many[k]++;
  });

  const top = joints.was.upperarm_l.y, close = sorted(skin.was, skin.trunk, .05), wide = sorted(skin.was, thin(skin.was, skin.trunk, .03), .2), goal = new Float64Array(3 * size);
  for (let k = 0; k < size; k++) {
    const p = [place[3 * k], place[3 * k + 1], place[3 * k + 2]], onArm = many[k] ? smoothstep(along[k] / many[k], -.05, .05) : +(side[k] > 0), onSkin = smoothstep(p[1], top - .14, top - .04), by = chest.move(...p);
    if (onSkin && onArm < 1) {
      let total = 0;
      const sum = [0, 0, 0], reach = size => (i, x, y, z, d) => {
        const share = (1 - d / size ** 2) ** 2;
        total += share;
        for (let c = 0; c < 3; c++) sum[c] += share * (skin.now[3 * i + c] - skin.was[3 * i + c]);
      };
      close(...p, reach(.05));
      if (!total) wide(...p, reach(.2));
      if (total) for (let c = 0; c < 3; c++) by[c] += onSkin * (sum[c] / total - by[c]);
    }
    if (onArm) {
      const with_ = arms[side[k] || (p[0] > 0 === left ? 1 : 2)].move(...p);
      for (let c = 0; c < 3; c++) by[c] += onArm * (with_[c] - by[c]);
    }
    for (let c = 0; c < 3; c++) goal[3 * k + c] = p[c] + by[c];
  }

  // The length of every link of the net, cut for this body.
  const rest = Float64Array.from({ length: links.length / 2 }, (_, e) => {
    const a = 3 * links[2 * e], b = 3 * links[2 * e + 1], [x, y, z] = [0, 1, 2].map(c => (place[a + c] + place[b + c]) / 2), [u, v, w] = [0, 1, 2].map(c => place[b + c] - place[a + c]), sleeve = arms[max(side[a / 3], side[b / 3])];
    return sleeve ? sleeve.thread(x, y, z, u, v, w, hole) : hypot(chest.girth(y) * hypot(u, w), long * v + chest.lift(y + v / 2, z) - chest.lift(y - v / 2, z));
  });
  yield;
  const end = settle(weave, goal, rest, skin, joints.was.spine_01.y), moved = new Float32Array(position.length);
  yield;
  // Every point goes with the nodes around it that face its way, so what is
  // sewn on stays on its cloth.
  for (let i = 0; i < count; i++) {
    const q = 3 * i, x = position[q], y = position[q + 1], z = position[q + 2];
    let total = 0, u = 0, v = 0, w = 0;
    around(x, y, z, (k, dx, dy, dz, d) => {
      if (side[k] && sides[i] && side[k] !== sides[i]) return;
      const o = 3 * k, near = 1 - d / (1.75 * 1.75 * grid * grid), share = near * near * (.05 + max(0, out[o] * normal[q] + out[o + 1] * normal[q + 1] + out[o + 2] * normal[q + 2]));
      total += share;
      u += share * (end[o] - place[o]); v += share * (end[o + 1] - place[o + 1]); w += share * (end[o + 2] - place[o + 2]);
    });
    if (!total) total = 1;
    moved[q] = x + u / total; moved[q + 1] = y + v / total; moved[q + 2] = z + w / total;
  }
  // The net is too coarse for the roundest places of a belly.
  // Nor does it know the loops and the waistband of the trousers.
  const under = figure.lod[0].filter(mesh => mesh.material.name === 'Garment_bottom'), p = new Vector3();
  for (const layer of [bump(figure, { ease: .007, fall: .35 }), bump(figure, { ease: .005, fall: .35, over: under })]) {
    if (layer) for (let i = 0; i < count; i++) if (!sides[i]) layer.clear(p.fromArray(moved, 3 * i), garment.lift[i]).toArray(moved, 3 * i);
  }
  return { ...garment, rest: moved, restNormal: turned(position, moved, index, normal) };
}
