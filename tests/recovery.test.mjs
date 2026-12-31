import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Bone, Object3D, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, groundCobbles, groundSlope, groundStairs, planFootsteps } from 'parametric-human/solvers';
import { evaluateCarrying, planCarrying } from 'parametric-human/solvers/carrying';
import { evaluateBalanceRecovery, planBalanceRecovery, sampleBalanceRecovery } from 'parametric-human/solvers/recovery';
import { posing, smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), sides = ['left', 'right'];
const route = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 9 }, seed: 3 });
const plan = (...events) => planBalanceRecovery({ skeleton: human.skeleton, route, events });
const at = (figure, name) => figure.bones[name].getWorldPosition(new Vector3());
const pose = (figure, p, t) => { const frame = evaluateBalanceRecovery(figure.skeleton, p, t); figure.root.updateMatrixWorld(true); return frame; };
// Every moment of two strides, so that events come at every part of a step.
const moments = Array.from({ length: 12 }, (_, i) => 2 + .08 * i), shoves = { left: { x: 1 }, right: { x: -1 }, behind: { z: 1 }, front: { z: -1 } };
const shove = (way, size, more) => ({ type: 'push', at: 2.2, force: Object.fromEntries(Object.entries(shoves[way]).map(([key, x]) => [key, size * x])), ...more });

test('a trip, a slip and a shove from any side are caught at any moment of a step', () => {
  for (const [name, event] of [['trip', { type: 'trip' }], ['slip', { type: 'slip', friction: .02 }], ...Object.keys(shoves).map(way => [way, shove(way, way === 'behind' ? 200 : 100)])]) {
    for (const t of moments) {
      const p = plan({ ...event, at: t }), said = `${name} at ${t.toFixed(2)} s: `;
      assert.ok(p.worst < 1, said + p.worst);
      // Two seconds later it is over, and the walk comes to a rest near its goal.
      const [then] = p.events;
      for (let s = then.at + 2.5; s < p.duration; s += .1) assert.ok(sampleBalanceRecovery(p, s).alarm < .45, said + 'still off balance at ' + s.toFixed(1));
      assert.ok(Math.hypot(p.end.x, p.end.z) < .35, said + JSON.stringify(p.end));
      assert.ok(Math.abs(p.duration - route.duration) < 1.6, said + p.duration);
    }
  }
});

test('a foot on the floor stays where it is, and only the shoe on ice slides', () => {
  for (const event of [{ type: 'trip', at: 2.2 }, { type: 'trip', at: 2.46 }, { type: 'slip', at: 2.2 }, ...Object.keys(shoves).map(way => shove(way, 120))]) {
    const p = plan(event), slid = {}, before = {};
    for (let t = 2; t < 5; t += 1 / 60) {
      const { feet, planted } = pose(human, p, t);
      for (const side of sides) {
        // The ball of the foot is what stays when the heel comes up.
        const ball = at(human, 'ball_' + side[0]), flat = planted[side] && Math.abs(feet[side].pitch) < .01;
        assert.ok(ball.y > -.002, `${event.type}: the ${side} foot is ${ball.y} below the floor at ${t}`);
        if (flat && before[side]) slid[side] = (slid[side] ?? 0) + Math.hypot(ball.x - before[side].x, ball.z - before[side].z);
        before[side] = flat ? ball : null;
      }
    }
    const [{ side, slid: far }] = p.events;
    for (const each of sides) if (event.type !== 'slip' || each !== side) assert.ok((slid[each] ?? 0) < .004, `${JSON.stringify(event)}: ${each} slides by ${slid[each]}`);
    if (event.type === 'slip') assert.ok(far > .03 && far < .3 && Math.abs(slid[side] - far) < .05, `slides ${far}, ${slid[side]}`);
  }
});

