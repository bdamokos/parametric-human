import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { CHANNEL_REGIONS, channelRegion, createChannelMixer } from '../src/solvers/channel-mixer.mjs';
import { createFacialExpressionEngine, planFacialExpression, sampleFacialExpression } from '../src/solvers/facial-expression.mjs';
import { createEmotionTimeline } from '../src/solvers/emotion-timeline.mjs';
import { createIdleLife } from '../src/solvers/idle-life.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { expression } = contract.targets;
const near = (a, b, limit = 1e-9, label = '') => assert.ok(Math.abs(a - b) <= limit, label + ' ' + a + ' vs ' + b);
const layers = { emotion: { priority: 1 }, speech: { priority: 3 }, grammar: { priority: 4 }, task: { priority: 2 }, beat: { priority: 5, mode: 'add' } };

test('ambient life leaves every owned channel of the contract alone and drives every free one', () => {
  const idle = createIdleLife({ seed: 5 }), face = sampleFacialExpression(planFacialExpression('belly_laugh'), 1.4);
  // A shape on every channel, so no mouth target can slip through unnoticed.
  const speech = { morphs: Object.fromEntries(expression.map((name, i) => [name, .2 + .6 * (i % 7) / 7])) };
  const free = idle.sample(3, { face }).pose, regions = new Set(expression.map(channelRegion));
  assert.deepEqual([...regions].sort(), ['brows', 'eyelids', 'mouth', 'nose', 'throat']);
  for (const region of regions) {
    const mixer = createChannelMixer({ layers });
    mixer.claim('speech', { channels: [region], at: 0 });
    const mixed = idle.sample(3, { face, mixer, layers: { speech } }).pose;
    const masked = idle.sample(3, { face, pose: speech, owned: [region] }).pose;
    for (const name of expression) {
      const expected = channelRegion(name) === region ? speech.morphs[name] : free.morphs[name] ?? 0;
      assert.equal(mixed.morphs[name] ?? 0, expected, name);
      if (channelRegion(name) === region) assert.equal(masked.morphs[name], expected, name);
    }
    assert.deepEqual([mixed.joints, mixed.eyes, mixed.root], [free.joints, free.eyes, free.root]);
  }
});

test('ownership covers head, gaze, shoulders and legs, and ambient hips wait for the legs', () => {
  const idle = createIdleLife({ seed: 5 });
  idle.setViewer(0, { yaw: 30, pitch: 5, distance: 2 });
  const free = idle.sample(2.3), mixer = createChannelMixer({ layers });
  assert.notEqual(free.shift, 0);
  mixer.claim('task', { channels: ['head', 'shoulders', 'legs'], at: 0 });
  mixer.claim('grammar', { channels: ['gaze'], at: 0 });
  const task = { joints: { head: { yaw: -12 }, shoulder_l: { raise: 40 }, knee_l: { flex: 8 } } };
  const { pose, shift } = idle.sample(2.3, { mixer, layers: { task, grammar: { eyes: { yaw: 9, pitch: 1 } } } });
  assert.equal(shift, 0);
  assert.equal(pose.root, undefined);
  assert.equal(pose.joints.head.yaw, -12);
  assert.equal(pose.joints.head.pitch, 0); // the owner left it out, so it rests
  assert.equal(pose.joints.shoulder_l.raise, 40);
  assert.equal(pose.joints.knee_l.flex, 8);
  assert.deepEqual(pose.eyes, { yaw: 9, pitch: 1 });
});

// Two interruptions: speech lets go halfway through its fade in, and a second
// claim comes in while the first one is still leaving.
function interrupted() {
  const mixer = createChannelMixer({ layers });
  mixer.claim('emotion', { channels: ['face'], at: 0, until: 2.2 });
  const first = mixer.claim('speech', { channels: ['mouth'], at: 1, fadeIn: .3 });
  first.release(1.13);
  mixer.claim('speech', { channels: ['mouth'], at: 1.2, until: 1.9 });
  mixer.claim('grammar', { channels: ['expr_brow_raise', 'head'], at: 1.25, until: 1.7 });
  return mixer;
}
const frames = {
  emotion: t => ({ morphs: { expr_lip_press: .5 + .2 * Math.sin(t), expr_brow_raise: .3 } }),
  speech: t => ({ morphs: { jaw_open: .5 + .4 * Math.sin(9 * t) } }),
  grammar: { morphs: { expr_brow_raise: 1 }, joints: { head: { pitch: 9 } } },
};

test('hand-over is smooth to the second derivative, even when interrupted', () => {
  const mixer = interrupted(), pick = {
    jaw: p => p.morphs.jaw_open ?? 0, press: p => p.morphs.expr_lip_press ?? 0, brow: p => p.morphs.expr_brow_raise ?? 0,
    nod: p => (p.joints.head?.pitch ?? 0) / 9,
  };
  for (const [label, read] of Object.entries(pick)) {
    // The largest jump of the acceleration has to shrink with the step.
    const jump = h => {
      const y = Array.from({ length: Math.round(2.6 / h) + 1 }, (_, i) => read(mixer.mix(i * h, {}, frames)));
      const a = y.slice(1, -1).map((v, i) => (y[i] - 2 * v + y[i + 2]) / h ** 2);
      return Math.max(...a.slice(1).map((v, i) => Math.abs(v - a[i])));
    };
    const coarse = jump(1 / 500), fine = jump(1 / 2000);
    assert.ok(coarse > 0 && fine < coarse / 2.5, label + ' ' + coarse + ' → ' + fine);
  }
});

