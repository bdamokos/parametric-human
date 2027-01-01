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
  within(median(rows.map(r => r[0])), 2.8, 4.7, 'forward mm');
  within(median(rows.map(r => r[1])), 1.52, 2.92, 'across mm');
  within(median(rows.map(r => r[2])), 6.98, 11.08, 'mm/s');
});

// People who stand for half an hour fidget about every 50 s and shift their weight for good
// about every 200 (Duarte and Zatsiorsky 1999). With one rate for both, a queue rocks.
test('weight goes off and comes back, and now and then stays on the other leg', () => {
  let fidgets = 0, shifts = 0;
  const hours = 6, gaps = [];
  for (let seed = 0; seed < hours; seed++) {
    let rest = null, since = 0, last = null;
    for (let i = 0; i < 36000; i++) {
      const { load, moving } = sampleStance(i / 10, { seed, restlessness: .5 });
      assert.ok(Math.abs(load) <= 1);
      if (moving) { since = i; continue; }
      // Whoever is on the way back holds still for less than three seconds.
      if (i - since !== 30) continue;
      if (rest !== null && Math.abs(load - rest) < 1e-9) fidgets++;
      else if (rest !== null) {
        shifts++;
        if (last !== null) gaps.push((since - last) / 10);
        last = since;
      }
      rest = load;
    }
  }
  within(3600 * hours / fidgets, 45, 55, 's from fidget to fidget');
  within(3600 * hours / shifts, 180, 220, 's from shift to shift');
  assert.ok(Math.min(...gaps) < 100 && Math.max(...gaps) > 280, 'like a clock');
  const loads = Array.from({ length: 6000 }, (_, i) => sampleStance(i / 10, { seed: 2, restlessness: 1 }).load);
  assert.ok(Math.max(...loads) > .6 && Math.min(...loads) < -.6, 'never on the other leg');
  // However restless, one move ends before the next one starts.
  for (const restlessness of [2, 3, 4, 8, 50]) for (let seed = 0; seed < 8; seed++) {
    let before = sampleStance(0, { seed, restlessness }).load;
    for (let t = 1 / 60; t < 120; t += 1 / 60) {
      const { load } = sampleStance(t, { seed, restlessness });
      assert.ok(Math.abs(load - before) < .04, 'weight jumps by ' + (load - before) + ' at ' + t);
      before = load;
    }
  }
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
  const y = side => sampleHandTremor(1, { seed: 6, side }).position[1];
  assert.notEqual(y('left'), y('right'), 'each hand trembles in its own way');
  assert.throws(() => y('l'), /left or right/);
});

// Detrended fluctuation analysis: .5 without a memory, 1 for pink noise.
function memory(list) {
  const mean = list.reduce((a, b) => a + b, 0) / list.length, sums = [];
  list.reduce((sum, x, i) => sums[i] = sum + x - mean, 0);
  const points = [];
  for (let size = 16; size <= list.length / 9; size = Math.ceil(size * 1.35)) {
    let square = 0, n = 0;
    for (let k = 0; k + size <= sums.length; k += size) for (const x of detrend(sums.slice(k, k + size))) { square += x * x; n++; }
    points.push([Math.log(size), Math.log(square / n) / 2]);
  }
  const x0 = points.reduce((a, p) => a + p[0], 0) / points.length, y0 = points.reduce((a, p) => a + p[1], 0) / points.length;
  return points.reduce((a, [x, y]) => a + (x - x0) * (y - y0), 0) / points.reduce((a, [x]) => a + (x - x0) ** 2, 0);
}

test('the strides of a long walk vary as much as recorded ones, with the same memory', () => {
  // Ten hour-long walks (UMWDB): 1.37–1.94 % and exponents of .86–.97.
  const walks = [1, 2, 3, 4, 5].map(seed => {
    const { steps } = planFootsteps({ legLength: .82, targetPos: { x: 0, z: 4300 }, variability: 1, seed });
    const lands = steps.filter(s => s.side === 'left').map(s => s.land).slice(20, -20);
    const strides = lands.slice(1).map((t, i) => t - lands[i]), mean = strides.reduce((a, b) => a + b) / strides.length;
    return { spread: 100 * spread(strides) / mean, memory: memory(strides), length: 100 * spread(steps.slice(40, -40).map(s => s.advance)) / steps[50].advance };
  });
  within(median(walks.map(w => w.spread)), 1.37, 1.94, 'stride %');
  within(median(walks.map(w => w.memory)), .86, .97, 'exponent');
  within(median(walks.map(w => w.length)), 1.5, 2.5, 'step length %');
});

