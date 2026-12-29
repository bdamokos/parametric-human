import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { evaluateLocomotionPose, groundStairs } from 'parametric-human/solvers';
import { ChainError, planChain } from 'parametric-human/solvers/chain';
import { evaluateSitToStandPose } from 'parametric-human/solvers/sit-to-stand';
import { loadHuman } from 'parametric-human/node';
import { diningObject } from 'parametric-human/props/dining';
import { join } from 'node:path';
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
    let before, speed, jump = 0, slide = 0, behind = 0;
    for (let time = seam.start - .1; time < seam.end + .1; time += step) {
      const { yaw } = chain.pose(time).walking, ahead = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
      const hips = at(bones.pelvis);
      for (const side of ['l', 'r']) {
        const hip = at(bones['thigh_' + side]), knee = at(bones['calf_' + side]).sub(hip), shin = at(bones['foot_' + side]).sub(hip).normalize();
        behind = Math.max(behind, -knee.addScaledVector(shin, -knee.dot(shin)).dot(ahead));
      }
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
    // Legs that are solved again on their soles could come out with a knee bent the wrong way.
    assert.ok(behind < .005, names + ': a knee is ' + (1000 * behind).toFixed(0) + ' mm behind the line from hip to ankle');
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

test('a hand that brings its own solver has it to the end, and the other hand gets its goal beside it', t => {
  const human = assembleHuman(base), plain = assembleHuman(base);
  t.after(() => { human.dispose(); plain.dispose(); });
  // Something that poses its own arm, as the umbrella hold does: here the upper arm goes up.
  const up = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), .9), seen = [];
  const raise = figure => (frame, { side, weight }) => {
    const bone = figure.bones.upperarm_l;
    bone.quaternion.multiply(up);
    bone.updateWorldMatrix(false, true);
    if (frame) seen.push([side, weight]);
    return { elbow: at(figure.bones.lowerarm_l) };
  };
  const stages = [{ walk: { to: { x: 0, z: 4 } } }], reach = (frame, hand) => ({ position: frame.point([hand === 'left' ? .28 : -.28, .15, .3]) });
  const chain = planChain(human, stages, { tasks: [
    { id: 'umbrella', hand: 'left', start: -1, fadeIn: 1e-3, solve: raise(human) },
    { id: 'wave', hand: 'left', start: 1, end: 2, wait: 5, goal: reach },
    { id: 'strap', hand: ['left', 'right'], start: 1, end: 2, goal: reach },
  ] });
  assert.deepEqual(chain.report.map(({ outcome, hand }) => [outcome, hand]), [['as asked', 'left'], ['refused', undefined], ['other hand', 'right']]);
  assert.equal(chain.report[1].reason, 'the left hand has "umbrella" to the end, it may not use the right hand; it may wait 5.0 s');
  // From the first moment to the last the arm is where its solver put it on top of the walk.
  for (const seconds of [0, 1.5, chain.duration]) {
    seen.length = 0;
    const frame = chain.pose(seconds);
    evaluateLocomotionPose(plain.skeleton, chain.links[0].plan, seconds);
    raise(plain)(null, {});
    assert.ok(human.bones.upperarm_l.quaternion.angleTo(plain.bones.upperarm_l.quaternion) < 1e-6, 'the arm is not as its solver left it at ' + seconds + ' s');
    assert.deepEqual(seen, [['left', 1]], 'the solver did not run once at full weight');
    assert.ok(frame.solved.left.elbow.distanceTo(at(human.bones.lowerarm_l)) < 1e-6, 'something moved the arm after its solver');
  }
  const frame = chain.pose(1.5);
  assert.ok(frame.hands.right.position.distanceTo(frame.point([-.28, .15, .3])) < .015, 'the right hand is not on its goal');
  assert.throws(() => planChain(human, stages, { tasks: [{ id: 'both', hand: 'left', goal: reach, solve: raise(human) }] }), /Only a hand task brings its own solver/);
});

