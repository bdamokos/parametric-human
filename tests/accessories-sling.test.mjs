// The arm sling and the pose that goes with it.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { slingArm } from 'parametric-human/solvers';
import { accessorySuite, poses } from './support/catalog.mjs';
import { crossings } from './support/clearance.mjs';
import { check } from './support/known.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// It needs an arm that lies in it. The tests below hold it to that pose.
accessorySuite([{ id: 'arm_sling' }], { inPoses: [] });

const worn = human => [...new Set(human.lod.flat().filter(m => m.material.name.startsWith('Accessory_arm_sling_')))];
const positions = human => worn(human).map(m => m.geometry.attributes.position.array.slice());
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());

test('the sling takes a side and a style and refuses others', () => {
  const base = syntheticHuman();
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'arm_sling', side: 'front' }] }), /side/);
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'arm_sling', style: 'cape' }] }), /style/);
  const human = assembleHuman(base, {});
  assert.throws(() => slingArm(human, { side: 'both' }), /side/);
  assert.throws(() => slingArm(human, { height: .3 }), /height/);
  human.dispose();
});

test('the sling moves with the chest and is only fitted again when the arm moves against it', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'trousers'], accessories: ['arm_sling'] });
  const pose = slingArm(human, {}, { surfaceY: 0 }), step = raise => ({ ...pose, joints: { ...pose.joints, shoulder_l: { ...pose.joints.shoulder_l, raise: pose.joints.shoulder_l.raise + raise } } });
  human.setPose(pose);
  const first = positions(human);
  human.setPose({ ...pose, root: { yaw: 40, x: 1 } });
  positions(human).forEach((array, i) => assert.deepEqual(array, first[i]));
  human.setPose(step(6));
  assert.ok(positions(human).some((array, i) => array.some((v, k) => Math.abs(v - first[i][k]) > .002)));
  human.dispose();
});

test('the arm lies in the sling where clothes move with the joints alone', () => {
  for (const level of ['crowd', { name: 'live', motion: 'joints' }]) {
    const human = assembleHuman(syntheticHuman(), { level, wardrobe: ['basic_top', 'trousers'], accessories: ['arm_sling'] }), p = new Vector3();
    human.setPose(slingArm(human, {}, { surfaceY: 0 }));
    human.root.updateMatrixWorld(true);
    const middle = at(human, 'lowerarm_l').lerp(at(human, 'hand_l'), .5), away = new Vector3();
    let count = 0;
    for (const mesh of worn(human).filter(({ name }) => /cloth/.test(name))) for (let i = 0; i < mesh.geometry.attributes.position.count; i++, count++) away.add(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
    assert.ok(count && away.divideScalar(count).distanceTo(middle) < .08, `the middle of the pouch is ${away.distanceTo(middle)} m from that of the forearm`);
    human.dispose();
  }
});

test('no pose tears the sling', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'trousers'], accessories: ['arm_sling'] }), p = new Vector3();
  for (const [name, pose] of [...Object.entries(poses), ['straight', { joints: { shoulder_l: { raise: 90 }, elbow_l: { flex: 0 } } }], ['bent', { joints: { shoulder_l: { raise: 40 }, elbow_l: { flex: 140 } } }]]) {
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    const wrist = at(human, 'hand_l');
    for (const mesh of worn(human)) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      const far = mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).distanceTo(wrist);
      assert.ok(far < 1.3, `${mesh.name} is ${far} m from the wrist, ${name}`);
    }
  }
  human.dispose();
});

const folder = process.env.HUMAN_BASES, files = folder ? (await readdir(folder)).filter(file => /^(female|male)_base\.glb$/.test(file)) : [];
const heavy = { morphs: { weight: 1, body_fat_soft: 1 } }, seated = { seat: true, joints: Object.fromEntries(['l', 'r'].flatMap(s => [['hip_' + s, { raise: 88, abduct: 6 }], ['knee_' + s, { flex: 88 }]])) };
for (const file of files) test(file + ' rests the arm in the sling, clear of skin and clothes', async t => {
  const base = await loadHuman(join(folder, file));
  for (const [top, identity, rest, side] of [['basic_top', {}, { surfaceY: 0 }, 'left'], ['oxford_shirt', heavy, seated, 'left'], ['jacket', heavy, { surfaceY: 0 }, 'right'], ['jacket', { build: 'lean' }, seated, 'left']]) {
    const human = assembleHuman(base, { wardrobe: [top, 'trousers'], accessories: [{ id: 'arm_sling', side: side[0] }], ...identity }), s = side[0];
    const pose = slingArm(human, { side }, rest), about = [top, JSON.stringify(identity), side].join(' ');
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    const up = at(human, 'hand_' + s).y - at(human, 'lowerarm_' + s).y;
    assert.ok(up > .01 && up < .08, `the hand is ${up} m above the elbow, ${about}`);
    assert.ok(pose.joints['elbow_' + s].flex > 75 && pose.joints['elbow_' + s].flex < 115, `the elbow is bent by ${pose.joints['elbow_' + s].flex}, ${about}`);
    for (const level of [0, 1]) {
      human.setLOD(level);
      const deep = crossings(human.lod[level].filter(m => /^(Human_skin$|Garment_)/.test(m.material.name)), worn(human)).reduce((most, { depth }) => Math.max(most, depth), 0);
      await check(t, deep < (level ? .008 : .0012), `the sling goes ${(1000 * deep).toFixed(1)} mm deep at LOD${level}, ${about}`);
    }
    human.dispose();
  }
});

test('the pouch goes round the sleeve of a puffer jacket', { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { family: 'male', level: 'live', wardrobe: ['puffer_jacket', 'trousers'], accessories: ['arm_sling'] }), p = new Vector3(), line = new Line3();
  human.setPose(slingArm(human, {}, { surfaceY: 0 }));
  human.root.updateMatrixWorld(true);
  line.set(at(human, 'lowerarm_l'), at(human, 'hand_l'));
  const pouch = worn(human).find(({ name }) => /cloth/.test(name));
  let far = 0;
  for (let i = 0; i < pouch.geometry.attributes.position.count; i++) {
    pouch.getVertexPosition(i, p).applyMatrix4(pouch.matrixWorld);
    far = Math.max(far, line.closestPointToPoint(p, true, new Vector3()).distanceTo(p));
  }
  assert.ok(far < .19, `the cloth lies up to ${far} m from the forearm`);
  human.dispose();
});
