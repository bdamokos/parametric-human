// A procedural stand-in with the full joint layout and metadata of a base.
// Runtime tests then need neither Blender nor a generated GLB.
import {
  Bone, BufferGeometry, CapsuleGeometry, Float32BufferAttribute, Group, MeshStandardMaterial,
  Quaternion, Skeleton, SkinnedMesh, SphereGeometry, Uint16BufferAttribute, Vector3,
} from 'three';
import { contract } from '../../src/contract.mjs';
import { aids } from '../../src/shared/aids.mjs';

const { bones: parents, helpers, gazePivots, articulators } = contract.skeleton;
const up = new Vector3(0, 1, 0);

function jointPositions() {
  const at = { Root: [0, 0, 0], pelvis: [0, .93, 0], spine_01: [0, 1.0, 0], spine_02: [0, 1.12, 0], spine_03: [0, 1.25, -.01],
    neck_01: [0, 1.46, -.02], head: [0, 1.56, 0], jaw: [0, 1.6, .03],
    tongue_01: [0, 1.55, .05], tongue_02: [0, 1.56, .06], tongue_03: [0, 1.56, .08], tongue_04: [0, 1.56, .09] };
  const fingers = { thumb: [.02, .04], index: [0, .03], middle: [0, .01], ring: [0, -.01], pinky: [0, -.03] };
  for (const [s, k] of [['l', 1], ['r', -1]]) {
    Object.assign(at, {
      ['clavicle_' + s]: [.03 * k, 1.41, .04], ['scapula_' + s]: [.16 * k, 1.427, -.01], ['upperarm_' + s]: [.17 * k, 1.4, -.02], ['lowerarm_' + s]: [.37 * k, 1.22, -.02],
      ['hand_' + s]: [.54 * k, 1.06, .04], ['thigh_' + s]: [.09 * k, .91, 0], ['calf_' + s]: [.12 * k, .5, .01],
      ['foot_' + s]: [.14 * k, .08, -.03], ['ball_' + s]: [.15 * k, .02, .09], ['eye_' + s]: [.032 * k, 1.63, .1],
    });
    for (const [name, [lift, z]] of Object.entries(fingers)) for (let i = 1; i <= 3; i++) {
      at[name + '_0' + i + '_' + s] = [(.56 + .025 * i) * k, 1.04 - .022 * i + lift, .05 + z];
    }
    for (const name of ['ring', 'pinky']) at[name + '_metacarpal_' + s] = [.55 * k, 1.045, .05 + .6 * fingers[name][1]];
  }
  for (const [name, { follows }] of Object.entries(helpers)) at[name] = at[follows];
  return Object.fromEntries(Object.entries(at).map(([name, p]) => [name, new Vector3(...p)]));
}

// Give every limb an arbitrary roll, as real rigs do, mirrored on the right.
function jointRotation(name, at) {
  if (gazePivots[name]) return new Quaternion().setFromUnitVectors(up, new Vector3(0, 0, 1));
  const source = helpers[name]?.follows ?? name;
  const next = Object.keys(parents).find(key => parents[key] === source);
  const axis = next ? at[next].clone().sub(at[source]).normalize() : up;
  const roll = new Quaternion().setFromAxisAngle(up, (/_r$/.test(source) ? -1 : 1) * ([...source.replace(/_[lr]$/, '')].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 7));
  return new Quaternion().setFromUnitVectors(up, axis).multiply(roll);
}

