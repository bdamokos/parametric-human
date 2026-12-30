import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import {
  TRANSITION_JOINT_LIMITS,
  TRANSITION_PIN_SITES,
  clampSwingTwist,
  createTransitionSolver,
  minJerk,
  minJerkDerivative,
  minJerkSecondDerivative,
  swingTwistDecompose,
} from 'parametric-human/solvers/transition';
import { syntheticHuman } from './support/synthetic.mjs';

const DEG = Math.PI / 180;

test('minJerk has exact C2 boundary conditions and matches finite differences', () => {
  // Catches easing formula typos or non-zero velocity/acceleration at endpoints.
  assert.equal(minJerk(0), 0);
  assert.equal(minJerk(1), 1);
  assert.equal(minJerk(-0.5), 0);
  assert.equal(minJerk(1.5), 1);
  assert.equal(minJerk(0.5), 0.5);
  assert.equal(minJerkDerivative(0), 0);
  assert.equal(minJerkDerivative(1), 0);
  assert.equal(minJerkSecondDerivative(0), 0);
  assert.equal(minJerkSecondDerivative(1), 0);

  let prev = 0;
  const h = 1e-5;
  for (let i = 1; i <= 99; i++) {
    const t = i / 100;
    const val = minJerk(t);
    assert.ok(val > prev, `minJerk not strictly increasing at t=${t}`);
    prev = val;
    const fd1 = (minJerk(t + h) - minJerk(t - h)) / (2 * h);
    const fd2 = (minJerkDerivative(t + h) - minJerkDerivative(t - h)) / (2 * h);
    assert.ok(Math.abs(fd1 - minJerkDerivative(t)) < 1e-7, `first derivative mismatch at ${t}`);
    assert.ok(Math.abs(fd2 - minJerkSecondDerivative(t)) < 1e-6, `second derivative mismatch at ${t}`);
  }
});

test('swingTwistDecompose reconstructs arbitrary rotations without hemisphere flips', () => {
  // Catches axis-projection sign errors or non-orthogonal swing components.
  const axis = new Vector3(0, 1, 0);
  const samples = [
    new Quaternion(),
    new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 72 * DEG),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -110 * DEG),
    new Quaternion().setFromAxisAngle(new Vector3(0.4, 0.7, -0.5).normalize(), 125 * DEG),
    new Quaternion().setFromAxisAngle(new Vector3(0.2, -0.9, 0.3).normalize(), 175 * DEG),
  ];
  for (const q of samples) {
    const { swing, twist, twistAngle } = swingTwistDecompose(q, axis);
    const rebuilt = swing.clone().multiply(twist).normalize();
    assert.ok(Math.abs(rebuilt.dot(q)) > 1 - 1e-10, 'swing * twist failed to reconstruct q');
    // Swing vector part must be orthogonal to twist axis.
    assert.ok(Math.abs(swing.y) < 1e-10, `swing retains twist component ${swing.y}`);
    assert.ok(Number.isFinite(twistAngle));
    // Opposite sign quaternion (-q) represents the same rotation and must decompose identically.
    const neg = new Quaternion(-q.x, -q.y, -q.z, -q.w);
    const d2 = swingTwistDecompose(neg, axis);
    assert.ok(Math.abs(d2.twistAngle - twistAngle) < 1e-10);
    assert.ok(d2.swing.angleTo(swing) < 1e-10);
  }
});

test('clampSwingTwist respects asymmetric elliptical ROM limits without NaNs', () => {
  // Catches knee hyperextension or out-of-range twist leaking through clamping.
  const kneeLim = TRANSITION_JOINT_LIMITS.calf_l;
  // Excessive hyperextension (-40 deg) must clamp near -4 deg.
  const hyper = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -40 * DEG);
  const clampedHyper = clampSwingTwist(hyper, kneeLim);
  const { swing: hs } = swingTwistDecompose(clampedHyper, new Vector3(0, 1, 0));
  const hyperAngle = 2 * Math.atan2(hs.x, hs.w);
  assert.ok(hyperAngle >= kneeLim.swingU[0] - 1e-6 && hyperAngle <= kneeLim.swingU[1] + 1e-6);

  // Valid deep knee bend (120 deg) must pass unchanged.
  const bend = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 120 * DEG);
  const clampedBend = clampSwingTwist(bend, kneeLim);
  assert.ok(clampedBend.angleTo(bend) < 1e-6);

  // Excessive axial twist on spine must clamp to twist bounds.
  const spineLim = TRANSITION_JOINT_LIMITS.spine_02;
  const overTwist = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 90 * DEG);
  const clampedTwist = clampSwingTwist(overTwist, spineLim);
  const { twistAngle } = swingTwistDecompose(clampedTwist, new Vector3(0, 1, 0));
  assert.ok(Math.abs(twistAngle - spineLim.twist[1]) < 1e-6);
});

