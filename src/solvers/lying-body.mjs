// A light double of a figure for solvers that try hundreds of poses: its
// joints, posed by the same bridge as the figure, and a few thousand points of
// its skin and clothes by part of the body. Metres, world axes.
import { Bone, Matrix4, Object3D, Skeleton, Vector3, Vector4 } from 'three';
import { handModel } from '../shared/hand-model.mjs';
import { unposed } from '../shared/own-geometry.mjs';

const OWNERS = [
  [/^(pelvis|spine_01|thigh_half_[lr])$/, 'pelvis'], [/^spine_0[23]$/, 'chest'], [/^(clavicle|scapula|upperarm_half)_([lr])$/, 'shoulder'], [/^neck/, 'neck'],
  [/^(head|jaw|eye|tongue)/, 'head'], [/^upperarm/, 'upperarm'], [/^lowerarm/, 'forearm'], [/^(hand|ring_metacarpal|pinky_metacarpal)_/, 'hand'],
  [/^(thumb|index|middle|ring|pinky)_/, 'fingers'], [/^thigh/, 'thigh'], [/^calf/, 'calf'], [/^(foot|ball)/, 'foot'],
];
const CENTRAL = ['pelvis', 'chest', 'neck', 'head'];
export function partOf(name) {
  const owner = OWNERS.find(([pattern]) => pattern.test(name))?.[1];
  return owner && (CENTRAL.includes(owner) ? owner : owner + (/_l(_|$)/.test(name) ? '_l' : '_r'));
}
// Measure the finest worn surface even when the figure displays a coarser one.
const touching = mesh => mesh.isSkinnedMesh && mesh.bindMode === 'attached' && /^(Human_skin$|Garment_)/.test(mesh.material.name ?? '');
const leading = (skinIndex, skinWeight, i) => {
  let most = 0;
  for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
  return skinIndex.getComponent(i, most);
};
const key = (p, cell) => Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell) + ',' + Math.floor(p.z / cell);

// Every point of the worn surface of the posed figure: visit(part, x, y, z). The same
// numbers as `getVertexPosition` to the last digit, with each joint worked out once.
const owners = new WeakMap();
function ownersOf({ geometry: { attributes: { skinIndex, skinWeight } }, skeleton }) {
  let own = owners.get(skinIndex);
  if (!own) {
    const parts = skeleton.bones.map(b => partOf(b.name)), { count } = skinIndex;
    own = { part: new Array(count), joints: new Uint16Array(4 * count), weights: new Float64Array(4 * count) };
    for (let i = 0; i < count; i++) {
      own.part[i] = parts[leading(skinIndex, skinWeight, i)];
      for (let k = 0; k < 4; k++) { own.joints[4 * i + k] = skinIndex.getComponent(i, k); own.weights[4 * i + k] = skinWeight.getComponent(i, k); }
    }
    owners.set(skinIndex, own);
  }
  return own;
}
export function eachWornPoint(human, visit) {
  human.root.updateMatrixWorld(true);
  const p = new Vector3(), q = new Vector4();
  for (const mesh of human.lod[0]) {
    if (!touching(mesh)) continue;
    const { part, joints, weights } = ownersOf(mesh), { bones, boneInverses } = mesh.skeleton;
    const turns = bones.map((bone, b) => new Matrix4().multiplyMatrices(bone.matrixWorld, boneInverses[b]).elements);
    for (let i = 0; i < part.length; i++) {
      if (!part[i]) continue;
      unposed(mesh, i, p);
      const { x, y, z, w } = q.set(p.x, p.y, p.z, 1).applyMatrix4(mesh.bindMatrix);
      let a = 0, b = 0, c = 0;
      for (let k = 4 * i; k < 4 * i + 4; k++) {
        const s = weights[k];
        if (s === 0) continue;
        const e = turns[joints[k]];
        a += (e[0] * x + e[4] * y + e[8] * z + e[12] * w) * s;
        b += (e[1] * x + e[5] * y + e[9] * z + e[13] * w) * s;
        c += (e[2] * x + e[6] * y + e[10] * z + e[14] * w) * s;
      }
      p.set(a, b, c).applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld);
      visit(part[i], p.x, p.y, p.z);
    }
  }
}

