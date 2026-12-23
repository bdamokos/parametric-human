import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

const at = (h, name) => h.bones[name].getWorldPosition(new Vector3());
const span = (h, a, b) => at(h, a).distanceTo(at(h, b));
const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} instead of ${b}`);

test('proportions reject unknown segments, axes and sizes', () => {
  const base = syntheticHuman(), make = proportions => () => assembleHuman(base, { proportions }).dispose();
  assert.throws(make({ tail: 1.1 }), /Unknown body segment tail/);
  assert.throws(make({ thigh: { width: 1.1 } }), /thigh has no width/);
  assert.throws(make({ thigh: 3 }), RangeError);
  assert.throws(make({ thigh: '1.1' }), TypeError);
  assert.throws(make([1]), TypeError);
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  const base = await loadHuman(join(folder, file));
  const pose = { surfaceY: 0, joints: { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 } } };
  const morphs = { weight: .4, height_delta: -.5, shoulder_width: .5 };

  test(file + ' neutral proportions change nothing', () => {
    const plain = assembleHuman(base, { morphs, pose }), neutral = assembleHuman(base, { morphs, pose, proportions: { thigh: 1, hand: { length: 1 } } });
    plain.lod.flat().forEach((mesh, i) => {
      assert.deepEqual(neutral.lod.flat()[i].morphTargetDictionary, mesh.morphTargetDictionary);
      assert.deepEqual(fittedPositions(neutral.lod.flat()[i]), fittedPositions(mesh));
    });
    for (const name in plain.bones) assert.deepEqual(neutral.bones[name].matrixWorld.elements, plain.bones[name].matrixWorld.elements, name);
    plain.dispose();
    neutral.dispose();
  });

  test(file + ' every segment takes its own size and the skin follows its joint', () => {
    const plain = assembleHuman(base, { morphs, pose });
    const factors = { neck: { height: 1.1 }, shoulders: 1.1, upperarm: { length: .85 }, forearm: { length: 1.15, girth: 1.1 }, hand: 1.12, thigh: { length: 1.2 }, shin: { length: .9 }, foot: { length: 1.1 }, pelvis: { width: 1.1 } };
    const human = assembleHuman(base, { morphs, pose, proportions: factors });
    for (const side of ['l', 'r']) {
      const ratio = (a, b) => span(human, a + side, b + side) / span(plain, a + side, b + side);
      near(ratio('upperarm_', 'lowerarm_'), .85, 1e-4, 'upper arm');
      near(ratio('lowerarm_', 'hand_'), 1.15, 1e-4, 'forearm');
      near(ratio('thigh_', 'calf_'), 1.2, 1e-4, 'thigh');
      near(ratio('calf_', 'foot_'), .9, 1e-4, 'shin');
      // Every joint below the wrist belongs to the hand, whatever its name.
      human.bones['hand_' + side].traverse(bone => {
        if (bone.isBone && bone.parent.name !== 'hand_' + side && bone.name !== 'hand_' + side) {
          near(ratio(bone.name.slice(0, -1), bone.parent.name.slice(0, -1)), 1.12, 1e-4, bone.name);
        }
      });
      near(span(human, 'head', 'eye_' + side), span(plain, 'head', 'eye_' + side), 1e-6, 'eye');
    }
    near(span(human, 'thigh_l', 'thigh_r') / span(plain, 'thigh_l', 'thigh_r'), 1.1, 1e-4, 'hips');
    // The head keeps its shape: its skin moves with its joint. The lips find
    // their rest on the teeth once more, to a twentieth of a millimetre.
    const [a, b] = [plain, human].map(h => fittedPositions(h.lod[0][0])), { skinIndex, skinWeight } = base.scene.getObjectByName('LOD0_body').geometry.attributes;
    const head = human.skeleton.bones.findIndex(bone => bone.name === 'head'), shift = human.meta.jointOffsets.proportions.head;
    let count = 0;
    for (let i = 0; i < skinIndex.count; i++) {
      if (skinIndex.getX(i) !== head || skinWeight.getX(i) < .9999) continue;
      count++;
      for (let k = 0; k < 3; k++) near(b[3 * i + k] - a[3 * i + k], shift[k], 5e-5, 'head skin');
    }
    assert.ok(count > 1000);
    // Stature is the bind height, and the soles stay on the floor in both.
    const range = points => [1, 1].map((_, k) => points.reduce((v, y, i) => i % 3 === 1 ? Math[k ? 'max' : 'min'](v, y) : v, k ? -Infinity : Infinity));
    const [low, high] = [range(a), range(b)];
    near(high[0], low[0], 1e-6, 'soles');
    near(high[1] - low[1], human.nativeHeight - plain.nativeHeight, 1e-5, 'stature');
    near(human.state.offset, plain.state.offset, .01, 'grounding');
    plain.dispose();
    human.dispose();
  });

  test(file + ' normals stay on the stretched surface', () => {
    const human = assembleHuman(base, { proportions: { chest: { width: 1.3, depth: .8 }, thigh: { girth: 1.3 }, foot: { height: 1.3 } } });
    const mesh = human.lod[0][0], { geometry } = mesh, p = fittedPositions(mesh), index = (geometry.userData.fullIndex ?? geometry.index).array;
    const sum = new Float32Array(p.length), v = [new Vector3(), new Vector3(), new Vector3()], n = new Vector3(), m = new Vector3();
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = v.map((w, j) => w.fromArray(p, 3 * index[k + j]));
      n.subVectors(b, a).cross(m.subVectors(c, a));
      for (let j = 0; j < 3; j++) for (let e = 0; e < 3; e++) sum[3 * index[k + j] + e] += n.getComponent(e);
    }
    let off = 0;
    const k = mesh.morphTargetDictionary.proportions, { normal } = geometry.attributes, tilt = geometry.morphAttributes.normal[k];
    for (let i = 0; i < normal.count; i++) {
      n.fromBufferAttribute(normal, i).add(m.fromBufferAttribute(tilt, i)).normalize();
      if (n.dot(m.fromArray(sum, 3 * i).normalize()) < .8) off++;
    }
    assert.ok(off < normal.count * .03, off + ' of ' + normal.count + ' normals point away from their surface');
    human.dispose();
  });
}
test('the contract lists every segment with existing joints', () => {
  const joints = Object.keys(contract.skeleton.bones);
  for (const [name, { joints: own, axes }] of Object.entries(contract.proportions.segments)) {
    for (const joint of own) assert.ok(joints.includes(joint) || joints.includes(joint + '_l'), name + ' ' + joint);
    assert.ok(Array.isArray(axes));
  }
});
