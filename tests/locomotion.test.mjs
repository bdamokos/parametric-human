import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, measureLegLength, planFootsteps } from 'parametric-human/solvers';
import { sampleHips, sampleWalk } from '../src/solvers/footstep-pose.mjs';
import { buildPlan } from '../src/solvers/footstep-plan.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman();
const at = bone => bone.getWorldPosition(new Vector3());
const deg = 180 / Math.PI;
const targetPos = { x: 0, z: 8 };
// The stand-in has capsule feet. Both built adult bases exercise the refined sole.
const folder = process.env.HUMAN_BASES, walkers = {
  'stand-in': () => assembleHuman(base, { level: 'crowd' }),
  ...folder && Object.fromEntries(['female', 'male'].map(sex => [sex, async () => assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live' })])),
};

test('leg length and speed change step length, cadence and arm excursion', () => {
  function gait(heightScale, speed) {
    const human = assembleHuman(base, { heightScale });
    const { skeleton, bones } = human;
    const plan = planFootsteps({ skeleton, targetPos, speed });
    const step = plan.steps[5];
    evaluateLocomotionPose(skeleton, plan, step.land);
    const arm = at(bones.lowerarm_l).sub(at(bones.upperarm_l)).angleTo(new Vector3(0, -1, 0));
    const leg = measureLegLength(skeleton);
    human.dispose();
    return { leg, speed: plan.speed, length: step.advance, cadence: 60 / step.duration, arm };
  }
  const short = gait(.84), tall = gait(1.13);
  assert.ok(short.leg < tall.leg && short.speed < tall.speed && short.length < tall.length && short.cadence > tall.cadence);
  const slow = gait(1, .84), brisk = gait(1, 1.65);
  assert.ok(slow.length < brisk.length && slow.cadence < brisk.cadence && slow.arm < brisk.arm);
  assert.throws(() => planFootsteps({ legLength: .82, targetPos, pace: 1 }), /pace/);
  assert.throws(() => planFootsteps({ legLength: .82, targetPos, walker: { agee: 70 } }), /agee/);
  for (const speed of [0, -1, Infinity, NaN]) assert.throws(() => planFootsteps({ legLength: .82, targetPos, speed }), RangeError);
});

test('weight transfer is continuous through initiation, contact changes, gathering and turns', () => {
  const human = assembleHuman(base);
  const { skeleton } = human;
  for (const [x, z, targetYaw] of [[0, 3], [.2, .08], [0, 0, Math.PI], [1, 3, 1.4]]) {
    const plan = planFootsteps({ skeleton, targetPos: { x, z }, targetYaw });
    assert.equal(plan.apa.end, plan.kind === 'walk' ? .72 : .58);
    assert.equal(plan.apa.end, plan.steps[0].lift);
    const pose = t => evaluateLocomotionPose(skeleton, plan, t);
    const initial = pose(0);
    for (const step of plan.steps) for (const t of [step.start, step.lift, step.land, step.end]) {
      const a = pose(t - 1e-7), b = pose(t + 1e-7);
      assert.ok(a.pelvis.distanceTo(b.pelvis) < 1e-5, 'pelvis jump at ' + t);
      for (const side of ['left', 'right']) for (const joint of ['ankle', 'knee'])
        assert.ok(a.feet[side][joint].distanceTo(b.feet[side][joint]) < 1e-5, joint + ' jumped at ' + t);
    }
    const final = pose(plan.duration);
    const center = final.feet.left.ankle.clone().lerp(final.feet.right.ankle, .5);
    assert.ok(final.doubleSupport && Math.hypot(center.x - x, center.z - z) < 1e-6);
    assert.ok(initial.pelvis.distanceTo(pose(0).pelvis) < 1e-6);
    if (plan.kind === 'turn') {
      const turn = pose(plan.apa.end);
      assert.ok(turn.gazeYaw > turn.headYaw && turn.headYaw > turn.chestYaw && turn.chestYaw > turn.pelvisYaw);
    }
  }
  human.dispose();
});

test('a stride loads and extends the knee while the trunk counters the pelvis', () => {
  const human = assembleHuman(base);
  const { skeleton, bones } = human;
  const plan = planFootsteps({ skeleton, targetPos });
  const start = plan.steps[5].land, cycle = plan.steps[7].land - start;
  const head = bones.head.getWorldQuaternion(new Quaternion());
  const sample = u => {
    const pose = evaluateLocomotionPose(skeleton, plan, start + u * cycle);
    const thigh = at(bones.calf_l).sub(at(bones.thigh_l)), shin = at(bones.foot_l).sub(at(bones.calf_l));
    const upper = at(bones.lowerarm_l).sub(at(bones.upperarm_l)), forearm = at(bones.hand_l).sub(at(bones.lowerarm_l));
    const hips = at(bones.thigh_l).sub(at(bones.thigh_r));
    // Recorded heads nod, turn and tilt by five or six degrees in all.
    assert.ok(head.angleTo(bones.head.getWorldQuaternion(new Quaternion())) * deg < 4);
    return { pose, knee: thigh.angleTo(shin) * deg, elbow: upper.angleTo(forearm) * deg,
      list: Math.asin(hips.y / hips.length()) * deg, arm: upper.z };
  };
  const contact = sample(0), load = sample(.145), middle = sample(.32), late = sample(.39);
  const push = sample(.585), off = sample(.62), swing = sample(.74);
  assert.ok(contact.knee < 8 && load.knee > 15 && load.knee < 18 && late.knee < 7);
  assert.ok(push.knee > 20 && swing.knee > 55 && swing.knee < 65);
  assert.equal(contact.pose.feet.left.patch, 'heel');
  assert.equal(load.pose.feet.left.patch, 'flat');
  assert.equal(push.pose.feet.left.patch, 'ball');
  assert.ok(push.pose.feet.left.toeBend > .3 && !swing.pose.feet.left.planted);
  assert.ok(contact.pose.pelvisYaw * contact.pose.chestYaw < 0 && contact.pose.pelvisYaw > 0);
  // Recorded hips turn furthest a tenth of a stride after heel strike.
  assert.ok(sample(.1).pose.pelvisYaw * deg > 4);
  // Recorded hips hang furthest soon after toe-off and are nearly level by mid-swing.
  assert.ok(load.list > 2.5 && load.list < 5 && off.list < -2.5 && Math.abs(swing.list) < 3);
  assert.ok(middle.pose.pelvis.y > contact.pose.pelvis.y + .015 && middle.pose.sway > 0 && swing.pose.sway < 0);
  assert.ok(contact.arm < 0 && push.arm > 0 && push.elbow > contact.elbow + 10 && push.elbow < 45);
  human.dispose();
});

for (const [name, walker] of Object.entries(walkers)) test(`steady walking carries the pelvis and both knees smoothly through each transfer: ${name}`, async () => {
  const human = await walker();
  const { skeleton } = human;
  const plan = planFootsteps({ skeleton, targetPos, speed: 1.35 });
  const steps = plan.steps.slice(5, 8);
  // Sample every 10 ms, including both sides of each transfer. A continuous
  // position alone can hide a one-frame stall or a sharp reversal of flexion.
  const frames = [];
  for (let t = steps[0].land - .08; t <= steps[2].land + .08; t += .01) {
    const pose = evaluateLocomotionPose(skeleton, plan, t);
    frames.push({ t, z: pose.pelvis.z, y: pose.pelvis.y,
      left: pose.feet.left.kneeFlex * deg, right: pose.feet.right.kneeFlex * deg });
  }
  const diff = values => values.slice(1).map((v, i) => v - values[i]);
  const peak = values => Math.max(...values.map(Math.abs));
  const speed = diff(frames.map(f => f.z)).map(d => d / .01);
  assert.ok(Math.min(...speed) > .95 && Math.max(...speed) < 1.65);
  assert.ok(peak(diff(speed)) < .05, 'forward acceleration exceeded 5 m/s²');
  const dy = diff(frames.map(f => f.y));
  assert.ok(peak(dy) < .003 && peak(diff(dy)) < .0012, 'vertical jolt');
  // Bound third differences (jerk times dt³) in metres and degrees.
  assert.ok(peak(diff(diff(dy))) < .001);
  for (const side of ['left', 'right']) {
    const knee = frames.map(f => f[side]);
    // The hips are at their fastest when the heel lands, so the knee yields at
    // once: recorded knees gain 2.3° in the first 25 ms.
    assert.ok(peak(diff(knee)) < 4.5 && peak(diff(diff(diff(knee)))) < 3.5);
    const step = steps.find(s => s.side === side);
    const push = frames.filter(f => f.t >= step.land - .04 && f.t <= step.land + .12);
    const trailing = side === 'left' ? 'right' : 'left';
    assert.ok(diff(push.map(f => f[trailing])).every(delta => delta > 0), 'trailing knee reversed');
  }
  human.dispose();
});

test('short opening and gathering steps accept weight without locking the leading knee', () => {
  const human = assembleHuman(base);
  const { skeleton } = human;
  for (const z of [.58, 2, 8]) {
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z }, speed: 1.35 });
    for (const step of new Set([plan.steps[0], plan.steps.at(-2)])) {
      let prior;
      for (let i = -4; i <= 12; i++) {
        const pose = evaluateLocomotionPose(skeleton, plan, step.land + i / 100);
        const knee = pose.feet[step.side].kneeFlex * deg;
        assert.ok(knee > 3 && (prior === undefined || Math.abs(knee - prior) < 4.5));
        prior = knee;
      }
    }
  }
  human.dispose();
});