// The line through a clothed part, to tell the outside of a cloth from its lining.
const LINES = { upperarm: ['upperarm', 'lowerarm'], forearm: ['lowerarm', 'hand'], thigh: ['thigh', 'calf'], calf: ['calf', 'foot'] };
function lineOf(skeleton, part) {
  const at = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(b => b.name === name)].clone().invert());
  const ends = LINES[part.replace(/_[lr]$/, '')], [from, to] = ends ? ends.map(name => at(name + part.slice(-2))) : [at('pelvis'), at('neck_01')];
  return { from, along: to.sub(from).normalize() };
}

// Points in the bind pose: one per cell, and the outermost in many directions,
// because it is one of those that touches first.
function samples(human) {
  const all = [], covered = new Set(), directions = [], lines = {}, out = new Vector3();
  for (let i = 0; i < 48; i++) { const y = 1 - (2 * i + 1) / 48, r = Math.sqrt(1 - y * y), a = 2.399963 * i; directions.push(new Vector3(r * Math.cos(a), y, r * Math.sin(a))); }
  for (const mesh of human.lod[0].filter(touching).sort((a, b) => (a.material.name === 'Human_skin') - (b.material.name === 'Human_skin'))) {
    const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, parts = mesh.skeleton.bones.map(b => partOf(b.name)), skin = mesh.material.name === 'Human_skin';
    for (let i = 0; i < position.count; i++) {
      const bone = leading(skinIndex, skinWeight, i), part = parts[bone];
      if (!part) continue;
      const p = unposed(mesh, i, new Vector3()).applyMatrix4(mesh.bindMatrix), n = new Vector3().fromBufferAttribute(normal, i).transformDirection(mesh.bindMatrix);
      if (!skin && part !== 'shoulder_l' && part !== 'shoulder_r') {
        const { from, along } = lines[part] ??= lineOf(human.skeleton, part);
        out.subVectors(p, from);
        if (out.addScaledVector(along, -out.dot(along)).dot(n) < .2 * out.length()) continue;
      }
      // Skin under clothes never touches anything itself.
      if (!skin) for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) covered.add(key({ x: p.x + .012 * x, y: p.y + .012 * y, z: p.z + .012 * z }, .012));
      else if (covered.has(key(p, .012))) continue;
      all.push({ part, p, n, bones: [0, 1, 2, 3].map(k => skinIndex.getComponent(i, k)), weights: [0, 1, 2, 3].map(k => skinWeight.getComponent(i, k)) });
    }
  }
  const byPart = Map.groupBy(all, s => s.part), chosen = new Map();
  for (const [part, list] of byPart) {
    const cell = /^(hand|fingers)/.test(part) ? .012 : /^(foot|forearm)/.test(part) ? .02 : .028, cells = new Set(), kept = new Set();
    for (const s of list) { const k = key(s.p, cell); if (!cells.has(k)) { cells.add(k); kept.add(s); } }
    for (const d of directions) kept.add(list.reduce((a, b) => b.p.dot(d) > a.p.dot(d) ? b : a));
    chosen.set(part, [...kept]);
  }
  return chosen;
}

// Points that lie together, a few at a time, so that a search for the nearest one
// passes over most of them. Returns the order of the points and where each few start.
// `from` holds `stride` numbers a point, its place first.
export function flocks(from, count, few = 8, stride = 6) {
  const order = Int32Array.from({ length: count }, (_, i) => i), starts = [];
  const split = (low, high) => {
    if (high - low <= few) { starts.push(low); return; }
    let axis = 0, widest = -1;
    for (let k = 0; k < 3; k++) {
      let a = Infinity, b = -Infinity;
      for (let i = low; i < high; i++) { const v = from[stride * order[i] + k]; a = Math.min(a, v); b = Math.max(b, v); }
      if (b - a > widest) { widest = b - a; axis = k; }
    }
    order.subarray(low, high).sort((i, j) => from[stride * i + axis] - from[stride * j + axis] || i - j);
    const middle = (low + high) >> 1;
    split(low, middle);
    split(middle, high);
  };
  split(0, count);
  return { order, starts: Int32Array.from([...starts, count]) };
}

