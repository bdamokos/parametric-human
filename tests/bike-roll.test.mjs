// Getting on a bicycle that rolls, with one foot on its pedal, looked at from outside the
// solver: joints, skin and clothes against the bicycle, the road and the ride.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Quaternion, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateBikeMount, planBikeMount } from 'parametric-human/solvers/bike-mount';
import { evaluateBikeRide, planBikeRide } from 'parametric-human/solvers/bike-ride';
import { evaluateBikeWalk, planBikeWalk } from 'parametric-human/solvers/bike-walk';
import { bicycleRoom } from './support/bicycle-room.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' }, sides = ['left', 'right'], degree = Math.PI / 180, X = new Vector3(1, 0, 0), v = (x, y, z) => new Vector3(x, y, z);
const stand = assembleHuman(syntheticHuman()), { skeleton } = stand;
const rideOf = (human, side = 'left', more = {}) => planBikeRide({ skeleton: human.skeleton, position: { x: 2, y: .3, z: -1 }, yaw: .7, duration: 9, stops: [{ time: 0, seconds: 2, side }], ...more });
const places = () => { stand.root.updateMatrixWorld(true); return skeleton.bones.map(bone => bone.getWorldPosition(v())); };

// Fails when somebody or the bicycle jumps where one part gives way to the next.
test('a walk, a rolling start and the ride meet in the same poses, on either side', () => {
  for (const side of sides) for (const pushes of [2, 3]) {
    const ride = rideOf(stand, side), mount = planBikeMount({ ride, start: 'rolling', pushes }), { position, yaw } = mount.start, behind = v(0, 0, -5).applyAxisAngle(v(0, 1, 0), -yaw).add(position);
    const walk = planBikeWalk({ mount, route: [[behind.x, behind.z]] });
    for (const [say, a, b] of [['walk', () => evaluateBikeWalk(skeleton, walk, walk.duration), () => evaluateBikeMount(skeleton, mount, 0)], ['ride', () => evaluateBikeMount(skeleton, mount, mount.duration), () => evaluateBikeRide(skeleton, ride, mount.joins)]]) {
      const last = a(), was = places(), next = b(), now = places(), far = Math.max(...was.map((p, i) => p.distanceTo(now[i]))), turn = (last.wheelAngle - next.wheelAngle) / (2 * Math.PI);
      assert.ok(far < .002, `${say}, ${side}: the body jumps ${(1000 * far).toFixed(1)} mm`);
      assert.ok(last.origin.distanceTo(next.origin) < .002 && last.orientation.angleTo(next.orientation) < .2 * degree && Math.abs(last.steer - next.steer) < .002 && Math.abs(last.speed - next.speed) < .03, `${say}, ${side}: the bicycle jumps`);
      assert.ok(Math.abs(turn - Math.round(turn)) < .001 && sides.every(s => last.pedals[s].distanceTo(next.pedals[s]) < .001 && Math.abs(last.pedalPitch[s] - next.pedalPitch[s]) < .01), `${say}, ${side}: wheels or pedals jump`);
    }
  }
});