for (const [who, walker] of Object.entries(walkers)) test(`no knee snaps in small steps, first steps and turns: ${who}`, async () => {
  const human = await walker(), at = name => human.bones[name].getWorldPosition(new Vector3());
  for (const [name, options] of Object.entries({ aside: { targetPos: { x: .3, z: 0 } }, back: { targetPos: { x: 0, z: -.4 }, targetYaw: 0 }, forward: { targetPos: { x: 0, z: 2.5 } } })) {
    const route = planFootsteps({ skeleton: human.skeleton, ...options }), past = [];
    for (let i = 0; i <= route.duration * 60; i++) {
      evaluateLocomotionPose(human.skeleton, route, i / 60);
      const now = ['calf_l', 'calf_r'].map(at);
      if (past.length === 2) now.forEach((p, k) => {
        const jolt = p.clone().add(past[0][k]).addScaledVector(past[1][k], -2).length();
        assert.ok(jolt < .025, `${name}: a knee snaps by ${jolt} m at ${i / 60}`);
      });
      past.push(now);
      if (past.length > 2) past.shift();
    }
  }
});

// An outer foot that comes round too soon lands with its toes against the other
// one, which looks like a stumble and lets the feet pass within a centimetre.
test('feet never point at each other in a turn', () => {
  const D = Math.PI / 180, to = (angle, far) => ({ x: -Math.sin(angle * D) * far, z: Math.cos(angle * D) * far });
  const stand = ahead => ({ onward: true, toeOut: { left: .12, right: .1 }, leftFoot: { x: .1, z: ahead, yaw: -.12, out: .12 }, rightFoot: { x: -.1, z: -ahead, yaw: .1, out: .1 } });
  const inwards = (plan, t) => {
    const { left, right } = sampleWalk(plan, t).feet;
    return Math.atan2(Math.sin(left.yaw - right.yaw), Math.cos(left.yaw - right.yaw)) / D;
  };
  const check = (name, options, turn, first = true) => {
    const plan = buildPlan({ legLength: .84, seed: 5, ...options });
    if (first) assert.equal(plan.startFoot, turn > 0 ? 'right' : 'left', name + ' does not open with the foot on that side');
    for (let t = 0; t <= plan.duration; t += 1 / 30) assert.ok(inwards(plan, t) < 10.5, `${name}: toes turn in by ${inwards(plan, t).toFixed(0)} degrees at ${t.toFixed(2)} s`);
    const { left, right } = plan.feet, end = (left.yaw + right.yaw) / 2 - ((right.out ?? 0) - (left.out ?? 0)) / 2, off = plan.targetYaw - end;
    assert.ok(Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < 1e-6, name + ' does not end facing its way');
  };
  for (const size of [30, 50, 70, 90, 110, 140, 179]) for (const turn of [size, -size]) {
    check(`${turn} on the spot`, { targetPos: { x: 0, z: 0 }, targetYaw: turn * D }, turn);
    for (const ahead of [0, .05, -.05]) {
      check(`${turn} on the spot from a stance`, { ...stand(ahead), targetPos: { x: 0, z: 0 }, targetYaw: turn * D }, turn);
      check(`leaving by ${turn}`, { ...stand(ahead), targetPos: to(turn, 3) }, turn);
      check(`half a step and ${turn}`, { ...stand(ahead), targetPos: to(180, .3), targetYaw: turn * D }, turn, false);
    }
    check(`arriving with ${turn} to go`, { ...stand(0), targetPos: to(0, 3), targetYaw: turn * D }, turn, false);
    check(`a corner of ${turn}`, { waypoints: [to(0, 1.5)], targetPos: { x: to(turn, 1.5).x, z: 1.5 + to(turn, 1.5).z } }, turn, false);
  }
});

