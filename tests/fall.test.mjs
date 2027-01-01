import test from 'node:test';
import assert from 'node:assert/strict';
import { Bone, Object3D, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { planFootsteps } from 'parametric-human/solvers';
import { evaluateFall, planFall, sampleFall } from 'parametric-human/solvers/fall';
import { readObstacles } from 'parametric-human/solvers/obstacles';
import { planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { rigFor } from '../src/solvers/locomotion-rig.mjs';
import { places } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human, at = name => human.bones[name].getWorldPosition(new Vector3());
const slope = .12, stairs = (x, z) => .17 * Math.max(0, Math.min(10, Math.floor((z - 1) / .29) + 1)), walks = { level: planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, seed: 3 }), uphill: planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, seed: 3, ground: { height: (x, z) => slope * z } }), stairs: planFootsteps({ skeleton, targetPos: { x: 0, z: 6 }, seed: 3, ground: { height: stairs } }) };
const falls = (force, walk = 'level', more) => { try { planBalanceRecovery({ skeleton, route: walks[walk], events: [{ type: 'push', at: 2.3, force }], ...more }); } catch (error) { if (error.fall) return error.fall; throw error; } assert.fail('somebody caught it'); };
const ways = { ahead: [{ x: 0, z: 800 }], back: [{ x: 100, z: -900 }], left: [{ x: 700, z: 0 }], right: [{ x: -750, z: 200 }], 'back on a slope': [{ x: 0, z: -900 }, 'uphill'] };
const plans = Object.fromEntries(Object.entries(ways).map(([name, way]) => [name, planFall({ skeleton, fall: falls(...way) })]));

// The faults: a leg that flies off as a joint is pressed too far, a body that lands before the hands, limbs that go into the floor or
// stay up in the air, and somebody who still slides about once the fall is over.
test('whoever nobody can catch goes down to every side with the hands first, and lies still', () => {
  for (const [name, p] of Object.entries(plans)) {
    const floor = z => name.endsWith('slope') ? slope * z : 0, first = parts => Math.min(...p.touches.filter(touch => parts.includes(touch.part)).map(touch => touch.at));
    assert.ok(first(['hand']) < first(['pelvis', 'thigh', 'chest', 'head']) + .2, `${name}: the hands come too late`);
    assert.ok(first(['head']) > first(['hand', 'pelvis', 'thigh', 'shin']), `${name}: the head comes down first`);
    let last;
    for (let t = p.from - .05; t <= p.duration; t += 1 / 60) {
      evaluateFall(skeleton, p, t); human.root.updateMatrixWorld(true);
      const now = places(human);
      for (const [bone, q] of Object.entries(now)) if (q.isVector3) {
        assert.ok(q.y - floor(q.z) > -.04, `${name}: ${bone} is ${floor(q.z) - q.y} m in the floor after ${t - p.from} s`);
        if (last) assert.ok(q.distanceTo(last[bone]) * 60 < 13, `${name}: ${bone} goes at ${q.distanceTo(last[bone]) * 60} m/s after ${t - p.from} s`);
      }
      last = now;
    }
    for (const bone of ['pelvis', 'spine_03', 'head', 'hand_l', 'hand_r', 'foot_l', 'foot_r']) { const q = at(bone); assert.ok(q.y - floor(q.z) < .4, `${name}: ${bone} stays ${q.y - floor(q.z)} m above the floor`); }
    const ends = ['head', 'hand_l', 'hand_r', 'foot_l', 'foot_r'], lies = ends.map(at);
    evaluateFall(skeleton, p, p.duration - .2); human.root.updateMatrixWorld(true);
    ends.forEach((bone, i) => assert.ok(at(bone).distanceTo(lies[i]) < .02, `${name}: ${bone} still moves`));
    assert.ok(sampleFall(p, p.duration).lies && !sampleFall(p, p.from).falls);
  }
});

// The fault: a head that cracks onto the floor from its full height because the arm under it gives way.
test('in a fall to a side the head comes down gently', () => {
  for (const [x, z] of [[800, 0], [650, -100], [-800, 0], [-900, 0], [-800, -100], [-750, 200]]) {
    const { speed = 0 } = planFall({ skeleton, fall: falls({ x, z }) }).touches.find(touch => touch.part === 'head') ?? {};
    assert.ok(speed < 3.5, `pushed by ${x}, ${z} N the head strikes at ${speed} m/s`);
  }
});

