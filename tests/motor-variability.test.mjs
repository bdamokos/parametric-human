import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { parseGLB } from '../src/node/index.mjs';
import { createChannelMixer } from '../src/solvers/channel-mixer.mjs';
import { evaluateLocomotionPose, measureLegs, planFootsteps } from '../src/solvers/footstep-pose.mjs';
import { createIdleLife } from '../src/solvers/idle-life.mjs';
import { sampleGait, sampleHandTremor, sampleMotorNoise, samplePosturalSway, sampleStance } from '../src/solvers/motor-variability.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const median = list => list.toSorted((a, b) => a - b)[list.length >> 1];
const within = (x, lo, hi, label) => assert.ok(x >= lo && x <= hi, label + ' ' + x);
const spread = list => {
  const mean = list.reduce((a, b) => a + b, 0) / list.length;
  return Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / list.length);
};
// Least-squares line taken out, as in the force-plate analysis.
function detrend(list) {
  const n = list.length, middle = (n - 1) / 2, mean = list.reduce((a, b) => a + b, 0) / n;
  const slope = list.reduce((a, b, i) => a + b * (i - middle), 0) / (n * (n * n - 1) / 12);
  return list.map((x, i) => x - mean - slope * (i - middle));
}

test('noise is smooth to the second derivative, of unit size, and the same in any order', () => {
  const at = (t, options) => sampleMotorNoise(t, { seed: 'a', ...options }), h = 1e-4;
  for (let t = -40; t < 40; t += .173) {
    const a = at(t - h), b = at(t), c = at(t + h);
    assert.ok(Math.abs((c.value - a.value) / (2 * h) - b.velocity) < 1e-4);
    assert.ok(Math.abs((c.velocity - a.velocity) / (2 * h) - b.acceleration) < 2e-2);
    assert.ok(Math.abs(c.acceleration - a.acceleration) < .2);
    assert.deepEqual(at(t), b);
  }
  within(spread(Array.from({ length: 40000 }, (_, i) => at(i * .5).value)), .93, 1.07, 'spread');
  assert.notEqual(at(3).value, at(3, { channel: 1 }).value);
  assert.notEqual(at(3).value, at(3, { seed: 'b' }).value);
  assert.throws(() => at(NaN));
  assert.throws(() => at(0, { slowest: 0 }));
});

test('quiet standing sways as far and as fast as young adults on a force plate', () => {
  // Quartiles of 47 healthy adults under 40, eyes open, one minute each (HBEDB).
  const rows = Array.from({ length: 40 }, (_, seed) => {
    const p = Array.from({ length: 1200 }, (_, i) => samplePosturalSway(500 + i / 20, { seed }).pressure);
    const x = detrend(p.map(v => 1000 * v.x)), z = detrend(p.map(v => 1000 * v.z));
    let path = 0;
    for (let i = 1; i < x.length; i++) path += Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
    return [spread(z), spread(x), path / 60];
  });
  within(median(rows.map(r => r[0])), 2.84, 4.62, 'forward mm');
  within(median(rows.map(r => r[1])), 1.47, 3.05, 'across mm');
  within(median(rows.map(r => r[2])), 6.98, 11.27, 'mm/s');
});

test('stance changes at irregular moments, both ways, and rests in between', () => {
  const loads = Array.from({ length: 6000 }, (_, i) => sampleStance(i / 10, { seed: 2, restlessness: 1 }));
  const starts = loads.flatMap((s, i) => s.moving > 0 && !(loads[i - 1]?.moving > 0) ? [i / 10] : []);
  within(starts.length, 27, 31, 'changes in ten minutes');
  const gaps = starts.slice(1).map((t, i) => t - starts[i]);
  assert.ok(Math.min(...gaps) < 14 && Math.max(...gaps) > 26);
  assert.ok(loads.some(s => s.load > .6) && loads.some(s => s.load < -.6) && loads.every(s => Math.abs(s.load) <= 1));
  assert.equal(sampleStance(5, { restlessness: 0 }).load, sampleStance(500, { restlessness: 0 }).load);
});