// Faults: who goes off to the side or back turns on the spot first, feet together, as in a drill.
// Somebody of 80 turns in the same four steps and two seconds as somebody of 30.
test('who sets off to the side or back walks out of the turn, and old people take smaller steps round', () => {
  const D = Math.PI / 180, turn = (degrees, age) => {
    const plan = planFootsteps({ legLength: .84, seed: 5, walker: { age }, targetPos: { x: Math.sin(degrees * D) * 3, z: Math.cos(degrees * D) * 3 } });
    const round = plan.steps.findIndex(({ to }) => Math.abs(Math.abs(to.yaw) / D - degrees) < 10), step = plan.steps[round];
    return { steps: round + 1, seconds: step.land - plan.steps[0].lift, gone: Math.hypot(step.to.position.x, step.to.position.z) };
  };
  for (const degrees of [90, 135, 180]) for (const age of [30, 80]) assert.ok(turn(degrees, age).gone > .5, `${age} years, ${degrees}°: ${turn(degrees, age).gone} m on the way as the first foot points along it`);
  const [young, old] = [30, 80].map(age => turn(180, age));
  assert.ok(old.steps >= young.steps + 2 && old.seconds > 1.3 * young.seconds, `${old.steps} steps in ${old.seconds} s against ${young.steps} in ${young.seconds} s`);
});

