import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { evaluateLocomotionPose, measureLegLength, planFootsteps } from 'parametric-human/solvers';
import { sampleHips, sampleWalk } from '../src/solvers/footstep-pose.mjs';
import { buildPlan } from '../src/solvers/footstep-plan.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman();
const at = bone => bone.getWorldPosition(new Vector3());
const deg = 180 / Math.PI;
const targetPos = { x: 0, z: 8 };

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

test('steady walking carries the pelvis and both knees smoothly through each transfer', () => {
  const human = assembleHuman(base);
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

test('no knee snaps in small steps, first steps and turns', () => {
  const human = assembleHuman(syntheticHuman()), at = name => human.bones[name].getWorldPosition(new Vector3());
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
