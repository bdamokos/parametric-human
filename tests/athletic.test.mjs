import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createCatch, createJump, createStepDown, createStretch, createThrow } from 'parametric-human/solvers/athletic';
import { readTerrain } from 'parametric-human/solvers/terrain';
import { posing, smooth } from './support/continuity.mjs';
import { soleGap } from './support/soles.mjs';

const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' }, G = 9.81, sides = ['left', 'right'];
const adult = async (t, family, recipe) => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['basic_top', 'trousers', 'shoes'], ...recipe });
  t.after(() => human.dispose());
  return human;
};
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const turn = (human, name) => human.bones[name].getWorldQuaternion(new Quaternion());
const floor = readTerrain(() => 0);
// Nothing goes into the ground at any time, and shoes that carry touch it.
function grounded(human, act, ground, carries = () => true) {
  for (let i = 0; i <= 80; i++) {
    const t = act.duration * i / 80, state = act.sample(t), gaps = sides.map(side => soleGap(human, side, state.feet[side], ground));
    gaps.forEach((gap, k) => assert.ok(gap > -.002, sides[k] + ' shoe ' + (-1000 * gap).toFixed(1) + ' mm in the ground at ' + t.toFixed(2) + ' s'));
    if (carries(t)) assert.ok(Math.min(...gaps) < .003, 'the body floats at ' + t.toFixed(2) + ' s');
    for (const side of sides) assert.ok(at(human, 'foot_' + side[0]).distanceTo(state.feet[side].ankle) < 1e-3, 'the ' + side + ' leg is too short at ' + t.toFixed(2) + ' s');
  }
}

test('misspelt options, children and what nobody can do are refused', () => {
  const grown = { meta: { stage: 'adult' } };
  for (const make of [createThrow, createCatch, createJump, createStepDown, createStretch]) {
    assert.throws(() => make({ meta: { stage: 'child' } }), /adult/);
    assert.throws(() => make(grown, { sped: 3 }), /sped/);
  }
  assert.throws(() => createThrow(grown, { style: 'sidearm' }), /sidearm/);
  assert.throws(() => createThrow(grown, { hand: 'both' }));
  assert.throws(() => createCatch(grown, { hands: 'none' }), /hands/);
  assert.throws(() => createJump(grown, { height: 2 }), RangeError);
  assert.throws(() => createStepDown(grown, { distance: 3 }), RangeError);
  assert.throws(() => createStretch(grown, { kind: 'splits' }), /splits/);
});

// When each link of the chain turns fastest.
function chain(human, thrown, hand) {
  const s = hand[0], side = hand === 'right' ? -1 : 1, h = .002, peaks = {}, best = {};
  const read = t => {
    thrown.sample(t);
    const line = (a, b) => { const d = at(human, a).sub(at(human, b)); return Math.atan2(d.z, d.x); };
    return { hips: line('thigh_l', 'thigh_r'), trunk: line('upperarm_l', 'upperarm_r'), elbow: at(human, 'lowerarm_' + s).sub(at(human, 'upperarm_' + s)).angleTo(at(human, 'hand_' + s).sub(at(human, 'lowerarm_' + s))) };
  };
  for (let t = thrown.release - .55; t < thrown.release + .08; t += .005) {
    const a = read(t - h), b = read(t + h);
    for (const [name, sign] of [['hips', -side], ['trunk', -side], ['elbow', 1]]) {
      const rate = sign * Math.atan2(Math.sin(a[name] - b[name]), Math.cos(a[name] - b[name])) / (2 * h);
      if (!(rate <= best[name])) { best[name] = rate; peaks[name] = t - thrown.release; }
    }
  }
  return peaks;
}