test('a turn on the way off is no lunge to the side', () => {
  const { skeleton, bones, root } = assembleHuman(base), D = Math.PI / 180, at = name => bones[name].getWorldPosition(root.position.clone());
  const spread = () => {
    root.updateMatrixWorld(true);
    return Math.abs(at('foot_l').sub(at('foot_r')).dot(at('thigh_l').sub(at('thigh_r')).setY(0).normalize()));
  };
  for (const degrees of [135, 180]) for (const age of [30, 80]) {
    const plan = planFootsteps({ skeleton, seed: 5, walker: { age }, targetPos: { x: Math.sin(degrees * D) * 3, z: Math.cos(degrees * D) * 3 } });
    let most = 0;
    for (let t = 0; t < 4; t += .04) { evaluateLocomotionPose(skeleton, plan, t); most = Math.max(most, spread()); }
    assert.ok(most < .5 * plan.legLength, `${age} years, ${degrees}°: the feet are ${most.toFixed(2)} m apart across the body`);
  }
});

test('in a turn the head goes well ahead of the chest, less so in old age, and the eyes ahead of the head', () => {
  const { skeleton } = assembleHuman(base), turn = age => {
    const plan = planFootsteps({ skeleton, seed: 5, walker: { age }, targetPos: { x: 0, z: -3 } }), most = { head: 0, eyes: 0 };
    for (let t = 0; t < 3; t += .04) {
      const { gazeYaw, headYaw, chestYaw } = evaluateLocomotionPose(skeleton, plan, t);
      most.head = Math.max(most.head, Math.abs(headYaw - chestYaw) * 180 / Math.PI);
      most.eyes = Math.max(most.eyes, Math.abs(gazeYaw - headYaw) * 180 / Math.PI);
    }
    return most;
  };
  const [young, old] = [22, 67].map(turn);
  assert.ok(young.head > 17 && young.head < 30 && old.head < young.head - 2, `the head is ${young.head.toFixed(0)}° ahead at 22 and ${old.head.toFixed(0)}° at 67`);
  assert.ok(young.eyes > 15 && young.eyes < 45, `the eyes are ${young.eyes.toFixed(0)}° ahead of the head`);
});

test('on a straight way and in a gentle bend each foot points along it', () => {
  const D = Math.PI / 180, radius = 5, on = angle => ({ x: radius * (Math.cos(angle) - 1), z: radius * Math.sin(angle) });
  for (const bend of [0, 1]) {
    const waypoints = bend ? [.25, .5, .75].map(on) : [], targetPos = bend ? on(1) : { x: 0, z: 5 };
    const { steps } = buildPlan({ legLength: .84, variability: 0, waypoints, targetPos, targetYaw: bend, onward: true });
    let way = 0;
    for (const { side, kind, to, advance, roll } of steps) if (kind === 'walk') {
      way += advance;
      const off = to.yaw - bend * way / radius + (side === 'left' ? 1 : -1) * 4 * D * roll * (to === steps.at(-2).to ? 0 : 1);
      assert.ok(Math.abs(off) < 1.5 * D, `a foot points ${(off / D).toFixed(1)} degrees off the way after ${way.toFixed(1)} m`);
    }
  }
});

test('a stop brakes early, closes in without halting and does not jolt the hips', () => {
  const human = assembleHuman(base);
  const { skeleton } = human;
  for (const speed of [.9, 1.25, 1.6]) {
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 }, speed, variability: 0 });
    const at = t => evaluateLocomotionPose(skeleton, plan, t).pelvis.clone(), h = 1 / 60;
    const forward = t => (at(t + h / 2).z - at(t - h / 2).z) / h;
    const brake = plan.steps.at(-2).land, last = plan.steps.at(-1).land;
    for (let t = brake; t < last + .8; t += h) {
      const share = forward(t) / plan.cruise;
      if (t < last) assert.ok(share > .15, 'halts at ' + share);
      if (t > brake + .6 * (last - brake)) assert.ok(share < .4, 'still at ' + share);
      assert.ok(Math.abs(at(t + h).y - 2 * at(t).y + at(t - h).y) / h ** 2 < 10, 'jolts at ' + t);
    }
  }
  human.dispose();
});