// Fails when somebody jumps out of the ride into the way off, the foot that takes the road
// slides or crosses behind the other leg, the cranks turn backwards, or nobody brakes.
test('getting off while the bicycle rolls goes on from the ride and ends on both feet beside it', () => {
  for (const side of sides) {
    const ride = rideOf(stand, side, { duration: 10, stops: [{ time: 9, side }] }), plan = planBikeMount({ ride, off: true, end: 'rolling' }), name = 'ball_' + (side === 'left' ? 'r' : 'l');
    const last = evaluateBikeRide(skeleton, ride, plan.leaves), was = places(), next = evaluateBikeMount(skeleton, plan, 0), far = Math.max(...places().map((p, i) => p.distanceTo(was[i])));
    assert.ok(far < .002 && last.origin.distanceTo(next.origin) < .002 && Math.abs(last.speed - next.speed) < .03, `${side}: a jump of ${(1000 * far).toFixed(1)} mm out of the ride`);
    let crank = -Infinity, print, hardest = 0;
    const brakes = side === 'left' ? 'right' : 'left', along = v(0, 0, 1).applyQuaternion(plan.quaternion), out = v(side === 'left' ? 1 : -1, 0, 0).applyQuaternion(plan.quaternion);
    for (let t = 0; t <= plan.duration; t += .05) {
      const { angle, brake } = evaluateBikeMount(skeleton, plan, t), left = plan.length - t * plan.clock; places(); const ball = stand.bones[name].getWorldPosition(v());
      assert.ok(angle >= crank - 1e-9, `${side}: the cranks turn back at ${t.toFixed(2)} s`); crank = angle;
      assert.equal(brake[side], 0, 'the hand that turns on its grip pulls a lever'); hardest = Math.max(hardest, brake[brakes]);
      if (left < plan.pushed && left > plan.stance[0][0]) {
        if (!print) { const other = stand.bones['ball_' + side[0]].getWorldPosition(v()).sub(ball); assert.ok(other.dot(along) > .1 && Math.abs(other.dot(out)) < .09, `${side}: the foot comes down away from its place behind the other one`); }
        print ??= ball; assert.ok(ball.distanceTo(print) < .003, `${side}: the foot slides at ${t.toFixed(2)} s`);
      }
    }
    const end = evaluateBikeMount(skeleton, plan, plan.duration); assert.ok(hardest > .75 && next.brake[brakes] === 0 && end.brake[brakes] === 0, `${side}: the far hand does not brake, or does not let go`); assert.ok(print && end.speed === 0 && sides.every(s => end.feet[s].planted));
  }
});

// Fails when the way off begins while the rider still sits down or the road bends, finds no
// turn of slow cranks, or when a walk sets off from elsewhere than where it ends.
test('a rolling way off begins in the saddle, at any cadence, and a walk goes on from its end', () => {
  for (const side of sides) for (const more of [{ standing: [{ time: 4, seconds: 1 }] }, { duration: 11, cadence: 10, stops: [{ time: 9, side }] }, { turns: [{ time: 2, seconds: 2, radius: 12 }] }]) {
    const ride = rideOf(stand, side, { duration: 11, stops: [{ time: 10, side }], ...more }), off = planBikeMount({ ride, off: true, end: 'rolling' }), { position, yaw } = off.start, ahead = v(0, 0, 5).applyAxisAngle(v(0, 1, 0), -yaw).add(position);
    const walk = planBikeWalk({ mount: off, after: true, route: [[ahead.x, ahead.z]] }), what = `${side}, ${Object.keys(more)[0]}`;
    for (const [say, a, b] of [['ride', () => evaluateBikeRide(skeleton, ride, off.leaves), () => evaluateBikeMount(skeleton, off, 0)], ['walk', () => evaluateBikeMount(skeleton, off, off.duration), () => evaluateBikeWalk(skeleton, walk, 0)]]) {
      const last = a(), was = places(), next = b(), far = Math.max(...places().map((p, i) => p.distanceTo(was[i]))), turn = (last.wheelAngle - next.wheelAngle) / (2 * Math.PI);
      assert.ok(far < .002 && last.origin.distanceTo(next.origin) < .002 && last.orientation.angleTo(next.orientation) < .2 * degree, `${say}, ${what}: a jump of ${(1000 * far).toFixed(1)} mm`);
      assert.ok(Math.abs(turn - Math.round(turn)) < .001 && sides.every(s => last.pedals[s].distanceTo(next.pedals[s]) < .001 && Math.abs(last.pedalPitch[s] - next.pedalPitch[s]) < .01 && last.hands[s].orientation.angleTo(next.hands[s].orientation) < degree && Math.abs(last.feet[s].pitch - next.feet[s].pitch) < .01), `${say}, ${what}: wheels, pedals, fists or feet jump`);
    }
  }
  const late = rideOf(stand, 'left', { duration: 11, stops: [{ time: 10 }], standing: [{ time: 4, seconds: 2.1 }] });
  assert.throws(() => planBikeMount({ ride: late, off: true, end: 'rolling' }), /in the saddle/);
});