for (const [family, style, hand, target] of [['male', 'overhand', 'right', { x: 1, y: 1.4, z: 10 }], ['female', 'overhand', 'left', { x: 0, y: 1, z: 7 }], ['female', 'underhand', 'right', { x: -.6, y: 1.2, z: 5 }]])
  test(style + ' with the ' + hand + ' hand: hips, trunk and elbow in turn, and the ball gets there', needs, async t => {
    const human = await adult(t, family), thrown = createThrow(human, { style, hand, target });
    // The ball leaves the hand with the speed the hand has.
    const h = .0005, ball = s => thrown.sample(s).ball.position;
    const before = ball(thrown.release - h).clone().sub(ball(thrown.release - 2 * h)).divideScalar(h), after = ball(thrown.release + 2 * h).clone().sub(ball(thrown.release + h)).divideScalar(h);
    assert.ok(before.distanceTo(after) < .06 * after.length(), 'the ball jumps from ' + before.toArray() + ' to ' + after.toArray());
    assert.ok(ball(thrown.arrival).distanceTo(new Vector3(target.x, target.y, target.z)) < .01);
    const { hips, trunk, elbow } = chain(human, thrown, hand);
    assert.ok(hips < trunk - .02, `hips ${hips} trunk ${trunk}`);
    if (style === 'overhand') assert.ok(trunk < elbow - .02 && elbow < .03, `trunk ${trunk} elbow ${elbow}`);
    grounded(human, thrown, floor);
    thrown.dispose();
    assert.throws(() => thrown.sample(0), /disposed/);
  });

test('a throw too slow for its target says how fast it has to be', needs, async t => {
  assert.throws(() => createThrow(null), /adult/);
  const human = await adult(t, 'male');
  assert.throws(() => createThrow(human, { target: { x: 0, y: 1, z: 20 }, speed: 6 }), /at least 1\d/);
});

for (const [family, options] of [['female', { hands: 'two' }], ['male', { hands: 'two', at: { x: .1, y: .8, z: .45 } }], ['male', { hands: 'left' }], ['female', { hands: 'right', from: { x: -1, y: 1.4, z: 7 } }]])
  test('a catch with ' + options.hands + ' waits for the ball and goes back with it', needs, async t => {
    const human = await adult(t, family), caught = createCatch(human, options), used = options.hands === 'two' ? sides : [options.hands];
    const palms = s => { const { ball } = caught.sample(s); return used.map(side => at(human, 'middle_01_' + side[0]).distanceTo(ball.position) - ball.radius); };
    // The hands are open, close to the place, before the ball is.
    const ready = caught.sample(caught.arrival - .12), away = used.map(side => at(human, 'hand_' + side[0]).distanceTo(caught.at));
    assert.ok(ready.ball.position.distanceTo(caught.at) > .5 && Math.max(...away) < .4);
    for (const s of [0, .05, .15, .6]) for (const gap of palms(caught.arrival + s)) assert.ok(gap > .002 && gap < .06, 'knuckles ' + (1000 * gap).toFixed(0) + ' mm from the ball ' + s + ' s after it came');
    const met = caught.sample(caught.arrival).ball.position.clone(), rest = caught.sample(caught.arrival + .12).ball.position;
    const coming = caught.velocity.clone().add(new Vector3(0, -G * caught.flight, 0)), back = rest.clone().sub(met).dot(coming.normalize());
    assert.ok(back > .04 && back < .3, 'the hands give ' + back);
    // Most of the way back comes after the ball is there.
    const hand = s => { caught.sample(caught.arrival + s); return at(human, 'hand_' + used[0][0]); };
    const early = hand(-.11).distanceTo(hand(0)), late = hand(0).distanceTo(hand(.25));
    assert.ok(late > early, `${early} m before the contact, ${late} m after it`);
    grounded(human, caught, floor);
  });