test('a load leans the trunk over it while walking, and moves neither feet nor eyes', () => {
  const human = assembleHuman(base), { skeleton, bones } = human;
  const walk = carrying => {
    human.setPose({});
    const plan = planFootsteps({ skeleton, targetPos, variability: 0, ...carrying && { carrying } }), feet = [];
    const look = t => {
      evaluateLocomotionPose(skeleton, plan, t);
      const [hip, shoulder] = ['thigh_', 'upperarm_'].map(name => at(bones[name + 'l']).add(at(bones[name + 'r'])).divideScalar(2)), up = shoulder.sub(hip);
      feet.push(at(bones.foot_l), at(bones.foot_r));
      return { tilt: Math.atan2(up.z, up.y) * deg, head: bones.head.getWorldQuaternion(new Quaternion()) };
    };
    const ends = [look(0).tilt, look(plan.duration).tilt], way = Array.from({ length: 24 }, (_, i) => look(plan.duration * (.35 + .3 * i / 24)));
    return { ends, tilt: way.reduce((sum, { tilt }) => sum + tilt, 0) / way.length, heads: way.map(({ head }) => head), feet };
  };
  const free = walk();
  // Goh et al. 1998 for the packs, Havens et al. 2024 for the baby. The plain
  // spine of this figure takes a sixth less than that of a built one.
  for (const [load, lean, room] of [[{ share: .15 }, 7.3, 1.3], [{ share: .3 }, 12.3, 2], [{ share: .09, behind: -.22, above: .25 }, -4.8, 1]]) {
    const own = walk(load), more = own.tilt - free.tilt;
    assert.ok(Math.abs(more - lean) < room, `${JSON.stringify(load)} leans the trunk by ${more} degrees`);
    own.ends.forEach((tilt, i) => assert.ok(Math.abs(tilt - free.ends[i]) < 1e-6, 'leans while standing'));
    own.feet.forEach((p, i) => assert.ok(p.distanceTo(free.feet[i]) < 1e-9, 'moves a foot'));
    own.heads.forEach((q, i) => assert.ok(q.angleTo(free.heads[i]) < 1e-6, 'turns the head'));
  }
  assert.throws(() => walk({ share: 15 }), /share/);
  human.dispose();
});

test('custom arm and head layers survive an absolute seek', () => {
  const human = assembleHuman(base);
  const { skeleton, bones } = human;
  const plan = planFootsteps({ skeleton, targetPos, armSwing: { left: false }, headLead: false, enableApa: false });
  assert.equal(plan.apa, null);
  const links = [bones.head, bones.upperarm_l, bones.lowerarm_l, bones.hand_l];
  const saved = links.map(b => b.quaternion.clone());
  evaluateLocomotionPose(skeleton, plan, plan.steps[4].land);
  links.forEach((b, i) => assert.ok(b.quaternion.equals(saved[i])));
  human.dispose();
});

test('careful walking shortens the step, flattens the foot and stays longer on both', () => {
  const human = assembleHuman(base);
  const { skeleton, bones } = human;
  function sample(walker) {
    const plan = planFootsteps({ skeleton, targetPos, speed: 1.2, variability: 0, walker });
    const [a, , b] = plan.steps.slice(5), cycle = b.land - a.land;
    const pose = t => evaluateLocomotionPose(skeleton, plan, a.land + t * cycle);
    const contact = pose(0), both = (a.end - a.land) / a.duration;
    const yaw = Math.abs(contact.pelvisYaw), pitch = contact.feet[a.side].pitch;
    pose(.2);
    return { plan, length: a.advance, yaw, pitch, both, list: Math.abs(at(bones.thigh_l).y - at(bones.thigh_r).y), roll: pose(.6).feet[a.side].pitch };
  }
  const steady = sample({ balance: 1 }), careful = sample({ balance: .4 });
  assert.ok(careful.length < .95 * steady.length && careful.pitch < .7 * steady.pitch && careful.pitch > 0);
  assert.ok(careful.both > 1.1 * steady.both && careful.yaw < steady.yaw && careful.list < steady.list);
  assert.ok(careful.roll > steady.roll && careful.roll < 0);
  // Age only fills in abilities: handing over the same ones gives the same walk.
  const aged = planFootsteps({ skeleton, targetPos, walker: { age: 80 } });
  const { age, ...abilities } = aged.walker;
  assert.deepEqual(JSON.stringify(planFootsteps({ skeleton, targetPos, walker: { ...abilities, age: 80 } })), JSON.stringify(aged));
  assert.ok(aged.speed < planFootsteps({ skeleton, targetPos }).speed);
  for (const walker of [{ age: 5 }, { balance: 2 }, { strength: 0 }, { weaker: { side: 'both' } }])
    assert.throws(() => planFootsteps({ skeleton, targetPos, walker }), RangeError);
  human.dispose();
});