// Fails when the foot that pushes slides over the road, the other one leaves its pedal, or
// the wheels turn faster or slower than the bicycle goes.
test('one foot stands on its pedal while the other one pushes off from the road', () => {
  for (const pushes of [2, 3]) {
    const ride = rideOf(stand), plan = planBikeMount({ ride, start: 'rolling', pushes }), at = t => evaluateBikeMount(skeleton, plan, t / plan.clock), ball = name => { stand.root.updateMatrixWorld(true); return stand.bones[name].getWorldPosition(v()); };
    assert.equal(plan.stance.length, pushes);
    let speed = 0;
    for (const [a, b] of plan.stance) {
      at(a); const print = ball('ball_r');
      for (let t = a; t <= b; t += .05) { at(t); assert.ok(ball('ball_r').distanceTo(print) < .003, `the foot slides at ${t.toFixed(2)} s`); }
      const now = at(b).speed; assert.ok(now > speed + .2, 'a push brings no speed'); speed = now;
    }
    const pedal = t => { const s = at(t); return ball('ball_l').sub(s.origin).applyQuaternion(s.orientation.clone().invert()).sub(s.pedals.left); }, first = pedal(plan.stance[0][0]), low = at(plan.stance[0][0]).pedals.left.y;
    for (let t = plan.stance[0][0]; t < plan.pushed + 1; t += .05) assert.ok(pedal(t).distanceTo(first) < .02, `the other foot leaves its pedal at ${t.toFixed(2)} s`);
    assert.ok(low < -.9 * ride.bike.crankLength, 'the pedal is not down');
    for (let t = 0; t < plan.length - .1; t += .1) { const a = at(t), b = at(t + .1); assert.ok(Math.abs(Math.hypot(b.origin.x - a.origin.x, b.origin.z - a.origin.z) - (b.wheelAngle - a.wheelAngle) * ride.bike.wheelRadius) < .02, `the wheels spin or drag at ${t.toFixed(1)} s`); }
  }
});

// Fails when the shin that pushes goes through the other one as it passes, or when the hips
// drop and come up again with each push.
test('the legs stay apart and the hips level while one of them pushes', () => {
  const at = name => stand.bones[name].getWorldPosition(v()), line = new Line3(), near = v(0, 0, 0), dt = 1 / 60;
  for (const pushes of [2, 3]) {
    const plan = planBikeMount({ ride: rideOf(stand), start: 'rolling', pushes }), high = [];
    for (let t = 0; t <= plan.duration; t += dt) {
      evaluateBikeMount(skeleton, plan, t); stand.root.updateMatrixWorld(true); high.push(at('pelvis').y);
      const [left, right] = ['l', 'r'].map(s => ['calf_', 'foot_', 'ball_'].map(name => at(name + s)));
      for (const [a, b] of [[left, right], [right, left]]) for (let i = 0; i <= 20; i++) for (const n of [0, 1]) {
        const p = i <= 10 ? a[0].clone().lerp(a[1], i / 10) : a[1].clone().lerp(a[2], i / 10 - 1), gap = p.distanceTo(line.set(b[n], b[n + 1]).closestPointToPoint(p, true, near));
        assert.ok(gap > .04, `the legs are ${(100 * gap).toFixed(1)} cm apart in their middle at ${t.toFixed(2)} s`);
      }
    }
    high.slice(1, -1).forEach((y, i) => { const a = Math.abs(high[i] + high[i + 2] - 2 * y) / dt / dt; assert.ok(a < 8, `the hips jerk with ${a.toFixed(0)} m/s² at ${((i + 1) * dt).toFixed(2)} s`); });
  }
});

