// Pedestrian micro-incident reactions (heel-clip, toe-catch, suitcase-clip, and
// trailing-person companion reaction) under the continuity check of continuity.test.mjs.
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { spinnerCase, trolleyCase } from 'parametric-human/props/luggage';
import {
  MISSTEP_KINDS, createMisstepActor, evaluateMisstep, planMisstep,
} from 'parametric-human/solvers/misstep';
import { posing, smooth, walking } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman());
const posed = posing(human);
const holding = { ...walking, jump: 2e-3 };

for (const kind of MISSTEP_KINDS) {
  test(`misstep ${kind} is continuous in any seek order`, () => {
    const plan = planMisstep({ human, kind, side: 'right', hand: 'right', seed: 3 });
    if (kind === 'suitcase_clip') {
      let thing;
      const move = posed(t => { ({ thing } = evaluateMisstep(human, plan, t)); });
      smooth(kind, t => ({
        ...move(t),
        bag: thing.position,
        bagTurn: thing.quaternion.toArray(),
        wheels: Object.values(thing.wheels).flatMap(({ spin, steer }) => [0.02 * spin, 0.02 * steer]),
      }), { to: plan.duration, step: 1 / 30, ...holding });
    } else {
      smooth(kind, posed(t => evaluateMisstep(human, plan, t)), { to: plan.duration, step: 1 / 30, ...holding });
    }
  });
}

test('suitcase_clip with spinnerCase, left hand, and trailing apology actor are continuous', () => {
  for (const [label, opts] of [
    ['left trolley', { kind: 'suitcase_clip', hand: 'left', suitcase: trolleyCase, seed: 5 }],
    ['spinner', { kind: 'suitcase_clip', hand: 'right', suitcase: spinnerCase, seed: 6 }],
    ['trailing', { kind: 'suitcase_clip', role: 'trailing', hand: 'right', suitcase: trolleyCase, seed: 7 }],
  ]) {
    const actor = createMisstepActor(human, opts);
    let thing;
    const move = posed(t => { ({ thing } = actor.sample(t)); });
    smooth(label, t => ({
      ...move(t),
      bag: thing.position,
      bagTurn: thing.quaternion.toArray(),
    }), { to: actor.duration, step: 1 / 30, ...holding });
    actor.dispose();
  }
});