test('up a flight of stairs the chain keeps the height of the last step, with tasks on top', t => {
  const human = assembleHuman(base);
  t.after(() => human.dispose());
  const flight = { rise: .16, run: .3, count: 6, start: 1.2 }, ground = groundStairs(flight), top = flight.rise * flight.count;
  const reach = (frame, hand) => ({ position: frame.point([hand === 'left' ? .2 : -.2, .3, .3]) });
  const chain = planChain(human, [{ walk: { to: { x: 0, z: 4 }, ground } }, { stay: { for: 1 } }], { tasks: [
    { id: 'phone', hand: 'right', start: 1, end: 3, goal: reach },
    { id: 'strap', hand: ['right', 'left'], start: 2, duration: 1, wait: 3, goal: reach },
  ] });
  assert.deepEqual(chain.report.map(({ outcome, hand, start }) => [outcome, hand, start]), [['as asked', 'right', 1], ['later', 'right', 3]]);
  const { bones } = human, [walk, stay] = chain.links, sole = walk.begin.feet.left.ankle.y;
  // Somebody who stays at the top stands on the top, not on the floor the chain began on.
  for (const seconds of [chain.seams[0].start, stay.start + .5, chain.duration]) {
    chain.pose(seconds);
    for (const name of ['foot_l', 'foot_r']) assert.ok(Math.abs(at(bones[name]).y - top - sole) < .002, name + ' is ' + (at(bones[name]).y - top).toFixed(3) + ' m above the landing at ' + seconds.toFixed(2) + ' s');
  }
  // On the way up the hand is on its goal while the hips climb.
  const frame = chain.pose(2.5);
  assert.ok(frame.hands.right.position.distanceTo(frame.point([-.2, .3, .3])) < .015);
  assert.ok(at(bones.pelvis).y > walk.begin.position.y + .05, 'the hips have not begun to climb at 2.5 s');
});

// The hand and the mug need the skin of a built body.
const folder = process.env.HUMAN_BASES;
const mugOn = [.74, .66, 2.36], seat = { position: { x: .3, z: 2.2 }, yaw: Math.PI, seatHeight: .45 };
const five = [{ walk: {} }, { sit: seat }, { take: { object: diningObject('mug'), position: mugOn, id: 'mug' } }, { rise: {} }, { walk: { to: { x: -1.2, z: .4 } } }];
const dressed = family => ({ wardrobe: ['long_sleeve', family === 'female' ? 'jeans' : 'chinos', family === 'female' ? 'court_sneaker' : 'derby'] });

if (folder) for (const family of ['female', 'male']) test('walk, sit down, take the mug, get up and walk on with it in the hand (' + family + ')', async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), dressed(family));
  t.after(() => human.dispose());
  const chain = planChain(human, five, { base: { surfaceY: 0 } }), { bones } = human;
  assert.deepEqual(chain.links.map(link => link.name), ['walk', 'sit', 'take', 'rise', 'walk']);
  const [, sit, take, rise, on] = chain.links, taken = take.start + take.duration;
  assert.equal(on.plan.armSwing.right, false, 'the arm with the mug swings');
  const up = new Vector3(0, 1, 0), step = 1 / 60;
  const worst = { slide: 0, seated: 0, tilt: 0, loose: 0, leap: 0, jump: 0, own: 0, miss: 0 };
  let before, speed, mugBefore, resting, lap;
  for (let time = 0; time <= chain.duration; time += step) {
    const frame = chain.pose(time), mug = frame.objects.mug, place = new Vector3(...mug.position), hips = at(bones.pelvis);
    const feet = soles.map(name => at(bones[name]));
    if (time < take.start) assert.ok(place.distanceTo(new Vector3(...mugOn)) < 1e-6, 'the mug moves on the table before anybody takes it');
    // While the sitter takes the mug the feet stay as the sit-down left them, and the hips stay on the seat.
    if (time >= sit.start + sit.duration && time <= taken) {
      resting ??= feet;
      lap ??= hips;
      worst.slide = Math.max(worst.slide, ...feet.map((foot, i) => foot.distanceTo(resting[i])));
      worst.seated = Math.max(worst.seated, hips.distanceTo(lap));
    }
    if (time >= taken) {
      // In the hand: upright, and where the fingers closed on it.
      const wrist = at(bones.hand_r), held = place.clone().sub(wrist).applyQuaternion(turn(bones.hand_r).invert());
      worst.tilt = Math.max(worst.tilt, up.clone().applyQuaternion(new Quaternion(...mug.rotation)).angleTo(up));
      worst.loose = Math.max(worst.loose, held.distanceTo(take.end.hands.right.offset));
      worst.miss = Math.max(worst.miss, frame.hands.right.positionError);
    }
    if (before) {
      const now = hips.clone().sub(before).divideScalar(step);
      const joined = chain.seams.some(seam => time > seam.start - step && time < seam.end + 2 * step);
      if (speed) worst[joined ? 'jump' : 'own'] = Math.max(worst[joined ? 'jump' : 'own'], now.distanceTo(speed));
      speed = now;
      worst.leap = Math.max(worst.leap, place.distanceTo(mugBefore));
    }
    before = hips;
    mugBefore = place;
  }
  // Not for one frame does it show on the table again once it is in the hand.
  for (const late of [0, 2e-4]) {
    const { mug } = chain.pose(taken + late).objects;
    assert.ok(new Vector3(...mug.position).distanceTo(new Vector3(...mugOn)) > .1, 'the mug is back on the table ' + late + ' s after it was taken');
  }
  t.diagnostic(family + ' ' + JSON.stringify(worst, (key, value) => typeof value === 'number' ? +value.toFixed(4) : value)
    + ' links ' + chain.links.map(link => link.name + ' ' + link.start.toFixed(2) + '+' + link.duration.toFixed(2)).join(', '));
  assert.ok(worst.slide < .0005, 'a foot slides ' + (1000 * worst.slide).toFixed(1) + ' mm under the sitter');
  assert.ok(worst.seated < .015, 'the hips slide ' + (1000 * worst.seated).toFixed(0) + ' mm on the seat');
  assert.ok(worst.loose < .001, 'the mug shifts ' + (1000 * worst.loose).toFixed(1) + ' mm in the hand');
  assert.ok(worst.tilt < .05, 'the mug tips ' + (worst.tilt * 180 / Math.PI).toFixed(0) + ' degrees');
  assert.ok(worst.miss < .02, 'the hand is ' + (1000 * worst.miss).toFixed(0) + ' mm from where it carries');
  // The mug never leaps: the fastest it goes is a walk, about 3 cm in a sixtieth of a second.
  assert.ok(worst.leap < .04, 'the mug leaps ' + (1000 * worst.leap).toFixed(0) + ' mm between two frames');
  // Where two solvers meet, the hips change speed no faster than the solvers do by themselves.
  assert.ok(worst.jump <= worst.own, 'the hips change speed by ' + worst.jump.toFixed(2) + ' m/s within a frame of a seam, and by ' + worst.own.toFixed(2) + ' elsewhere');
  assert.ok(sit.start < rise.start && taken <= rise.start + .5);
});