// The faults: a plan of planCarrying() that is refused, an arm that flails with the case, and a case that stays behind or drags on the floor.
test('a case stays in the hand while the balance is caught, off the floor and without a jump', () => {
  const carried = planCarrying({ skeleton: human.skeleton, targetPos: { x: 0, z: 9 }, seed: 3, loads: { as: 'hand', side: 'left', share: .12, item: 'suitcase' } }), { size: [, tall], grip } = carried.held[0].thing;
  const before = evaluateCarrying(human.skeleton, carried, 2).things[0].position;
  for (const event of [{ type: 'trip', at: 2.46 }, { type: 'slip', at: 2.2 }, shove('behind', 200), { type: 'wait', at: 2.2, seconds: 2 }]) {
    const p = planBalanceRecovery({ skeleton: human.skeleton, route: carried, events: [event] }); let last, far;
    assert.ok(pose(human, p, 2).things[0].position.distanceTo(before) < 1e-6, event.type + ': the case is where the walk has it');
    for (let t = 2; t < 5.5; t += 1 / 60) {
      const { position } = pose(human, p, t).things[0], hand = at(human, 'hand_l'), line = hand.clone().sub(at(human, 'upperarm_l'));
      assert.ok(line.angleTo(new Vector3(0, -1, 0)) < .7, `${event.type}: the arm with the case swings up at ${t}`);
      far ??= hand.distanceTo(position);
      assert.ok(Math.abs(hand.distanceTo(position) - far) < .002, `${event.type}: the case leaves the hand at ${t}`);
      assert.ok(position.y - grip - tall > .02, `${event.type}: the case drags on the floor at ${t}`);
      if (last) assert.ok(position.distanceTo(last) * 60 < 3.5, `${event.type}: the case jumps at ${t}`);
      last = position;
    }
  }
});

test('a toe caught early goes over the thing, one caught late comes down before it', () => {
  const [over, down] = [plan({ type: 'trip', at: 2.2 }), plan({ type: 'trip', at: 2.46 })];
  assert.deepEqual([over, down].map(p => p.events[0].way), ['over', 'down']);
  assert.equal(over.events[0].side, down.events[0].side);
  const highest = (p, side) => { let most = 0; const [{ at: t }] = p.events; for (let s = t; s < t + .4; s += .02) { pose(human, p, s); most = Math.max(most, at(human, 'foot_' + side[0]).y); } return most; };
  const { side } = over.events[0];
  assert.ok(highest(over, side) > highest(down, side) + .05, 'goes over with ' + highest(over, side) + ' against ' + highest(down, side));
  // The foot that comes down early lands short of the thing.
  const { at: t, place } = down.events[0];
  let landed = t;
  while (!sampleBalanceRecovery(down, landed).planted[side]) landed += .01;
  assert.ok(landed - t < .3, 'lands after ' + (landed - t));
  const short = place.z - pose(human, down, landed).feet[side].ankle.z;
  assert.ok(short > -.06, 'lands ' + short + ' short');
  assert.equal(plan({ type: 'trip', at: 2.46, way: 'over' }).events[0].way, 'over');
});

// The faults: after a toe that caught late the next long step takes the hips down a second time,
// and somebody walks on half squatting. The knee behind snaps straight for one frame as its foot leaves the floor.
test('after a toe that caught late the hips come up once and for all, and no knee snaps', () => {
  const bend = side => { const [hip, knee, ankle] = ['thigh_', 'calf_', 'foot_'].map(name => at(human, name + side[0])); return knee.clone().sub(hip).angleTo(ankle.sub(knee)) * 180 / Math.PI; };
  for (const moment of [2.46, 2.5, 2.98]) {
    const p = plan({ type: 'trip', at: moment, way: 'down' }), [{ at: start }] = p.events, hips = [], knees = [];
    for (let t = start; t < start + 2.4; t += 1 / 60) { pose(human, p, t); hips.push(at(human, 'pelvis').y); knees.push(sides.map(bend)); }
    const lowest = hips.indexOf(Math.min(...hips.slice(0, 42)));
    let up = 0, again = 0, snap = 0;
    for (const y of hips.slice(lowest)) { up = Math.max(up, y); again = Math.max(again, up - y); }
    for (let i = 2; i < 60; i++) for (const k of [0, 1]) snap = Math.max(snap, Math.min(knees[i - 2][k], knees[i][k]) - knees[i - 1][k]);

    assert.ok(again < .065, `a trip at ${moment} s: the hips go down again by ${again} m`);
    assert.ok(snap < 9, `a trip at ${moment} s: a knee snaps straight by ${snap} degrees for one frame`);
  }
});

