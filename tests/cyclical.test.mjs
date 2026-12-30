import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import {
  CYCLICAL_PRESETS,
  clampedMinJerkWave,
  coupleBreathPhase,
  createCyclicalDriver,
  createTriplePoleFilter,
  stepExactSpring,
  stepExactSpringQuat,
  stepExactSpringVec3,
  stepTriplePole,
} from 'parametric-human/solvers/cyclical';

test('triple-pole filter is C2 smooth on step changes and exact partition-invariant', () => {
  // Catches clicks/velocity spikes on live frequency changes or Euler integration drift.
  const one = createTriplePoleFilter(0.5, 2.0);
  const sub = createTriplePoleFilter(0.5, 2.0);
  one.setTarget(2.0);
  sub.setTarget(2.0);

  // Immediately after a tiny step, position, velocity, and acceleration grow smoothly from 0.
  const firstTiny = stepTriplePole({ value: 0.5, velocity: 0, acceleration: 0 }, 2.0, 1e-4, 2.0);
  assert.ok(Math.abs(firstTiny.value - 0.5) < 1e-6, 'position jumped on step input');
  assert.ok(Math.abs(firstTiny.velocity) < 1e-3, 'velocity spiked on step input');
  assert.ok(Math.abs(firstTiny.acceleration) < 0.5, 'acceleration jumped discontinuously');

  // Partition invariance: 1 step of 0.6s vs 60 substeps of 0.01s must match in value, derivatives, and integral.
  const single = one.step(0.6);
  let subIntegral = 0;
  let lastSub = null;
  for (let i = 0; i < 60; i++) {
    lastSub = sub.step(0.01);
    subIntegral += lastSub.integral;
  }
  assert.ok(Math.abs(single.value - lastSub.value) < 1e-11, `value drift ${Math.abs(single.value - lastSub.value)}`);
  assert.ok(Math.abs(single.velocity - lastSub.velocity) < 1e-10, 'velocity drift across substeps');
  assert.ok(Math.abs(single.acceleration - lastSub.acceleration) < 1e-9, 'acceleration drift across substeps');
  assert.ok(Math.abs(single.integral - subIntegral) < 1e-11, `integral drift ${Math.abs(single.integral - subIntegral)}`);
});

test('clampedMinJerkWave stays bounded in [-1, 1] with smooth zero-velocity turnarounds', () => {
  // Catches overshoot past +/-1 or sharp derivative kinks at stroke reversals.
  for (const cfg of [{ duty: 0.5 }, { duty: 0.35, dwellTop: 0.1, dwellBottom: 0.1 }]) {
    for (let i = 0; i <= 200; i++) {
      const w = clampedMinJerkWave(i / 200, cfg);
      assert.ok(w.value >= -1 - 1e-12 && w.value <= 1 + 1e-12, `out of bounds ${w.value}`);
      assert.ok(w.unit >= 0 && w.unit <= 1);
      assert.ok(Number.isFinite(w.velocity) && Number.isFinite(w.acceleration));
    }
    const peak = clampedMinJerkWave(cfg.duty * (1 - (cfg.dwellTop ?? 0) - (cfg.dwellBottom ?? 0)), cfg);
    assert.ok(Math.abs(peak.value - 1) < 1e-10);
    assert.ok(Math.abs(peak.velocity) < 1e-10, 'nonzero velocity at reversal peak');
    assert.ok(Math.abs(peak.acceleration) < 1e-10, 'nonzero acceleration at reversal peak');
  }
});

test('exact matrix-exponential springs are unconditionally stable and partition-invariant in all 3 regimes', () => {
  // Catches numerical blowup on large dt, regime-boundary discontinuities, or non-unit quaternions.
  const regimes = [
    { name: 'underdamped', frequency: 3, dampingRatio: 0.3 },
    { name: 'critical', frequency: 3, dampingRatio: 1.0 },
    { name: 'near-critical', frequency: 3, dampingRatio: 1.0 + 1e-6 },
    { name: 'overdamped', frequency: 3, dampingRatio: 2.2 },
  ];

  for (const cfg of regimes) {
    // Extreme dt stability.
    const huge = stepExactSpring({ value: -3, velocity: 12 }, 1.5, 500, cfg);
    assert.ok(Math.abs(huge.value - 1.5) < 1e-9 && Math.abs(huge.velocity) < 1e-9, `${cfg.name} diverged on huge dt`);

    // Partition invariance: 1 step of 0.4s vs 40 substeps of 0.01s.
    const one = stepExactSpring({ value: -1.2, velocity: 2.5 }, 0.8, 0.4, cfg);
    let cur = { value: -1.2, velocity: 2.5 };
    for (let i = 0; i < 40; i++) cur = stepExactSpring(cur, 0.8, 0.01, cfg);
    assert.ok(Math.abs(one.value - cur.value) < 1e-10, `${cfg.name} scalar partition error`);
    assert.ok(Math.abs(one.velocity - cur.velocity) < 1e-9, `${cfg.name} scalar velocity partition error`);

    // Vector3 partition invariance.
    const vStart = { value: new Vector3(1, -2, 0.5), velocity: new Vector3(-1, 3, 0.2) };
    const vTarget = new Vector3(-0.5, 0.4, 2.0);
    const vOne = stepExactSpringVec3(vStart, vTarget, 0.3, cfg);
    let vCur = vStart;
    for (let i = 0; i < 30; i++) vCur = stepExactSpringVec3(vCur, vTarget, 0.01, cfg);
    assert.ok(vOne.value.distanceTo(vCur.value) < 1e-10, `${cfg.name} vec3 partition error`);

    // Quaternion stability, unit norm, and shortest-arc equivalence for q vs -q.
    const qStart = new Quaternion().setFromAxisAngle(new Vector3(0.3, 0.8, -0.5).normalize(), 1.1);
    const qTarget = new Quaternion().setFromAxisAngle(new Vector3(-0.6, 0.2, 0.7).normalize(), 0.7);
    const qNegTarget = new Quaternion(-qTarget.x, -qTarget.y, -qTarget.z, -qTarget.w);
    const qA = stepExactSpringQuat({ value: qStart }, qTarget, 0.25, cfg);
    const qB = stepExactSpringQuat({ value: qStart }, qNegTarget, 0.25, cfg);
    assert.ok(Math.abs(qA.value.length() - 1) < 1e-12, `${cfg.name} quaternion lost unit length`);
    assert.ok(qA.value.angleTo(qB.value) < 1e-10, `${cfg.name} quaternion took long arc on -q`);
    const qLong = stepExactSpringQuat({ value: qStart }, qTarget, 200, cfg);
    assert.ok(qLong.value.angleTo(qTarget) < 1e-9, `${cfg.name} quaternion failed to settle on huge dt`);
  }
});

