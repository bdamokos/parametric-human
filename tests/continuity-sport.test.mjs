// Uneven ground, throws, catches, jumps and stretches as functions of time. With
// HUMAN_BASES on a built adult with real hands, otherwise on the synthetic one.
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createCatch, createJump, createStepDown, createStretch, createThrow } from 'parametric-human/solvers/athletic';
import { createTerrainStance, createTerrainWalk } from 'parametric-human/solvers/terrain';
import { places, posing, smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const figure = async t => {
  const human = assembleHuman(folder ? await loadHuman(join(folder, 'male_base.glb')) : syntheticHuman(), { wardrobe: ['basic_top', 'trousers', 'shoes'] });
  t.after(() => human.dispose());
  return human;
};
const ledge = height => (x, z) => z > .25 ? 0 : height, stretch = kind => human => createStretch(human, { kind, hold: .6 });
// The fastest joint of each, in metres a second. An elbow finds its way round the
// clothes in a few rounds, which leaves steps of up to four millimetres.
for (const [name, [make, fastest]] of Object.entries({
  'an overhand throw': [human => createThrow(human), 26], 'an underhand throw': [human => createThrow(human, { style: 'underhand' }), 14],
  'a catch with two hands': [human => createCatch(human), 8], 'a catch with one hand': [human => createCatch(human, { hands: 'left' }), 8],
  'a jump': [human => createJump(human), 14], 'a hop off a ledge': [human => createJump(human, { height: .08, distance: .6, terrain: ledge(.4) }), 14], 'a step down': [human => createStepDown(human, { terrain: ledge(.15) }), 8],
  'an overhead stretch': [stretch('overhead'), 8], 'a hamstring stretch': [stretch('hamstring'), 8], 'a quad stretch': [stretch('quad'), 8], 'a trunk twist': [stretch('twist'), 8],
})) test(name + ' is continuous', async t => {
  const human = await figure(t), act = make(human);
  smooth(name, posing(human)(act.sample), { to: act.duration, step: 1 / 30, fastest, jump: 4e-3 });
});

test('a walk over soft hills is continuous', async t => {
  const human = await figure(t), walk = createTerrainWalk(human, { sample: (x, z) => ({ y: .06 * Math.sin(2 * z) + .1 * x, compliance: .02 }), targetPos: { x: 0, z: 2 } });
  smooth('hills', s => (walk.sample(s), human.root.updateMatrixWorld(true), places(human)), { to: walk.duration, step: 1 / 30, fastest: 6, jump: 2e-3 });
});

test('a pose laid on a slope moves on without a jump', async t => {
  const human = await figure(t), stance = createTerrainStance(human, { sample: (x, z) => .2 * x + .1 * z });
  smooth('stance', posing(human)(s => {
    human.setPose({ surfaceY: 0, joints: { shoulder_l: { raise: 40 * s }, elbow_l: { flex: 60 * s }, spine: { lean: 10 * s, twist: 15 * s } } });
    stance.conform();
  }), { to: 1, step: 1 / 30, fastest: 8, jump: 2e-3 });
});