test('a held hand drifts by about a millimetre and trembles near 9 Hz', () => {
  const hand = Array.from({ length: 6000 }, (_, i) => sampleHandTremor(i / 100, { seed: 6 }).position[1]);
  within(1000 * spread(hand), .5, 2, 'mm');
  const power = f => {
    let c = 0, s = 0;
    hand.forEach((y, i) => { c += y * Math.cos(2 * Math.PI * f * i / 100); s += y * Math.sin(2 * Math.PI * f * i / 100); });
    return c * c + s * s;
  };
  const band = (lo, hi) => { let sum = 0; for (let f = lo; f < hi; f += 1 / 60) sum += power(f); return sum; };
  assert.ok(band(7.5, 11) > 20 * band(12, 15.5) && band(7.5, 11) > 3 * band(5.5, 7));
  const rested = Array.from({ length: 6000 }, (_, i) => sampleHandTremor(i / 100, { seed: 6, support: 1 }).position[1]);
  assert.ok(spread(rested) < .4 * spread(hand));
});

test('strides vary by one to two per cent, with a memory', () => {
  const steps = Array.from({ length: 4096 }, (_, k) => sampleGait(k, { seed: 1 }));
  const strides = Array.from({ length: 2048 }, (_, k) => (steps[2 * k].duration + steps[2 * k + 1].duration) / 2);
  within(100 * spread(strides), 1.1, 2, 'stride %');
  const mean = n => spread(Array.from({ length: 2048 / n }, (_, k) => strides.slice(k * n, k * n + n).reduce((a, b) => a + b) / n));
  // Averages of independent strides would shrink eightfold over 64.
  assert.ok(mean(64) > .3 * mean(1));
  within(100 * spread(steps.map(s => s.length)), 1.5, 2.5, 'length %');
});

test('a varied walk still ends on its mark, on feet that stay put', () => {
  const route = { targetPos: { x: 1.5, z: 9 }, targetYaw: .3 };
  const human = assembleHuman(syntheticHuman());
  const plan = options => planFootsteps({ skeleton: human.skeleton, ...route, ...options });
  const even = plan(), varied = plan({ variability: 1, seed: 4 });
  const numbers = p => JSON.stringify(p);
  assert.equal(numbers(plan({ variability: 0, seed: 4 })), numbers(even));
  assert.equal(numbers(plan({ variability: 1, seed: 4 })), numbers(varied));
  assert.equal(varied.steps.length, even.steps.length);
  for (const side of ['left', 'right']) {
    assert.ok(varied.feet[side].position.distanceTo(even.feet[side].position) < 1e-9);
    assert.ok(Math.abs(varied.feet[side].yaw - even.feet[side].yaw) < 1e-9);
  }
  assert.ok(Math.abs(varied.duration / even.duration - 1) < .03);
  const change = key => varied.steps.slice(1, -2).map((s, i) => key(s) - key(even.steps[i + 1]));
  within(1000 * spread(change(s => s.duration)), 2, 15, 'ms');
  within(1000 * spread(change(s => s.to.position.x)), 2, 20, 'mm across');
  // Whatever foot carries weight keeps its place on the floor from frame to frame.
  let before = null;
  for (let t = 0; t < varied.duration; t += 1 / 60) {
    const { feet } = evaluateLocomotionPose(human.skeleton, varied, t);
    for (const side of ['left', 'right']) {
      if (before && feet[side].planted && before[side].planted) {
        assert.ok(feet[side].plant.position.distanceTo(before[side].plant.position) < 1e-9, side + ' slides at ' + t);
      }
    }
    before = feet;
  }
  human.dispose();
  assert.throws(() => plan({ variability: -1 }), /variability/);
});

