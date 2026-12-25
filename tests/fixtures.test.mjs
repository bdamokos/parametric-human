// Clothed people at a toilet, a basin and a wall bowl.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planFixture } from '../src/solvers/fixtures.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const show = (human, pose) => (human.setPose(pose), human.root.updateMatrixWorld(true));
const middle = (human, name) => at(human, name + '_l').lerp(at(human, name + '_r'), .5);

test('nonsense is refused', () => {
  const human = assembleHuman(syntheticHuman());
  assert.throws(() => planFixture(human, { fixture: 'bath' }), /basin/);
  assert.throws(() => planFixture(human, { fixture: 'toilet', way: 'wash' }), /upright, squat/);
  assert.throws(() => planFixture(human, { fixture: 'toilet', rim: .8 }), /Unknown option rim/);
  assert.throws(() => planFixture(human, { fixture: 'toilet', seat: 42 }), /seat from/);
  assert.throws(() => planFixture(human, { fixture: 'toilet', root: { y: 1 } }), /Unknown option y/);
});

const folder = process.env.HUMAN_BASES, options = { skip: !folder && 'set HUMAN_BASES to the folder with the GLB files' };
// The lowest drawn point of the figure near a joint.
function lowest(human, name) {
  const from = at(human, name), p = new Vector3();
  let low = Infinity;
  for (const mesh of human.lod[0]) if (mesh.visible && mesh.isSkinnedMesh) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    if (Math.hypot(p.x - from.x, p.z - from.z) < .13 && p.y < from.y) low = Math.min(low, p.y);
  }
  return low;
}
for (const [sex, build, heightScale] of [['female', 'soft', .93], ['male', 'lean', 1.07]]) test(`a ${build} ${sex} figure is held by seat and floor and stays clear of the fixtures`, options, async () => {
  const human = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { build, heightScale, wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] });
  for (const [way, stool] of [['upright', 0], ['squat', .15]]) {
    const plan = planFixture(human, { fixture: 'toilet', way, stool, root: { x: 1, z: -2, yaw: .7 } });
    show(human, plan.pose);
    const hips = middle(human, 'thigh'), knees = middle(human, 'calf'), up = middle(human, 'upperarm').sub(hips), lean = Math.acos(up.y / up.length()) * 180 / Math.PI;
    assert.ok(Math.hypot(hips.x - 1, hips.z + 2) < .05, 'the hips are off their place');
    for (const s of ['l', 'r']) { const y = lowest(human, 'ball_' + s) - stool; assert.ok(Math.abs(y) < .006, `${way} foot ${s} is ${(1000 * y).toFixed(1)} mm off its support`); }
    if (way === 'squat') assert.ok(knees.y > hips.y + .02 && lean > 22 && lean < 38, `knees ${knees.y - hips.y} m over the hips, trunk ${lean} degrees`);
    else assert.ok(lean < 14, `upright leans ${lean} degrees`);
    for (const [side, s] of [['left', 'l'], ['right', 'r']]) assert.ok(at(human, 'foot_' + s).distanceTo(new Vector3().copy(plan.feet[side])) < .004, 'feet are not where the plan says');
  }
  for (const rim of [.75, .9]) {
    const { pose, place } = planFixture(human, { fixture: 'basin', rim });
    show(human, pose);
    const wrists = ['hand_l', 'hand_r'].map(name => at(human, name));
    for (const hand of wrists) assert.ok(hand.y > rim + .02 && hand.y < rim + .2, `a wrist ${hand.y - rim} m over the rim`);
    assert.ok(middle(human, 'middle_01').z > place.front + .04, 'the hands are not over the bowl');
    assert.throws(() => planFixture(human, { fixture: 'basin', rim, wall: .5 }), /needs/);
  }
  const { pose, place } = planFixture(human, { fixture: 'wall_bowl' });
  show(human, pose);
  const apart = at(human, 'middle_01_l').distanceTo(at(human, 'middle_01_r')), room = place.front - at(human, 'ball_l').z;
  assert.ok(apart < .16, `the hands are ${apart} m apart`);
  assert.ok(room > .08, `the bowl is ${room} m before the ball of the foot`);
  human.dispose();
});
