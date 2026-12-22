// A figure as a rig: its joints, its parts in the bind pose with joint weights,
// and its expressions as morph targets. Materials and textures come from
// describeFigure. The stature is part of the rig, so no joint is scaled.
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { describeFigure } from '../export.mjs';
import { floats } from '../shared/read.mjs';

export const rigFormat = Object.freeze({ name: 'parametric-human/rig', version: 1 });

const { helpers } = contract.skeleton;
const one = new Vector3(1, 1, 1);

// Position and rotation of a matrix, leaving out its scale.
function rigid(matrix, scale = 1) {
  const p = new Vector3(), q = new Quaternion();
  matrix.decompose(p, q, new Vector3());
  return new Matrix4().compose(p.multiplyScalar(scale), q.normalize(), one);
}

function split(matrix) {
  const t = new Vector3(), r = new Quaternion();
  matrix.decompose(t, r, new Vector3());
  return { translation: t.toArray(), rotation: r.normalize().toArray() };
}

// Where every joint is, relative to its parent.
export function readPose(human, joints) {
  human.root.updateMatrixWorld(true);
  const world = joints.map(({ name }) => rigid(human.bones[name].matrixWorld));
  return joints.map(({ parent }, i) => split(parent < 0 ? world[i] : world[parent].clone().invert().multiply(world[i])));
}

// Joint matrices in the space of the figure from a pose, for checks and for
// formats that store them that way.
export function worldPose(joints, pose) {
  const world = [];
  for (const [i, { parent }] of joints.entries()) {
    const own = new Matrix4().compose(new Vector3().fromArray(pose[i].translation), new Quaternion().fromArray(pose[i].rotation), one);
    world.push(parent < 0 ? own : own.premultiply(world[parent]));
  }
  return world;
}

// The arms, fingers and legs of a rig straight out and down, palms to the floor
// and the feet where they were. Joints outside the limbs keep the bind pose.
export function tPose({ joints }) {
  const index = new Map(joints.map(({ name }, i) => [name, i])), bind = joints.map(joint => new Matrix4().fromArray(joint.bind)), point = i => new Vector3().setFromMatrixPosition(bind[i]);
  const world = [], v = new Vector3(), turn = new Quaternion(), aims = new Map();
  for (const [side, sign] of [['l', 1], ['r', -1]]) {
    const out = new Vector3(sign, 0, 0), down = new Vector3(0, -1, 0);
    for (const [from, to, way] of [['upperarm', 'lowerarm', out], ['lowerarm', 'hand', out], ['hand', 'middle_01', out], ['thigh', 'calf', down], ['calf', 'foot', down],
      ...['index', 'middle', 'ring', 'pinky'].flatMap(finger => [[finger + '_01', finger + '_02', out], [finger + '_02', finger + '_03', out]])]) {
      const [a, b] = [from, to].map(name => index.get(name + '_' + side));
      if (a !== undefined && b !== undefined) aims.set(a, { way, along: point(b).sub(point(a)).normalize() });
    }
  }
  const spin = joints.map(() => new Quaternion());
  joints.forEach(({ parent }, i) => {
    // How far this joint has turned from its bind pose, on top of its parent.
    spin[i].copy(parent < 0 ? turn.identity() : spin[parent]);
    const aim = aims.get(i);
    if (aim) spin[i].premultiply(turn.setFromUnitVectors(v.copy(aim.along).applyQuaternion(spin[i]), aim.way));
  });
  for (const [i, { follows }] of joints.entries()) if (follows && index.has(follows.joint)) {
    const parent = spin[joints[i].parent], limb = spin[index.get(follows.joint)];
    spin[i].copy(parent).slerp(limb, follows.share);
  }
  for (const [i, { parent }] of joints.entries()) {
    const at = parent < 0 ? point(i) : point(i).sub(point(parent)).applyQuaternion(spin[parent]).add(new Vector3().setFromMatrixPosition(world[parent]));
    world.push(new Matrix4().compose(at, spin[i].clone().multiply(new Quaternion().setFromRotationMatrix(bind[i])), one));
  }
  const feet = ['foot_l', 'foot_r'].map(name => index.get(name)).filter(i => i !== undefined), lift = feet.reduce((sum, i) => sum + point(i).y - world[i].elements[13], 0) / (feet.length || 1);
  for (const m of world) m.elements[13] += lift;
  const pose = joints.map(({ parent }, i) => split(parent < 0 ? world[i] : world[parent].clone().invert().multiply(world[i])));
  // The root stays on the floor.
  const root = joints.findIndex(({ parent }) => parent < 0), first = joints.findIndex(({ parent }) => parent === root);
  if (first > 0) {
    pose[root].translation[1] -= lift;
    pose[first] = split(new Matrix4().compose(new Vector3().fromArray(pose[root].translation), new Quaternion().fromArray(pose[root].rotation), one).invert().multiply(world[first]));
  }
  return pose;
}

