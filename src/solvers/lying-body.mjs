// A light double of a figure for solvers that try hundreds of poses: its
// joints, posed by the same bridge as the figure, and a few thousand points of
// its skin and clothes by part of the body. Metres, world axes.
import { Bone, Matrix4, Object3D, Skeleton, Vector3 } from 'three';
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

// Every point of the worn surface of the posed figure: visit(part, x, y, z).
export function eachWornPoint(human, visit) {
  human.root.updateMatrixWorld(true);
  const p = new Vector3();
  for (const mesh of human.lod[0]) {
    if (!touching(mesh)) continue;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes, parts = mesh.skeleton.bones.map(b => partOf(b.name));
    for (let i = 0; i < position.count; i++) {
      const part = parts[leading(skinIndex, skinWeight, i)];
      if (part) { mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld); visit(part, p.x, p.y, p.z); }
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
  const all = [], worn = new Set(), directions = [], lines = {}, out = new Vector3();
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
      if (!skin) for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) worn.add(key({ x: p.x + .012 * x, y: p.y + .012 * y, z: p.z + .012 * z }, .012));
      else if (worn.has(key(p, .012))) continue;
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

// The double: `pose(entry)` places it, `clouds[part]` then holds points as
// x, y, z and their outward normals, `at(name)` a joint, `box` its bounds.
export function lyingDouble(human) {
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
  const clouds = {}, matrices = list.map(() => new Matrix4()), hands = Object.fromEntries(['l', 'r'].map(s => [s, handModel(joints, s).palm]));
  for (const [part, points] of samples(human)) {
    const n = points.length;
    clouds[part] = { count: n, points: new Float64Array(3 * n), normals: new Float64Array(3 * n), box: new Float64Array(6), rest: points,
      bones: Int32Array.from(points.flatMap(s => s.bones)), weights: Float64Array.from(points.flatMap(s => s.weights)), from: Float64Array.from(points.flatMap(s => [s.p.x, s.p.y, s.p.z, s.n.x, s.n.y, s.n.z])) };
  }
  function pose(entry) {
    bridge(entry);
    top.updateMatrixWorld(true);
    list.forEach((bone, i) => matrices[i].multiplyMatrices(bone.matrixWorld, inverses[i]));
    for (const c of Object.values(clouds)) {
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
  return { pose, clouds, at, bones, root: top, skeleton: joints,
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
export function gapBetween(a, only, b, enough = .1) {
  let apart = 0;
  for (let k = 0; k < 3; k++) apart = Math.max(apart, a.box[k] - b.box[k + 3], b.box[k] - a.box[k + 3]);
  if (apart > enough) return apart;
  let least = Infinity;
  const { points: p } = a, { points: q, normals: n } = b, count = only ? only.length : a.count;
  for (let j = 0; j < count; j++) {
    const i = 3 * (only ? only[j] : j), x = p[i], y = p[i + 1], z = p[i + 2];
    let near = Infinity, at = 0;
    for (let k = 0; k < q.length; k += 3) { const dx = x - q[k], dy = y - q[k + 1], dz = z - q[k + 2], d = dx * dx + dy * dy + dz * dz; if (d < near) { near = d; at = k; } }
    const s = (x - q[at]) * n[at] + (y - q[at + 1]) * n[at + 1] + (z - q[at + 2]) * n[at + 2], aside = Math.max(0, Math.sqrt(Math.max(0, near - s * s)) - .02);
    const gap = s >= 0 ? Math.hypot(s, aside) : s + 2 * aside;
    if (gap < least) least = gap;
  }
  return least;
}