test('createTransitionSolver is stateless, deterministic, and locks foot pins across sit-to-stand', () => {
  // Catches sliding feet during pinned intervals or order-dependent state drift.
  const figure = assembleHuman(syntheticHuman());
  const seatedPose = {
    surfaceY: 0,
    joints: {
      spine: { lean: 14 },
      hip_l: { raise: 85, abduct: 6 },
      hip_r: { raise: 85, abduct: 6 },
      knee_l: { flex: 92 },
      knee_r: { flex: 92 },
      ankle_l: { flex: -7 },
      ankle_r: { flex: -7 },
      shoulder_l: { raise: 35, abduct: 10 },
      shoulder_r: { raise: 35, abduct: 10 },
      elbow_l: { flex: 75 },
      elbow_r: { flex: 75 },
    },
  };
  const standingPose = {
    surfaceY: 0,
    joints: {
      spine: { lean: 2 },
      shoulder_l: { raise: 8, abduct: 5 },
      shoulder_r: { raise: 8, abduct: 5 },
      elbow_l: { flex: 14 },
      elbow_r: { flex: 14 },
    },
  };

  figure.setPose(seatedPose);
  const leftFootTarget = figure.bones.foot_l.getWorldPosition(new Vector3());
  const rightFootTarget = figure.bones.foot_r.getWorldPosition(new Vector3());

  const solver = createTransitionSolver(figure, {
    from: seatedPose,
    to: standingPose,
    duration: 2.0,
    pins: [
      { site: 'foot_l', target: leftFootTarget, start: 0, end: 1, priority: 0 },
      { site: 'foot_r', target: rightFootTarget, start: 0, end: 1, priority: 0 },
    ],
  });

  // Check pinned foot lock across mid-transition samples.
  for (const t of [0, 0.4, 1.0, 1.5, 2.0]) {
    const res = solver.sample(t);
    assert.ok(res.maxPinError < 0.012, `foot pin slid by ${(res.maxPinError * 1000).toFixed(2)} mm at t=${t}`);
    for (const b of figure.skeleton.bones) {
      assert.ok(Number.isFinite(b.quaternion.lengthSq()), `non-finite quaternion on ${b.name}`);
    }
  }

  // Determinism: sampling t=0.85 directly must match sampling after other timestamps.
  solver.sample(0.85);
  const first = figure.skeleton.bones.map(b => b.quaternion.toArray());
  solver.sample(1.9);
  solver.sample(0.1);
  solver.sample(0.85);
  const second = figure.skeleton.bones.map(b => b.quaternion.toArray());
  for (let i = 0; i < first.length; i++) {
    for (let k = 0; k < 4; k++) {
      assert.ok(Math.abs(first[i][k] - second[i][k]) < 1e-12, `non-deterministic bone ${figure.skeleton.bones[i].name}`);
    }
  }
  figure.dispose();
});