test('a weaker leg carries for less time, and the step past it is shorter', () => {
  const plan = planFootsteps({ legLength: .82, targetPos, variability: 0, walker: { weaker: { side: 'left', strength: .5 } } });
  const steps = plan.steps.slice(3, 7), mean = (side, key) => steps.filter(s => s.side === side).reduce((sum, s) => sum + s[key], 0) / 2;
  // The right foot swings while the left leg carries.
  assert.ok(mean('right', 'duration') < .92 * mean('left', 'duration') && mean('right', 'advance') < .92 * mean('left', 'advance'));
  assert.ok(Math.abs(plan.feet.left.position.z - targetPos.z) < 1e-9);
});

test('the hips are quickest at heel strike, slowest over the leg, and roll to a stop', () => {
  const human = assembleHuman(base), { skeleton } = human;
  const plan = planFootsteps({ skeleton, targetPos, variability: 0 });
  const z = t => evaluateLocomotionPose(skeleton, plan, t).pelvis.z, speed = t => (z(t + .01) - z(t - .01)) / .02;
  const step = plan.steps[5], share = u => speed(step.land + u * step.duration) / plan.cruise;
  // Marker data, 1288 strides: 1.19 of the mean speed after contact, 0.88 later.
  assert.ok(share(.08) > 1.08 && share(.08) < 1.25 && share(.62) < .92 && share(.62) > .8);
  // Nothing halts within a frame: from walking pace to rest under 5 m/s².
  const { feet, end } = plan.arrival;
  assert.equal(plan.duration, end);
  let last = speed(feet - .8);
  for (let t = feet - .78; t < end - .02; t += .02) {
    const now = speed(t);
    assert.ok(Math.abs(now - last) < .1, 'hips jerk at ' + (t - feet));
    last = now;
  }
  assert.ok(Math.abs(last) < .01 && speed(feet) > .1);
  human.dispose();
});

// Fault: the body freezes half a second after the last footfall. People pass the mark by half a centimetre and come back.
test('the hips roll past the mark and back after the last footfall', () => {
  const human = assembleHuman(base), { skeleton, bones } = human;
  const plan = planFootsteps({ skeleton, targetPos, speed: 1.23, variability: 0 }), { feet, end } = plan.arrival;
  const read = t => { evaluateLocomotionPose(skeleton, plan, t); human.root.updateMatrixWorld(true); return bones.pelvis.getWorldPosition(new Vector3()).z; };
  const rest = read(end), past = t => read(feet + t) - rest, furthest = Math.max(past(.8), past(.9), past(1)), back = (past(1.1) - past(1.2)) / .1;
  assert.ok(furthest > .004 && furthest < .011, `${100 * furthest} cm past the mark`);
  assert.ok(back > .01, `${100 * back} cm/s on the way back`);
  human.dispose();
});

test('a very slow first step cannot start before the weight shift or overshoot the stance', () => {
  const human = assembleHuman(base);
  const { skeleton } = human;
  for (const speed of [.02, .05, .1]) {
    const plan = planFootsteps({ skeleton, targetPos, speed });
    const first = plan.steps[0];
    assert.ok(first.start > 0 && first.lift === plan.apa.end);
    for (let i = 0; i <= 50; i++) {
      const pose = evaluateLocomotionPose(skeleton, plan, first.end * i / 50);
      assert.ok(pose.pelvis.z >= -1e-6 && pose.pelvis.z <= first.to.position.z);
    }
  }
  human.dispose();
});

// Fault: a load the hands push is ignored, applies to the whole walk, or bends it off its mark.
test('a load slows and shortens the walk only where it is, and its hips can be read without posing', () => {
  const { skeleton, bones } = assembleHuman(base), options = { skeleton, targetPos, variability: 0 };
  const free = planFootsteps(options), heavy = s => s > 3 && s < 6 ? { pace: .7, maxStep: .5, both: .06, ahead: .05, turn: .3 } : {};
  const loaded = planFootsteps({ ...options, load: heavy });
  let walked = 0;
  const steps = loaded.steps.map(step => ({ ...step, at: walked += step.advance }));
  const inside = steps.filter(s => s.at > 3.7 && s.at < 5.8), before = steps.filter(s => s.at > 1 && s.at < 2.5);
  assert.ok(inside.length > 2 && before.length > 1);
  for (const s of inside) assert.ok(s.advance <= .5 + 1e-6 && s.advance / s.duration < .75 * free.speed, 'step at ' + s.at);
  for (const s of before) assert.ok(s.advance > .55, 'free step at ' + s.at);
  assert.ok(loaded.duration > free.duration + .5 && Math.abs(walked - 8) < .05);
  for (const t of [.2, 2.1, 4.4, loaded.duration]) {
    const hips = sampleHips(skeleton, loaded, t);
    evaluateLocomotionPose(skeleton, loaded, t);
    assert.ok(hips.position.distanceTo(at(bones.pelvis)) < .001, 'hips at ' + t);
  }
  for (const wrong of [{ pace: 0 }, { maxStep: .1 }, { both: .5 }, { ahead: 1 }]) assert.throws(() => planFootsteps({ ...options, load: () => wrong }), RangeError);
});