// The fault: the leg behind swings on over a foot that slides away, as if nothing had happened.
test('when a heel slips the foot behind comes down early, flat and behind it', () => {
  for (const moment of [2, 2.24, 2.48, 2.72]) {
    const p = plan({ type: 'slip', at: moment }), [{ at: heel, side }] = p.events, behind = sides.find(s => s !== side);
    let t = heel + .2;
    while (!sampleBalanceRecovery(p, t).planted[behind]) t += .01;
    const { feet } = pose(human, p, t);
    assert.ok(t - heel > .25 && t - heel < .45, `it lands ${t - heel} s after the heel`);
    assert.ok(feet[side].ankle.z - feet[behind].ankle.z > .02, `it lands ${feet[side].ankle.z - feet[behind].ankle.z} m behind the foot that slides`);
    assert.ok(Math.abs(feet[behind].pitch) < .15, 'it lands on ' + feet[behind].pitch);
  }
});

// The fault: the arms circle on for seconds, while the feet walk as before.
test('the arms fly out at once and are back in the walk soon after', () => {
  const hands = () => ['l', 'r'].map(s => at(human, 'hand_' + s).sub(at(human, 'pelvis')));
  for (const event of [{ type: 'trip', at: 2.2 }, { type: 'trip', at: 2.46 }, { type: 'slip', at: 2.2 }, shove('left', 110), shove('behind', 150)]) {
    const p = plan(event), [{ at: start }] = p.events, name = JSON.stringify(event);
    const out = after => { const { clock } = pose(human, p, start + after), now = hands(); evaluateLocomotionPose(human.skeleton, route, clock); human.root.updateMatrixWorld(true); return hands().map((hand, i) => hand.distanceTo(now[i])); };
    const most = Math.max(...[.25, .35, .45, .55].flatMap(out)), late = Math.max(...out(2.2));
    assert.ok(most > .15, `${name}: the hands go out by ${most} m`);
    assert.ok(late < .06, `${name}: a hand is still ${late} m away after 2.2 s`);
  }
});

// The fault: a foot that lands elsewhere than the walk has it dips into a slope or hangs over a kerb.
test('on slopes, cobbles and kerbs the feet find the floor', () => {
  const grounds = { up: groundSlope({ pitch: 5 }), down: groundSlope({ pitch: -5 }), aside: groundSlope({ roll: 4 }), cobbles: groundCobbles({ seed: 2 }), kerb: groundStairs({ rise: .13, run: 3, count: 1, start: 3.1 }) };
  for (const [name, ground] of Object.entries(grounds)) {
    const uneven = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 7 }, seed: 1, ground });
    for (const event of [{ type: 'wait', at: 2.1, seconds: 1 }, ...name === 'kerb' ? [{ type: 'wait', at: 2.5 }] : [], { type: 'trip', at: 2.6 }, { type: 'slip', at: 2.2 }]) {
      const p = planBalanceRecovery({ skeleton: human.skeleton, route: uneven, events: [event] });
      for (let t = p.events[0].at - .2; t < p.events[0].at + 3; t += 1 / 30) {
        const stands = [-.15, 0, .15].map(late => sampleBalanceRecovery(p, t + late).planted);
        pose(human, p, t);
        for (const side of sides) {
          const { x, y, z } = at(human, 'ball_' + side[0]), up = y - uneven.ground.height(x, z);
          assert.ok(up > .01, `${name}, ${event.type}: the ${side} foot is ${.03 - up} m in the ground at ${t}`);
          if (stands.every(planted => planted[side])) assert.ok(up < .06, `${name}, ${event.type}: the ${side} foot is ${up} m above the ground at ${t}`);
        }
      }
    }
  }
});