if (folder) test('what cannot be taken is refused with the reason', async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), dressed('female'));
  t.after(() => human.dispose());
  const far = [{ walk: {} }, { sit: seat }, { take: { object: diningObject('mug'), position: [1.6, .6, 2.23], id: 'mug' } }];
  assert.throws(() => planChain(human, far, { base: { surfaceY: 0 } }), error => error instanceof ChainError && /^Cannot take "mug": /.test(error.message));
  const twice = [...five.slice(0, 3), { take: { object: diningObject('glass'), position: [.72, .6, 2.05], id: 'glass' } }];
  assert.throws(() => planChain(human, twice, { base: { surfaceY: 0 } }), error => error instanceof ChainError && /The right hand cannot take "glass": it holds "mug"/.test(error.message));
});

test('a place out of reach brings a step for somebody who stands and a refusal for somebody who walks or sits', t => {
  const human = assembleHuman(base);
  t.after(() => human.dispose());
  const button = [.2, 1.1, 3.2], press = { id: 'button', hand: 'right', start: .5, end: 2.5, reach: button };
  const chain = planChain(human, [{ walk: { to: { x: 0, z: 2 } } }, { stay: { for: 3 } }], { tasks: [{ ...press, during: 1 }] });
  // The figure does not lean a metre after the button: it walks up and reaches from the shoulder.
  assert.deepEqual(chain.links.map(link => [link.name, !!link.inserted]), [['walk', false], ['step', true], ['stay', false]]);
  assert.equal(chain.report[0].outcome, 'a step');
  const frame = chain.pose(chain.report[0].start + 1), { bones } = human;
  assert.ok(frame.hands.right.position.distanceTo(new Vector3(...button)) < .002, 'the hand does not get to the button');
  const hips = at(bones.pelvis), chest = at(bones.spine_03);
  assert.ok(Math.hypot(chest.x - hips.x, chest.z - hips.z) < .05, 'the trunk leans after the button');
  // Still on both plants while the hand is out.
  const feet = soles.map(name => at(bones[name]));
  chain.pose(chain.report[0].start + .2);
  soles.forEach((name, i) => assert.ok(at(bones[name]).distanceTo(feet[i]) < 1e-6, name + ' moves during the reach'));
  const walking = planChain(human, [{ walk: { to: { x: 0, z: 2 } } }], { tasks: [press] });
  assert.match(walking.report[0].reason, /^the right hand is \d+ cm short of it during the walk$/);
  const seated = planChain(human, [{ walk: {} }, { sit: chair }, { stay: { for: 3 } }], { tasks: [{ ...press, during: 2, reach: [.3, 1, 1.6] }] });
  assert.match(seated.report[0].reason, /^the right hand is \d+ cm short of it from the seat$/);
  assert.deepEqual(seated.links.map(link => link.name), ['walk', 'sit', 'stay']);
  // Too high for any step.
  const lamp = planChain(human, [{ stay: { for: 3 } }], { tasks: [{ ...press, reach: [0, 2.6, .2] }] });
  assert.match(lamp.report[0].reason, /short of it from where the figure stands$/);
  assert.throws(() => planChain(human, [{ walk: { to: { x: 0, z: 2 } } }], { tasks: [{ ...press, must: true }] }), /^ChainError: "button" cannot be done: the right hand is/);
});