test('pin activation/release schedules and surface plane constraints behave smoothly', () => {
  // Catches hard snaps on pin release or feet dropping below a floor plane.
  assert.ok(TRANSITION_PIN_SITES.includes('knee_l') && TRANSITION_PIN_SITES.includes('back'));
  const figure = assembleHuman(syntheticHuman());
  const poseA = { surfaceY: 0, joints: { shoulder_l: { raise: 10 }, elbow_l: { flex: 15 } } };
  const poseB = { surfaceY: 0, joints: { shoulder_l: { raise: 95, abduct: 20 }, elbow_l: { flex: 55 } } };

  figure.setPose(poseA);
  const handStart = figure.bones.hand_l.getWorldPosition(new Vector3());
  const footStart = figure.bones.foot_l.getWorldPosition(new Vector3());

  const solver = createTransitionSolver(figure, {
    from: poseA,
    to: poseB,
    pins: [
      { site: 'foot_l', surface: { y: footStart.y, normal: [0, 1, 0] }, start: 0, end: 1 },
      { site: 'hand_l', target: handStart, start: 0, end: 0.55, fadeOut: 0.25 },
    ],
  });

  const hold = solver.sample(0.2);
  assert.equal(hold.pins[1].weight, 1);
  assert.ok(hold.pins[1].positionError < 0.015, 'hand pin failed to hold during active window');

  const fading = solver.sample(0.425);
  assert.ok(fading.pins[1].weight > 0.1 && fading.pins[1].weight < 0.9, 'pin fadeOut should smoothly ramp');

  const released = solver.sample(0.85);
  assert.equal(released.pins[1].weight, 0);
  assert.ok(released.pins[1].position.y > handStart.y + 0.15, 'released hand failed to advance toward poseB');
  assert.ok(released.pins[0].surfaceError < 0.01, 'foot violated surface plane constraint');
  figure.dispose();
});

test('capsule self-collision avoidance pushes cross-body arm clear of torso', () => {
  // Catches forearm clipping through the chest during a cross-body transition.
  const figure = assembleHuman(syntheticHuman());
  const crossPose = {
    surfaceY: 0,
    joints: {
      shoulder_r: { raise: 65, abduct: -42, twist: 30 },
      elbow_r: { flex: 105 },
    },
  };
  const openPose = {
    surfaceY: 0,
    joints: {
      shoulder_r: { raise: 55, abduct: 35 },
      elbow_r: { flex: 30 },
    },
  };

  const withoutAvoid = createTransitionSolver(figure, {
    from: crossPose,
    to: openPose,
    avoidSelfCollision: false,
    limits: false,
  });
  const withAvoid = createTransitionSolver(figure, {
    from: crossPose,
    to: openPose,
    avoidSelfCollision: true,
    clearance: 0.008,
  });

  withoutAvoid.sample(0.1);
  const rawHand = figure.bones.hand_r.getWorldPosition(new Vector3());
  const avoided = withAvoid.sample(0.1);
  const clearHand = figure.bones.hand_r.getWorldPosition(new Vector3());
  assert.ok(avoided.maxPenetration <= 0.025, `residual capsule penetration ${(avoided.maxPenetration * 1000).toFixed(1)} mm too high`);
  assert.ok(Number.isFinite(rawHand.lengthSq()) && Number.isFinite(clearHand.lengthSq()));
  figure.dispose();
});

const basesDir = process.env.HUMAN_BASES;
for (const file of ['female_base.glb', 'male_base.glb']) {
  test(`real-base transition maintains pinned feet and finite helpers on ${file}`, {
    skip: (!basesDir || !existsSync(join(basesDir, file))) && 'Set HUMAN_BASES with adult GLB bases',
  }, async () => {
    const figure = assembleHuman(await loadHuman(join(basesDir, file)), {
      level: 'crowd',
      wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'],
    });
    const poseA = {
      surfaceY: 0,
      joints: {
        spine: { lean: 12 },
        hip_l: { raise: 75, abduct: 6 },
        hip_r: { raise: 75, abduct: 6 },
        knee_l: { flex: 82 },
        knee_r: { flex: 82 },
        ankle_l: { flex: -6 },
        ankle_r: { flex: -6 },
      },
    };
    const poseB = {
      surfaceY: 0,
      joints: {
        spine: { lean: 0 },
        shoulder_l: { raise: 35, abduct: 14 },
        elbow_l: { flex: 45 },
      },
    };
    figure.setPose(poseA);
    const footL = figure.bones.foot_l.getWorldPosition(new Vector3());
    const footR = figure.bones.foot_r.getWorldPosition(new Vector3());

    const solver = createTransitionSolver(figure, {
      from: poseA,
      to: poseB,
      pins: [
        { site: 'foot_l', target: footL, start: 0, end: 1 },
        { site: 'foot_r', target: footR, start: 0, end: 1 },
      ],
    });

    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const r = solver.sample(u);
      assert.ok(r.maxPinError < 0.015, `${file} foot pin error ${r.maxPinError} at u=${u}`);
      assert.ok(Number.isFinite(figure.bones.calf_half_l.quaternion.lengthSq()));
    }
    figure.dispose();
  });
}