// The fault: somebody who waits at a kerb freezes in mid-stride, with the heel behind in the air.
test('who waits closes the feet, stands on both soles and then walks on along the route', () => {
  const winding = planFootsteps({ skeleton: human.skeleton, waypoints: [{ x: 0, z: 3 }, { x: 1.5, z: 5.5 }], targetPos: { x: 4, z: 7 }, seed: 2 });
  for (const [way, at0] of [[route, 2.2], [route, 2.5], [winding, 3.4]]) {
    const p = planBalanceRecovery({ skeleton: human.skeleton, route: way, events: [{ type: 'wait', at: at0, seconds: 2 }] }), [{ at: halt, side, stands: [from, until] }] = p.events;
    assert.ok(halt - at0 < 1.2 && from - halt < .9 && Math.abs(until - from - 2) < 1e-6, JSON.stringify(p.events));
    let still, last, fast = 0;
    for (let t = from + .02; t <= until; t += .1) {
      const { feet, planted, pelvis } = pose(human, p, t), balls = sides.map(s => at(human, 'ball_' + s[0])), { x, z } = pelvis;
      assert.ok(sides.every(s => planted[s] && Math.abs(feet[s].pitch) < .01), `a heel is up at ${t}: ${sides.map(s => feet[s].pitch)}`);
      const { yaw } = feet[side], ahead = (balls[0].x - balls[1].x) * -Math.sin(yaw) + (balls[0].z - balls[1].z) * Math.cos(yaw), apart = balls[0].distanceTo(balls[1]);
      assert.ok(Math.abs(ahead) < .12 && apart > .07 && apart < .4, `one foot is ${ahead} ahead of the other, ${apart} apart`);
      still ??= balls;
      for (const i of [0, 1]) assert.ok(still[i].distanceTo(balls[i]) < .002, 'a foot slides while waiting');
      // The weight goes from leg to leg, but not on along the way.
      if (t > from + .4 && last) {
        const way = (feet.left.yaw + feet.right.yaw) / 2, on = (x - last.x) * -Math.sin(way) + (z - last.z) * Math.cos(way), aside = Math.hypot(x - last.x, z - last.z);
        assert.ok(Math.abs(on) < .002, `the hips move on by ${on} m at ${t}`); assert.ok(aside < .02, `the hips go ${aside} m aside at ${t}`);
      }
      last = { x, z };
    }
    // Read backwards it is the same.
    const [a, b] = [from - .3, until + .4].map(t => { pose(human, p, t); return at(human, 'hand_l'); });
    pose(human, p, until + .4); assert.deepEqual(at(human, 'hand_l'), b); pose(human, p, from - .3); assert.deepEqual(at(human, 'hand_l'), a);
    // The hips neither jump nor go back, and each later step lands where the route has it.
    for (let t = at0 - .3, before; t < until + 2; t += 1 / 60) { const { pelvis: { x, y, z } } = pose(human, p, t); if (before) fast = Math.max(fast, Math.hypot(x - before[0], y - before[1], z - before[2]) * 60); before = [x, y, z]; }
    assert.ok(fast < 1.9, 'the hips go ' + fast);
    assert.ok(Math.hypot(p.end.x, p.end.z) < .03, 'ends ' + JSON.stringify(p.end));
    assert.ok(p.duration - way.duration > 2.2 && p.duration - way.duration < 4, 'takes ' + (p.duration - way.duration));
  }
  // Who has just tripped finds the balance first.
  const [trip, wait] = plan({ type: 'trip', at: 2.2 }, { type: 'wait', at: 2.4 }).events;
  assert.ok(wait.at > trip.at + 1, 'waits at ' + wait.at);
  assert.throws(() => plan({ type: 'wait', at: 2.2, seconds: 0 }), RangeError);
  assert.throws(() => plan({ type: 'wait', at: route.duration }), RangeError);
});

