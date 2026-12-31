// Raised heels change a walk as measured, for as long as the shoes are worn.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createFootwear } from 'parametric-human/wardrobe/footwear';
import { loadHuman } from 'parametric-human/node';
import { describeWalker, evaluateLocomotionPose, measureOutline, planFootsteps, planPassing } from 'parametric-human/solvers';
import { setHeels } from '../src/shared/heels.mjs';
import { carriedLoad } from 'parametric-human/solvers/carrying';
import { syntheticHuman } from './support/synthetic.mjs';

const at = bone => bone.getWorldPosition(new Vector3()), deg = 180 / Math.PI, targetPos = { x: 0, z: 30 }, folder = process.env.HUMAN_BASES;
const dressed = async (sex, ...shoes) => assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live', wardrobe: ['basic_top', 'trousers', ...shoes] });
const people = { 'stand-in': () => assembleHuman(syntheticHuman(), { level: 'crowd' }), ...folder && { female: () => dressed('female'), male: () => dressed('male') } };

function stride({ skeleton, bones }, options) {
  const plan = planFootsteps({ skeleton, targetPos, variability: 0, ...options }), i = plan.steps.findIndex(({ side, start }) => side === 'left' && start > .35 * plan.duration), [a, b] = [plan.steps[i], plan.steps[i + 2]], span = b.start - a.start, stance = 1 - (a.land - a.lift) / span;
  // From one landing of the left foot to the next.
  const rows = Array.from({ length: 101 }, (_, n) => {
    evaluateLocomotionPose(skeleton, plan, a.land + span * n / 100);
    const [hip, knee, ankle, ball] = ['thigh_l', 'calf_l', 'foot_l', 'ball_l'].map(name => at(bones[name])), foot = ball.sub(ankle);
    return { x: n / 100, knee: knee.clone().sub(hip).angleTo(ankle.clone().sub(knee)) * deg, foot: Math.atan2(-foot.y, foot.z) * deg };
  });
  const knee = (from, to, pick = Math.max) => pick(...rows.filter(({ x }) => x >= from && x <= to).map(row => row.knee));
  return { plan, speed: plan.speed, length: a.advance + plan.steps[i + 1].advance, beat: 2 / span, stance, lands: rows[0].knee, loaded: knee(.05, .3), least: knee(.25, .55, Math.min), swings: knee(.6, 1) };
}

for (const [who, make] of Object.entries(people)) test(`heels of 6 cm shorten the steps and bend the knees that land on them, ${who}`, async () => {
  const human = await make();
  human.setPose({});
  const flat = stride(human, { heels: 0 }), high = stride(human, { heels: .06 }), share = key => high[key] / flat[key] - 1, more = key => high[key] - flat[key];
  // Esenyel et al. 2003 measured 6 cm heels, Tanigawa et al. 2025 ones of 5 cm:
  // 4 to 9 per cent less stride and speed, at the same beat.
  for (const key of ['speed', 'length']) assert.ok(share(key) < -.035 && share(key) > -.1, `${key} changes by ${share(key)}`);
  assert.ok(Math.abs(share('beat')) < .03, 'the beat changes by ' + share('beat'));
  // Totorean et al. 2026: the stance grows by 1.3 per cent of the stride at 8 cm.
  assert.ok(more('stance') > .006 && more('stance') < .02, 'the stance changes by ' + more('stance'));
  // Esenyel et al.: 5 degrees more at landing, 4 under load, 4.5 less in the swing.
  assert.ok(more('lands') > 2 && more('lands') < 6 && more('loaded') > 2.5 && more('loaded') < 6, `the knee bends by ${more('lands')} and ${more('loaded')} more`);
  assert.ok(more('swings') < -3 && more('swings') > -7, 'the knee swings by ' + more('swings'));
  // Each centimetre counts, and low heels are those of flat shoes.
  const lengths = [0, .01, .03, .06, .1].map(heels => planFootsteps({ skeleton: human.skeleton, targetPos, variability: 0, heels }).preferred);
  assert.equal(lengths[0], lengths[1]);
  assert.ok(lengths[1] > lengths[2] && lengths[2] > lengths[3] && lengths[3] > lengths[4], 'steps ' + lengths);
  for (const heels of [-.01, .2, NaN, { left: .05 }]) assert.throws(() => planFootsteps({ skeleton: human.skeleton, targetPos, heels }), RangeError);
  human.dispose();
});

for (const [who, make] of Object.entries(people)) test(`feet stay where they are planted on high heels, also under a case, ${who}`, async () => {
  const human = await make(), { skeleton, bones } = human;
  for (const carrying of [undefined, carriedLoad({ as: 'hand', side: 'left', share: .2 })]) {
    human.setPose({});
    const plan = planFootsteps({ skeleton, targetPos: { x: 1, z: 3 }, targetYaw: .6, heels: .1, carrying });
    for (let i = 0; i <= 120; i++) {
      const { feet, time } = evaluateLocomotionPose(skeleton, plan, plan.duration * i / 120);
      for (const side of ['left', 'right']) assert.ok(at(bones['foot_' + side[0]]).distanceTo(feet[side].ankle) < 1e-3, `the ${side} foot leaves its place at ${time}`);
    }
  }
  human.dispose();
});

if (folder) test('a walk follows the shoes that are on, and forgets those that are off', async () => {
  const step = ({ skeleton }) => planFootsteps({ skeleton, targetPos, variability: 0 }).preferred, steps = {};
  for (const shoes of ['shoes', 'block_heel', 'evening_pump']) {
    const human = await dressed('female', shoes);
    steps[shoes] = step(human);
    human.dispose();
  }
  assert.ok(steps.block_heel < steps.shoes && steps.evening_pump < steps.block_heel, JSON.stringify(steps));
  const human = await dressed('female'), bare = step(human), rack = createFootwear(human), pair = ['left', 'right'].map(side => rack.makeShoe('mule', side, { heelHeight: .07 }));
  assert.equal(step(human), bare, 'shoes on the floor count');
  for (const shoe of pair) rack.wear(shoe);
  const high = step(human);
  assert.ok(high < .97 * bare, `mules of 7 cm: ${high} instead of ${bare}`);
  for (const shoe of pair) rack.adjust(shoe, { heelHeight: .03 });
  assert.ok(step(human) > high && step(human) < bare, 'lower heels');
  for (const shoe of pair) rack.setDown(shoe);
  assert.equal(step(human), bare, 'shoes that were taken off count');
  for (const shoe of pair) rack.wear(shoe);
  rack.dispose();
  assert.equal(step(human), bare, 'shoes that are gone count');
  human.dispose();
});

test('people who pass each other walk in the shoes they have on', () => {
  const steps = heels => {
    const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), people = ['start', 'end'].map(from => ({ ...describeWalker(human, measureOutline(human), { seed: 4 }), from }));
    if (heels) {
      setHeels(human.skeleton, heels);
      people[0] = { ...describeWalker(human, measureOutline(human), { seed: 4 }), from: 'start' };
    }
    const { people: tracks } = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 12 }], width: 3 });
    human.dispose();
    return tracks.map(({ walks }) => Math.max(...walks.map(({ plan }) => plan.preferred ?? 0)));
  };
  const flat = steps(), high = steps(.08);
  assert.ok(high[0] < .97 * flat[0], `steps of ${high[0]} instead of ${flat[0]}`);
  assert.equal(high[1], flat[1], 'the other one walks as before');
});