async function runningAdult(family) {
  const bases = process.env.HUMAN_BASES;
  const source = bases ? await loadHuman(join(bases, family + '_base.glb')) : syntheticHuman({ family });
  return assembleHuman(source, { wardrobe: ['runner'] });
}

function pointsOf(human, names) {
  return names.map(name => at(human.bones[name]));
}

test('running floats at Earth gravity and the supporting knee stays within the loading range', async t => {
  // Fukuchi et al. (2017), Table 4. Cadences are converted to footfalls/min.
  // Novacheck (1998), Fig. 3, shows roughly 45° at peak stance loading.
  const measured = [
    { pace: 2.5, cadence: [161.64, 9.26], hip: [43.75, 6.06], knee: [93.52, 10.36], loading: [40, 55] },
    { pace: 3.5, cadence: [171.36, 10.54], hip: [52.76, 5.75], knee: [108.68, 10.65], loading: [40, 55] },
    { pace: 4.5, cadence: [183.48, 13.38], hip: [60.50, 6.06], knee: [119.12, 10.37], loading: [45, 55] },
  ];
  for (const family of ['female', 'male']) await t.test(family, async () => {
    const human = await runningAdult(family);
    try {
      const { skeleton, bones } = human, L = measureLegLength(skeleton), scale = Math.sqrt(L / .82);
      const targetPos = { x: 0, z: 26 * L / .82 };
      const pose = (plan, time) => evaluateLocomotionPose(skeleton, plan, time);
      let previous = { cadence: 0, duty: 1 };
      for (const { pace, cadence, hip, knee, loading } of measured) {
        const plan = planFootsteps({ skeleton, targetPos, gait: 'auto', speed: pace * scale });
        assert.equal(plan.kind, 'run');
        const cruise = plan.steps.filter(step => step.speed >= .999 * plan.cruise && step.kind === 'stride'
          && plan.at(step.end).speed >= .999 * plan.cruise);
        assert.ok(cruise.length >= 4);
        for (const step of cruise) {
          const interval = step.end - step.takeoff;
          assert.ok(interval > 0 && step.flight > 0);
          const poses = [.25, .75, .50].map(u => pose(plan, step.takeoff + interval * u));
          for (const p of poses) {
            assert.ok(p.airborne && !p.doubleSupport);
            for (const foot of Object.values(p.feet)) assert.ok(!foot.planted && foot.clearance > 0);
          }
          const [a, b, middle] = poses.map(p => p.mass), dt = interval / 4;
          const acceleration = a.clone().add(b).addScaledVector(middle, -2).divideScalar(dt * dt);
          assert.ok(acceleration.distanceTo(new Vector3(0, -9.81, 0)) < .002, acceleration.toArray().join(', '));
        }
        const start = cruise[1], end = cruise[3], span = end.land - start.land;
        const actualCadence = 120 * scale / span, duty = (start.takeoff - start.land) / span;
        assert.ok(actualCadence > previous.cadence && duty < previous.duty && duty < .5);
        assert.ok(Math.abs(actualCadence - cadence[0]) <= cadence[1], 'cadence ' + actualCadence);
        previous = { cadence: actualCadence, duty };
        const key = start.side[0], left = start.side === 'left' ? 1 : -1;
        let hipMax = 0, kneeMax = 0, loadedMax = 0, armFront = -Infinity, armBack = Infinity;
        const restPelvis = new Quaternion();
        skeleton.boneInverses[skeleton.bones.indexOf(bones.pelvis)].clone().invert().decompose(new Vector3(), restPelvis, new Vector3());
        restPelvis.invert();
        for (let i = 0; i <= 120; i++) {
          const p = pose(plan, start.land + span * i / 120);
          const [h, k, f, u, e, w] = pointsOf(human, ['thigh_', 'calf_', 'foot_', 'upperarm_', 'lowerarm_', 'hand_'].map(n => n + key));
          const thigh = k.sub(h), shin = f.sub(at(bones['calf_' + key]));
          const hipTurn = bones.pelvis.getWorldQuaternion(new Quaternion()).multiply(restPelvis);
          const flex = thigh.clone().applyQuaternion(hipTurn.invert());
          hipMax = Math.max(hipMax, Math.atan2(flex.z, -flex.y) * deg);
          const flexion = thigh.angleTo(shin) * deg;
          if (p.feet[start.side].planted) loadedMax = Math.max(loadedMax, flexion);
          else kneeMax = Math.max(kneeMax, flexion);
          const upper = e.sub(u), fore = w.sub(at(bones['lowerarm_' + key]));
          const elbow = upper.angleTo(fore) * deg;
          assert.ok(elbow >= 85 && elbow <= 100, 'elbow ' + elbow);
          if (!i) assert.ok(left * p.pelvisYaw > 0 && p.pelvisYaw * p.chestYaw < 0 && upper.z < 0);
          armFront = Math.max(armFront, upper.z);
          armBack = Math.min(armBack, upper.z);
        }
        assert.ok(Math.abs(hipMax - hip[0]) <= hip[1], 'peak hip flexion ' + hipMax);
        assert.ok(Math.abs(kneeMax - knee[0]) <= knee[1], 'peak swing knee flexion ' + kneeMax);
        assert.ok(loadedMax >= loading[0] && loadedMax <= loading[1], 'peak stance knee flexion ' + loadedMax + ' at ' + pace + ' m/s');
        assert.ok(armFront - armBack > .24 * L);
      }
    } finally { human.dispose(); }
  });
});