// The faults: somebody who is shoved while standing doesn't move, floats aside with both feet on the floor, stays in a
// lunge, or walks on from a place where nobody stands.
test('who stands and is shoved steps with either foot, closes the feet and walks on from there', () => {
  const used = new Set();
  for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1], [.7, -.7]]) for (const size of [30, 170]) {
    const p = plan({ type: 'wait', at: 2.2, seconds: 3 }, { type: 'push', at: 3.8, force: { x: size * x, z: size * z } }), said = `${size} N towards ${x}, ${z}: `, last = {}, went = { left: 0, right: 0 };
    const [{ stands: [, until] }, { at: start }] = p.events;
    let steps = 0;
    for (let t = start - .2; t < until + 1.2; t += 1 / 60) {
      const { planted, feet } = pose(human, p, t);
      for (const side of sides) {
        const ball = at(human, 'ball_' + side[0]), was = last[side];
        if (was && t < until - .1) { if (planted[side] && was.down) assert.ok(ball.distanceTo(was.ball) < .004, said + `the ${side} foot slides by ${ball.distanceTo(was.ball)} at ${t}`); else went[side] += Math.hypot(ball.x - was.ball.x, ball.z - was.ball.z); }
        if (was?.down && !planted[side] && t < start + .8) { steps++; used.add(side); }
        assert.ok(ball.distanceTo(was?.ball ?? ball) < .16, said + `the ${side} foot jumps at ${t}`);
        assert.ok(ball.y > .02, said + `the ${side} foot is in the floor at ${t}`);
        last[side] = { ball, down: planted[side] };
      }
      assert.ok(at(human, 'ball_l').distanceTo(at(human, 'ball_r')) > .07, said + 'one foot is on the other at ' + t);
    }
    // A nudge takes no step, a shove one or more.
    assert.ok(size < 100 ? !steps : steps, said + steps + ' steps');
    pose(human, p, until - .15);
    const apart = at(human, 'ball_l').sub(at(human, 'ball_r'));
    assert.ok(Math.abs(apart.z) < .1 && apart.x > .07 && apart.x < .4, said + 'stands with the feet ' + JSON.stringify(apart));
    assert.ok(Math.hypot(p.end.x, p.end.z) < .5, said + JSON.stringify(p.end));
  }
  assert.equal(used.size, 2, 'only the foot on the ' + [...used]);
});

// The fault: somebody who waits for long stands like a statue, or slides, tips or jumps while the weight goes over.
test('who waits for long changes legs and looks to both sides', () => {
  const event = { type: 'wait', at: 2.2, seconds: 9 }, turn = () => human.bones.head.getWorldQuaternion(new Quaternion());
  human.setPose({}); human.root.updateMatrixWorld(true);
  const front = new Vector3(0, 0, 1).applyQuaternion(turn().invert());
  for (const seed of [1, 2, 3]) {
    const p = planBalanceRecovery({ skeleton: human.skeleton, route, events: [event], seed }), [{ stands: [from, until] }] = p.events, seen = { aside: [], turned: [], level: [], eyes: [] };
    let still;
    for (let t = from + 1.2; t < until - 1; t += .1) {
      const { feet, eyes } = pose(human, p, t), balls = sides.map(s => at(human, 'ball_' + s[0])), hips = at(human, 'pelvis'), { yaw } = feet.left, apart = feet.left.ankle.clone().sub(feet.right.ankle), wide = apart.length();
      seen.aside.push(hips.clone().sub(feet.right.ankle).dot(apart) / wide ** 2);
      const nose = front.clone().applyQuaternion(turn()), was = Math.atan2(nose.x, nose.z);
      seen.turned.push((was + yaw) * 180 / Math.PI); seen.level.push(at(human, 'thigh_l').y - at(human, 'thigh_r').y); seen.eyes.push(eyes.yaw);
      still ??= balls;
      assert.ok(balls.every((b, i) => b.distanceTo(still[i]) < .002) && sides.every(s => Math.abs(feet[s].pitch) < .01), `a foot moves at ${t}`);
    }
    const [aside, turned, level, eyes] = Object.values(seen).map(list => [Math.min(...list), Math.max(...list)]);
    assert.ok(aside[1] - aside[0] > .15 && aside[0] > .1 && aside[1] < .9, `the hips go from ${aside[0]} to ${aside[1]} of the way between the feet`);
    assert.ok(level[1] - level[0] > .01, `the hips tilt by ${level[1] - level[0]} m`);
    assert.ok(turned[1] - turned[0] > 25 && Math.max(...turned.map(Math.abs)) < 65, `the head turns from ${turned[0]} to ${turned[1]}°`);
    assert.ok(Math.max(...eyes.map(Math.abs)) < 30, `the eyes roll from ${eyes[0]} to ${eyes[1]}°`);
  }
  // The shortest and longer waits, whatever the eyes are about to do when they begin and end.
  for (const [seed, seconds] of [[1, 9], [2, 3], [3, .4], [4, 1.8], [5, 5]]) {
    const p = planBalanceRecovery({ skeleton: human.skeleton, route, events: [{ ...event, seconds }], seed }), [{ stands: [from, until] }] = p.events;
    smooth(`waits ${seconds} s`, posing(human)(t => evaluateBalanceRecovery(human.skeleton, p, t)), { from: from - .2, to: until + .5, step: 1 / 30, fastest: 8 });
    smooth(`eyes in ${seconds} s`, t => { const { eyes } = sampleBalanceRecovery(p, t); return [eyes.yaw, eyes.pitch]; }, { from: from - .2, to: until + .2, jump: .01 });
  }
  const ahead = plan({ ...event, looks: false }), [{ stands: [from, until] }] = ahead.events;
  for (let t = from; t < until; t += .2) assert.equal(sampleBalanceRecovery(ahead, t).eyes.yaw, 0);
  assert.throws(() => plan({ ...event, looks: 'left' }), TypeError);
});

