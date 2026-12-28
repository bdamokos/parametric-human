import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { evaluateLocomotionPose } from 'parametric-human/solvers';
import { ChainError, planChain } from 'parametric-human/solvers/chain';
import { evaluateSitToStandPose } from 'parametric-human/solvers/sit-to-stand';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman();
const at = bone => bone.getWorldPosition(new Vector3());
const turn = bone => bone.getWorldQuaternion(new Quaternion());
const soles = ['foot_l', 'ball_l', 'foot_r', 'ball_r'];
const chair = { position: { x: .3, z: 3 }, yaw: Math.PI, seatHeight: .45 };
const there = (human, options) => planChain(human, [{ walk: {} }, { sit: chair }, { rise: {} }, { walk: { to: { x: -1, z: 0 } } }], options);

test('a walk with no destination ends on the plants where the chair has the sitter begin', t => {
  const human = assembleHuman(base);
  t.after(() => human.dispose());
  const chain = there(human), [walk, sit, rise, on] = chain.links;
  assert.deepEqual(chain.links.map(link => link.name), ['walk', 'sit', 'rise', 'walk']);
  for (const side of ['left', 'right']) {
    assert.ok(walk.end.feet[side].ankle.distanceTo(sit.plan.ankles[side]) < 1e-4, side + ' foot misses the chair');
    assert.ok(rise.end.feet[side].ankle.distanceTo(on.begin.feet[side].ankle) < 1e-4, side + ' foot leaves its plant to walk on');
  }
  // The walk settles for more than a second, and the sit-down begins in that time.
  assert.ok(sit.start < walk.start + walk.duration - .2, 'the sitter waits for the walk to settle');
  assert.ok(chain.seams[0].start > walk.plan.steps.at(-1).start, 'the seam begins before the last step');
  assert.ok(Math.abs(chain.duration - (on.start + on.duration)) < 1e-9);
});

test('the soles keep their plants and the hips their speed while one solver hands over to the next', t => {
  const human = assembleHuman(base);
  t.after(() => human.dispose());
  const chain = there(human), { bones } = human, step = 1 / 240;
  for (const seam of chain.seams) {
    chain.pose(seam.start);
    const from = soles.map(name => at(bones[name]));
    let before, speed, jump = 0, slide = 0;
    for (let time = seam.start - .1; time < seam.end + .1; time += step) {
      chain.pose(time);
      const hips = at(bones.pelvis);
      if (before) {
        const now = hips.clone().sub(before).divideScalar(step);
        if (speed) jump = Math.max(jump, now.distanceTo(speed));
        speed = now;
      }
      before = hips;
      if (time > seam.start && time < seam.end) slide = Math.max(slide, ...soles.map((name, i) => at(bones[name]).distanceTo(from[i])));
    }
    const names = chain.links[seam.from].name + ' to ' + chain.links[seam.to].name;
    // A sole counts as down within a millimetre of its plant. Getting up begins
    // with the feet coming back, so those soles may be on their way.
    assert.ok(slide < (chain.links[seam.to].name === 'rise' ? .002 : .0011), names + ': a sole moves ' + (1000 * slide).toFixed(2) + ' mm in the seam');
    // A step in speed shows as one frame far above what walking and rising do, about .01 m/s a frame.
    assert.ok(jump < .03, names + ': the hips change speed by ' + jump.toFixed(3) + ' m/s within a frame');
  }
});

test('a moment of the chain looks the same whatever was shown before', t => {
  const human = assembleHuman(base);
  t.after(() => human.dispose());
  const chain = there(human), { bones } = human, names = ['pelvis', 'head', 'hand_l', 'hand_r', 'foot_l', 'foot_r', 'calf_r'];
  const moments = [chain.seams[0].start + .1, chain.seams[1].end - .05, 2, chain.links[1].start + 1.2, chain.duration - .5];
  const read = () => names.map(name => [at(bones[name]), turn(bones[name])]);
  const first = moments.map(time => { chain.pose(time); return read(); });
  for (const i of [3, 0, 4, 1, 2, 0]) {
    chain.pose(chain.duration * (i + 1) / 7);
    chain.pose(moments[i]);
    read().forEach(([place, facing], j) => {
      assert.ok(place.distanceTo(first[i][j][0]) < 1e-6 && facing.angleTo(first[i][j][1]) < 1e-5, names[j] + ' differs at ' + moments[i].toFixed(2) + ' s');
    });
  }
});

test('between the seams every solver poses the figure as it does alone', t => {
  const human = assembleHuman(base), alone = assembleHuman(base);
  t.after(() => { human.dispose(); alone.dispose(); });
  const chain = there(human), [walk, sit] = chain.links;
  const helpers = createHelperDriver(alone);
  const same = label => {
    helpers();
    for (const bone of human.skeleton.bones) {
      const other = alone.bones[bone.name];
      assert.ok(at(bone).distanceTo(at(other)) < 1e-6 && turn(bone).angleTo(turn(other)) < 1e-5, bone.name + ' differs ' + label);
    }
  };
  chain.pose(2.5);
  alone.setPose({});
  evaluateLocomotionPose(alone.skeleton, walk.plan, 2.5);
  same('in the walk');
  const time = chain.seams[0].end + .6;
  chain.pose(time);
  alone.setPose({});
  evaluateSitToStandPose(alone.skeleton, sit.plan, time - sit.start);
  same('on the way down');
});