function stands(human, scale = 1) {
  human.setPose({});
  const legs = measureLegs(human.skeleton);
  const feet = ['foot_l', 'foot_r'].map(name => human.bones[name]);
  const place = b => [b.getWorldPosition(new Vector3()), b.getWorldQuaternion(new Quaternion())];
  const before = feet.map(place), pelvis = human.bones.pelvis, start = place(pelvis)[0];
  const life = createIdleLife({ seed: 1, legs }), mixer = createChannelMixer({ layers: { task: {} } });
  mixer.claim('task', { channels: ['arms'], at: 12, until: 18 });
  const reach = { joints: { shoulder_r: { raise: 80 }, elbow_r: { flex: 10 }, shoulder_l: { raise: 80 }, elbow_l: { flex: 10 } } };
  let most = 0, bent = 0, back = [];
  for (let t = 0; t < 40; t += .5) {
    const { pose, shift } = life.sample(t, { mixer, layers: { task: reach } });
    human.setPose(pose);
    feet.forEach((foot, i) => {
      const [p, q] = place(foot);
      assert.ok(p.distanceTo(before[i][0]) < 2e-5, 'ankle at ' + t + ' moved ' + p.distanceTo(before[i][0]));
      assert.ok(q.angleTo(before[i][1]) < 1e-3, 'sole at ' + t + ' turned ' + q.angleTo(before[i][1]));
    });
    const moved = place(pelvis)[0].sub(start);
    assert.ok(moved.y < 1e-6 && moved.y > -.02 * scale);
    most = Math.max(most, Math.abs(shift));
    bent = Math.max(bent, pose.joints.knee_l.flex, pose.joints.knee_r.flex);
    if (t > 13 && t < 18) back.push(moved.z);
    assert.ok(Math.min(pose.joints.knee_l.flex, pose.joints.knee_r.flex) < 14, 'both knees only give a little');
  }
  assert.ok(most > .03 * scale && most < .07 * scale, 'shift ' + most);
  assert.ok(bent > 8 && bent < 32, 'free knee ' + bent);
  assert.ok(back.reduce((a, b) => a + b) / back.length < -.008, 'hips go back under raised arms');
}

test('soles stay flat on the spot while weight moves and arms rise', t => {
  const human = assembleHuman(syntheticHuman(), { heightScale: 1.15 });
  t.after(() => human.dispose());
  stands(human, 1.15);
});
const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(f => /^(female|male)_base\.glb$/.test(f)) : [];
for (const file of files) test(file + ' stands on two planted feet', async t => {
  const human = assembleHuman(await parseGLB(await readFile(join(folder, file))));
  t.after(() => human.dispose());
  stands(human);
});

test('hips answer an arm before it moves, and every seed stands in its own way', () => {
  const legs = { thigh: .4, shank: .42, hips: { l: [.1, -.05, 0], r: [-.1, -.05, 0] } };
  const life = createIdleLife({ seed: 1, legs }), mixer = createChannelMixer({ layers: { task: {} } });
  mixer.claim('task', { channels: ['arm_r'], at: 5, until: 9 });
  const layers = { task: { joints: { shoulder_r: { raise: 90 } } } };
  const difference = t => {
    const a = life.sample(t, { mixer, layers }).pose, b = life.sample(t).pose;
    return { z: a.root.z - b.root.z, twist: a.joints.spine.twist - b.joints.spine.twist, arm: a.joints.shoulder_r?.raise ?? 0 };
  };
  const early = difference(4.99), late = difference(7);
  assert.ok(early.arm === 0 && early.z < 0, 'before the arm');
  assert.ok(late.z < -.01 && late.twist > 2, 'under the arm');
  const load = seed => Array.from({ length: 40 }, (_, i) => createIdleLife({ seed, legs }).sample(i).shift);
  for (let seed = 0; seed < 6; seed++) assert.ok(spread(load(seed).map((x, i) => x - load(seed + 1)[i])) > .01);
});