test('any second can be sampled in any order, and a session replays from its log', () => {
  const a = interrupted(), b = createChannelMixer({ layers, log: JSON.parse(JSON.stringify(a.log)) });
  const times = Array.from({ length: 60 }, (_, i) => i * .045), forward = times.map(t => a.mix(t, {}, frames));
  for (const i of times.keys()) {
    const k = (i * 37) % 60;
    assert.deepEqual(a.mix(times[k], {}, frames), forward[k]);
    assert.deepEqual(b.mix(times[k], {}, frames), forward[k]);
  }
  // A claim made now cannot rewrite what was already shown.
  a.claim('speech', { channels: 'face', at: 1.5 });
  for (const [i, t] of times.entries()) if (t <= 1.5) assert.deepEqual(a.mix(t, {}, frames), forward[i]);
});

test('priority decides, the later claim wins a tie, and additive layers ride on top once', () => {
  const mixer = createChannelMixer({ layers: { ...layers, other: { priority: 3 } } });
  mixer.claim('speech', { channels: ['mouth'], at: 0 });
  mixer.claim('task', { channels: ['mouth'], at: 1 });
  const say = { speech: { morphs: { jaw_open: .4 } }, task: { morphs: { jaw_open: 1 } }, other: { morphs: { jaw_open: .7 } },
    beat: { joints: { head: { pitch: 4 } } } };
  assert.equal(mixer.mix(3, {}, say).morphs.jaw_open, .4);
  mixer.claim('other', { channels: ['mouth'], at: 4, until: 6 });
  assert.equal(mixer.mix(5, {}, say).morphs.jaw_open, .7);
  assert.equal(mixer.mix(8, {}, say).morphs.jaw_open, .4);
  const half = mixer.owners('jaw_open', 4.08);
  near(half.speech + half.other, 1);
  assert.ok(half.other > .4 && half.other < .6 && half.task === 0);
  mixer.claim('beat', { channels: ['head'], at: 0 });
  mixer.claim('beat', { channels: ['head'], at: 2 });
  assert.equal(mixer.mix(3, { joints: { head: { pitch: 3 } } }, say).joints.head.pitch, 7);
  assert.equal(mixer.owned('head', 3), 0);
});

test('typing errors are reported instead of owning nothing', () => {
  const mixer = createChannelMixer({ layers });
  assert.throws(() => mixer.claim('speach', { channels: ['mouth'], at: 0 }), /Undeclared/);
  assert.throws(() => mixer.claim('speech', { channels: ['brow'], at: 0 }), /Unknown channel/);
  assert.throws(() => mixer.claim('speech', { channels: [], at: 0 }));
  assert.throws(() => mixer.claim('speech', { channels: ['mouth'], at: 2, until: 1 }));
  assert.throws(() => mixer.claim('speech', { channels: ['mouth'], at: 0, weight: 1.2 }));
  assert.throws(() => mixer.mix(1, {}, { speach: {} }), /Undeclared/);
  assert.equal(mixer.log.length, 0);
});

test('two wrist targets cross over, and one alone fades in by weight', () => {
  const mixer = createChannelMixer({ layers });
  mixer.claim('task', { channels: ['hand_l'], at: 0 });
  mixer.claim('grammar', { channels: ['hands'], at: 2 });
  const at = (x, w = 1) => ({ position: new Vector3(x, 1, 0), quaternion: new Quaternion(0, 0, 0, w) });
  const reach = t => mixer.mix(t, {}, { task: { hands: { hand_l: at(0) } }, grammar: { hands: { hand_l: at(1, -1), hand_r: at(-1) } } }).hands ?? {};
  near(reach(.35).hand_l.weight, .5);
  assert.deepEqual(reach(.35).hand_l.position.toArray(), [0, 1, 0]);
  const { hand_l, hand_r } = reach(2.35);
  assert.equal(hand_l.weight, 1);
  near(hand_l.position[0], .5);
  assert.deepEqual(hand_l.quaternion.map(Math.abs), [0, 0, 0, 1]);
  near(hand_r.weight, .5);
  assert.equal(reach(1).hand_r, undefined);
});