test('a chain that cannot be joined says which solver and why', t => {
  const human = assembleHuman(base);
  t.after(() => human.dispose());
  assert.throws(() => planChain(human, [{ walk: { to: { x: 0, z: 2 } } }, { rise: {} }]), error => error instanceof ChainError && /does not sit/.test(error.message));
  assert.throws(() => planChain(human, [{ walk: {} }]), error => error instanceof ChainError && /needs `to`/.test(error.message));
  assert.throws(() => planChain(human, [{ hop: {} }]), /Expected one of walk, sit, rise/);
});

test('a hand goes to the higher priority, then the loser waits, changes hands or is refused with the reason', async () => {
  const { settleHands } = await import('../src/solvers/chain-claims.mjs');
  const busy = [{ hand: 'left', from: 0, by: 'umbrella' }, { hand: 'right', from: 1, to: 6.2, by: 'phone' }];
  const settle = (task, taken = busy) => {
    const { placed: [won], refused: [lost] } = settleHands([{ id: 'strap', start: 3, end: 4.2, ...task }], taken);
    return won ? [won.outcome, won.hand, +won.start.toFixed(2)] : lost.reason;
  };
  assert.deepEqual(settle({ hand: 'right', wait: 4 }), ['later', 'right', 6.2]);
  assert.deepEqual(settle({ hand: 'either', wait: 4 }), ['later', 'right', 6.2]);
  assert.deepEqual(settle({ hand: ['right', 'left'] }, busy.slice(1)), ['other hand', 'left', 3]);
  // Waiting for the hand that was asked for comes before taking the other one.
  assert.deepEqual(settle({ hand: ['right', 'left'], wait: 4 }, busy.slice(1)), ['later', 'right', 6.2]);
  assert.deepEqual(settle({ hand: 'either' }, busy.slice(1)), ['as asked', 'left', 3]);
  assert.equal(settle({ hand: 'either', wait: 1.5 }), 'the right hand has "phone" until 6.2 s, the left hand has "umbrella" to the end; it may wait 1.5 s');
  assert.equal(settle({ hand: 'right' }), 'the right hand has "phone" until 6.2 s, it may not use the left hand; it may not wait');
  // Between two tasks the priority decides whatever their order, then the earlier start.
  for (const tasks of [[{ id: 'a', hand: 'left', start: 1, end: 3 }, { id: 'b', hand: 'left', start: 2, end: 4, priority: 1 }],
    [{ id: 'b', hand: 'left', start: 2, end: 4 }, { id: 'a', hand: 'left', start: 3, end: 5 }]]) {
    const { placed, refused } = settleHands(tasks);
    assert.deepEqual([placed.map(({ task }) => task.id), refused.map(({ task }) => task.id)], [['b'], ['a']]);
  }
});

test('two tasks for one hand never meet in a pose between them', t => {
  const human = assembleHuman(base), plain = assembleHuman(base);
  t.after(() => { human.dispose(); plain.dispose(); });
  const reach = offset => (frame, hand) => ({ position: frame.point([hand === 'left' ? -offset[0] : offset[0], offset[1], offset[2]]) });
  const stages = [{ walk: { to: { x: 0, z: 5 } } }];
  const chain = planChain(human, stages, { tasks: [
    { id: 'wave', hand: 'right', start: 1, end: 3, goal: reach([-.3, .35, .25]) },
    { id: 'show', hand: 'right', start: 2, end: 4, priority: 2, goal: reach([-.26, .04, .28]) },
    { id: 'point', hand: ['right', 'left'], start: 2.2, end: 3.6, goal: reach([-.3, .2, .35]) },
    { id: 'scratch', hand: 'right', start: 2.5, end: 3.5, wait: 2, goal: reach([-.25, .3, .2]) },
    { id: 'nod', during: 0, start: .5, duration: .8, channel: 'head', mode: 'add', goal: { pitch: .2 } },
  ] });
  const told = Object.fromEntries(chain.report.map(({ id, outcome, hand, start }) => [id, [outcome, hand, start]]));
  assert.deepEqual(told, { wave: ['refused', undefined, undefined], show: ['as asked', 'right', 2], point: ['other hand', 'left', 2.2], scratch: ['later', 'right', 4], nod: ['as asked', undefined, .5] });
  assert.match(chain.report[0].reason, /^the right hand has "show" until 4\.0 s/);
  // In the middle of both windows each hand is on its own goal, not between two.
  // The arm of this figure ends up to a centimetre short of a goal without a facing;
  // the goals of the losers are 20 cm and more away.
  const frame = chain.pose(3), right = frame.hands.right.position;
  assert.ok(right.distanceTo(frame.point([-.26, .04, .28])) < .015, 'the right hand is not where `show` wants it');
  for (const lost of [[-.3, .35, .25], [-.3, .2, .35], [-.25, .3, .2]]) assert.ok(right.distanceTo(frame.point(lost)) > .15, 'the right hand went towards a goal that lost it');
  assert.ok(frame.hands.left.position.distanceTo(frame.point([.3, .2, .35])) < .001, 'the left hand is not where `point` wants it');
  // The refused wave leaves no trace: the arm swings as in the walk alone.
  chain.pose(1.6);
  planChain(plain, stages).pose(1.6);
  for (const name of ['hand_r', 'lowerarm_r']) assert.ok(at(human.bones[name]).distanceTo(at(plain.bones[name])) < 1e-6, name + ' moved for a refused task');
  assert.throws(() => planChain(human, stages, { tasks: [
    { id: 'show', hand: 'left', start: 2, end: 4, priority: 2, goal: reach([.2, .1, .4]) },
    { id: 'wave', hand: 'left', start: 1, end: 3, must: true, goal: reach([.3, .35, .25]) },
  ] }), error => error instanceof ChainError && /^"wave" cannot be done: the left hand has "show" until 4\.0 s/.test(error.message));
});