// The fault: a planner that takes a bare skeleton lets a child fall about.
test('only adults lose their balance', () => {
  const bone = new Bone(), root = new Object3D(), skeleton = { bones: [bone] };
  Object.defineProperty(root, Symbol.for('parametric-human.stage'), { value: 'child' });
  root.add(bone);
  for (const type of ['trip', 'slip', 'push']) {
    assert.throws(() => planBalanceRecovery({ skeleton, route, events: [{ type, at: 2 }] }), /adult figures only.*child/);
    assert.throws(() => evaluateBalanceRecovery(skeleton, { events: [{ type: 'wait' }, { type }] }, 2), /adult figures only.*child/);
  }
});

test('trunk and arms work against the fall', () => {
  const most = (p, read, from = 0, to = 1) => { let sum = 0; for (let t = p.events[0].at + from; t < p.events[0].at + to; t += .02) sum += read(sampleBalanceRecovery(p, t), t); return sum * .02; };
  // A trip bends the trunk ahead, a slip and a push from the front bend it back, a slip until the next foot is down.
  assert.ok(most(plan({ type: 'trip', at: 2.2 }), s => s.turn.z) > .05);
  assert.ok(most(plan({ type: 'slip', at: 2.2 }), s => s.turn.z, 0, .5) < -.02);
  assert.ok(most(plan(shove('front', 140)), s => s.turn.z) < -.02);
  // The arm on the other side of a fall goes further out, once the push lets go of it.
  for (const way of ['left', 'right']) {
    const p = plan(shove(way, 130)), out = side => most(p, (_, t) => { pose(human, p, t); const s = side[0], a = at(human, 'upperarm_' + s), h = at(human, 'hand_' + s); return Math.abs(h.x - a.x); }, .3, .6);
    assert.ok(out(way === 'left' ? 'right' : 'left') > 1.1 * out(way), way + ': ' + out('left') + ' and ' + out('right'));
  }
  // A stronger push takes a longer way, and one to the left ends up to the left.
  const away = size => { const p = plan(shove('left', size)); return sampleBalanceRecovery(p, 3.4).away.x; };
  assert.ok(away(60) > .02 && away(130) > away(60) + .05, away(60) + ' and ' + away(130));
});