for (const [name, family, options, kerb, edge = .26] of [['on the spot', 'male', { height: .35 }, 0], ['forward', 'female', { height: .2, distance: .8 }, 0], ['off a kerb', 'female', { height: .08, distance: .6 }, .18], ['off a ledge', 'male', { height: .06, distance: .65 }, .5], ['onto a box', 'male', { height: .42, distance: .7 }, -.2, .38]])
  test('a jump ' + name + ' falls at g and lands softly', needs, async t => {
    const human = await adult(t, family), terrain = (x, z) => z > edge ? -kerb : 0, jump = createJump(human, { ...options, terrain }), ground = readTerrain(terrain);
    const h = (jump.touchdown - jump.takeoff) / 8, high = i => jump.sample(jump.takeoff + i * h).mass.y;
    for (let i = 1; i < 8; i++) assert.ok(Math.abs((high(i - 1) - 2 * high(i) + high(i + 1)) / h ** 2 + G) < .05);
    assert.ok(Math.abs(jump.drop - kerb) < .005);
    grounded(human, jump, ground, t => t < jump.takeoff || t > jump.touchdown);
    // Ankles, knees and hips all give after the landing.
    const bend = s => { const { feet, centre } = jump.sample(s); return { knee: feet.left.kneeFlex, high: centre.y }; };
    const first = bend(jump.touchdown), deep = bend(jump.deepest), up = bend(jump.duration);
    assert.ok(deep.knee > first.knee + .4 && deep.high < first.high - .08 && up.high > deep.high + .1);
    // Legs reach nearly straight at take-off.
    assert.ok(bend(jump.takeoff).knee < .5 && bend(jump.takeoff - .25).knee > 1);
    // Knees open first, without a stop, and the heels leave the ground after them.
    const drive = Array.from({ length: 13 }, (_, i) => { const { left } = jump.sample(jump.takeoff - .24 + .02 * i).feet; return { knee: left.kneeFlex, heel: -left.pitch }; });
    for (let i = 1; i < drive.length; i++) assert.ok(drive[i].knee < drive[i - 1].knee + .03, 'the knees fold again in the push');
    const lifted = drive.find(({ heel }) => heel > .1);
    assert.ok(lifted.knee < drive[0].knee - .2, `heels up at a knee of ${lifted.knee}, from ${drive[0].knee}`);
  });

for (const lead of sides) test('a step down with the ' + lead + ' foot first', needs, async t => {
  const human = await adult(t, 'female'), terrain = (x, z) => z > .25 ? 0 : .17, step = createStepDown(human, { terrain, lead, distance: .55 }), ground = readTerrain(terrain);
  assert.ok(Math.abs(step.drop - .17) < .005);
  grounded(human, step, ground);
  const reach = step.sample(step.contact - .05), other = sides.find(side => side !== lead);
  assert.ok(reach.feet[lead].pitch < -.1 && reach.feet[other].kneeFlex > .7, 'it reaches down with the ball of the foot while the other knee bends');
});

test('stretches balance over what they stand on, and hands reach what they stretch', needs, async t => {
  for (const [family, side] of [['female', 'right'], ['male', 'left']]) {
    const human = await adult(t, family), s = side[0], other = side === 'right' ? 'l' : 'r';
    for (const kind of ['overhead', 'hamstring', 'quad', 'twist']) {
      const stretch = createStretch(human, { kind, side, hold: 1 });
      grounded(human, stretch, floor);
      const { mass, arms } = stretch.sample(stretch.deepest + .5), head = at(human, 'head');
      if (kind === 'overhead') for (const k of ['l', 'r']) assert.ok(at(human, 'hand_' + k).y > head.y + .25);
      if (kind === 'hamstring') {
        assert.ok(at(human, 'middle_03_' + s).distanceTo(at(human, 'ball_' + s)) < .16, 'fingers near the toes');
        assert.ok(head.y < 1.35);
      }
      if (kind === 'quad') {
        assert.ok(Math.abs(mass.x - at(human, 'foot_' + other).x) < .03, 'weight over the standing foot');
        assert.ok(at(human, 'middle_02_' + s).distanceTo(at(human, 'foot_' + s).lerp(at(human, 'ball_' + s), .4)) < .09, 'the hand holds the foot');
      }
      if (kind === 'twist') { const line = at(human, 'upperarm_l').sub(at(human, 'upperarm_r')); assert.ok(Math.abs(Math.atan2(line.z, line.x)) > .6); }
      for (const arm of Object.values(arms)) assert.ok(arm.positionError < .02, kind + ' arm misses by ' + arm.positionError);
    }
  }
});

test('movements are smooth and do not remember what was shown', needs, async t => {
  const human = await adult(t, 'male');
  const tried = { throw: [createThrow(human), 26], jump: [createJump(human), 14], step: [createStepDown(human, { terrain: (x, z) => z > .25 ? 0 : .15 }), 8], catch: [createCatch(human), 8], quad: [createStretch(human, { kind: 'quad', hold: .6 }), 8], hamstring: [createStretch(human, { kind: 'hamstring', hold: .6 }), 8] };
  for (const [name, [act, fastest]] of Object.entries(tried)) smooth(name, posing(human)(act.sample), { to: act.duration, step: 1 / 30, fastest, jump: 2e-3 });
});