function skeletonOf(human, scale) {
  const { bones, boneInverses } = human.skeleton, joints = [], index = new Map();
  const add = bone => {
    const k = bones.indexOf(bone);
    if (k >= 0) {
      index.set(bone, joints.length);
      const joint = { name: bone.name, parent: index.get(bone.parent) ?? -1, bind: rigid(boneInverses[k].clone().invert(), scale).elements.slice() };
      const helper = helpers[bone.name];
      if (helper) joint.follows = { joint: helper.follows, share: helper.includeTwist ? .5 : helper.share, twist: Boolean(helper.includeTwist) };
      joints.push(joint);
    }
    for (const child of bone.children) if (child.isBone) add(child);
  };
  for (const bone of bones) if (!bones.includes(bone.parent)) add(bone);
  return { joints, slot: bones.map(bone => index.get(bone)), index };
}

// Every other target is part of the shape: identities, and worn things that give
// way to the pose, such as a necklace under a raised arm.
const expressive = new Set(contract.targets.expression), isShape = name => !expressive.has(name);

// Vertices with their shape but without any expression.
function neutral(mesh, values, deltas) {
  if (!deltas?.length) return values;
  const { morphTargetDictionary: names = {}, morphTargetInfluences: weights = [], geometry } = mesh, base = geometry.morphTargetsRelative ? null : values.slice();
  for (const [name, k] of Object.entries(names)) {
    const w = weights[k];
    if (!w || !deltas[k] || !isShape(name)) continue;
    const d = floats(deltas[k]);
    for (let i = 0; i < values.length; i++) values[i] += w * (d[i] - (base ? base[i] : 0));
  }
  return values;
}

// What one expression at full strength adds.
function shift(mesh, k, key) {
  const { geometry: g } = mesh, delta = g.morphAttributes[key]?.[k];
  if (!delta) return null;
  const d = floats(delta);
  if (!g.morphTargetsRelative) floats(g.attributes[key]).forEach((v, i) => { d[i] -= v; });
  return d;
}

function transform(values, matrix, direction) {
  const v = new Vector3(), turn = direction && new Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < values.length; i += 3) {
    v.fromArray(values, i);
    if (direction) {
      v.applyMatrix3(turn);
      if (direction === 'unit') v.normalize();
    } else v.applyMatrix4(matrix);
    v.toArray(values, i);
  }
  return values;
}

// A vertex whose own triangles cancel out still needs a direction.
function mendNormals({ normal, position, index }) {
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), lost = new Set();
  for (let i = 0; i < normal.length; i += 3) if (Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) > .01) lost.add(i / 3);
  if (!lost.size) return;
  for (let k = 0; k < index.length; k++) {
    const i = index[k];
    if (!lost.has(i)) continue;
    const first = k - k % 3;
    a.fromArray(position, 3 * index[first]);
    b.fromArray(position, 3 * index[first + 1]).sub(a);
    c.fromArray(position, 3 * index[first + 2]).sub(a);
    if (b.cross(c).lengthSq() < 1e-20) continue;
    b.normalize().toArray(normal, 3 * i);
    lost.delete(i);
  }
  for (const i of lost) normal.set([0, 1, 0], 3 * i);
}

// The vertices of a mesh now, without its expressions, moved by `toBind`.
export const placed = (mesh, key, toBind) => transform(neutral(mesh, floats(mesh.geometry.attributes[key]), mesh.geometry.morphAttributes[key]), toBind, key === 'normal' && 'unit');

const linear = matrix => matrix.clone().setPosition(0, 0, 0);
const jointAbove = (object, index) => {
  for (let at = object.parent; at; at = at.parent) if (index.has(at)) return index.get(at);
  return -1;
};
const largest = values => values.reduce((most, v) => Math.max(most, Math.abs(v)), 0);

/**
 * Turn an assembled figure into a rig. The clothes keep the shape they settled
 * into, so the rig looks exactly like the figure in its current pose.
 *
 *   joints     { name, parent, bind, follows? }, parents first. `bind` is a
 *              column-major matrix in metres.
 *   pose       { translation, rotation } per joint, the pose of the figure now
 *   parts      { name, material, index, position, normal, uv, color, morphs }
 *              in the bind pose, with `skin` { joints, weights, size } or, for
 *              what is worn rigidly, a single `joint`
 *   morphs     names of the expressions, `weights` what they are now
 *   materials, textures   as describeFigure gives them
 *
 * `expressions` is a list of names, true for all or false for none.
 */
