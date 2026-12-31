// Segment proportions: longer thighs, a narrower chest, bigger hands. Every
// segment is stretched about its own joint in the bind pose, and the skin
// weights blend one segment into the next. The result acts as one more identity
// target, so joints, sockets, clothes and hair follow it like any other.
// The head is the unit: it never changes shape. Use heightScale for its size.
import { Float32BufferAttribute, MathUtils, Matrix3, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { addIdentity, plain } from './geometry.mjs';
import { X, Y, Z, finite } from './math.mjs';

export const PROPORTIONS = 'proportions';
const { segments, range } = contract.proportions;
const { helpers } = contract.skeleton;
// The height of one shoulder over the other at the end of the range, in metres.
const HIGHER = .025;

// { thigh: 1.05, pelvis: { width: 1.1 } } to full factors per segment, or null
// when every factor is one.
export function readProportions(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected proportions as an object of segments');
  const result = {};
  let neutral = true;
  for (const [name, given] of Object.entries(value)) {
    if (!Object.hasOwn(segments, name)) throw new RangeError('Unknown body segment ' + name);
    const { axes } = segments[name];
    const factors = result[name] = {};
    for (const axis of axes) factors[axis] = typeof given === 'object' && given ? given[axis] ?? 1 : given;
    if (typeof given === 'object' && given) for (const axis of Object.keys(given)) {
      if (!axes.includes(axis)) throw new RangeError('Segment ' + name + ' has no ' + axis + ', only ' + axes.join(', '));
    }
    for (const axis of axes) {
      const v = finite(factors[axis], name + ' ' + axis);
      if (v < range[0] || v > range[1]) throw new RangeError('Expected ' + name + ' ' + axis + ' from ' + range[0] + ' to ' + range[1]);
      if (v !== 1) neutral = false;
    }
  }
  return neutral ? null : result;
}

const outer = (a, k, out) => {
  const { x, y, z } = a, e = out.elements;
  [x, y, z].forEach((c, column) => [x, y, z].forEach((r, row) => { e[3 * column + row] += k * r * c; }));
};

// The stretch of one segment in the bind frame.
function stretch(name, factors, at) {
  const { frame } = segments[name], s = new Matrix3();
  let along = Y, side = X, front = Z;
  if (frame) {
    along = at(frame.to).sub(at(frame.from));
    if (frame.level) along.y = 0;
    along.normalize();
    side = frame.across ? at(frame.across[1]).sub(at(frame.across[0])) : X.clone();
    side.addScaledVector(along, -side.dot(along)).normalize();
    front = side.clone().cross(along);
  }
  const { length = 1, height = 1, girth = 1, width = girth, depth = girth } = factors;
  s.elements.fill(0);
  // A level segment, the foot, stands on the floor: its height is vertical.
  outer(along, frame ? length : height, s);
  outer(side, width, s);
  outer(front, frame?.level ? height : depth, s);
  return s;
}

// The map x -> matrix * x + shift of every joint's segment.
function jointMaps(bones, factors, tilt, at) {
  const maps = new Map(), one = new Matrix3();
  const owner = {};
  for (const [name, { joints }] of Object.entries(segments)) for (const joint of joints) owner[joint] = name;
  const sided = { l: {}, r: {} };
  const about = (joint, matrix, base) => {
    const p = at(joint), moved = p.clone().applyMatrix3(base.matrix).add(base.shift);
    return { matrix, shift: moved.sub(p.applyMatrix3(matrix)) };
  };
  const visit = (bone, parent) => {
    const { name } = bone, side = /_([lr])$/.exec(name)?.[1];
    if (helpers[name]) return;
    const segment = owner[name] ?? owner[side && name.slice(0, -2)];
    let map = parent;
    if (segment) {
      let matrix = one;
      if (factors[segment]) {
        const key = side ?? 'l';
        matrix = sided[key][segment] ??= stretch(segment, factors[segment], joint => at(bones[joint] ? joint : joint + '_' + side));
      }
      // The collarbone widens on top of the chest that carries it.
      if (segments[segment].inherits) matrix = new Matrix3().multiplyMatrices(matrix, parent.matrix);
      map = about(name, matrix, parent);
    }
    // One shoulder sits higher, with the whole arm.
    if (tilt && (name === 'clavicle_l' || name === 'clavicle_r')) {
      map = { matrix: map.matrix, shift: map.shift.clone().add(new Vector3(0, (side === 'l' ? .5 : -.5) * tilt, 0)) };
    }
    maps.set(name, map);
    for (const child of bone.children) if (child.isBone) visit(child, map);
  };
  const roots = Object.values(bones).filter(bone => !bone.parent?.isBone);
  for (const bone of roots) visit(bone, { matrix: one, shift: new Vector3() });
  // A half-rotation helper sits between its parent and the limb it follows.
  for (const [name, { parent, follows }] of Object.entries(helpers)) {
    if (!bones[name]) continue;
    const [a, b] = [maps.get(parent), maps.get(follows)], matrix = new Matrix3();
    matrix.elements.forEach((_, k) => { matrix.elements[k] = (a.matrix.elements[k] + b.matrix.elements[k]) / 2; });
    maps.set(name, about(name, matrix, a));
  }
  return maps;
}

/** The maps of a figure whose parts turn, from the root out: `turned(name)` tells how, or nothing for a part that goes with its parent. */
export function turnedMaps(bones, turned, at) {
  const maps = new Map(), level = new Matrix3();
  const visit = (bone, parent, before) => {
    const { name } = bone, matrix = turned(name, level) ?? before, p = at(name);
    const map = { matrix, shift: p.clone().applyMatrix3(parent.matrix).add(parent.shift).sub(p.applyMatrix3(matrix)) };
    maps.set(name, map);
    for (const child of bone.children) if (child.isBone) visit(child, map, matrix);
  };
  for (const bone of Object.values(bones)) if (!bone.parent?.isBone) visit(bone, { matrix: level, shift: new Vector3() }, level);
  return maps;
}

// Add the proportions to a figure that is still in its bind pose and hasn't
// been rebound. Returns the metadata with one more identity target, whose
// weight is one, or null for a figure with neutral proportions. `asymmetry`
// raises one shoulder and lowers the other.
export function* applyProportions(parts, meta, identity, value, asymmetry, own) {
  const factors = value && readProportions(value), tilt = HIGHER * (asymmetry?.shoulders ?? 0);
  if (!factors && !tilt) return null;
  return yield* applyJointMaps(parts, meta, identity, PROPORTIONS, at => jointMaps(parts.bones, factors ?? {}, tilt, at), own);
}

// Move joints and the skin they carry as the identity target `target`.
// `build` gets the place of a joint by name and returns one map for every
// joint, `{ matrix, shift }` for x -> matrix * x + shift.
export function* applyJointMaps({ root, bones, meshes }, meta, identity, target, build, own) {
  root.updateMatrixWorld(true);
  const place = {};
  for (const [name, bone] of Object.entries(bones)) {
    const p = place[name] = new Vector3().setFromMatrixPosition(bone.matrixWorld);
    for (const [known, offsets] of Object.entries(meta.jointOffsets)) {
      if (identity[known] && offsets[name]) p.addScaledVector(new Vector3().fromArray(offsets[name]), identity[known]);
    }
  }
  const maps = build(name => place[name].clone());

  const p = new Vector3(), n = new Vector3(), q = new Vector3(), blend = new Matrix3(), shift = new Vector3();
  const floor = [Infinity, Infinity];
  const moved = [];
  for (const mesh of meshes) {
    const { geometry, skeleton } = mesh, { position, normal, skinIndex, skinWeight } = geometry.attributes, count = position.count;
    const active = Object.entries(mesh.morphTargetDictionary ?? {}).filter(([name]) => identity[name]).map(([name, k]) => [k, identity[name]]);
    // The mesh as the targets so far leave it.
    const now = (attribute, targets) => {
      const out = Float64Array.from(plain(attribute));
      if (targets) for (const [k, w] of active) {
        const by = plain(targets[k]);
        for (let i = 0; i < out.length; i++) out[i] += w * by[i];
      }
      return out;
    };
    const P = now(position, geometry.morphAttributes.position), N = normal && now(normal, geometry.morphAttributes.normal), bone = plain(skinIndex), weight = plain(skinWeight);
    const joints = skeleton.bones.map(bone => maps.get(bone.name)), skull = joints.map(map => map === maps.get('head'));
    const move = new Float32Array(3 * count), tilt = new Float32Array(3 * count), b = blend.elements;
    for (let i = 0; i < count; i++) {
      if (i % 4000 === 3999) yield;
      b.fill(0);
      shift.set(0, 0, 0);
      let total = 0, head = 0, whole = 0;
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        whole += weight[j];
        if (skull[bone[j]]) head += weight[j];
      }
      // Skin that mostly moves with the head belongs to it, down to the hollow
      // behind the ears, so eyewear and hearing aids keep their seat.
      const share = whole ? head / whole : 0, held = MathUtils.smoothstep(share, 0, .7);
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const w = weight[j] * (share > 0 && share < 1 ? skull[bone[j]] ? held / share : (1 - held) / (1 - share) : 1);
        if (!w) continue;
        const map = joints[bone[j]], m = map.matrix.elements;
        for (let k = 0; k < 9; k++) b[k] += w * m[k];
        shift.addScaledVector(map.shift, w);
        total += w;
      }
      if (total) {
        for (let k = 0; k < 9; k++) b[k] /= total;
        shift.multiplyScalar(1 / total);
      }
      p.fromArray(P, 3 * i);
      q.copy(p).applyMatrix3(blend).add(shift);
      if (p.y < floor[0]) floor[0] = p.y;
      if (q.y < floor[1]) floor[1] = q.y;
      q.sub(p).toArray(move, 3 * i);
      if (!normal) continue;
      n.fromArray(N, 3 * i);
      const size = n.length();
      q.copy(n).applyMatrix3(blend.invert().transpose()).setLength(size).sub(n).toArray(tilt, 3 * i);
    }
    moved.push({ mesh, move, tilt });
    yield;
  }
  // Longer legs raise the body: the soles stay where they were.
  const lift = floor[0] - floor[1];
  for (const { mesh, move, tilt } of moved) {
    for (let i = 1; i < move.length; i += 3) move[i] += lift;
    addIdentity(mesh, target, new Float32BufferAttribute(move, 3), new Float32BufferAttribute(tilt, 3), own);
  }

  const offsets = {}, change = (joint, point) => {
    const { matrix, shift } = maps.get(joint);
    return point.clone().applyMatrix3(matrix).add(shift).sub(point).add(new Vector3(0, lift, 0));
  };
  for (const name of Object.keys(bones)) if (bones[name].parent?.isBone) offsets[name] = change(name, place[name]).toArray();
  const along = landmark => ({ ...landmark, offsets: { ...landmark.offsets, [target]: offsets.head } });
  const landmarks = Object.fromEntries(Object.entries(meta.landmarks ?? {}).map(([name, landmark]) => [name, along(landmark)]));
  const { mouth } = meta;
  return {
    ...meta, landmarks,
    ...mouth && { mouth: { ...mouth, origin: along(mouth.origin), edge: along(mouth.edge), tongue: { ...mouth.tongue, tip: along(mouth.tongue.tip) } } },
    targets: { ...meta.targets, identity: [...meta.targets.identity, target] },
    jointOffsets: { ...meta.jointOffsets, [target]: offsets },
    statureOffsets: { ...meta.statureOffsets, [target]: offsets.head[1] },
  };
}
