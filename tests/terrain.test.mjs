import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { SURFACES, createTerrainStance, createTerrainWalk, readTerrain } from 'parametric-human/solvers/terrain';
import { planFootsteps } from 'parametric-human/solvers';
import { places, smooth, walking } from './support/continuity.mjs';
import { soleGap } from './support/soles.mjs';

const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' };
const adult = async (t, family, recipe) => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['basic_top', 'trousers', 'shoes'], ...recipe });
  t.after(() => human.dispose());
  return human;
};
const tan = degrees => Math.tan(degrees * Math.PI / 180);
const slope = (ahead, across) => (x, z) => ({ y: tan(ahead) * z + tan(across) * x, normal: { x: -tan(across), y: 1, z: -tan(ahead) } });

test('terrain is read from a height or a sample, and a poor one is refused', () => {
  const sand = readTerrain((x, z) => ({ y: .1 * z, friction: z > 1 ? .2 : undefined }), { surface: 'sand', mass: 105 });
  assert.equal(sand.at(0, 1).height, .1);
  assert.equal(sand.at(0, 2).friction, .2);
  assert.equal(sand.at(0, 0).friction, SURFACES.sand.friction);
  assert.ok(sand.at(0, 0).sink > readTerrain(() => 0, { surface: 'sand' }).at(0, 0).sink);
  assert.throws(() => readTerrain(), /sample/);
  assert.throws(() => readTerrain(() => 0, { surface: 'lava' }), /lava/);
  assert.throws(() => readTerrain(() => 0, { surface: { compliance: 0, grip: 1 } }), /grip/);
  assert.throws(() => readTerrain(() => ({ y: 0, compliance: -.1 })).at(0, 0), RangeError);
  assert.throws(() => readTerrain(() => NaN).at(0, 0));
  assert.throws(() => createTerrainStance({ meta: { stage: 'child' } }, { sample: () => 0 }), /adult/);
  assert.throws(() => createTerrainWalk({ meta: {} }, { sample: () => 0 }), /adult/);
});

test('slippery ground shortens the steps of any planner', () => {
  const plan = surface => planFootsteps({ legLength: .85, targetPos: { x: 0, z: 5 }, variability: 0, ground: readTerrain(() => 0, { surface }) });
  const step = ({ steps }) => steps[3].to.position.z - steps[3].from.position.z;
  assert.ok(step(plan('ice')) < .7 * step(plan('firm')));
});

for (const family of ['female', 'male']) test('the shoes of a ' + family + ' lie on slopes, a kerb and stones', needs, async t => {
  const human = await adult(t, family);
  const stones = (x, z) => .018 * Math.sin(17 * x + 1) * Math.cos(15 * z);
  for (const [name, sample] of Object.entries({ uphill: slope(12, 0), downhill: slope(-12, 0), camber: slope(0, 9), kerb: (_, z) => z > 1.3 ? .16 : 0, stones })) {
    const walk = createTerrainWalk(human, { sample, targetPos: { x: 0, z: 2.6 }, variability: 0 }), { plan } = walk;
    for (let i = 0; i <= 60; i++) {
      const t = walk.duration * i / 60, frame = walk.sample(t);
      for (const side of ['left', 'right']) {
        const gap = soleGap(human, side, frame.feet[side], walk.ground);
        assert.ok(gap > -.002, name + ': the ' + side + ' shoe is ' + (-1000 * gap).toFixed(1) + ' mm in the ground at ' + t.toFixed(2) + ' s');
        const carries = !plan.steps.some(step => step.side === side && t > step.lift - .02 && t < step.land + .02);
        if (carries) assert.ok(gap < .003, name + ': the ' + side + ' shoe hovers ' + (1000 * gap).toFixed(1) + ' mm at ' + t.toFixed(2) + ' s');
      }
    }
    walk.dispose();
    assert.throws(() => walk.sample(0), /disposed/);
  }
});

test('sand gives under the heel and ice makes a walker careful', needs, async t => {
  const human = await adult(t, 'female'), read = surface => {
    const walk = createTerrainWalk(human, { sample: () => 0, surface, targetPos: { x: 0, z: 4.5 }, variability: 0 }), step = walk.plan.steps[4];
    let strike = -Infinity;
    for (let i = -5; i <= 5; i++) strike = Math.max(strike, walk.sample(step.land + .01 * i).feet[step.side].pitch);
    walk.sample(step.land + .45 * step.duration);
    const at = name => human.bones[name + '_' + step.side[0]].getWorldPosition(new Vector3());
    return { step: step.to.position.z - step.from.position.z, strike, tilt: at('foot').y - at('ball').y, heel: at('foot').y };
  };
  const [firm, sand, ice] = ['firm', 'sand', 'ice'].map(read);
  assert.ok(firm.heel - sand.heel > .025 && firm.heel - sand.heel < .06, 'heel sinks ' + (firm.heel - sand.heel));
  assert.ok(firm.tilt - sand.tilt > .003, 'the heel goes deeper than the ball of the foot');
  assert.ok(ice.step < .7 * firm.step && ice.strike < .5 * firm.strike);
});

test('any pose stands on uneven ground and keeps its trunk and arms', needs, async t => {
  const human = await adult(t, 'male'), pose = { surfaceY: 0, joints: { hip_l: { abduct: 6 }, hip_r: { abduct: 6 }, shoulder_l: { raise: 60 }, elbow_l: { flex: 70 }, spine: { twist: 14 } } };
  const turn = name => human.bones[name].getWorldQuaternion(new Quaternion()), place = name => human.bones[name].getWorldPosition(new Vector3());
  const stand = (sample, options) => {
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    const before = { hand: turn('hand_l'), head: turn('head'), feet: ['foot_l', 'foot_r'].map(place), hips: place('pelvis') }, stance = createTerrainStance(human, { sample, ...options }), out = stance.conform();
    assert.ok(turn('hand_l').angleTo(before.hand) < 1e-4 && turn('head').angleTo(before.head) < 1e-4);
    return { ...out, before, ground: stance.ground };
  };
  const flat = stand(() => 0);
  assert.ok(place('pelvis').distanceTo(flat.before.hips) < .006);
  ['foot_l', 'foot_r'].forEach((name, i) => assert.ok(place(name).distanceTo(flat.before.feet[i]) < .006));
  for (const sample of [slope(14, 0), slope(-14, 0), slope(0, 12), x => x > 0 ? .16 : 0]) {
    const { feet, ground } = stand(sample);
    for (const side of ['left', 'right']) {
      assert.ok(Math.abs(soleGap(human, side, feet[side], ground)) < .002);
      assert.ok(place('foot_' + side[0]).distanceTo(feet[side].ankle) < 1e-3, 'the ' + side + ' leg reaches its foot');
    }
  }
  const kerb = stand(x => x > 0 ? .16 : 0);
  assert.ok(kerb.feet.left.kneeFlex > kerb.feet.right.kneeFlex + .5);
});

test('a terrain walk is smooth and does not remember what it showed', needs, async t => {
  const human = await adult(t, 'female'), walk = createTerrainWalk(human, { sample: (x, z) => .05 * Math.sin(2 * z) + .03 * x, surface: 'gravel', targetPos: { x: .3, z: 2 } });
  smooth('terrain', t => (walk.sample(t), human.root.updateMatrixWorld(true), places(human)), { to: walk.duration, step: 1 / 30, ...walking });
});