test('a varied walk still ends on its mark, on feet that stay put', () => {
  const route = { targetPos: { x: 1.5, z: 9 }, targetYaw: .3 };
  const human = assembleHuman(syntheticHuman());
  const plan = options => planFootsteps({ skeleton: human.skeleton, ...route, ...options });
  const even = plan({ variability: 0 }), varied = plan({ variability: 1, seed: 4 });
  const numbers = p => JSON.stringify(p);
  assert.equal(numbers(plan({ variability: 0, seed: 4 })), numbers(even));
  assert.equal(numbers(plan()), numbers(plan({ variability: 1, seed: 0 })));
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

// Feet keep their place while a layer borrows the legs, and a figure that is
// touched comes back to the middle no faster than it shifts by itself within two minutes.
function yields(human) {
  human.setPose({});
  const legs = measureLegs(human.skeleton), feet = ['foot_l', 'foot_r', 'pelvis'].map(name => human.bones[name]);
  const places = () => feet.map(b => b.getWorldPosition(new Vector3())), before = places();
  for (const channels of [['legs'], ['root'], ['pelvis'], ['knee_l']]) {
    const life = createIdleLife({ seed: 1, legs }), mixer = createChannelMixer({ layers: { task: {} } });
    mixer.claim('task', { channels, at: 12, until: 16 });
    for (let t = 11.5; t < 18; t += .1) {
      human.setPose(life.sample(t, { mixer, layers: { task: {} } }).pose);
      places().slice(0, 2).forEach((p, i) => assert.ok(p.distanceTo(before[i]) < 5e-5, channels + ': foot moves ' + p.distanceTo(before[i]) + ' at ' + t));
    }
  }
  const speeds = touch => {
    const life = createIdleLife({ seed: 1, legs });
    if (touch) life.noteInteraction(touch);
    let hips = 0, knee = 0, last = null;
    for (let t = touch ?? 0; t < (touch ?? 114) + 6; t += 1 / 30) {
      const { pose } = life.sample(t);
      human.setPose(pose);
      const now = [places()[2], pose.joints.knee_l?.flex ?? 0, pose.joints.knee_r?.flex ?? 0];
      if (last) {
        hips = Math.max(hips, 30 * now[0].distanceTo(last[0]));
        knee = Math.max(knee, 30 * Math.abs(now[1] - last[1]), 30 * Math.abs(now[2] - last[2]));
      }
      last = now;
    }
    return { hips, knee };
  };
  const own = speeds();
  for (const touch of [6, 14, 22, 30]) {
    const { hips, knee } = speeds(touch);
    assert.ok(hips < 1.1 * own.hips && knee < 1.3 * own.knee, 'hurries: ' + [hips, knee, own.hips, own.knee]);
  }
}

// Contrapposto: the hips lead, the free side drops, the spine curves back and
// the shoulders slope the other way, so the head travels less than the hips.
function poises(human, scale) {
  human.setPose({});
  const life = createIdleLife({ seed: 11, legs: measureLegs(human.skeleton) }), { bones } = human;
  const at = name => bones[name].getWorldPosition(new Vector3());
  // This one changes legs after 200 seconds.
  const frames = Array.from({ length: 240 }, (_, i) => {
    const { shift, breath, pose } = life.sample(190 + i / 10);
    human.setPose(pose);
    return { shift, lift: breath.lift, hips: at('pelvis').x, head: at('head').x, drop: at('thigh_l').y - at('thigh_r').y,
      slope: at('upperarm_l').y - at('upperarm_r').y, hand: at('hand_l') };
  });
  const reach = key => Math.max(...frames.map(f => f[key])) - Math.min(...frames.map(f => f[key]));
  assert.ok(reach('hips') > .07 * scale && reach('head') < .6 * reach('hips'), 'head ' + reach('head') + ', hips ' + reach('hips'));
  for (const f of frames) if (Math.abs(f.shift) > .035 * scale) {
    assert.ok(Math.sign(f.shift) * f.drop > .01 * scale, 'the free hip drops ' + f.drop);
    assert.ok(Math.sign(f.shift) * f.slope < 0, 'shoulders slope back ' + f.slope);
  }
  // The arms wander while the feet stand still, by centimetres at most.
  const still = frames.filter(f => Math.abs(f.shift - frames[0].shift) < .008).map(f => f.hand.z);
  within(Math.max(...still) - Math.min(...still), .006, .07, 'hand');
}

function stands(human, scale = 1) {
  human.setPose({});
  const legs = measureLegs(human.skeleton);
  const feet = ['foot_l', 'foot_r'].map(name => human.bones[name]);
  const place = b => [b.getWorldPosition(new Vector3()), b.getWorldQuaternion(new Quaternion())];
  const before = feet.map(place), pelvis = human.bones.pelvis, start = place(pelvis)[0];
  // Hips at ease are ahead of the ankles.
  const still = createIdleLife({ seed: 1, legs });
  still.noteInteraction(0);
  human.setPose(still.sample(2).pose);
  const ease = place(pelvis)[0].z;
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
    if (t > 13 && t < 18) back.push(place(pelvis)[0].z - ease);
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
  yields(human);
  poises(human, 1.15);
  arrives(human, .018); // its feet are drawn wider apart than a stance
});
// A walk owns the figure up to its last step and leaves it where idle motion
// goes on.
function arrives(human, limit, walker) {
  const target = { x: .4, z: 2.5 }, targetYaw = .5, mark = { root: { ...target, yaw: -targetYaw }, surfaceY: 0 };
  human.setPose(mark);
  const { skeleton, bones } = human, route = planFootsteps({ skeleton, targetPos: target, targetYaw, walker }), until = route.duration;
  const idle = createIdleLife({ seed: 3, legs: measureLegs(skeleton) }), mixer = createChannelMixer({ layers: { walk: {} } });
  mixer.claim('walk', { channels: ['root', 'torso', 'head'], at: 0, fadeIn: 0, until });
  mixer.claim('walk', { channels: ['legs'], at: 0, fadeIn: 0, until, fadeOut: .4 });
  // The walk ends on soft knees.
  const joints = Object.fromEntries(['l', 'r'].flatMap(k => [['hip_' + k, { raise: 6.1 }], ['knee_' + k, { flex: 11.9 }], ['ankle_' + k, { flex: -5.9 }]]));
  const layers = { walk: { root: mark.root, joints } }, names = ['pelvis', 'head', 'hand_l', 'hand_r', 'foot_l', 'foot_r'];
  let before = null, moved = 0;
  for (let i = -1; i < 180; i++) {
    // The last moment of the walk, then the same moment without it.
    human.setPose(idle.sample(until + Math.max(0, i) / 60, { pose: mark, mixer, layers }).pose);
    if (i < 0) evaluateLocomotionPose(skeleton, route, until);
    const now = names.map(name => bones[name].getWorldPosition(new Vector3()));
    if (before) now.forEach((p, k) => assert.ok(p.distanceTo(before[k]) < limit, names[k] + ' jumps ' + p.distanceTo(before[k]) + ' at ' + i));
    if (i > 120) moved += now[1].distanceTo(before[1]);
    before = now;
  }
  assert.ok(moved > .001, 'the figure lives on');
}

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(f => /^(female|male)_base\.glb$/.test(f)) : [];
for (const file of files) test(file + ' stands on two planted feet', async t => {
  const human = assembleHuman(await parseGLB(await readFile(join(folder, file))));
  t.after(() => human.dispose());
  stands(human);
  yields(human);
  poises(human, 1);
  arrives(human, .0045);
  arrives(human, .0045, { age: 85 }); // bent forward and with guarding arms until it stands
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