test('a run says what it cannot carry out, instead of running as if nobody had asked', () => {
  const run = { legLength: .82, targetPos: { x: 0, z: 18 }, gait: 'auto', speed: 3.5 };
  assert.equal(planFootsteps({ ...run, gravity: 'earth' }).kind, 'run');
  assert.throws(() => planFootsteps({ ...run, carrying: { share: .2 } }), /does not support carrying/);
  assert.throws(() => planFootsteps({ ...run, gravity: 'moon' }), /gravity of the Earth/);
});

test('both gait changes preserve 60 Hz joint motion and a seekable stand-to-stand route', async t => {
  for (const family of ['female', 'male']) await t.test(family, async () => {
    const human = await runningAdult(family);
    try {
      const { skeleton } = human, L = measureLegLength(skeleton);
      const speed = 3.5 * Math.sqrt(L / .82), targetPos = { x: 0, z: 18 };
      const plan = planFootsteps({ skeleton, targetPos, speed, gait: 'auto' });
      const pose = time => evaluateLocomotionPose(skeleton, plan, time);
      const start = pose(0), stop = pose(plan.duration);
      assert.ok(start.doubleSupport && stop.doubleSupport);
      assert.ok(Math.abs(stop.feet.left.ankle.clone().lerp(stop.feet.right.ankle, .5).z - targetPos.z) < 1e-8);
      const joints = ['pelvis', 'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r', 'hand_l', 'hand_r'];
      const snap = time => {
        const p = pose(time);
        return { ...p, joints: pointsOf(human, joints) };
      };
      const samples = [];
      for (let frame = 0; frame / 60 <= plan.duration; frame++) samples.push(snap(frame / 60));
      const threshold = Math.sqrt(.5 * 9.81 * L);
      const borders = samples.filter((p, i) => i && (p.speed > threshold) !== (samples[i - 1].speed > threshold));
      assert.equal(borders.length, 2);
      assert.ok(samples.some(p => p.time > plan.apa.end && p.time < borders[0].time && p.doubleSupport));
      assert.ok(samples.some(p => p.time > borders[1].time && p.time < plan.arrival.feet && p.doubleSupport));
      for (const { time } of borders) {
        const section = samples.filter(p => Math.abs(p.time - time) <= .66);
        assert.ok(section.some(p => p.airborne) && section.some(p => !p.airborne));
        for (let i = 2; i < section.length; i++) {
          const [a, b, c] = section.slice(i - 2, i + 1);
          assert.ok(c.pelvis.z > b.pelvis.z, 'frozen or backwards frame at ' + c.time);
          for (const [j, joint] of c.joints.entries()) {
            const velocityChange = joint.clone().add(a.joints[j]).addScaledVector(b.joints[j], -2).multiplyScalar(60);
            assert.ok(velocityChange.length() < 5.6 * L, joints[j] + ' accelerated abruptly at ' + c.time + ': ' + velocityChange.length());
          }
        }
        for (const step of plan.steps) for (const event of [step.lift, step.land]) {
          if (Math.abs(event - time) > .40) continue;
          const dt = 1e-4, a = snap(event - dt), b = snap(event), c = snap(event + dt);
          for (const [j, joint] of c.joints.entries()) {
            const change = joint.clone().add(a.joints[j]).addScaledVector(b.joints[j], -2).divideScalar(dt);
            assert.ok(change.length() < .35 * L, joints[j] + ' changed velocity at ' + event + ': ' + change.length());
          }
        }
        const at = time + .017, a = snap(at);
        snap(.13);
        const repeated = snap(at);
        assert.ok(a.joints.every((v, j) => v.distanceTo(repeated.joints[j]) < 1e-9));
      }
      const walk = planFootsteps({ skeleton, targetPos, speed });
      for (let i = 0; i * .013 <= walk.duration; i++) assert.ok(Object.values(evaluateLocomotionPose(skeleton, walk, i * .013).feet).some(foot => foot.planted));
    } finally { human.dispose(); }
  });
});
