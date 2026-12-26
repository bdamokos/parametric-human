// Clothed people at a toilet, a basin and a wall bowl.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planFixture } from '../src/solvers/fixtures.mjs';
import { gapBetween, lyingDouble } from '../src/solvers/lying-body.mjs';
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
  if (sex === 'male') {
    const { pose } = planFixture(human, { fixture: 'toilet', way: 'squat', seat: .5, stool: .25 });
    show(human, pose);
    for (const [s, sign] of [['l', 1], ['r', -1]]) {
      const elbow = sign * at(human, 'lowerarm_' + s).x;
      const outside = Math.max(sign * at(human, 'upperarm_' + s).x, sign * at(human, 'calf_' + s).x);
      assert.ok(elbow - outside < .09, `elbow ${s} flares ${(1000 * (elbow - outside)).toFixed(0)} mm past the knee and shoulder`);
    }
  }
  for (const rim of [.75, .9]) {
    const { pose, place, size } = planFixture(human, { fixture: 'basin', rim });
    show(human, pose);
    const hands = middle(human, 'middle_01');
    const nozzle = place.front + .45 * size.depth;
    const trunk = middle(human, 'upperarm').sub(middle(human, 'thigh'));
    const lean = Math.atan2(trunk.z, trunk.y) * 180 / Math.PI;
    assert.ok(lean > 10 && lean < (rim < .8 ? 38 : 28), `the trunk leans ${lean.toFixed(1)} degrees at the basin`);
    assert.ok(hands.y > rim - .065 && hands.y < rim + .065, `the hands are ${hands.y - rim} m from the rim height`);
    assert.ok(Math.abs(hands.z - nozzle) < .065, `the hands are ${hands.z - nozzle} m from the spout`);
    assert.throws(() => planFixture(human, { fixture: 'basin', rim, wall: .5 }), /needs/);
  }
  const { pose, place, size: bowl } = planFixture(human, { fixture: 'wall_bowl' });
  show(human, pose);
  const apart = at(human, 'middle_01_l').distanceTo(at(human, 'middle_01_r'));
  assert.ok(apart < .065, `the hands are ${apart} m apart`);
  assert.ok(Math.abs(at(human, 'foot_l').z - at(human, 'foot_r').z) > .04, 'the feet stand at different depths');
  assert.ok(Math.abs(middle(human, 'thigh').x - middle(human, 'foot').x) > .025, 'the hips load one foot more than the other');
  assert.ok(middle(human, 'middle_01').y < middle(human, 'thigh').y, 'the hands relax below the hips');
  const height = at(human, 'pelvis').y;
  show(human, { surfaceY: 0 });
  const body = lyingDouble(human);
  const { surfaceY, ...arms } = pose;
  body.pose(arms);
  // The rim is an oval, so the nearest cloth need not be in the middle.
  let room = Infinity;
  for (const part of ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']) {
    const { points } = body.clouds[part];
    for (let i = 0; i < points.length; i += 3) {
      const below = bowl.rim - (points[i + 1] + height - body.at('pelvis').y);
      if (below > -.01 && below < .12) for (let turn = 0; turn < Math.PI; turn += .1) {
        room = Math.min(room, Math.hypot(points[i] - bowl.width / 2 * Math.cos(turn), points[i + 2] - place.front - bowl.depth / 2 * (1 - Math.sin(turn))));
      }
    }
  }
  assert.ok(room > .03 && room < .08, `the trousers are ${(1000 * room).toFixed(0)} mm from the rim`);
  for (const s of ['l', 'r']) {
    const wrist = body.at('hand_' + s), bend = wrist.clone().sub(body.at('lowerarm_' + s)).angleTo(body.at('middle_01_' + s).sub(wrist)) * 180 / Math.PI;
    assert.ok(bend < 38, `the wrist ${s} hangs at ${bend.toFixed(0)} degrees`);
  }
  for (const [s, other] of [['l', 'r'], ['r', 'l']]) {
    const fingers = body.clouds['fingers_' + s];
    const gap = Math.min(...['hand_', 'fingers_'].map(part => gapBetween(fingers, null, body.clouds[part + other])));
    assert.ok(gap > -.008, `the fingers on ${s} are ${(-1000 * gap).toFixed(1)} mm inside the other hand`);
  }
  human.dispose();
});