const direction = bone => new Vector3(0, 1, 0).applyQuaternion(bone.getWorldQuaternion(new Quaternion()));
function followsTheFigure(human, label) {
  const mixer = createChannelMixer({ layers }), { bones } = human;
  mixer.claim('beat', { channels: ['head'], at: 0, until: 1 });
  mixer.claim('task', { channels: ['gaze', 'head'], at: 2, until: 3 });
  mixer.claim('speech', { channels: ['arm_r'], at: 2, until: 3 });
  const target = [.7, 1.2, .9], frames = { beat: { joints: { head: { pitch: 8, yaw: 5 } } }, task: { gaze: { target, headShare: .6 } },
    speech: { joints: { shoulder_r: { raise: 70 }, elbow_r: { flex: 60 } } } };
  const base = { eyes: { yaw: 4, pitch: -3 }, joints: { spine: { lean: 3 } } };
  const show = t => human.setPose(mixer.mix(t, base, frames));
  const spots = () => ['hand_r', 'middle_01_r', 'lowerarm_r', 'upperarm_r', 'head'].map(name => bones[name].getWorldPosition(new Vector3()));
  human.setPose(base);
  const ahead = direction(bones.eye_l), rest = spots(), face = bones.head.getWorldQuaternion(new Quaternion());
  show(.7);
  assert.ok(bones.head.getWorldQuaternion(new Quaternion()).angleTo(face) > .12);
  assert.ok(direction(bones.eye_l).angleTo(ahead) < .012, label + ' sight line drifts with a nod');
  show(2.8);
  const aim = new Vector3(...target).sub(bones.eye_l.getWorldPosition(new Vector3())).normalize();
  assert.ok(direction(bones.eye_l).angleTo(aim) < 1e-4, label + ' misses the target');
  const held = spots();
  human.setPose({ ...base, eyes: undefined, joints: { ...base.joints, ...frames.speech.joints }, gaze: frames.task.gaze });
  spots().forEach((p, i) => assert.ok(p.distanceTo(held[i]) < 1e-5, label + ' differs from a plain pose'));
  // Taking over and letting go, half the time step means half the movement.
  const walk = step => {
    let before = null, look = null, worst = 0, glance = 0;
    for (let t = 1.95; t < 4.5; t += step) {
      show(t);
      const now = spots(), next = direction(bones.eye_l);
      if (before) now.forEach((p, i) => { worst = Math.max(worst, p.distanceTo(before[i])); });
      if (look) glance = Math.max(glance, next.angleTo(look));
      before = now;
      look = next;
    }
    return { before, worst, glance };
  };
  const coarse = walk(1 / 60), { before, ...fine } = walk(1 / 120);
  assert.ok(fine.worst < .56 * coarse.worst && fine.glance < .6 * coarse.glance,
    label + ' jumps ' + [coarse.worst, fine.worst, coarse.glance, fine.glance].map(x => x.toFixed(4)));
  before.forEach((p, i) => assert.ok(p.distanceTo(rest[i]) < 1e-5, label + ' does not come back to rest'));
}

test('eyes hold their target under head beats, and arms rise from a free hang without a jump', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  followsTheFigure(human, 'synthetic');
});
const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(f => f.endsWith('_base.glb')) : [];
for (const file of files) for (const wardrobe of [['basic_top', 'basic_shorts'], ['jacket', 'trousers']]) {
  test(file + ' in ' + wardrobe + ' hands its gaze and arms over smoothly', async t => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { quality: 'standard', wardrobe });
    t.after(() => human.dispose());
    followsTheFigure(human, file);
  });
}

test('every region has a fade', () => {
  for (const name of [...expression, 'gaze', 'root', 'head', 'neck', 'spine', 'pelvis', 'hip_l', 'wrist_r', 'hand_l']) {
    assert.ok(CHANNEL_REGIONS[channelRegion(name)] > 0, name);
  }
});

test('moods, glances and interruptions can be sampled again after the fact', () => {
  const moods = createEmotionTimeline({ seed: 3, initial: 'contentment' }), engine = createFacialExpressionEngine({ emotion: 'contentment' }, 3);
  const idle = createIdleLife({ seed: 3, seekable: true }), live = createIdleLife({ seed: 3 });
  const events = { 100: ['belly_laugh', { yaw: 30, pitch: 0, distance: 2 }], 130: ['quiet_melancholy', null], 700: ['curious_quirk', { yaw: -20, pitch: 4, distance: 1 }], 950: ['neutral'] };
  const seen = [];
  for (let i = 0; i <= 1100; i++) {
    const t = i / 100;
    if (events[i]) {
      const [emotion, view] = events[i];
      moods.feel(t, emotion);
      engine.setState({ emotion });
      if (view === undefined) [idle, live].forEach(x => x.noteInteraction(t));
      else [idle, live].forEach(x => x.setViewer(t, view));
    }
    const face = moods.sample(t), stepped = engine.sample();
    for (const name in face.expressions) near(face.expressions[name], stepped.expressions[name], 1e-7, name + ' at ' + t);
    near(face.gazeYawDeg, stepped.gazeYawDeg, 1e-6);
    seen.push(idle.sample(t, { face }));
    assert.deepEqual(seen[i], live.sample(t, { face }));
    engine.step(.01);
  }
  for (let i = 0; i <= 1100; i++) {
    const k = (i * 409) % 1101;
    assert.deepEqual(idle.sample(k / 100, { face: moods.sample(k / 100) }), seen[k]);
  }
  assert.throws(() => moods.feel(12, 'hungry'), /Unknown emotion/);
  assert.throws(() => moods.feel(2, 'neutral'), /order/);
});