// Where the points of a part are for one stand of its joints. A part keeps two:
// the one that `hold` marked, and the last other one.
let stamps = 0;
const stand = (count, joints) => ({ stamp: 0, joints: new Float64Array(16 * joints).fill(NaN), points: new Float64Array(3 * count), normals: new Float64Array(3 * count), box: new Float64Array(6), bounds: {} });

// A copy of the joints alone, posed by the bridge of the figure.
function jointsOf(human) {
  const { skeleton, root } = human, copies = new Map(), top = new Object3D();
  copies.set(root, top);
  const copy = node => {
    if (copies.has(node)) return copies.get(node);
    const own = node.isBone ? new Bone() : new Object3D();
    own.name = node.name;
    own.position.copy(node.position); own.quaternion.copy(node.quaternion); own.scale.copy(node.scale);
    copies.set(node, own);
    copy(node.parent).add(own);
    return own;
  };
  const list = skeleton.bones.map(copy), bones = Object.fromEntries(list.map(b => [b.name, b])), inverses = skeleton.boneInverses.map(m => m.clone());
  const joints = new Skeleton(list, inverses);
  // The bind pose, in which the bridge takes its bearings.
  top.updateMatrixWorld(true);
  const bind = inverses.map(m => m.clone().invert());
  list.forEach((bone, i) => {
    const up = list.indexOf(bone.parent), parent = up < 0 ? bone.parent.matrixWorld : bind[up];
    parent.clone().invert().multiply(bind[i]).decompose(bone.position, bone.quaternion, bone.scale);
  });
  top.updateMatrixWorld(true);
  const bridge = human.createPoser({ root: top, bones, skeleton: joints });
  return { top, list, bones, inverses, joints, bind, bridge };
}
// Poses the figure itself by its joints alone. Its clothes, face and state stay behind.
export function quickPoser(human) {
  const { top, list, bridge } = jointsOf(human), pairs = [[human.root, top], ...human.skeleton.bones.map((bone, i) => [bone, list[i]])];
  return entry => {
    bridge(entry);
    for (const [bone, { position, quaternion, scale }] of pairs) {
      bone.position.copy(position); bone.quaternion.copy(quaternion); bone.scale.copy(scale);
    }
    human.root.updateMatrixWorld(true);
  };
}

