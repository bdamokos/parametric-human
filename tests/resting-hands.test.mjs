// Hands at rest where they hold on to clothes: thumbs hooked in a waistband or
// a pocket, and the hands of somebody who leans back on a sofa. Measured on the
// meshes as drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife, createPocketHands } from 'parametric-human/solvers';
import { planStanding } from '../src/solvers/ways-to-stand.mjs';
import { planLounging } from '../src/solvers/lounging.mjs';
import { daily, places, smooth } from './support/continuity.mjs';
import { eachFace } from './support/clearance.mjs';

const bases = process.env.HUMAN_BASES, skip = bases ? false : 'set HUMAN_BASES to a folder with built bases';
const dressed = async (sex, recipe) => assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), recipe);
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const drawnClothes = human => human.lod[0].filter(mesh => mesh.visible && (mesh.material.name.startsWith('Garment_') || mesh.name.startsWith('Pocket_')));
// How many layers of cloth lie over a joint, seen straight out from the middle of the body.
function covers(human, name) {
  human.root.updateMatrixWorld(true);
  // The tip of a thumb is well past its last joint.
  const from = at(human, name), on = name.replace('thumb_03', 'thumb_02');
  if (on !== name) from.addScaledVector(from.clone().sub(at(human, on)), .6);
  const hip = at(human, 'pelvis'), ray = new Ray(from, new Vector3(from.x - hip.x, 0, from.z - hip.z).normalize()), hit = new Vector3();
  let count = 0;
  for (const mesh of drawnClothes(human)) eachFace(mesh, ([a, b, c]) => { if (ray.intersectTriangle(a, b, c, false, hit) && hit.distanceTo(from) < .08) count++; });
  return count;
}
const stitches = human => human.lod.flat().filter(mesh => mesh.material.name.startsWith('Garment_') && !mesh.name.startsWith('Pocket_')).map(({ geometry }) => geometry.attributes.position.array.slice());

// A thumb that lies on top of the cloth, fingers that went in with it, and a
// waistband that stays stretched once the hands are gone.
test('a hooked thumb is under the edge with the fingers outside, and lets go without a trace', { skip }, async () => {
  for (const [sex, name, ...wardrobe] of [['male', 'waistband', 'western_shirt', 'chinos'], ['female', 'front', 'breton', 'jeans']]) {
    const human = await dressed(sex, { age: 35, wardrobe });
    human.setPose({});
    const before = stitches(human), hands = createPocketHands(human);
    assert.ok(hands.hooks('left').includes(name), wardrobe + ' offers ' + hands.hooks('left'));
    hands.set({ left: { pocket: name, thumb: 'hook' }, right: { pocket: name, thumb: 'hook' } });
    for (const pose of [{}, { joints: { hip_l: { raise: 14 }, knee_l: { flex: 12 } } }]) {
      human.setPose(pose);
      hands.apply();
      for (const side of ['l', 'r']) {
        assert.ok(covers(human, 'thumb_03_' + side) > 0, `${wardrobe}: the ${side} thumb is not under the cloth`);
        for (const finger of ['index_02_', 'middle_02_', 'ring_02_']) assert.equal(covers(human, finger + side), 0, `${wardrobe}: ${finger}${side} is under the cloth`);
      }
    }
    hands.set({ left: null, right: null }).apply();
    human.setPose({});
    stitches(human).forEach((array, i) => assert.equal(array.findIndex((x, k) => x !== before[i][k]), -1, 'array ' + i + ' has not gone back'));
    hands.dispose();
    human.dispose();
  }
});

// A thumb hooked into thin air, or into the seam at the waist of a dress.
test('clothes without an edge for a thumb offer none', { skip }, async () => {
  const human = await dressed('female', { age: 32, wardrobe: ['wrap_dress'] }), hands = createPocketHands(human);
  assert.deepEqual(hands.hooks('left'), []);
  assert.throws(() => hands.set({ left: { thumb: 'hook' } }).apply(), RangeError);
  human.dispose();
});

// Hands that jump into the waistband, or let go when the weight moves to the other leg.
test('hooked thumbs come without a jump and stay while the stance changes', { skip }, async () => {
  const human = await dressed('male', { age: 38, wardrobe: ['western_shirt', 'chinos'] }), pose = { surfaceY: 0 };
  const life = createIdleLife({ seed: 3, standing: planStanding(human, { seed: 3, uses: ['hooked'] }) }), show = t => { human.setPose(life.sample(t, { pose }).pose); human.root.updateMatrixWorld(true); };
  let from = 0;
  while (from < 120 && !life.sample(from, { pose }).handUse) from += .25;
  assert.ok(from < 120, 'the hands are never hooked');
  smooth('hooked', t => { show(t); return places(human); }, { ...daily, from: Math.max(0, from - .5), to: from + 4, step: 1 / 15, jump: 2e-3 });
  // Seen from the hips, the hand stays where it is.
  const seat = () => human.bones.pelvis.worldToLocal(at(human, 'hand_l'));
  show(from + 4);
  const first = seat(), hip = at(human, 'pelvis');
  let far = 0, sway = 0;
  for (let t = from + 4; t < from + 9; t += .5) { if (!life.sample(t, { pose }).handUse) break; show(t); far = Math.max(far, seat().distanceTo(first)); sway = Math.max(sway, at(human, 'pelvis').distanceTo(hip)); }
  assert.ok(far < .02, `the hand slides ${(100 * far).toFixed(1)} cm on the hip`);
  human.dispose();
});