export function syntheticHuman({ family = 'female', variant = 'standard', extraIdentity = [], extraExpression = [] } = {}) {
  const at = jointPositions(), bones = {}, scene = new Group();
  const tree = { ...parents };
  for (const [name, { parent }] of Object.entries({ ...helpers, ...gazePivots, ...articulators })) tree[name] = parent;
  for (const [name, parent] of Object.entries(tree)) {
    const bone = bones[name] = new Bone(), host = bones[parent] ?? scene;
    bone.name = name;
    host.updateWorldMatrix(true, false);
    const world = host.getWorldQuaternion(new Quaternion());
    bone.position.copy(host.worldToLocal(at[name].clone()));
    bone.quaternion.copy(world.invert().multiply(jointRotation(name, at)));
    host.add(bone);
  }
  scene.updateMatrixWorld(true);
  const skeleton = new Skeleton(Object.values(bones)), id = name => skeleton.bones.indexOf(bones[name]);

  const positions = [], joints = [], weights = [], index = [];
  function limb(from, to, radius, joint, parent = joint) {
    const a = at[from], b = typeof to === 'string' ? at[to] : new Vector3(...to);
    const shape = new CapsuleGeometry(radius, a.distanceTo(b), 4, 10, 6), start = positions.length / 3;
    const q = new Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize()), mid = a.clone().lerp(b, .5), p = new Vector3();
    for (let i = 0; i < shape.attributes.position.count; i++) {
      p.fromBufferAttribute(shape.attributes.position, i);
      const t = Math.min(1, Math.max(0, p.y / a.distanceTo(b) + .5)), near = Math.max(0, .5 - t * 2);
      positions.push(...p.applyQuaternion(q).add(mid).toArray());
      joints.push(id(joint), id(parent), 0, 0);
      weights.push(1 - near, near, 0, 0);
    }
    for (const i of shape.index.array) index.push(start + i);
  }
  limb('pelvis', 'spine_02', .12, 'pelvis');
  limb('spine_02', 'neck_01', .12, 'spine_03');
  limb('head', [0, 1.66, .01], .085, 'head');
  for (const s of ['l', 'r']) {
    limb('upperarm_' + s, 'lowerarm_' + s, .045, 'upperarm_' + s);
    limb('lowerarm_' + s, 'hand_' + s, .035, 'lowerarm_' + s);
    limb('hand_' + s, 'middle_03_' + s, .02, 'hand_' + s);
    limb('thigh_' + s, 'calf_' + s, .075, 'thigh_' + s, 'thigh_half_' + s);
    limb('calf_' + s, 'foot_' + s, .05, 'calf_' + s, 'calf_half_' + s);
    limb('foot_' + s, 'ball_' + s, .035, 'foot_' + s);
  }
  const names = { identity: [...contract.families[family].identity, ...extraIdentity], expression: [...contract.targets.expression, ...extraExpression] };
  const all = [...names.identity, ...names.expression];
  function body(level) {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(positions, 3));
    g.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
    g.setIndex(index);
    g.computeVertexNormals();
    g.morphTargetsRelative = true;
    // Height moves with a smooth ramp. Each other target swells one slice.
    g.morphAttributes.position = all.map((name, k) => new Float32BufferAttribute(positions.map((v, i) => {
      const y = positions[i - i % 3 + 1];
      if (name === 'height_delta') return i % 3 === 1 ? .06 * Math.min(1, y / .9) : 0;
      return i % 3 !== 1 && Math.abs(y - 1 - k * .015) < .05 ? v * .03 : 0;
    }), 3));
    const mesh = new SkinnedMesh(g, new MeshStandardMaterial({ name: 'Human_skin' }));
    mesh.morphTargetDictionary = Object.fromEntries(all.map((name, i) => [name, i]));
    mesh.morphTargetInfluences = all.map(() => 0);
    mesh.name = 'LOD' + level + '_body';
    return mesh;
  }
  function eyes(level) {
    const g = new BufferGeometry(), p = [], ids = [], w = [], order = [], color = [];
    for (const s of ['l', 'r']) {
      const ball = new SphereGeometry(.012, 16, 12).rotateX(Math.PI / 2).translate(...at['eye_' + s].toArray()), start = p.length / 3;
      p.push(...ball.attributes.position.array);
      for (let i = 0; i < ball.attributes.position.count; i++) {
        ids.push(id('eye_' + s), 0, 0, 0);
        w.push(1, 0, 0, 0);
        color.push(1, 1, 1);
      }
      for (const i of ball.index.array) order.push(start + i);
    }
    g.setAttribute('position', new Float32BufferAttribute(p, 3));
    g.setAttribute('skinIndex', new Uint16BufferAttribute(ids, 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(w, 4));
    g.setAttribute('color', new Float32BufferAttribute(color, 3));
    g.setIndex(order);
    const mesh = new SkinnedMesh(g, new MeshStandardMaterial({ name: 'Human_eyes', vertexColors: true }));
    mesh.name = 'LOD' + level + '_eyes';
    return mesh;
  }
  for (const level of [0, 1]) for (const mesh of [body(level), eyes(level)]) {
    scene.add(mesh);
    mesh.bind(skeleton);
  }
  const ramp = y => .06 * Math.min(1, y / .9);
  scene.userData.parametricHuman = {
    schema: contract.schema, kind: 'body', family, variant, stage: contract.families[family].stage, nativeHeight: 1.745,
    targets: { ...names, signed: contract.targets.signed },
    jointOffsets: { height_delta: Object.fromEntries(Object.entries(at).map(([name, p]) => [name, [0, ramp(p.y), 0]])) },
    statureOffsets: { height_delta: .06 },
    eyes: { radius: .012, irisAngle: .5, l: at.eye_l.toArray(), r: at.eye_r.toArray() }, sockets: {},
    landmarks: Object.fromEntries([['l', 1], ['r', -1]].map(([s, k]) => ['ear_' + s, { position: [.085 * k, 1.6, 0], offsets: { height_delta: [0, .06, 0] } }])),
  };
  return { scene };
}

// A wheelchair with a lower seat, for the short arms of the stand-in.
const { wheelchair } = aids, { seat: [x, y, z] } = wheelchair.contacts;
export const lowChair = { ...wheelchair, id: 'low-wheelchair', contacts: { ...wheelchair.contacts, seat: [x, y - .05, z] } };