test('createCyclicalDriver is partition-invariant during live frequency ramps and couples breath phase', () => {
  // Catches phase drift between fixed-rate and variable-rate stepping during online parameter changes.
  const a = createCyclicalDriver({
    preset: 'squat',
    cutoffHz: 2.0,
    followers: {
      headNod: { type: 'scalar', frequency: 3.5, dampingRatio: 0.7, gain: 0.2 },
      pelvisSway: { type: 'vec3', frequency: 3.0, dampingRatio: 0.85, gain: 0.04, axis: [1, 0, 0] },
      torsoTilt: { type: 'quat', frequency: 3.0, dampingRatio: 0.8, gain: 0.15, axis: [1, 0, 0] },
    },
  });
  const b = createCyclicalDriver({
    preset: 'squat',
    cutoffHz: 2.0,
    followers: {
      headNod: { type: 'scalar', frequency: 3.5, dampingRatio: 0.7, gain: 0.2 },
      pelvisSway: { type: 'vec3', frequency: 3.0, dampingRatio: 0.85, gain: 0.04, axis: [1, 0, 0] },
      torsoTilt: { type: 'quat', frequency: 3.0, dampingRatio: 0.8, gain: 0.15, axis: [1, 0, 0] },
    },
  });

  a.setTarget({ frequency: 1.35, amplitude: 0.8, phaseBias: 0.1 });
  b.setTarget({ frequency: 1.35, amplitude: 0.8, phaseBias: 0.1 });

  const oneStep = a.step(0.8);
  let subStep = null;
  for (let i = 0; i < 80; i++) subStep = b.step(0.01);

  assert.ok(Math.abs(oneStep.cycles - subStep.cycles) < 1e-10, `cycle integral drift ${Math.abs(oneStep.cycles - subStep.cycles)}`);
  assert.ok(Math.abs(oneStep.phase - subStep.phase) < 1e-10, `phase drift ${Math.abs(oneStep.phase - subStep.phase)}`);
  assert.ok(Math.abs(oneStep.value - subStep.value) < 1e-10, 'waveform drift across partitions');
  assert.ok(Math.abs(oneStep.frequency - subStep.frequency) < 1e-10);
  assert.ok(Number.isFinite(subStep.followers.headNod.value));
  assert.ok(Number.isFinite(subStep.followers.pelvisSway.value.lengthSq()));
  assert.ok(Math.abs(subStep.followers.torsoTilt.value.length() - 1) < 1e-12);

  // Breath-phase coupling stays locked to breathing.mjs fields and entrains over several cycles.
  assert.ok(subStep.breath && Number.isFinite(subStep.breath.inflation));
  assert.ok(subStep.breath.abdomen >= 0 && subStep.breath.chest >= 0);
  let last = subStep;
  for (let i = 0; i < 200; i++) last = b.step(0.05);
  assert.ok(Math.abs(last.breath.phaseError) < 0.12, `breath failed to entrain (phaseError=${last.breath.phaseError})`);

  // Snapshot and restore reproduce future frames bit-for-bit.
  const snap = b.snapshot();
  const next1 = b.step(0.12);
  b.restore(snap);
  const next2 = b.step(0.12);
  assert.equal(next1.phase, next2.phase);
  assert.equal(next1.value, next2.value);
  assert.equal(next1.followers.headNod.value, next2.followers.headNod.value);
});

test('all everyday cyclical presets validate and coupleBreathPhase handles free and entrained modes', () => {
  // Catches broken preset definitions or invalid breathing options.
  for (const name of Object.keys(CYCLICAL_PRESETS)) {
    const d = createCyclicalDriver({ preset: name });
    const f = d.step(0.25);
    assert.ok(Number.isFinite(f.value) && Number.isFinite(f.phase), `preset ${name} failed`);
  }
  const free = coupleBreathPhase(null, 0.5, 0.25, { exertion: 0.4, coupling: 0, cycleFrequency: 1 });
  assert.equal(free.entrainment, 0);
  assert.ok(free.breathsPerMinute > 14);
});