const sofa = { seat: .43, depth: .56, lean: 14, give: .06, height: .42 };
// Hands beside the pocket, before the face or inside the head instead of behind it.
test('on a sofa the hands rest in the pockets, on the waistband and behind the head', { skip }, async () => {
  const human = await dressed('male', { age: 38, wardrobe: ['western_shirt', 'chinos'] });
  const rest = arms => { const plan = planLounging(human, { sofa, arms, legs: 'stretched' }); assert.equal(plan.arms, arms); human.setPose(plan.pose); human.root.updateMatrixWorld(true); };
  rest('pockets');
  for (const side of ['l', 'r']) assert.ok(covers(human, 'middle_02_' + side) > 0, side + ' hand is not in the pocket');
  rest('hooked');
  for (const side of ['l', 'r']) assert.ok(covers(human, 'thumb_03_' + side) > 0 && !covers(human, 'middle_02_' + side), side + ' thumb is not hooked in');
  // With hair in between.
  rest('behind_head');
  const head = human.bones.head, shell = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), skull = [], p = new Vector3(), { skinIndex, skinWeight, position } = shell.geometry.attributes, own = shell.skeleton.bones.indexOf(head);
  for (let i = 0; i < position.count; i += 3) if ([0, 1, 2, 3].some(k => skinIndex.getComponent(i, k) === own && skinWeight.getComponent(i, k) > .9)) skull.push(shell.getVertexPosition(i, p).applyMatrix4(shell.matrixWorld).clone());
  for (const side of ['l', 'r']) {
    const palm = at(human, 'middle_01_' + side), seen = head.worldToLocal(palm.clone()), gap = Math.min(...skull.map(q => q.distanceTo(palm)));
    assert.ok(seen.z < 0, side + ' hand is before the head');
    assert.ok(gap > .004 && gap < .07, `${side} hand is ${(1000 * gap).toFixed(0)} mm from the head`);
  }
  human.dispose();
});

// A back as straight as on a dining chair: the hips roll back further than the chest leans.
test('the back is round on a sofa', { skip }, async () => {
  const human = await dressed('female', { age: 32, wardrobe: ['breton', 'jeans'] });
  for (let seed = 0; seed < 4; seed++) {
    human.setPose(planLounging(human, { sofa, seed, legs: 'bent', arms: 'belly' }).pose);
    human.root.updateMatrixWorld(true);
    const [hip, waist, chest, neck] = ['pelvis', 'spine_02', 'spine_03', 'neck_01'].map(name => at(human, name)), lean = (a, b) => Math.atan2(a.z - b.z, b.y - a.y) * 180 / Math.PI;
    assert.ok(lean(hip, waist) - lean(chest, neck) > 15, `seed ${seed}: ${lean(hip, waist).toFixed(0)} degrees at the hips and ${lean(chest, neck).toFixed(0)} at the chest`);
  }
  human.dispose();
});

// An elbow in the air or inside the cushion, or a fist that stops short of the head.
test('on a sofa the head rests on a fist and the elbow on the backrest', { skip }, async () => {
  const human = await dressed('female', { age: 32, wardrobe: ['breton', 'jeans'] }), top = sofa.seat + sofa.height, skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), p = new Vector3();
  for (const [side, s, sign] of [['left', 'l', 1], ['right', 'r', -1]]) {
    human.setPose(planLounging(human, { sofa, arms: 'propped', legs: 'stretched', side, seed: 5 }).pose);
    human.root.updateMatrixWorld(true);
    const elbow = at(human, 'lowerarm_' + s), fist = at(human, 'middle_01_' + s), temple = human.bones.head.worldToLocal(fist.clone());
    assert.ok(elbow.y > top + .02 && elbow.y < top + .07, `${side} elbow ${((elbow.y - top) * 100).toFixed(1)} cm above the backrest`);
    assert.ok(elbow.z < -.06 && elbow.z > -.2, `${side} elbow at ${elbow.z.toFixed(2)} m`);
    assert.ok(sign * temple.x > .05 && temple.y > 0, side + ' fist is not beside the head');
    let gap = Infinity;
    const { skinIndex, skinWeight, position } = skin.geometry.attributes, own = skin.skeleton.bones.indexOf(human.bones.head);
    for (let i = 0; i < position.count; i++) if ([0, 1, 2, 3].some(k => skinIndex.getComponent(i, k) === own && skinWeight.getComponent(i, k) > .9)) gap = Math.min(gap, skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).distanceTo(fist));
    assert.ok(gap > .006 && gap < .035, `${side} knuckle is ${(1000 * gap).toFixed(0)} mm from the head`);
  }
  assert.throws(() => planLounging(human, { sofa: { ...sofa, height: .26 }, arms: 'propped', legs: 'stretched' }), /Use backrest/);
  human.dispose();
});