// The double: `pose(entry)` places it, `clouds[part]` then holds points as
// x, y, z and their outward normals, `at(name)` a joint, `box` its bounds.
// `hold()` marks the pose as one to come back to: what does not move away from
// it, or returns to it, is not worked out again.
export function lyingDouble(human) {
  const { top, list, bones, inverses, joints, bind, bridge } = jointsOf(human);
  const clouds = {}, matrices = list.map(() => new Matrix4()), hands = Object.fromEntries(['l', 'r'].map(s => [s, handModel(joints, s).palm]));
  for (const [part, points] of samples(human)) {
    const n = points.length;
    const bones = Int32Array.from(points.flatMap(s => s.bones)), weights = Float64Array.from(points.flatMap(s => s.weights));
    const from = Float64Array.from(points.flatMap(s => [s.p.x, s.p.y, s.p.z, s.n.x, s.n.y, s.n.z])), joints = [...new Set(bones.filter((_, i) => weights[i]))];
    const held = stand(n, joints.length), other = stand(n, joints.length);
    clouds[part] = { count: n, rest: points, bones, weights, from, joints, held, other, gaps: new Map(), groups: new WeakMap(), ...flocks(from, n) };
    show(clouds[part], held);
  }
  function show(cloud, state) {
    cloud.state = state;
    cloud.points = state.points;
    cloud.normals = state.normals;
    cloud.box = state.box;
  }
  const stands = ({ joints }, state) => joints.every((b, j) => {
    const e = matrices[b].elements;
    for (let k = 0; k < 16; k++) if (state.joints[16 * j + k] !== e[k]) return false;
    return true;
  });
  function hold() {
    for (const c of Object.values(clouds)) if (c.state !== c.held) [c.held, c.other] = [c.other, c.held];
  }
  function pose(entry) {
    bridge(entry);
    top.updateMatrixWorld(true);
    list.forEach((bone, i) => matrices[i].multiplyMatrices(bone.matrixWorld, inverses[i]));
    for (const c of Object.values(clouds)) {
      const known = [c.held, c.other].find(state => stands(c, state));
      show(c, known ?? c.other);
      if (known) continue;
      c.state.stamp = ++stamps;
      c.state.bounds = {};
      c.joints.forEach((b, j) => c.state.joints.set(matrices[b].elements, 16 * j));
      const { points, normals, bones: b, weights: w, from: f, box } = c;
      box.fill(Infinity, 0, 3); box.fill(-Infinity, 3, 6);
      for (let i = 0; i < c.count; i++) {
        const x = f[6 * i], y = f[6 * i + 1], z = f[6 * i + 2], nx = f[6 * i + 3], ny = f[6 * i + 4], nz = f[6 * i + 5];
        let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
        for (let k = 4 * i; k < 4 * i + 4; k++) {
          const s = w[k];
          if (!s) continue;
          const e = matrices[b[k]].elements;
          px += s * (e[0] * x + e[4] * y + e[8] * z + e[12]); py += s * (e[1] * x + e[5] * y + e[9] * z + e[13]); pz += s * (e[2] * x + e[6] * y + e[10] * z + e[14]);
          qx += s * (e[0] * nx + e[4] * ny + e[8] * nz); qy += s * (e[1] * nx + e[5] * ny + e[9] * nz); qz += s * (e[2] * nx + e[6] * ny + e[10] * nz);
        }
        const l = Math.hypot(qx, qy, qz) || 1;
        points[3 * i] = px; points[3 * i + 1] = py; points[3 * i + 2] = pz;
        normals[3 * i] = qx / l; normals[3 * i + 1] = qy / l; normals[3 * i + 2] = qz / l;
        if (px < box[0]) box[0] = px; if (py < box[1]) box[1] = py; if (pz < box[2]) box[2] = pz;
        if (px > box[3]) box[3] = px; if (py > box[4]) box[4] = py; if (pz > box[5]) box[5] = pz;
      }
    }
  }
  const at = name => new Vector3().setFromMatrixPosition(bones[name].matrixWorld);
  const atBind = name => new Vector3().setFromMatrixPosition(bind[list.indexOf(bones[name])]);
  function band(part, from, to, start, end, cross, half, centre = 0) {
    const origin = atBind(from), line = atBind(to).sub(origin), distance = line.lengthSq(), delta = new Vector3();
    return clouds[part].rest.flatMap(({ p }, i) => {
      const share = delta.subVectors(p, origin).dot(line) / distance;
      return share > start && share < end && (!cross || Math.abs(delta.dot(cross) - centre) < half) ? [i] : [];
    });
  }
  const armBands = s => {
    const hand = 'hand_' + s, middle = 'middle_01_' + s, arm = 'forearm_' + s, elbow = 'lowerarm_' + s;
    const index = atBind('index_01_' + s), pinky = atBind('pinky_01_' + s);
    const half = .24 * index.distanceTo(pinky);
    const across = hands[s].radial.clone().transformDirection(bind[list.indexOf(bones[hand])]);
    const littleFingerSide = pinky.sub(atBind(hand)).dot(across);
    return {
      heel: band(hand, hand, middle, .12, .43, across, half),
      palm: band(hand, hand, middle, .43, .76, across, half),
      ulnarHeel: band(hand, hand, middle, .12, .43, across, half, littleFingerSide),
      ulnarPalm: band(hand, hand, middle, .43, .80, across, half, littleFingerSide),
      elbow: band(arm, elbow, hand, .05, .29),
      forearm: band(arm, elbow, hand, .32, .68),
      cuff: band(arm, elbow, hand, .68, .87),
    };
  };
  const fingertips = s => {
    const groups = {}, from = atBind('hand_' + s);
    clouds['fingers_' + s].rest.forEach((sample, i) => {
      const joint = sample.bones[sample.weights.indexOf(Math.max(...sample.weights))];
      const digit = /^(index|middle|ring|pinky)_03_/.exec(list[joint].name)?.[1];
      if (digit) (groups[digit] ??= []).push({ i, distance: sample.p.distanceTo(from) });
    });
    return Object.values(groups).map(group => {
      const far = Math.max(...group.map(({ distance }) => distance));
      return group.filter(({ distance }) => distance >= far - .009).map(({ i }) => i);
    });
  };
  return { pose, hold, clouds, at, bones, root: top, skeleton: joints,
    armBands, fingertips,
    // Which way the palm faces and the fingers point.
    palm: s => Object.fromEntries(['normal', 'along', 'radial'].map(axis => [
      axis, hands[s][axis].clone().transformDirection(bones['hand_' + s].matrixWorld),
    ])),
    // Points of a part at least `beyond` metres from a joint in the bind pose.
    far(part, joint, beyond) {
      const from = atBind(joint);
      return Int32Array.from(clouds[part].rest.flatMap((s, i) => s.p.distanceTo(from) > beyond ? [i] : []));
    } };
}