// Fails when somebody with short arms lets go of a low, far bar, in a bend or while they push off.
test('both hands stay on the grips of an upright and of a low bar', () => {
  for (const lean of [20, 44]) {
    const ride = rideOf(stand, 'left', { lean }), { x, z } = { x: 2, z: -1 }, along = (a, b) => v(a, 0, b).applyAxisAngle(v(0, 1, 0), -.7);
    const walk = planBikeWalk({ ride, turnRadius: 2, route: [[3, -12], [3, -8], [0, -4]].map(p => { const { x: a, z: b } = along(...p); return [x + a, z + b]; }) });
    for (const [say, evaluate, plan] of [['from a stand', evaluateBikeMount, planBikeMount({ ride })], ['rolling', evaluateBikeMount, planBikeMount({ ride, start: 'rolling' })], ['pushing', evaluateBikeWalk, walk]]) for (let t = 0; t <= plan.duration; t += .15) {
      const { hands } = evaluate(skeleton, plan, t);
      for (const side of sides) assert.ok(hands[side].positionError < .003, `lean ${lean}, ${say}: the ${side} hand misses its grip by ${(1000 * hands[side].positionError).toFixed(0)} mm at ${t.toFixed(2)} s`);
    }
  }
});

// Fails when everybody gets on in the same way, old people do it as young ones do, or
// existing scenes change.
test('a way on goes with age and seed, and nobody is given one without an age', () => {
  const ride = rideOf(stand), low = rideOf(stand, 'left', { stepThrough: true }), share = age => Array.from({ length: 200 }, (_, seed) => !!planBikeMount({ ride, age, seed }).rolls).filter(Boolean).length / 200;
  const [young, old] = [25, 75].map(share);
  assert.ok(young > .2 && young < .4 && old > .7 && old < .9, `${young} of the young and ${old} of the old`);
  assert.ok(!planBikeMount({ ride }).rolls && !planBikeMount({ ride, seed: 3 }).rolls);
  for (let seed = 0; seed < 20; seed++) assert.ok(!planBikeMount({ ride: low, age: 80, seed }).rolls, 'over a low frame people step through');
});

// Fails when the way of the guide, which does not ask how somebody gets on, jumps for one
// who chooses a rolling start, or throws on a ride too short for that.
test('one way of playing it fits whatever start somebody chooses', () => {
  for (const [duration, seeds] of [[9, 6], [3, 6]]) {
    const ride = planBikeRide({ skeleton, duration, stops: [{ time: 0, seconds: 2 }] }), rolls = new Set();
    for (let seed = 0; seed < seeds; seed++) {
      const mount = planBikeMount({ ride, age: 50, seed }), { x, z } = mount.start.position, walk = planBikeWalk({ mount, route: [[x + 3, z - 12], [x + 3, z - 8], [x, z - 4]] });
      rolls.add(!!mount.rolls);
      evaluateBikeWalk(skeleton, walk, walk.duration); const there = places(); evaluateBikeMount(skeleton, mount, 0); const begin = places();
      evaluateBikeMount(skeleton, mount, mount.duration); const on = places(); evaluateBikeRide(skeleton, ride, mount.joins); const away = places();
      for (const [say, a, b] of [['walk', there, begin], ['ride', on, away]]) assert.ok(a.every((p, i) => p.distanceTo(b[i]) < .002), `${say}, ${duration} s, seed ${seed}: the body jumps`);
    }
    assert.equal(rolls.size, duration > 4 ? 2 : 1);
  }
});

test('what a rolling start cannot do is refused in words', () => {
  const ride = rideOf(stand), no = (options, say) => assert.throws(() => planBikeMount({ ride, ...options }), say);
  no({ start: 'running' }, /standing or rolling/); no({ start: 'rolling', pushes: 5 }, /2 or 3 pushes/); no({ start: 'rolling', leg: 'through', ride: rideOf(stand, 'left', { stepThrough: true }) }, /over the rear wheel/);
  no({ start: 'rolling', ride: rideOf(stand, 'left', { duration: 3 }) }, /longer/); no({ age: 'old' }, TypeError); no({ pushes: 3 }, /start: 'rolling'/);
});

