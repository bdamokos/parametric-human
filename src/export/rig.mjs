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
      if (helper && !helper.fold && helper.parent !== helper.follows) joint.follows = { joint: helper.follows, share: helper.includeTwist ? .5 : helper.share, twist: Boolean(helper.includeTwist) };
      joints.push(joint);
    }
    for (const child of bone.children) if (child.isBone) add(child);
  };
  for (const bone of bones) if (!bones.includes(bone.parent)) add(bone);
  return { joints, slot: bones.map(bone => index.get(bone)), index };
}

// Every other target is part of the shape: identities, and worn things that give
// way to the pose, such as a necklace under a raised arm.
// The skin round a raised arm follows the pose, so a rig has it as a target of its own.
const expressive = new Set(contract.targets.expression), isPosed = (name, mesh) => mesh.material.name === 'Human_skin' && /^raised_[lr]$/.test(name);
const isShape = (name, mesh) => !expressive.has(name) && !isPosed(name, mesh);

// Vertices with their shape but without any expression.
function neutral(mesh, values, deltas) {
  if (!deltas?.length) return values;
  const { morphTargetDictionary: names = {}, morphTargetInfluences: weights = [], geometry } = mesh, base = geometry.morphTargetsRelative ? null : values.slice();
  for (const [name, k] of Object.entries(names)) {
    const w = weights[k];
    if (!w || !deltas[k] || !isShape(name, mesh)) continue;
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
 *   morphs     names of the expressions and of the skin round a raised arm,
 *              `weights` what they are now
 *   materials, textures   as describeFigure gives them
 *
 * `expressions` is a list of names, true for all or false for none.
 */
export function rigFigure(human, { include = mesh => mesh.visible, expressions = true, film = false } = {}) {
  if (human.disposed) throw new Error('This figure was disposed');
  const { root } = human, scale = root.getWorldScale(new Vector3()).x;
  const sources = [], parts = [], binds = [], weights = readExpressions(human), relax = Object.fromEntries(Object.keys(weights).filter(name => expressive.has(name)).map(name => [name, 0]));
  // Tears and lids take the shape of the relaxed face while it is copied.
  const face = human.updateOptics && human.state && expressions ? entry => human.updateOptics({ ...human.state.pose, morphs: { ...relax, ...entry } }) : null;
  const { joints, slot, index } = skeletonOf(human, scale), pose = readPose(human, joints), eyes = face && lookAlong(human, joints);
  eyes?.aim(0);
  face?.();
  const { materials, textures, name, skipped } = describeFigure(human, {
    film, strands: false, whole: true, include, each: (part, mesh) => sources.push([part, mesh]),
  });
  const posed = worldPose(joints, readPose(human, joints));
  const grow = new Matrix4().makeScale(scale, scale, scale);
  if (typeof expressions !== 'boolean' && !Array.isArray(expressions)) throw new TypeError('Expected expressions to be a list of names, true or false');
  const wanted = Array.isArray(expressions) ? new Set(expressions) : null, unknown = [...wanted ?? []].filter(name => !(name in weights));
  if (unknown.length) throw new RangeError('This figure has no expression ' + unknown.join(', '));
  const used = new Set(), names = new Map();
  let lids = [];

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
    for (const [target, k] of Object.entries(mesh.morphTargetDictionary ?? {})) {
      if (!isPosed(target, mesh) && (!expressions || isShape(target, mesh) || wanted && !wanted.has(target))) continue;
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
    const moving = sources.map(([, mesh], i) => [parts[i], mesh, linear(binds[i])]);
    followExpressions(face, moving, used);
    if (eyes) lids = followLids(human, face, eyes, moving, used);
    eyes?.restore();
    human.updateOptics(human.state.pose, human.state.gaze);
  }
  const rig = { format: rigFormat.name, version: rigFormat.version, name, unit: 'metre', up: 'y', front: 'z', scale,
    joints, pose, parts, morphs: [...used], weights: { ...Object.fromEntries([...used].map(name => [name, weights[name] ?? 0])), ...lidWeights(lids, weights, lids.length && gazePitch(joints, pose)) }, materials, textures, skipped };
  origins.set(rig, { human, lids, toBind: binds, meshes: sources.map(([, mesh]) => mesh), places: new Map(sources.map(([, mesh]) => [mesh, mesh.matrixWorld.clone()])) });
  return rig;
}

// The meshes behind the parts of a rig and where they were.
const origins = new WeakMap();
export const rigSources = rig => origins.get(rig);

// What every expression target of the figure is set to now.
export function readExpressions(human) {
  const weights = {};
  for (const mesh of new Set(human.lod.flat())) for (const [name, k] of Object.entries(mesh.morphTargetDictionary ?? {})) {
    if (!isShape(name, mesh)) weights[name] ??= mesh.morphTargetInfluences[k] ?? 0;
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
  for (const name of used) if (expressive.has(name)) {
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

// Lids travel along the globe, and the lower ones go along with the gaze. A
// blend of open and shut lids would cut through the eye half way, so keep what
// is missing there and at two looks as targets of their own.
const LOOKS = { gaze_down: 30, gaze_up: -20 }, HALFWAY = '_halfway';

function lookAlong(human, joints) {
  const eyes = joints.flatMap(({ name, parent, bind }) => (/^eye_[lr]$/.test(name) && parent >= 0 ? [{ bone: human.bones[name],
    own: new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(bind)), back: new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(joints[parent].bind)).invert() }] : []));
  if (eyes.length < 2 || eyes.some(({ bone }) => !bone)) return null;
  const before = eyes.map(({ bone }) => bone.quaternion.clone()), tilt = new Quaternion(), axis = new Vector3(1, 0, 0);
  const update = () => eyes.forEach(({ bone }) => bone.updateMatrixWorld(true));
  return {
    // Straight ahead, or that many degrees down.
    aim(pitch) {
      tilt.setFromAxisAngle(axis, pitch * Math.PI / 180);
      for (const { bone, own, back } of eyes) bone.quaternion.copy(back).multiply(tilt).multiply(own);
      update();
    },
    restore() {
      eyes.forEach(({ bone }, i) => bone.quaternion.copy(before[i]));
      update();
    },
  };
}

// How far down both eyes look in a pose, in degrees.
export function gazePitch(joints, pose) {
  let sum = 0, count = 0;
  for (const [i, { name, parent, bind }] of joints.entries()) if (/^eye_[lr]$/.test(name) && parent >= 0) {
    const [head, own] = [joints[parent].bind, bind].map(m => new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(m)));
    const { y } = new Vector3(0, 0, 1).applyQuaternion(head.multiply(new Quaternion().fromArray(pose[i].rotation)).multiply(own.invert()));
    sum -= Math.asin(Math.max(-1, Math.min(1, y))) * 180 / Math.PI;
    count++;
  }
  return count ? sum / count : 0;
}

// The weights of those targets, from the expressions and the gaze. `rest` is
// how far a blink is closed on a relaxed face, `most` its reach at a look.
export function lidWeights(lids, face, pitch) {
  const shut = Math.min(1, (face.blink ?? 0) + ((face.blink_l ?? 0) + (face.blink_r ?? 0)) / 2);
  return Object.fromEntries(lids.map(({ name, of, rest, most }) => {
    const w = face[of] ?? 0;
    return [name, of ? (w - rest) * (1 - w) : Math.max(0, pitch / LOOKS[name] * (1 - shut) / most)];
  }));
}

function followLids(human, face, eyes, all, used) {
  const blinks = ['blink', 'blink_l', 'blink_r'];
  if (blinks.some(name => !used.has(name))) return [];
  const read = () => {
    const weights = readExpressions(human);
    return { weights, shapes: all.map(([, { geometry, morphTargetDictionary: names = {}, morphTargetInfluences: now = [] }, toBind]) => {
      const values = floats(geometry.attributes.position), deltas = geometry.morphAttributes.position;
      if (deltas && geometry.morphTargetsRelative) for (const [name, k] of Object.entries(names)) if (now[k] && deltas[k] && expressive.has(name)) floats(deltas[k]).forEach((d, i) => { if (d) values[i] += now[k] * d; });
      return transform(values, toBind, null);
    }) };
  };
  const at = (entry, pitch = 0) => {
    eyes.aim(pitch);
    face(entry);
    return read();
  };
  const open = at(), shut = Object.fromEntries(blinks.map(name => [name, at({ [name]: 1 })])), half = Object.fromEntries(blinks.map(name => [name, at({ [name]: .5 })])), looks = Object.fromEntries(Object.entries(LOOKS).map(([name, pitch]) => [name, at({}, pitch)]));
  eyes.aim(0);
  const rest = open.weights.blink_l, lids = [...blinks.map(of => ({ name: of + HALFWAY, of, rest: of === 'blink' ? 0 : rest })), ...Object.keys(LOOKS).map(name => {
    const { blink, blink_l, blink_r } = looks[name].weights;
    return { name, most: 1 - blink - (blink_l + blink_r) / 2 };
  })];
  const kept = new Set();
  for (const [k, [part, mesh]] of all.entries()) {
    const size = part.position.length, n = open.shapes[k].length;
    if (n !== size || Object.values(shut).every(({ shapes }) => shapes[k].every((v, i) => Math.abs(v - open.shapes[k][i]) < 1e-5))) continue;
    // Shut lids first. A relaxed face already has them a little closed.
    const full = Object.fromEntries(blinks.map(name => [name, new Float32Array(size)])), base = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const a = open.shapes[k][i], l = (shut.blink_l.shapes[k][i] - a) / (1 - rest), r = (shut.blink_r.shapes[k][i] - a) / (1 - rest);
      [full.blink_l[i], full.blink_r[i], base[i]] = [l, r, a - rest * (l + r)];
      full.blink[i] = shut.blink.shapes[k][i] - base[i];
    }
    // Looking up raises the lids with an expression of its own.
    const others = part.morphs.filter(({ name }) => !blinks.includes(name)).map(({ name, position }) => [name, position]);
    const add = (name, values) => {
      if (largest(values) < 1e-5) return;
      kept.add(name);
      const known = part.morphs.find(m => m.name === name);
      if (known) known.position = values;
      else part.morphs.push({ name, position: values, normal: null });
    };
    const missing = ({ weights, shapes }, share) => {
      const out = new Float32Array(size);
      for (let i = 0; i < size; i++) out[i] = shapes[k][i] - base[i];
      for (const [name, position] of [...others, ...Object.entries(full)]) if (weights[name]) for (let i = 0; i < size; i++) out[i] -= weights[name] * position[i];
      return out.map(v => v / share);
    };
    const extra = [...blinks.map(name => [name + HALFWAY, missing(half[name], lidWeights(lids, half[name].weights, 0)[name + HALFWAY])]), ...Object.entries(looks).map(([name, look]) => [name, missing(look, 1)])];
    // At a look the blinks are half closed as well.
    for (const [name, values] of extra.slice(blinks.length)) {
      const weights = lidWeights(lids, looks[name].weights, 0);
      for (const [other, delta] of extra.slice(0, blinks.length)) for (let i = 0; i < size; i++) values[i] -= weights[other] * delta[i];
    }
    if (!Object.keys(mesh.morphTargetDictionary ?? {}).length) for (let i = 0; i < size; i++) part.position[i] += base[i] - open.shapes[k][i];
    for (const [name, values] of Object.entries(full)) add(name, values);
    for (const [name, values] of extra) add(name, values);
  }
  return lids.filter(({ name }) => kept.has(name));
}