// The gap between two parts, below 0 where one is inside the other. Beside the
// nearest point the distance is measured to the plane of the skin there.
export function gapBetween(a, only, b, limit = Infinity) {
  let apart = 0;
  for (let k = 0; k < 3; k++) apart = Math.max(apart, a.box[k] - b.box[k + 3], b.box[k] - a.box[k + 3]);
  if (apart > .1) return apart;
  // Most pairs of parts stand as they did a moment ago.
  if (!a.gaps.has(b)) a.gaps.set(b, []);
  const known = a.gaps.get(b), from = a.state.stamp, to = b.state.stamp;
  let memo = known.find(m => m.only === only);
  if (!memo) {
    if (known.length > 7) known.shift();
    known.push(memo = { only, held: [0, 0, 0], other: [0, 0, 0] });
  }
  const before = [memo.held, memo.other].find(([i, j, gap, up]) => i === from && j === to && (gap < up || limit <= up));
  const least = before ? before[2] : measureGap(a, only, b, limit), entry = before ?? [from, to, least, limit];
  if (a.state === a.held && b.state === b.held) memo.held = entry;
  else if (!before) memo.other = entry;
  return least;
}

// Bounds of each few points of a part, or of their normals, as it stands.
function boundsOf({ state, order, starts }, of = 'points') {
  if (state.bounds[of]) return state.bounds[of];
  const p = state[of], bounds = state.bounds[of] = new Float64Array(6 * (starts.length - 1));
  for (let f = 0; f + 1 < starts.length; f++) for (let k = 0; k < 3; k++) {
    let low = Infinity, high = -Infinity;
    for (let i = starts[f]; i < starts[f + 1]; i++) { const v = p[3 * order[i] + k]; if (v < low) low = v; if (v > high) high = v; }
    bounds[6 * f + k] = low; bounds[6 * f + 3 + k] = high;
  }
  return bounds;
}

// The points asked about, a few that lie together at a time.
function groupsOf({ order, starts, groups }, only) {
  if (!groups.has(only)) {
    const wanted = only !== ALL && new Set(only);
    groups.set(only, Array.from({ length: starts.length - 1 }, (_, f) => order.slice(starts[f], starts[f + 1]).filter(i => !wanted || wanted.has(i))));
  }
  return groups.get(only);
}

