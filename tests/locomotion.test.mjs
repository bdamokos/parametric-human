import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { evaluateLocomotionPose, measureLegLength, planFootsteps } from 'parametric-human/solvers';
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
    assert.ok(head.angleTo(bones.head.getWorldQuaternion(new Quaternion())) < 1e-5);
    return { pose, knee: thigh.angleTo(shin) * deg, elbow: upper.angleTo(forearm) * deg,
      list: Math.asin(hips.y / hips.length()) * deg, arm: upper.z };
  };
  const contact = sample(0), load = sample(.145), middle = sample(.32), late = sample(.39);
  const push = sample(.585), swing = sample(.74);
  assert.ok(contact.knee < 8 && load.knee > 15 && load.knee < 18 && late.knee < 7);
  assert.ok(push.knee > 20 && swing.knee > 55 && swing.knee < 65);
  assert.equal(contact.pose.feet.left.patch, 'heel');
  assert.equal(load.pose.feet.left.patch, 'flat');
  assert.equal(push.pose.feet.left.patch, 'ball');
  assert.ok(push.pose.feet.left.toeBend > .3 && !swing.pose.feet.left.planted);
  assert.ok(contact.pose.pelvisYaw * contact.pose.chestYaw < 0 && contact.pose.pelvisYaw * deg > 4);
  assert.ok(load.list > 2.5 && load.list < 5 && swing.list < -2.5);
  assert.ok(middle.pose.pelvis.y > contact.pose.pelvis.y + .015 && middle.pose.sway > 0 && swing.pose.sway < 0);
  assert.ok(contact.arm < 0 && push.arm > 0 && push.elbow > contact.elbow && push.elbow < 27);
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
    assert.ok(peak(diff(knee)) < 4.5 && peak(diff(diff(diff(knee)))) < 1.6);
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

test('the older-adult profile changes joint excursion at a matched walking speed', () => {
  const human = assembleHuman(base);
  const { skeleton, bones } = human;
  function sample(profile) {
    const plan = planFootsteps({ skeleton, targetPos, speed: 1.33, profile });
    const start = plan.steps[5].land, cycle = plan.steps[7].land - start;
    const pose = t => evaluateLocomotionPose(skeleton, plan, start + t * cycle);
    const yaw = pose(0).pelvisYaw;
    const loading = pose(.15).feet.left.kneeFlex;
    pose(.2);
    const list = at(bones.thigh_l).y - at(bones.thigh_r).y;
    const roll = pose(.60).feet.left.pitch;
    const swing = pose(.74).feet.left.kneeFlex;
    return { cycle, yaw, loading, list, roll, swing };
  }
  const ordinary = sample(), older = sample('older_adult');
  assert.deepEqual(ordinary, sample('adult'));
  assert.equal(ordinary.cycle, older.cycle);
  assert.ok(older.yaw < ordinary.yaw && older.list < ordinary.list);
  assert.ok(older.loading > ordinary.loading && older.swing > ordinary.swing);
  assert.ok(older.roll > ordinary.roll && older.roll < 0);
  assert.throws(() => sample('unknown'), RangeError);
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