// Fails when the leg is thrown high over the saddle instead of passing close above it, or
// when the foot would knock against it.
test('the leg passes close over the saddle, on either way on', () => {
  for (const start of ['standing', 'rolling']) {
    const ride = rideOf(stand), plan = planBikeMount({ ride, start }), n = Math.round(plan.duration * 30); let crossed = 0;
    for (let i = 0; i <= n; i++) {
      const state = evaluateBikeMount(skeleton, plan, i / n * plan.duration), into = state.orientation.clone().invert(); stand.root.updateMatrixWorld(true);
      const [knee, ankle] = ['calf_r', 'foot_r'].map(name => stand.bones[name].getWorldPosition(v()).sub(state.origin).applyQuaternion(into).sub(ride.bike.saddle));
      assert.ok(knee.y < .2, `${start}: the knee is ${(100 * knee.y).toFixed(0)} cm above the saddle`);
      if (Math.abs(ankle.x) > .1 || ankle.y < -.3) continue;
      crossed++; assert.ok(ankle.y > .08 && ankle.y < .165, `${start}: the ankle passes ${(100 * ankle.y).toFixed(0)} cm above the saddle`);
    }
    assert.ok(crossed, start + ': the foot never crosses');
  }
});

// Fails when a hand leaves its grip, an arm or a wrist breaks, or a leg goes through the
// bicycle. A coat does not know the saddle or the frame, so what is worn over is left out.
const people = [['female', 'a broad woman in a hoodie', { build: 'broad', wardrobe: ['hoodie', 'wide_leg_trousers', 'runner'] }], ['male', 'an old man in a field jacket', { age: 70, wardrobe: ['field_jacket', 'chinos', 'penny_loafer'] }], ['female', 'a short old woman', { age: 72, stature: 'short', wardrobe: ['cardigan', 'chinos', 'penny_loafer'] }]];
for (const [family, who, recipe] of people) test(who + ' pushes off with a foot on the pedal and nothing through the bicycle', needs, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), recipe), drive = createHelperDriver(human); t.after(() => human.dispose());
  const plan = planBikeMount({ ride: rideOf(human), start: 'rolling' });
  // From the landing on, the rider sits down as in the ride.
  for (let s = 0; s <= plan.land / plan.clock; s += .12) {
    const state = evaluateBikeMount(human.skeleton, plan, s), when = `at ${(s * plan.clock).toFixed(2)} s`; drive(); human.root.updateMatrixWorld(true);
    const bar = state.orientation.clone().multiply(new Quaternion().setFromAxisAngle(plan.ride.joints.axis, -state.steer));
    for (const side of sides) {
      const { positionError, orientation, elbowFlex } = state.hands[side], askew = X.clone().applyQuaternion(orientation).angleTo(X.clone().applyQuaternion(bar)) / degree;
      assert.ok(positionError < .003, `the ${side} hand misses its grip by ${(1000 * positionError).toFixed(0)} mm, ${when}`);
      assert.ok(askew < 20, `the ${side} fist lies ${askew.toFixed(0)}° askew on its grip, ${when}`);
      assert.ok(elbowFlex < 142 * degree, `the ${side} elbow folds ${(elbowFlex / degree).toFixed(0)}°, ${when}`);
    }
    for (const [part, { deep, on }] of Object.entries(bicycleRoom(human, plan.ride, state, { every: 2, except: (part, on) => /outerwear/i.test(on) || part === 'saddle' && /top at pelvis/i.test(on) }))) assert.ok(deep < .012, `${on} is ${(1000 * deep).toFixed(0)} mm in the ${part}, ${when}`);
  }
});