const ALL = [];
function measureGap(a, only, b, limit) {
  let least = limit, at = 0;
  const { points: p } = a, { points: q, normals: n, order, starts } = b, from = boundsOf(a), bounds = boundsOf(b), last = starts.length - 1;
  const groups = groupsOf(a, only ?? ALL), away = new Float64Array(last * groups.length), close = new Int32Array(last), queue = [];
  for (let g = 0; g < groups.length; g++) {
    if (!groups[g].length) continue;
    // Something of `b` is within `reach` of all of these points. What is
    // further than that from all of them is nearest to none.
    let reach = Infinity, apart = Infinity;
    const c = 6 * g, x0 = from[c], y0 = from[c + 1], z0 = from[c + 2], x1 = from[c + 3], y1 = from[c + 4], z1 = from[c + 5];
    for (let f = 0, d = 0; f < last; f++, d += 6) {
      const xu = x0 - bounds[d + 3], xv = bounds[d] - x1, yu = y0 - bounds[d + 4], yv = bounds[d + 1] - y1, zu = z0 - bounds[d + 5], zv = bounds[d + 2] - z1;
      const x = xu > xv ? xu : xv, y = yu > yv ? yu : yv, z = zu > zv ? zu : zv;
      const low = (x > 0 ? x * x : 0) + (y > 0 ? y * y : 0) + (z > 0 ? z * z : 0);
      const xs = xu + xv - x, ys = yu + yv - y, zs = zu + zv - z, high = xs * xs + ys * ys + zs * zs;
      away[g * last + f] = low;
      if (low < apart) apart = low;
      if (high < reach) reach = high;
    }
    queue.push({ g, reach: reach * (1 + 1e-9), apart: Math.sqrt(apart) });
  }
  queue.sort((u, v) => u.apart - v.apart);
  const turned = boundsOf(b, 'normals');
  for (const { g, reach, apart } of queue) {
    const group = groups[g];
    let count = 0;
    // The nearest first, so that a point can stop at the first out of its reach.
    for (let f = 0; f < last; f++) {
      const far = away[g * last + f];
      if (far > reach) continue;
      let h = count++;
      for (; h > 0 && away[g * last + close[h - 1]] > far; h--) close[h] = close[h - 1];
      close[h] = f;
    }
    // Out of reach of the least gap so far, unless it lies well behind what is nearest.
    if (apart > least + .021 && 1.23 * apart > least + .041) {
      let behind = false;
      for (let h = 0; h < count && !behind; h++) {
        let s = 0;
        for (let k = 0; k < 3; k++) {
          const c = 6 * close[h] + k, u = from[6 * g + k] - bounds[c + 3], v = from[6 * g + 3 + k] - bounds[c], m = turned[c], w = turned[c + 3];
          s += Math.min(u * m, u * w, v * m, v * w);
        }
        behind = s < -.5 * Math.sqrt(away[g * last + close[h]]);
      }
      if (!behind) continue;
    }
    for (let j = 0; j < group.length; j++) {
      const i = 3 * group[j], x = p[i], y = p[i + 1], z = p[i + 2];
      // Start from what was nearest to the point before.
      const ex = x - q[at], ey = y - q[at + 1], ez = z - q[at + 2];
      let near = ex * ex + ey * ey + ez * ez;
      for (let h = 0; h < count; h++) {
        const f = close[h], c = 6 * f;
        if (away[g * last + f] * (1 - 1e-9) > near) break;
        const cx = x < bounds[c] ? x - bounds[c] : x > bounds[c + 3] ? x - bounds[c + 3] : 0;
        const cy = y < bounds[c + 1] ? y - bounds[c + 1] : y > bounds[c + 4] ? y - bounds[c + 4] : 0, cz = z < bounds[c + 2] ? z - bounds[c + 2] : z > bounds[c + 5] ? z - bounds[c + 5] : 0;
        if (cx * cx + cy * cy + cz * cz > near) continue;
        for (let m = starts[f]; m < starts[f + 1]; m++) {
          const k = 3 * order[m], dx = x - q[k], dy = y - q[k + 1], dz = z - q[k + 2], d = dx * dx + dy * dy + dz * dz;
          // Of points equally near, the first in the part.
          if (d < near || d === near && k < at) { near = d; at = k; }
        }
      }
      const s = (x - q[at]) * n[at] + (y - q[at + 1]) * n[at + 1] + (z - q[at + 2]) * n[at + 2], aside = Math.max(0, Math.sqrt(Math.max(0, near - s * s)) - .02);
      const gap = s >= 0 ? Math.hypot(s, aside) : s + 2 * aside;
      if (gap < least) least = gap;
    }
  }
  return least;
}
