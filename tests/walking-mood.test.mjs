// A mood in a walk: what it changes, what stays with the ground, and how moods
// go together with each other, with age and with a weaker leg.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { evaluateLocomotionPose, groundStairs, planFootsteps, WALKING_MOODS } from 'parametric-human/solvers';
import { loadHuman } from 'parametric-human/node';
import { join } from 'node:path';
import { shortHeavy } from './support/catalog.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = bone => bone.getWorldPosition(new Vector3()), deg = 180 / Math.PI, targetPos = { x: 0, z: 8 };
const human = assembleHuman(syntheticHuman()), { skeleton, bones } = human;
const plan = (mood, more) => planFootsteps({ skeleton, targetPos, variability: 0, mood, ...more });

// One stride from the middle of the walk.
function gait(route, { skeleton, bones } = human) {
  const { land } = route.steps[4], stride = route.steps[6].land - land, out = { speed: route.speed, step: route.steps[5].advance, cadence: 60 / route.steps[5].duration };
  const arms = [], heads = [], shoulders = [], elbows = [], trunks = [];
  for (let i = 0; i < 24; i++) {
    evaluateLocomotionPose(skeleton, route, land + stride * i / 24);
    const elbow = at(bones.lowerarm_l), upper = elbow.clone().sub(at(bones.upperarm_l)), lower = at(bones.hand_l).sub(elbow);
    arms.push(Math.atan2(upper.z, -upper.y) * deg);
    elbows.push(upper.angleTo(lower) * deg);
    heads.push(-Math.asin(new Vector3(0, 0, -1).applyQuaternion(bones.head.getWorldQuaternion(new Quaternion())).y) * deg);
    const back = at(bones.neck_01 ?? bones.head).sub(at(bones.pelvis));
    trunks.push(Math.atan2(back.z, back.y) * deg);
    shoulders.push(at(bones.upperarm_l).y - at(bones.spine_03).y);
  }
  const mean = list => list.reduce((a, b) => a + b) / list.length;
  return { ...out, swing: Math.max(...arms) - Math.min(...arms), elbow: mean(elbows), head: mean(heads), shoulder: mean(shoulders), trunk: mean(trunks) };
}

test('each mood walks in its own way', () => {
  const plain = gait(plan()), of = Object.fromEntries(Object.keys(WALKING_MOODS).map(name => [name, gait(plan(name))]));
  const { tired, hurried, cold, relaxed, confident, sad } = of;
  for (const slow of [tired, sad]) assert.ok(slow.speed < .85 * plain.speed && slow.swing < .8 * plain.swing && slow.head > plain.head + 7);
  assert.ok(tired.trunk > sad.trunk + 4 && sad.head > tired.head + 10 && sad.swing < .5 * tired.swing, 'the tired hang forward, the sad look down and keep their arms still');
  assert.ok(relaxed.trunk < plain.trunk - 2 && confident.trunk < plain.trunk - 2 && hurried.trunk > plain.trunk + 4);
  assert.ok(hurried.speed > 1.25 * plain.speed && hurried.cadence > 1.1 * plain.cadence && hurried.elbow > plain.elbow + 20);
  assert.ok(cold.step < .9 * plain.step && cold.cadence > 1.15 * plain.cadence, 'short quick steps in the cold');
  assert.ok(cold.shoulder > plain.shoulder + .015 && cold.elbow > plain.elbow + 45 && cold.swing < .5 * plain.swing);
  assert.ok(relaxed.speed < plain.speed && relaxed.cadence < plain.cadence);
  assert.ok(confident.speed > plain.speed && confident.step > plain.step && confident.swing > 1.2 * plain.swing && confident.head < plain.head - 3);
});

test('moods mix and fade without a jump', () => {
  assert.deepEqual(gait(plan({ tired: 0, cold: 0 })), gait(plan()));
  assert.deepEqual(gait(plan({ sad: 1 })), gait(plan('sad')));
  let before = gait(plan({ cold: 0, tired: .5 }));
  for (let k = 1; k <= 10; k++) {
    const now = gait(plan({ cold: k / 10, tired: .5 }));
    assert.ok(now.step < before.step + .002 && now.elbow > before.elbow && now.elbow < before.elbow + 14, 'at ' + k / 10);
    assert.ok(Math.abs(now.speed - before.speed) < .03 && Math.abs(now.shoulder - before.shoulder) < .01);
    before = now;
  }
  // Hands that hang low stay apart: only bent arms fold in front of the belly.
  assert.ok(plan({ cold: .5 }).gait.fold < 1 && plan('cold').gait.fold > 30, [plan({ cold: .5 }), plan('cold')].map(p => p.gait.fold).join());
  // Every one at once stays within what a body does.
  const all = gait(plan(Object.fromEntries(Object.keys(WALKING_MOODS).map(name => [name, 1]))));
  assert.ok(Object.values(all).every(Number.isFinite) && all.head < 45);
});