test('before it happens the walk is the walk, and one after another is caught too', () => {
  const p = plan({ type: 'slip', at: 4 }, { type: 'trip', at: 2.2 });
  assert.deepEqual(p.events.map(e => e.type), ['trip', 'slip']);
  for (const t of [0, 1.1, 2.1]) {
    pose(human, p, t);
    const now = human.skeleton.bones.map(bone => bone.matrixWorld.toArray());
    evaluateLocomotionPose(human.skeleton, route, t);
    human.root.updateMatrixWorld(true);
    human.skeleton.bones.forEach((bone, i) => bone.matrixWorld.toArray().forEach((x, k) => assert.ok(Math.abs(x - now[i][k]) < 1e-9, bone.name + ' at ' + t)));
  }
  // The same seed gives the same movement, another one other arms.
  const arms = seed => { const q = planBalanceRecovery({ skeleton: human.skeleton, route, events: [{ type: 'trip', at: 2.2 }], seed }); pose(human, q, 2.6); return at(human, 'hand_l').toArray(); };
  assert.deepEqual(arms(1), arms(1));
  assert.notDeepEqual(arms(1), arms(2));
});

test('what cannot be caught is refused with a reason', () => {
  assert.throws(() => plan(shove('left', 600)), /throws the person down, after \d\.\d s: ask less of the push/);
  assert.throws(() => plan({ type: 'trip', at: 60 }), /Nothing left to trip on/);
  assert.throws(() => plan({ type: 'slip', at: 2, friction: .5 }), /friction from 0 to 0\.25/);
  assert.throws(() => plan({ type: 'fall', at: 2 }), /trip, slip, push/);
  assert.throws(() => plan({ type: 'trip', at: 2, side: 'left' }), /side/);
  assert.throws(() => plan({ type: 'trip' }), /the second `at`/);
  assert.throws(() => plan(), /list with a trip, a slip or a push/);
  assert.throws(() => planBalanceRecovery({ skeleton: human.skeleton, route: { ...route, kind: 'run', knots: undefined }, events: [{ type: 'trip', at: 2 }] }), /somebody who walks/);
});

// The lines through the middle of both shoes, from heel to toe, and of both shins.
const nearest = ([a, b], [c, d]) => { let least = Infinity; const way = d.clone().sub(c); for (let i = 0; i <= 12; i++) { const p = a.clone().lerp(b, i / 12), u = Math.min(1, Math.max(0, p.clone().sub(c).dot(way) / way.lengthSq())); least = Math.min(least, p.distanceTo(c.clone().addScaledVector(way, u))); } return least; };
const leg = (figure, s) => { const [ankle, ball, knee] = ['foot_', 'ball_', 'calf_'].map(name => at(figure, name + s)), way = ball.clone().sub(ankle).setY(0).normalize(); return { shoe: [ankle.clone().addScaledVector(way, -.05).setY(ball.y + .01), ball.clone().addScaledVector(way, .07)], shin: [ankle, knee] }; };
function clearance(figure, p, from, to) {
  const least = { shoes: Infinity, legs: Infinity };
  for (let t = from; t < to; t += 1 / 60) {
    pose(figure, p, t);
    const [l, r] = ['l', 'r'].map(s => leg(figure, s));
    least.shoes = Math.min(least.shoes, nearest(l.shoe, r.shoe));
    least.legs = Math.min(least.legs, nearest(l.shoe, r.shin), nearest(r.shoe, l.shin), nearest(l.shin, r.shin));
  }
  return least;
}

test('legs that cross after a push from the side go round each other', () => {
  for (const way of ['left', 'right']) for (let i = 0; i < 13; i++) {
    const t = 2 + .08 * i, { shoes, legs } = clearance(human, plan(shove(way, 110, { at: t })), t, t + 1.6), said = `${way} at ${t.toFixed(2)} s: `;
    assert.ok(shoes > .11, said + 'the shoes come within ' + shoes);
    assert.ok(legs > .08, said + 'the legs come within ' + legs);
  }
});