export function rigFigure(human, { include = mesh => mesh.visible, expressions = true, film = false } = {}) {
  if (human.disposed) throw new Error('This figure was disposed');
  const { root } = human, scale = root.getWorldScale(new Vector3()).x;
  const sources = [], parts = [], binds = [], weights = expressions ? readExpressions(human) : {}, relax = Object.fromEntries(Object.keys(weights).map(name => [name, 0]));
  // Tears and lids take the shape of the relaxed face while it is copied.
  const face = human.updateOptics && human.state && expressions ? entry => human.updateOptics({ ...human.state.pose, morphs: { ...relax, ...entry } }) : null;
  face?.();
  const { materials, textures, name, skipped } = describeFigure(human, {
    film, strands: false, include, each: (part, mesh) => sources.push([part, mesh]),
  });
  const { joints, slot, index } = skeletonOf(human, scale), pose = readPose(human, joints), posed = worldPose(joints, pose);
  const grow = new Matrix4().makeScale(scale, scale, scale);
  if (typeof expressions !== 'boolean' && !Array.isArray(expressions)) throw new TypeError('Expected expressions to be a list of names, true or false');
  const wanted = Array.isArray(expressions) ? new Set(expressions) : null, unknown = [...wanted ?? []].filter(name => !(name in weights));
  if (unknown.length) throw new RangeError('This figure has no expression ' + unknown.join(', '));
  const used = new Set(), names = new Map();

  for (const [{ name: label, material, index: triangles, position: at, normal: facing, uv, color, tint }, mesh] of sources) {
    const n = (names.get(label) ?? 0) + 1;
    names.set(label, n);
    const part = { name: n > 1 ? label + '_' + n : label, material, index: triangles, uv, morphs: [] };
    if (color) part.color = color;
    if (tint) part.tint = tint;
    const { geometry: g } = mesh, { position, normal, skinIndex, skinWeight } = g.attributes;
    let toBind;
    if (mesh.isSkinnedMesh && mesh.skeleton === human.skeleton) {
      toBind = grow.clone().multiply(mesh.bindMatrix);
      const size = skinIndex.itemSize, ids = new Uint16Array(size * position.count), weights = floats(skinWeight);
      for (let i = 0; i < position.count; i++) {
        let sum = 0;
        for (let j = 0; j < size; j++) sum += weights[i * size + j];
        for (let j = 0; j < size; j++) {
          const k = i * size + j;
          weights[k] /= sum || 1;
          ids[k] = weights[k] ? slot[skinIndex.getComponent(i, j)] : 0;
        }
      }
      part.skin = { joints: ids, weights, size };
      part.position = placed(mesh, 'position', toBind);
      const side = mesh.material.side === 1 ? -1 : 1;
      part.normal = normal ? placed(mesh, 'normal', toBind).map(v => side * v) : facing.slice();
    } else {
      // Worn rigidly: carry it back from where it is now to the bind pose.
      const joint = Math.max(0, jointAbove(mesh, index)), back = new Matrix4().fromArray(joints[joint].bind).multiply(posed[joint].clone().invert());
      part.joint = joint;
      toBind = back.clone().multiply(mesh.matrixWorld);
      part.position = transform(at.slice(), back);
      part.normal = transform(facing.slice(), back, 'unit');
    }
    mendNormals(part);
    binds.push(toBind);
    if (expressions) for (const [target, k] of Object.entries(mesh.morphTargetDictionary ?? {})) {
      if (isShape(target) || wanted && !wanted.has(target)) continue;
      const d = shift(mesh, k, 'position');
      if (!d) continue;
      transform(d, linear(toBind), null);
      if (largest(d) < 1e-6) continue;
      const turned = shift(mesh, k, 'normal');
      part.morphs.push({ name: target, position: d, normal: turned && transform(turned, linear(toBind), 'delta') });
      used.add(target);
    }
    parts.push(part);
  }
  if (face) {
    followExpressions(face, sources.map(([, mesh], i) => [parts[i], mesh, linear(binds[i])]), used);
    human.updateOptics(human.state.pose, human.state.gaze);
  }
  const rig = { format: rigFormat.name, version: rigFormat.version, name, unit: 'metre', up: 'y', front: 'z', scale,
    joints, pose, parts, morphs: [...used], weights: Object.fromEntries([...used].map(name => [name, weights[name] ?? 0])), materials, textures, skipped };
  origins.set(rig, { human, toBind: binds, meshes: sources.map(([, mesh]) => mesh), places: new Map(sources.map(([, mesh]) => [mesh, mesh.matrixWorld.clone()])) });
  return rig;
}

// The meshes behind the parts of a rig and where they were.
const origins = new WeakMap();
export const rigSources = rig => origins.get(rig);

// What every expression target of the figure is set to now.
export function readExpressions(human) {
  const weights = {};
  for (const mesh of new Set(human.lod.flat())) for (const [name, k] of Object.entries(mesh.morphTargetDictionary ?? {})) {
    if (!isShape(name)) weights[name] ??= mesh.morphTargetInfluences[k] ?? 0;
  }
  return weights;
}

// Some parts have no targets of their own but are shaped to the face each time
// it moves, such as the tear film along the lids. Try every expression on the
// figure and keep what it changes.
function followExpressions(face, all, used) {
  const own = all.filter(([part]) => !part.morphs.length), read = ([, mesh]) => floats(mesh.geometry.attributes.position);
  face();
  const before = own.map(read);
  for (const name of used) {
    face({ [name]: 1 });
    for (const [i, entry] of own.entries()) {
      const now = read(entry), was = before[i];
      if (now.length !== was.length) continue;
      let most = 0;
      for (let k = 0; k < now.length; k++) most = Math.max(most, Math.abs(now[k] -= was[k]));
      if (most > 1e-5) entry[0].morphs.push({ name, position: transform(now, entry[2], null), normal: null });
    }
  }
}
