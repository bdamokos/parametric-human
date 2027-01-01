// Free arms of a seated figure lie on its lap: near enough on any skeleton,
// and with every finger down on what a dressed base wears.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers';
import { fitWorkwear, registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { syntheticHuman } from './support/synthetic.mjs';

const legs = { hip_l: { raise: 84, abduct: 8 }, hip_r: { raise: 84, abduct: 8 }, knee_l: { flex: 84 }, knee_r: { flex: 84 } };
const seated = (more = {}, joints = {}) => ({ seat: true, surfaceY: .45, ...more, joints: { ...legs, ...joints } });
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const pose = (human, entry) => (human.setPose(entry), human.root.updateMatrixWorld(true), human.skeleton.bones.map(b => [...b.quaternion]));
// Where a hand is over its thigh, in metres up from the line between hip and
// knee, and as a share of the way to the knee.
function over(human, s) {
  const hip = at(human, 'thigh_' + s), line = at(human, 'calf_' + s).sub(hip), hand = at(human, 'hand_' + s).sub(hip), along = hand.dot(line) / line.lengthSq();
  const off = hand.addScaledVector(line, -along);
  return { along, up: off.y, aside: Math.abs(off.x) };
}

const human = assembleHuman(syntheticHuman());

test('free arms of a seated figure come to the lap, whatever it did before', () => {
  const first = pose(human, seated());
  for (const s of ['l', 'r']) {
    const { along, up, aside } = over(human, s);
    assert.ok(along > .35 && along < .75 && up > .05 && up < .2 && aside < .08, s + ' hand on its thigh: ' + [along, up, aside]);
  }
  pose(human, { joints: { shoulder_l: { raise: 150 }, spine: { lean: 30, twist: 20 } } });
  pose(human, seated({}, { hip_l: { raise: 70 } }));
  pose(human, seated()).forEach((q, i) => q.forEach((x, k) => assert.ok(Math.abs(x - first[i][k]) < 1e-6, human.skeleton.bones[i].name + ' depends on the pose before')));
});

test('a breath or a nod leaves the hands where they lie', () => {
  pose(human, seated());
  const before = [at(human, 'middle_03_l'), at(human, 'middle_03_r')], head = at(human, 'head');
  pose(human, seated({}, { spine: { lean: 1.5, twist: 1 }, head: { pitch: 10 } }));
  assert.ok(at(human, 'head').distanceTo(head) > .005);
  ['l', 'r'].forEach((s, i) => assert.ok(at(human, 'middle_03_' + s).distanceTo(before[i]) < 2e-4, s + ' slid'));
});

test('a beat lifts the hand off the lap and never presses it in', () => {
  pose(human, seated());
  const rest = at(human, 'hand_l').y, other = at(human, 'hand_r');
  const height = flex => (pose(human, seated({ armOffset: { left: { elbow_l: { flex } } } })), at(human, 'hand_l').y);
  assert.ok(height(25) > rest + .05);
  assert.ok(at(human, 'hand_r').distanceTo(other) < 1e-6);
  assert.ok(height(-25) > rest - 1e-6);
});

test('arms the caller sets, and those over steep thighs, stay off the lap', () => {
  pose(human, seated({}, { shoulder_l: { abduct: 0 } }));
  assert.ok(at(human, 'hand_l').y < at(human, 'lowerarm_l').y - .15, 'a set arm hangs');
  assert.ok(over(human, 'r').up > .05);
  const steep = { hip_l: { raise: 25 }, hip_r: { raise: 25 }, knee_l: { flex: 25 }, knee_r: { flex: 25 } };
  pose(human, { seat: true, joints: steep });
  for (const s of ['l', 'r']) assert.ok(at(human, 'hand_' + s).y < at(human, 'lowerarm_' + s).y - .15, s + ' hangs beside a high perch');
});

// How far the palm and each finger are above whatever the figure wears on its
// lap, the tail of a shirt or coat included. Vertical rays against the dressed
// meshes, apart from the solver.
function gaps(human, level = 0) {
  const names = human.skeleton.bones.map(b => b.name), lap = [], hands = {}, p = new Vector3();
  for (const mesh of human.lod[level]) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes, order = mesh.geometry.index?.array;
    if (!mesh.isSkinnedMesh || !mesh.visible || !order || !position) continue;
    const joint = i => { let k = 0; for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, k)) k = j; return names[skinIndex.getComponent(i, k)]; };
    const seen = new Map(), read = i => seen.get(i) ?? seen.set(i, { joint: joint(i), at: mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).clone() }).get(i);
    for (let i = 0; i < order.length; i += 3) {
      const corners = [read(order[i]), read(order[i + 1]), read(order[i + 2])];
      if (corners.some(c => /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(c.joint))) continue;
      const [a, b, c] = corners.map(c => c.at);
      lap.push({ a, b, c, x: [Math.min(a.x, b.x, c.x), Math.max(a.x, b.x, c.x)], z: [Math.min(a.z, b.z, c.z), Math.max(a.z, b.z, c.z)] });
    }
    if (mesh.material.name === 'Human_skin') for (const { joint, at } of seen.values()) {
      const key = joint.match(/^(?:hand|(?:thumb|index|middle|ring|pinky)_03)_[lr]$/)?.[0];
      if (key) (hands[key] ??= []).push(at);
    }
  }
  const ray = new Ray(new Vector3(), new Vector3(0, -1, 0)), hit = new Vector3();
  return Object.entries(hands).map(([name, points]) => {
    const [west, east, back, front] = ['x', 'z'].flatMap(k => [Math.min, Math.max].map(end => points.reduce((e, q) => end(e, q[k]), points[0][k])));
    const near = lap.filter(({ x, z }) => x[0] <= east && x[1] >= west && z[0] <= front && z[1] >= back);
    const all = points.map(q => {
      let gap = Infinity;
      ray.origin.copy(q).y += .06;
      for (const { a, b, c, x, z } of near) if (x[0] <= q.x && q.x <= x[1] && z[0] <= q.z && q.z <= z[1] && ray.intersectTriangle(a, b, c, false, hit)) gap = Math.min(gap, q.y - hit.y);
      return gap;
    });
    return { name, gap: Math.min(...all) };
  });
}