test('hands and pace answer each fright in their own way', () => {
  // How far the hands are ahead of the shoulders, later than the event by `after`.
  const ahead = (p, after) => { pose(human, p, p.events[0].at + after); return ['l', 'r'].map(s => at(human, 'hand_' + s).z - at(human, 'upperarm_' + s).z); };
  const trip = plan({ type: 'trip', at: 2.2 }), front = plan(shove('front', 130)), behind = plan(shove('behind', 180));
  for (const [name, p] of Object.entries({ trip, front })) assert.ok(Math.min(...ahead(p, .5)) > .1, name + ': ' + ahead(p, .5));
  // A push in the back leaves the hands behind the places that the walk has for them.
  const late = ahead(behind, .22), { clock } = sampleBalanceRecovery(behind, 2.42);
  evaluateLocomotionPose(human.skeleton, route, clock); human.root.updateMatrixWorld(true);
  const walks = ['l', 'r'].map(s => at(human, 'hand_' + s).z - at(human, 'upperarm_' + s).z);
  assert.ok(late[0] + late[1] < walks[0] + walks[1] - .08, `behind: ${late} against ${walks}`);
  // A push on the chest breaks the stride off.
  const pace = (p, after) => { const [a, b] = [after, after + .2].map(s => { pose(human, p, 2.2 + s); return at(human, 'pelvis').z; }); return (b - a) / .2 / 1.35; };
  assert.ok(pace(front, .6) < .75, 'still walks at ' + pace(front, .6));
  assert.ok(pace(behind, .6) > 1, 'walks at ' + pace(behind, .6));
});

// The fault: the heel that is up behind dropped in one moment as the foot left the floor, and the knee flicked by 2 cm.
test('the knee behind goes on evenly as its foot leaves the floor', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'male_base.glb'))), way = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 6 }, seed: 7 });
  const p = planBalanceRecovery({ skeleton: figure.skeleton, route: way, events: [{ type: 'wait', at: 2.71, seconds: 1 }], seed: 7 });
  for (let t = 3, last; t < 3.6; t += 1 / 240) {
    pose(figure, p, t);
    const knees = ['calf_l', 'calf_r'].map(name => at(figure, name));
    if (last) knees.forEach((knee, i) => { const fast = knee.distanceTo(last[i]) * 240; assert.ok(fast < 3.5, `a knee goes ${fast} m/s at ${t}`); });
    last = knees;
  }
  figure.dispose();
});

// Real legs have other lengths and real shoes other soles.
test('the feet of a dressed person keep their hold in a recovery', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  for (const sex of ['female', 'male']) {
    const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, sex + '_base.glb')), { wardrobe: ['hoodie', 'jeans', 'court_sneaker'] });
    figure.setPose({ surfaceY: 0 });
    const walk = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 6 }, seed: 1 });
    for (const event of [{ type: 'trip', at: 2.2 }, { type: 'trip', at: 2.46 }, { type: 'slip', at: 2.2 }, ...Object.keys(shoves).map(way => shove(way, 120))]) {
      const p = planBalanceRecovery({ skeleton: figure.skeleton, route: walk, events: [event] }), before = {};
      for (let t = 2.1; t < 4.2; t += 1 / 15) {
        const { feet, planted } = pose(figure, p, t);
        for (const side of sides) {
          const s = side[0], ball = at(figure, 'ball_' + s), knee = at(figure, 'calf_' + s), foot = at(figure, 'foot_' + s), said = `${sex}, ${JSON.stringify(event)}, ${side} at ${t.toFixed(2)}: `;
          // The leg gets to the place its foot was given.
          assert.ok(foot.distanceTo(feet[side].ankle) < .004, said + 'the leg is ' + foot.distanceTo(feet[side].ankle) + ' short');
          const shin = foot.clone().sub(knee).angleTo(ball.clone().sub(foot)) * 180 / Math.PI;
          assert.ok(shin < 101, said + 'the ankle bends to ' + shin);
          const flat = planted[side] && Math.abs(feet[side].pitch) < .01;
          if (flat && before[side] && !(event.type === 'slip' && side === p.events[0].side)) assert.ok(ball.distanceTo(before[side]) < .003, said + 'slides by ' + ball.distanceTo(before[side]));
          before[side] = flat ? ball : null;
        }
      }
    }
    for (const way of ['left', 'right']) for (const t of [2.4, 2.64]) {
      const { shoes, legs } = clearance(figure, planBalanceRecovery({ skeleton: figure.skeleton, route: walk, events: [shove(way, 110, { at: t })] }), t, t + 1.4);
      assert.ok(shoes > .11 && legs > .08, `${sex}, ${way} at ${t}: ${shoes} between the shoes, ${legs} between the legs`);
    }
    figure.dispose();
  }
});