// Tired and loaded, the trunk used to bend by both leans in full, like somebody hurt.
test('somebody tired under a pack leans further than from either alone, and stays on their feet', () => {
  const pack = { carrying: { share: .3 } }, trunk = (mood, more) => gait(plan(mood, more)).trunk;
  const plain = trunk(), tired = trunk('tired'), loaded = trunk(undefined, pack), both = trunk('tired', pack);
  assert.ok(both > Math.max(tired, loaded) + 1 && both < tired + loaded - plain - 4, [plain, tired, loaded, both].map(a => a.toFixed(1)).join());
  // Leans the other way still take from each other, and a light load only adds a little.
  assert.ok(trunk('confident', pack) < loaded - 2 && trunk('tired', { carrying: { share: .3, behind: -.22 } }) < tired);
  assert.ok(Math.abs(trunk('tired', { carrying: { share: .01 } }) - tired) < .5);
});

test('the feet stay where they land in every mood, for any walker and on stairs', () => {
  const walkers = [undefined, { age: 82, balance: .5 }, { weaker: { side: 'left', strength: .5 } }];
  for (const [mood, walker, ground] of [...Object.keys(WALKING_MOODS).map((name, i) => [name, walkers[i % 3]]), [{ tired: 1, cold: 1 }, walkers[2]],
    ['tired', undefined, groundStairs({ rise: .17, run: .29, count: 3, start: 1.5 })], ['hurried', undefined, groundStairs({ rise: -.17, run: .29, count: 3, start: 1.5 })]]) {
    const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 4.5 }, mood, walker, ground, seed: 3 }), held = {};
    let last;
    for (let t = 0; t < route.duration; t += 1 / 60) {
      const { feet, pelvis } = evaluateLocomotionPose(skeleton, route, t);
      for (const side of ['left', 'right']) {
        const foot = feet[side], { position, yaw } = foot.plant;
        if (foot.planted && held[side]) assert.ok(position.distanceTo(held[side].position) < 1e-9 && yaw === held[side].yaw, 'slip');
        held[side] = foot.planted ? { position: position.clone(), yaw } : null;
      }
      // Joined to the frame before.
      const now = [at(bones.hand_l), at(bones.head), pelvis.clone()];
      if (last) now.forEach((p, i) => assert.ok(p.distanceTo(last[i]) < [.1, .05, .05][i], JSON.stringify(mood) + ' jumps at ' + t.toFixed(2)));
      last = now;
    }
  }
});

test('a mood adds to age and a weaker leg instead of replacing them', () => {
  const old = { age: 82, balance: .5 };
  const young = gait(plan('tired')), aged = gait(plan('tired', { walker: old })), rested = gait(plan(undefined, { walker: old }));
  assert.ok(aged.speed < young.speed && aged.speed < rested.speed && aged.head > rested.head + 5);
  const limp = plan('hurried', { walker: { weaker: { side: 'left', strength: .4 } } }), even = plan('hurried');
  const uneven = ({ steps }) => Math.abs(steps[5].duration / steps[4].duration - 1);
  assert.ok(uneven(limp) > uneven(even) + .02);
  // A speed that was asked for holds, whatever the mood.
  assert.equal(plan('tired', { speed: 1.2 }).speed, plan(undefined, { speed: 1.2 }).speed);
});

test('a walk begins and ends as it does without a mood', () => {
  const route = plan('cold'), joints = ['head', 'upperarm_l', 'lowerarm_r', 'spine_03'];
  const pose = (r, t) => (evaluateLocomotionPose(skeleton, r, t), joints.map(name => bones[name].getWorldQuaternion(new Quaternion())));
  const same = plan(undefined, { speed: route.speed });
  for (const end of [0, 1]) pose(route, end * route.duration).forEach((q, i, all) => assert.ok(q.angleTo(pose(same, end * same.duration)[i]) < .01, joints[i]));
});

test('unknown moods and amounts are refused', () => {
  assert.throws(() => plan('grumpy'), /Unknown mood grumpy.*tired/);
  assert.throws(() => plan({ tired: 2 }), RangeError);
  assert.throws(() => plan({ tired: NaN }), RangeError);
  assert.throws(() => plan(['tired']), TypeError);
});

test('cold arms lie before the belly of any build', { skip: !process.env.HUMAN_BASES }, async t => {
  for (const [family, person] of [['female', {}], ['male', {}], ['male', { build: 'soft' }], ['female', shortHeavy]]) await t.test(family + (person.build ?? person.age ?? ''), async () => {
    const human = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb')), { ...person, wardrobe: ['long_sleeve', 'trousers', 'shoes'] }), { skeleton, bones } = human;
    human.setPose({ surfaceY: 0 });
    human.root.updateMatrixWorld(true);
    const route = planFootsteps({ skeleton, targetPos, mood: 'cold', variability: 0 }), { land } = route.steps[4], stride = route.steps[6].land - land;
    for (let i = 0; i < 6; i++) {
      evaluateLocomotionPose(skeleton, route, land + stride * i / 6);
      const turn = bones.spine_02.getWorldQuaternion(new Quaternion()).invert(), here = name => at(bones[name]).sub(at(bones.spine_02)).applyQuaternion(turn);
      for (const side of ['l', 'r']) {
        const wrist = here('hand_' + side), elbow = here('lowerarm_' + side);
        assert.ok(wrist.z > .12 && Math.abs(wrist.x) < Math.abs(elbow.x) - .06, 'the forearm crosses the front');
      }
    }
    human.dispose();
  });
});