const bases = process.env.HUMAN_BASES;
if (bases) for (const [family, recipe] of [
  ['female', { wardrobe: ['scrub_top', 'scrub_trousers', { id: 'lab_coat', closed: false }, 'court_sneaker'] }],
  ['male', { wardrobe: ['oxford_shirt', 'jeans', 'derby'], accessories: ['bib_apron'] }],
]) test(family + ' rests on the outer panels of the seated workwear', async t => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(bases, family + '_base.glb')), { family, level: 'live', ...recipe });
  t.after(() => human.dispose());
  const motion = createGarmentMotion(human), { skeleton } = human;
  for (const level of [0, 1]) {
    human.setLOD(level);
    human.setPose({});
    evaluateSitToStandPose(skeleton, planSitToStand({ skeleton }), 0);
    motion.reset();
    motion.settle();
    fitWorkwear(human);
    human.root.updateMatrixWorld(true);
    const found = gaps(human, level);
    assert.equal(found.length, 12);
    for (const { name, gap } of found) assert.ok(gap > -.004, name + ' under the cloth at LOD' + level + ' by ' + -gap);
    for (const s of ['l', 'r']) assert.ok(found.some(({ name, gap }) => name.endsWith('_' + s) && gap < .004), s + ' hand floats');
  }
});

if (!bases) test('hands lie on dressed laps', { skip: 'set HUMAN_BASES to a folder of generated bases' }, () => {});
else for (const [file, recipe, past = {}] of [
  // The sleeve of a coat ends at the base of the thumb. Its cuff lies between wrist
  // and thigh, so the hand tips on to its fingers and thumb and the palm is 9.5 mm up.
  ['male', { wardrobe: ['oxford_shirt', 'chinos', 'jacket'] }, { hand_l: .0105, hand_r: .0105 }],
  // The cuff lies between wrist and thigh here too: the right palm is 6 mm up over
  // the foot of the pouch, on its fingers and thumb.
  ['female', { build: 'broad', wardrobe: ['hoodie', 'jeans'] }, { hand_r: .007 }],
  // The thumbs reach past the tail of this shirt, which ends about 3 cm behind their tips,
  // and stay straight over the skirt where that dips between the thighs.
  ['female', { wardrobe: ['oxford_shirt', 'pleated_skirt'] }, { thumb_03_l: .025, thumb_03_r: .025 }],
]) test(`${file} in ${recipe.wardrobe.at(-1)} lays palms and fingers on the lap`, async t => {
  const human = assembleHuman(await loadHuman(join(bases, file + '_base.glb')), { level: 'live', ...recipe });
  t.after(() => human.dispose());
  for (const lean of [0, 12]) {
    human.setPose(seated({}, { spine: { lean } }));
    human.root.updateMatrixWorld(true);
    const found = gaps(human);
    assert.equal(found.length, 12);
    for (const { name, gap } of found) assert.ok(gap > -.004 && gap < (past[name] ?? (lean ? .02 : .004)), `${name} ${(1000 * gap).toFixed(1)} mm above the lap, leaning ${lean}`);
  }
});
