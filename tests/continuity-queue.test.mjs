// People who roll a case along in a queue, move their bag by hand or clip
// somebody's heel, under the check of continuity.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { spinnerCase, travelPack } from 'parametric-human/props/luggage';
import { measureOutline } from 'parametric-human/solvers';
import { createQueueActor, describeQueuer, planClip, planQueue } from 'parametric-human/solvers/queue';
import { posing, smooth, walking } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), posed = posing(human), path = [{ x: 0, z: 0 }, { x: 0, z: -4 }], exit = [{ x: -1.2, z: .2 }, { x: -5, z: -1 }], holding = { ...walking, jump: 2e-3 };
human.setPose({ surfaceY: 0 });
const outline = measureOutline(human), queuer = more => (human.setPose({ surfaceY: 0 }), describeQueuer(human, outline, more));
// The joints, and the case or bag with its wheels.
const withThing = draw => {
  let thing;
  const move = posed(t => { ({ thing } = draw(t)); });
  return t => ({ ...move(t), thing: thing.position, turn: Object.values(thing.wheels ?? {}).map(({ spin, steer }) => [.02 * spin, .02 * steer]).flat().concat(0) });
};

test('a case that rolls along with a step up moves without jumps', () => {
  const { people } = planQueue({ people: [queuer({ seed: 1 }), queuer({ seed: 2, rolls: spinnerCase, hand: 'left' })], path, exit, service: 3, duration: 20 }), [, move] = people[1].moves;
  smooth('case', withThing(createQueueActor(human, people[1], { people })), { from: move.start - 1, to: move.end + 1, step: 1 / 30, ...holding });
});

test('a bag that is moved by hand goes up, along and down without jumps', () => {
  const { people } = planQueue({ people: [queuer({ seed: 1 }), queuer({ seed: 2, carries: travelPack, lifts: true, hand: 'left' })], path, exit, service: 3, duration: 20 }), [, move] = people[1].moves;
  assert.ok(move.start > people[0].moves.at(-1).start + 2, 'the hand needs time to take the bag up');
  smooth('bag', withThing(createQueueActor(human, people[1], { people })), { from: move.start - 2.4, to: move.end + 2.4, step: 1 / 15, ...holding });
});

test('somebody who leans out to look past the line moves without jumps, on feet that stay', () => {
  const { people } = planQueue({ people: [1, 2, 3].map(seed => queuer({ seed, waits: ['clasp'], leans: 2 })), path, service: 90, duration: 40 }), track = people[2], [{ from, until }] = track.peeks, draw = createQueueActor(human, track, { people });
  smooth('look', posed(draw), { from: from - .3, to: until + .3, step: 1 / 30, ...holding });
  const foot = t => (draw(t), human.root.updateMatrixWorld(true), human.bones.foot_l.getWorldPosition(human.root.position.clone())), stood = foot(from);
  assert.ok(track.shuffles.every(({ at }) => at > until || at < from - 1), 'steps meanwhile');
  assert.ok(foot((from + until) / 2).distanceTo(stood) < 1e-3, 'a foot slides');
});

test('a clipped heel moves nobody in jumps', () => {
  for (const rolls of [undefined, spinnerCase]) {
    const plan = planClip(planQueue({ people: [queuer({ seed: 2 }), queuer({ seed: 12, waits: ['clasp'], ...rolls && { rolls } })], path, service: 60, apart: 0, duration: 30 }), { at: 2 }), [{ at }] = plan.clips;
    plan.people.forEach((track, i) => {
      const draw = createQueueActor(human, track, { people: plan.people }), read = i && rolls ? withThing(draw) : posed(draw);
      smooth((rolls ? 'case ' : 'foot ') + i, read, { from: at - 1.3, to: at + 5, step: 1 / 60, ...holding });
    });
  }
});
