// What the cloth has to know of a figure: the bare skin with its weights, the
// joints while the arms go down from 45 degrees, and the trousers for four
// angles of the hips. Cut, hung and packed in Python, see build.py.
//
//   node blender/clothes/poses.mjs female_base.glb female out
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from '../../src/index.mjs';
import { loadHuman } from '../../src/node/index.mjs';

const [, , base, family, out] = process.argv;
const options = { family, level: 'live' };
// The arms of a dressed figure hang clear of its clothes, so it leads the joints.
// The scene alone comes without a shirt that was sewn for the base before.
const dressed = assembleHuman((await loadHuman(base)).scene, { ...options, wardrobe: ['oxford_shirt', 'chinos', 'derby'] });
// Clothes hide the skin beneath them. The bare figure has all of it.
const bare = assembleHuman(await loadHuman(base), { ...options, wardrobe: [] });
bare.setLOD(0);
const { bones } = dressed.skeleton;

const arrays = {}, chunks = [];
let size = 0;
function put(name, data) {
  arrays[name] = { type: data.constructor.name, at: size, length: data.length };
  // Whole steps of eight bytes, which every type can be read from.
  const bytes = Buffer.alloc(Math.ceil(data.byteLength / 8) * 8);
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(bytes);
  chunks.push(bytes);
  size += bytes.length;
}

function largest(root, material) {
  const found = [];
  root.traverseVisible(o => {
    if (o.isSkinnedMesh && material.test(o.material.name)) found.push(o);
  });
  return found.sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count)[0];
}

// Skin in the bind pose, in the shape of the family.
function bindPose(mesh) {
  const { attributes: { position }, morphAttributes, morphTargetsRelative } = mesh.geometry;
  const shapes = (mesh.morphTargetInfluences ?? []).map((share, i) => ({ share, target: morphAttributes.position?.[i] })).filter(({ share }) => share);
  const points = new Float32Array(3 * position.count), rest = new Vector3(), p = new Vector3(), offset = new Vector3();
  for (let i = 0; i < position.count; i++) {
    rest.fromBufferAttribute(position, i);
    p.copy(rest);
    for (const { share, target } of shapes) {
      offset.fromBufferAttribute(target, i);
      if (!morphTargetsRelative) offset.sub(rest);
      p.addScaledVector(offset, share);
    }
    p.applyMatrix4(mesh.bindMatrix).toArray(points, 3 * i);
  }
  return points;
}

// Three rows of four numbers for each joint.
function joints() {
  dressed.root.updateMatrixWorld(true);
  return bones.flatMap(({ matrixWorld: { elements: e } }) => [0, 1, 2].flatMap(row => [e[row], e[4 + row], e[8 + row], e[12 + row]]));
}

// Angles in degrees. `led` is 1 for an arm held by its angles, 0 for one that hangs.
function pose({ arms = 0, led = [0, 0], raise = 0, elbow = 0, hips = 0 }) {
  const hip = { raise: hips, abduct: hips > 50 ? 6 : 0 };
  dressed.setPose({
    armShare: { left: led[0], right: led[1] },
    joints: {
      shoulder_l: { raise, abduct: arms, twist: 0 }, shoulder_r: { raise: 0, abduct: arms, twist: 0 },
      elbow_l: { flex: elbow }, elbow_r: { flex: 0 },
      spine: { lean: 0, side: 0, twist: 0 },
      hip_l: hip, hip_r: hip, knee_l: { flex: hips }, knee_r: { flex: hips },
    },
  });
}

function trousers(name) {
  dressed.skeleton.update();
  const mesh = largest(dressed.root, /Garment_bottom/), { count } = mesh.geometry.attributes.position;
  const points = new Float32Array(3 * count), p = new Vector3();
  for (let i = 0; i < count; i++) mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(points, 3 * i);
  put('trousers_' + name, points);
  if (name === 'stand') put('trousers_triangles', Uint32Array.from(mesh.geometry.index.array));
}

const skin = largest(bare.root, /skin/i), { skinIndex, skinWeight } = skin.geometry.attributes;
const influences = Array.from({ length: 4 * skinIndex.count }, (_, i) => [i >> 2, i & 3]);
put('bind', bindPose(skin));
put('triangles', Uint32Array.from(skin.geometry.index.array));
put('skin_index', Uint32Array.from(influences, ([i, k]) => skinIndex.getComponent(i, k)));
put('skin_weight', Float32Array.from(influences, ([i, k]) => skinWeight.getComponent(i, k)));
put('bind_inverse', Float32Array.from(bare.skeleton.boneInverses.flatMap(m => m.clone().transpose().elements)));

pose({ arms: 45, led: [1, 1] });
put('joints_rest', Float64Array.from(joints()));
pose({});
trousers('stand');
pose({ raise: 35, elbow: 140, led: [1, 0] });
put('joints_elbow', Float64Array.from(joints()));
for (const hips of [30, 60, 90]) {
  pose({ hips });
  put('joints_hips' + hips, Float64Array.from(joints()));
  trousers('hips' + hips);
}
const frames = 40, lowering = [];
for (let i = 1; i <= frames; i++) {
  const up = 1 - i / frames;
  pose({ arms: 45 * up, led: [up, up] });
  lowering.push(...joints());
}
put('joints_lowering', Float32Array.from(lowering));

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'figure.bin'), Buffer.concat(chunks));
writeFileSync(join(out, 'figure.json'), JSON.stringify({ family, joints: bones.map(b => b.name), arrays }));