// The faults: a forearm or a shin that stands up in the air for good, and a face flat on the floor.
test('at the end no limb stands up in the air, and the face looks aside', () => {
  const more = Object.fromEntries([['far ahead', { x: 100, z: 950 }], ['ahead and left', { x: 600, z: 500 }], ['ahead and right', { x: -450, z: 700 }], ['back and right', { x: -500, z: -700 }]].map(([name, force]) => [name, planFall({ skeleton, fall: falls(force) })]));
  const { b: head, q } = rigFor(skeleton).head, ahead = new Vector3(0, 0, 1).applyQuaternion(q.clone().invert());
  for (const [name, p] of Object.entries({ ...plans, ...more })) {
    evaluateFall(skeleton, p, p.duration); human.root.updateMatrixWorld(true);
    for (const s of ['l', 'r']) for (const [from, to, most] of [['lowerarm_', 'hand_', 35], ['upperarm_', 'lowerarm_', 45], ['calf_', 'foot_', 30]]) {
      const [a, b] = [at(from + s), at(to + s)], up = Math.asin((b.y - a.y) / a.distanceTo(b)) * 180 / Math.PI;
      assert.ok(up < most, `${name}: from ${from + s} to ${to + s} it goes up by ${up}°`);
    }
    const looks = ahead.clone().applyQuaternion(head.getWorldQuaternion(new Quaternion())).y;
    assert.ok(looks > -.7, `${name}: the face looks into the floor, ${looks}`);
  }
});

// The fault: a knee that bends the wrong way as the weight comes on it.
test('knees bend one way only', () => {
  const bend = (a, b, c) => at(b).sub(at(a)).normalize().cross(at(c).sub(at(b)).normalize()), turned = new Quaternion();
  for (const [name, p] of Object.entries(plans)) for (let t = p.from; t < p.duration; t += .05) {
    evaluateFall(skeleton, p, t); human.root.updateMatrixWorld(true);
    for (const s of ['l', 'r']) {
      // To the left of the thigh, as it was built.
      const left = bone => { const i = skeleton.bones.indexOf(human.bones[bone]); return new Vector3(1, 0, 0).applyQuaternion(new Quaternion().setFromRotationMatrix(skeleton.boneInverses[i])).applyQuaternion(human.bones[bone].getWorldQuaternion(turned)); };
      const knee = bend('thigh_' + s, 'calf_' + s, 'foot_' + s).dot(left('thigh_' + s));
      assert.ok(knee > -.1, `${name}: the knee bends ahead by ${-knee} after ${t - p.from} s`);
    }
  }
});

// The faults: somebody who falls through a wall, or whom the wall of a stair throws up in the air.
test('a wall stops a fall, and somebody who falls on stairs lies on them', () => {
  const wall = .9, beside = planFall({ skeleton, fall: falls({ x: 900, z: 0 }, 'level', { obstacles: readObstacles([{ from: { x: wall, z: -3 }, to: { x: wall, z: 14 } }]) }) });
  const above = planFall({ skeleton, fall: falls({ x: 700, z: 300 }, 'stairs') });
  for (const [name, p] of Object.entries({ beside, above })) for (let t = p.from; t <= p.duration; t += 1 / 60) {
    evaluateFall(skeleton, p, t); human.root.updateMatrixWorld(true);
    for (const [bone, q] of Object.entries(places(human))) if (q.isVector3) {
      if (p === beside) assert.ok(q.x < wall + .01, `${bone} is ${q.x - wall} m in the wall after ${t - p.from} s`);
      const up = q.y - (p === above ? stairs(q.x, q.z) : 0);
      assert.ok(up > -.04 && up < 2.1, `${name}: ${bone} is ${up} m above the floor after ${t - p.from} s`);
      if (t > p.rest + 1) assert.ok(up < .75, `${name}: ${bone} stays ${up} m above the floor`);
    }
  }
});

// The faults: a pose that depends on what was drawn before, and two plans of one fall that differ.
test('a fall is the same in any order and every time, and another seed falls a little otherwise', () => {
  const p = plans.left, read = (plan, t) => { evaluateFall(skeleton, plan, t); human.root.updateMatrixWorld(true); return Object.values(places(human)).filter(q => q.isVector3).flatMap(q => q.toArray()); };
  const times = [p.from - .3, p.from + .2, p.from + .7, p.duration + 1], ahead = times.map(t => read(p, t)), backwards = times.toReversed().map(t => read(p, t)).toReversed(), off = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
  ahead.forEach((pose, i) => assert.ok(off(pose, backwards[i]) < 1e-9, `${times[i]} s differs by ${off(pose, backwards[i])} m`));
  const fall = falls(...ways.left), again = planFall({ skeleton, fall }), other = planFall({ skeleton, fall, seed: 5 });
  assert.ok(off(read(again, p.from + .8), read(p, p.from + .8)) < 1e-9);
  assert.ok(off(read(other, p.from + .8), read(p, p.from + .8)) > .005);
});

// The faults: a child who falls about, and a fall made up by hand that breaks deep inside.
test('only adults fall, and only out of a recovery that failed', () => {
  assert.throws(() => planFall({ skeleton, fall: { at: 2, place: { x: 0, z: 0 } } }), /planBalanceRecovery/);
  assert.throws(() => planFall({ skeleton, fall: falls(...ways.back), way: 'back' }), /way/);
  const bone = new Bone(), root = new Object3D();
  Object.defineProperty(root, Symbol.for('parametric-human.stage'), { value: 'child' });
  root.add(bone);
  assert.throws(() => planFall({ skeleton: { bones: [bone] }, fall: falls(...ways.back) }), /adult figures only.*child/);
  assert.throws(() => evaluateFall({ bones: [bone] }, plans.back, 3), /adult figures only.*child/);
});
