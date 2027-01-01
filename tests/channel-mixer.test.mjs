import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { articulate } from '../src/solvers/articulation.mjs';
import { CHANNEL_REGIONS, channelRegion, createChannelMixer } from '../src/solvers/channel-mixer.mjs';
import { createFacialExpressionEngine, planFacialExpression, sampleFacialExpression } from '../src/solvers/facial-expression.mjs';
import { createEmotionTimeline } from '../src/solvers/emotion-timeline.mjs';
import { createIdleLife } from '../src/solvers/idle-life.mjs';
import * as solvers from '../src/solvers/index.mjs';
import { sight } from './support/sight.mjs';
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

test('a held arm wanders only as far as its owner lets it', () => {
  const idle = createIdleLife({ seed: 5 }), point = { joints: { shoulder_r: { raise: 80 }, elbow_r: { flex: 10 } } };
  const raise = (wander, state = {}) => [2, 2.5, 3, 3.5].map(t => {
    const mixer = createChannelMixer({ layers: { task: { wander } } });
    mixer.claim('task', { channels: ['arm_r'], at: 0 });
    return idle.sample(t, { mixer, layers: { task: point }, ...state }).pose.joints.shoulder_r.raise;
  });
  assert.deepEqual(raise(0), [80, 80, 80, 80]);
  const free = raise(1), half = raise(.5);
  assert.ok(new Set(free).size === 4 && free.every(x => Math.abs(x - 80) < 2));
  free.forEach((x, i) => assert.ok(Math.abs(half[i] - 80 - (x - 80) / 2) < 1e-9));
  assert.equal(idle.sample(2, { pose: point }).pose.joints.shoulder_r.raise, free[0]);
  assert.equal(idle.sample(2, { pose: point, owned: ['arm_r'] }).pose.joints.shoulder_r.raise, 80);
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

test('a smile fades to its share over the first words, without touching jaw or lips, and returns gradually', () => {
  const mixer = createChannelMixer({ layers: { speech: { undertone: .6 } } });
  mixer.claim('speech', { channels: ['mouth'], at: 1, until: 4 });
  mixer.claim('speech', { channels: ['mouth'], at: 7, until: 8, undertone: 0 });
  const mood = { morphs: { expr_smile_duchenne: .5, expr_lip_press: .4, expr_jaw_drop: .3 } };
  const at = (t, spoken = {}) => mixer.mix(t, mood, { speech: { morphs: spoken } }).morphs;
  assert.ok(at(1.2).expr_smile_duchenne > .48, 'nobody drops a smile to speak');
  near(at(3).expr_smile_duchenne, .3);
  assert.equal(at(1.5).expr_lip_press, 0);
  assert.equal(at(1.5).expr_jaw_drop, 0);
  near(at(3, { expr_smile_duchenne: 1 }).expr_smile_duchenne, 1); // never past what the speaker asks for in full
  const both = mixer.mix(3, { morphs: { expr_smile_social_l: .5, expr_smile_duchenne: .5 } }, { speech: { morphs: { expr_lip_pucker: .7 } } }).morphs;
  assert.ok(both.expr_smile_social_l < .1, 'lips cannot round in a full smile');
  near(both.expr_smile_duchenne, .3); // or the lids would move with every round vowel
  assert.equal(at(7.5).expr_smile_duchenne, 0);
  const jump = Math.max(...Array.from({ length: 60 }, (_, i) => Math.abs(at(8 + (i + 1) / 30).expr_smile_duchenne - at(8 + i / 30).expr_smile_duchenne)));
  assert.ok(jump < .04 && at(8.9).expr_smile_duchenne === .5, String(jump));
  assert.deepEqual(createChannelMixer({ layers: { speech: {} }, log: mixer.log }).mix(1.5, mood, {}).morphs, at(1.5));
  assert.throws(() => mixer.claim('speech', { channels: ['mouth'], at: 1, undertone: 2 }), /undertone/);
});

test('strong feelings stay in a speaking mouth as far as the lips are free, and a laugh keeps the eyes narrow', () => {
  const mixer = createChannelMixer({ layers: { speech: { undertone: .2 } } });
  mixer.claim('speech', { channels: ['mouth'], at: 0, until: 9 });
  mixer.claim('speech', { channels: ['brows', 'eyelids'], at: 0, until: 9, mode: 'add' });
  const at = (mood, spoken = {}) => mixer.mix(4, { morphs: mood }, { speech: { morphs: spoken } }).morphs;
  const laugh = at({ expr_smile_duchenne: 1, expr_laugh: 1, expr_lid_tighten: .3, expr_jaw_drop: .5 });
  for (const name of ['expr_smile_duchenne', 'expr_laugh']) assert.ok(laugh[name] > .45 && laugh[name] < .55, name + laugh[name]);
  assert.ok(laugh.expr_lid_tighten > .5 && laugh.expr_lid_tighten < .7, 'squeezed once, whatever else speech claims: ' + laugh.expr_lid_tighten);
  assert.equal(laugh.expr_jaw_drop, 0);
  // More of a smile below never leaves less above.
  let last = 0;
  for (let k = 0; k <= 1; k += .01) {
    const { expr_smile_duchenne: now } = at({ expr_smile_duchenne: k });
    assert.ok(now >= last && now - last < .02, `${k}: ${last} to ${now}`);
    last = now;
  }
  const angry = { expr_upper_lip_raise_l: .4, expr_lower_lip_depress: .5, expr_chin_frown: .5 };
  for (const name in angry) {
    assert.ok(at(angry)[name] > .4 * angry[name], name);
    assert.ok(at(angry, { expr_lip_pucker: 1 })[name] < .2 * angry[name], name + ' leaves rounded lips alone');
    for (const shut of ['expr_lip_seal', 'expr_lip_tuck']) assert.equal(at(angry, { [shut]: 1 })[name], 0, name + ' under ' + shut);
  }
});

// A repeatable stream of numbers from 0 to 1.
function numbers(state) {
  return () => {
    state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0;
    const x = Math.imul(state ^ state >>> 12, 0x297a2d39);
    return ((x ^ x >>> 15) >>> 0) / 4294967296;
  };
}

test('speech takes the tongue along with the lips and hands both back', () => {
  const mixer = createChannelMixer({ layers });
  mixer.claim('speech', { channels: ['mouth'], at: 1, until: 3, undertone: .6 });
  const mood = { morphs: { expr_cheek_puff_l: .8, expr_smile_duchenne: .5 }, tongue: { out: .6 } }, speech = articulate({ TH: 1 });
  const at = t => mixer.mix(t, mood, { speech });
  assert.deepEqual(at(.5).tongue, { out: .6 });
  assert.deepEqual(at(1.5).tongue, { out: 0, dental: 1 });
  assert.equal(at(1.5).morphs.expr_cheek_puff_l, 0, 'no air is left in the cheeks of a speaker');
  near(at(2.8).morphs.expr_smile_duchenne, .3);
  for (let t = .9; t < 4.2; t += .01) {
    const { out, dental = 0 } = at(t).tongue;
    near(out / .6 + dental, 1);
  }
  assert.deepEqual(at(5).tongue, { out: .6 });
});

test('shares stay between 0 and 1, and nothing flashes, for any start, rate and release', () => {
  const next = numbers(7), task = { gaze: { target: [-.6, 1.4, 2], headShare: .6 }, joints: { shoulder_r: { raise: 75 }, elbow_r: { flex: 10 } } };
  for (let round = 0; round < 500; round++) {
    const mixer = createChannelMixer({ layers }), at = Math.round(next() * 200) / 100, fps = [24, 25, 30, 50, 60, 100][round % 6];
    const channels = ['gaze', 'head', 'arm_r', 'mouth'];
    const claim = mixer.claim('task', { channels, at, until: round % 3 ? at + 2.5 * next() : undefined });
    if (round % 2) claim.release(at + 2 * next());
    if (round % 5 === 0) mixer.claim('speech', { channels, at: at + next(), until: at + 1 + 2 * next() });
    let before = null;
    for (let i = 0; i < 6 * fps; i++) {
      const { gaze, armShare, joints } = mixer.mix(i / fps, {}, { task, speech: task });
      for (const name of ['elbow_r', 'gaze', 'head', 'jaw_open']) {
        const share = mixer.owned(name, i / fps);
        assert.ok(share >= 0 && share <= 1, name + ' ' + share);
      }
      for (const x of [gaze?.weight ?? 0, gaze?.headWeight ?? 0, armShare?.right ?? 0]) assert.ok(x >= 0 && x <= 1, String(x));
      const lifted = joints.shoulder_r ? armShare?.right ?? 1 : 0;
      if (before !== null) assert.ok(Math.abs(lifted - before) < 7 / fps, 'arm flashes at ' + i + ' of ' + fps + ' in round ' + round);
      before = lifted;
    }
  }
});

test('a cancelled claim never plays, and one released on its way up turns back', () => {
  const next = numbers(3);
  for (let round = 0; round < 300; round++) {
    const mixer = createChannelMixer({ layers }), at = 1 + next(), when = next() * 2.2, own = t => mixer.owned('elbow_r', t);
    const claim = mixer.claim('task', { channels: ['arm_r'], at });
    const reached = when < at ? 0 : own(when);
    claim.release(when);
    const after = Array.from({ length: 300 }, (_, i) => own(when + i / 100));
    if (when <= at) assert.ok(after.every(w => w === 0));
    assert.ok(Math.max(...after) < reached + .2, reached + ' climbs to ' + Math.max(...after));
    assert.ok(after.slice(20).every((w, i, all) => !i || w <= all[i - 1] + 1e-12), 'turns back once');
    assert.ok(after.every((w, i) => !i || Math.abs(w - after[i - 1]) < .03));
    assert.equal(after.at(-1), 0);
  }
});

test('every name finds its region, by body part, by option, or explicitly nowhere', () => {
  const places = { index_l: 'hand_l', thumb_01_l: 'hand_l', pinky_03_r: 'hand_r', middle_01_r: 'hand_r', eyeBlinkLeft: 'eyelids', browInnerUp: 'brows',
    jawOpen: 'mouth', mouthSmileLeft: 'mouth', viseme_aa: 'mouth', noseSneerRight: 'nose', eyeLookUpLeft: 'gaze', eyeWideLeft: 'eyelids',
    height_delta: 'other', muscle_upper: 'other', glow: 'other' };
  for (const [name, region] of Object.entries(places)) assert.equal(channelRegion(name), region, name);
  const mixer = createChannelMixer({ layers, regions: { glow: 'brows' } });
  mixer.claim('speech', { channels: ['face'], at: 0 });
  mixer.claim('task', { channels: ['height_delta', 'index_l', 'glow'], at: 5 });
  const base = { morphs: { height_delta: .4, glow: .5, muscle_upper: .3 }, joints: { index_l: { flex: 5 } } };
  const task = { morphs: { height_delta: 1, glow: 1 }, joints: { index_l: { flex: 60 } } };
  assert.deepEqual(mixer.mix(2, base, { task }).morphs, { height_delta: .4, glow: 0, muscle_upper: .3 });
  const late = mixer.mix(7, base, { task });
  assert.equal(late.morphs.height_delta, 1);
  assert.equal(late.joints.index_l.flex, 60);
  assert.throws(() => createChannelMixer({ regions: { glow: 'forehead' } }), /Unknown region/);
});

test('layers can drive pupils and plugin controls, and nothing they set is dropped', () => {
  const mixer = createChannelMixer({ layers });
  mixer.claim('task', { channels: ['gaze', 'controls'], at: 1 });
  const base = { pupilSize: .4, controls: { seated: false, lean: 2, other: 1 }, surfaceY: 0 };
  const at = (t, task) => mixer.mix(t, base, { task });
  const task = { pupilSize: .6, controls: { seated: true, lean: 4 } };
  assert.deepEqual(at(0, task).controls, base.controls);
  const late = at(3, task);
  assert.equal(late.pupilSize, .6);
  assert.equal(late.surfaceY, 0);
  assert.deepEqual(late.controls, { seated: true, lean: 4, other: 1 });
  assert.ok(at(1.08, task).pupilSize > .4 && at(1.08, task).pupilSize < .6);
  for (const field of ['surfaceY', 'seat', 'base', 'scale', 'pose']) assert.throws(() => at(3, { [field]: 1 }), new RegExp('task sets ' + field));
});

// A blush belongs to the mood. Speech owns the lips above it and says nothing
// about blood.
test('a mood layer blushes, and the layers above it leave the blush alone', () => {
  const mixer = createChannelMixer({ layers: { mood: { priority: 0 }, speech: { priority: 1 }, heat: { priority: 2, mode: 'add' } } });
  const mood = { blood: { blush: .6 } }, speech = { morphs: { viseme_aa: 1 } }, heat = { blood: { blush: .7, heat: .2 } };
  mixer.claim('mood', { channels: ['face'], at: 1, until: 20 });
  mixer.claim('speech', { channels: ['face'], at: 2, until: 20 });
  mixer.claim('heat', { channels: ['blood'], at: 10, until: 20 });
  const at = t => mixer.mix(t, { surfaceY: 0, blood: { pallor: .4 } }, { mood, speech, heat }).blood;
  assert.deepEqual(at(0), { pallor: .4 });
  assert.ok(at(2).blush > .1 && at(2).blush < .5 && at(2).pallor < .4);
  assert.deepEqual(at(6), { pallor: 0, blush: .6 });
  assert.deepEqual(at(15), { pallor: 0, blush: 1, heat: .2 });
  assert.deepEqual(at(30), { pallor: .4 });
});

test('live claims that arrive late blend in, and two gestures of one layer cross over', () => {
  const mixer = createChannelMixer({ live: true, layers: { task: { frames: ['point', 'wave'] } } });
  const frames = { point: { joints: { shoulder_r: { raise: 80 } } }, wave: { joints: { shoulder_r: { raise: 20 } } } };
  const calls = { 100: () => mixer.claim('task', { channels: ['arm_r'], at: 1.2, frame: 'point' }),
    200: () => { mixer.open()[0].release(3.1); mixer.claim('task', { channels: ['arm_r'], at: 3.2, frame: 'wave' }); },
    400: () => mixer.open()[0].release(6) };
  const seen = [], effect = pose => pose.joints.shoulder_r ? (pose.armShare?.right ?? 1) * pose.joints.shoulder_r.raise : 0;
  for (let i = 0; i < 600; i++) {
    const t = i / 60;
    calls[i]?.();
    seen.push(mixer.mix(t, {}, frames));
  }
  const raise = seen.map(effect);
  assert.ok(Math.max(...raise) === 80 && raise[380] === 20 && raise.at(-1) === 0);
  assert.ok(raise.every((x, i) => !i || Math.abs(x - raise[i - 1]) < 4), 'no jump');
  // What was shown live is what the log replays.
  const replay = createChannelMixer({ layers: { task: { frames: ['point', 'wave'] } }, log: JSON.parse(JSON.stringify(mixer.log)) });
  seen.forEach((pose, i) => { if (i % 7 === 0) assert.deepEqual(replay.mix(i / 60, {}, frames), pose); });
  assert.throws(() => replay.mix(3.5, {}, { point: frames.point }), /Missing frame wave/);
  assert.throws(() => mixer.claim('task', { channels: ['arm_r'], at: 0, frame: 'warp' }), /Undeclared frame/);
  mixer.layer('plugin', { priority: 9, mode: 'add' });
  mixer.claim('plugin', { channels: ['head'], at: 10 });
  assert.equal(mixer.mix(12, {}, { plugin: { joints: { head: { yaw: 3 } } } }).joints.head.yaw, 3);
  const restored = createChannelMixer({ layers, log: [{ layer: 'speech', channels: ['mouth'], at: 0, until: null }] });
  restored.open()[0].release(2);
  assert.equal(restored.owned('jaw_open', 5), 0);
});

test('a frame after an hour of finished claims is the one without them', () => {
  const mixer = createChannelMixer({ layers }), short = createChannelMixer({ layers }), speech = () => ({}), last = { channels: ['mouth'], at: 3600 };
  for (let i = 0; i < 6000; i++) mixer.claim('speech', { channels: ['mouth'], at: i * .6, until: i * .6 + .5 }).release(i * .6 + .4);
  const open = mixer.claim('speech', { channels: ['arms'], at: 0 });
  open.release(3000);
  for (const m of [mixer, short]) m.claim('speech', last);
  assert.deepEqual(mixer.mix(3605, {}, { speech }), short.mix(3605, {}, { speech }));
  assert.equal(mixer.owned('elbow_l', 2999), 1);
  assert.equal(mixer.owned('elbow_l', 3010), 0);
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

test('a hand changes its place on the lap halfway through a hand-over', () => {
  const lap = along => ({ handRest: { left: { along }, right: { along } } }), pose = { seat: true, handRest: { right: { along: .6 } } };
  const mixer = createChannelMixer({ layers: { rest: { priority: 1 }, thought: { priority: 2 }, beat: { priority: 3, mode: 'add' } } });
  mixer.claim('rest', { channels: ['hand_l'], at: 0, fadeIn: 0 });
  mixer.claim('thought', { channels: ['hands'], at: 2, until: 5, fadeIn: 1, fadeOut: 1 });
  mixer.claim('beat', { channels: ['hands'], at: 0, fadeIn: 0 });
  const at = t => mixer.mix(t, pose, { rest: lap(.5), thought: lap(.4), beat: lap(.3) }).handRest;
  assert.deepEqual(at(1), { left: { along: .5 }, right: { along: .6 } });
  assert.deepEqual([at(2.4), at(5.6)], [at(1), at(1)]);
  assert.deepEqual([at(2.6), at(4), at(5.4)], Array(3).fill({ left: { along: .4 }, right: { along: .4 } }));
  assert.deepEqual(pose.handRest, { right: { along: .6 } });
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

function ridesAlong(human, label) {
  const { bones } = human, turn = bone => bone.getWorldQuaternion(new Quaternion()), degree = Math.PI / 180;
  const mixer = createChannelMixer({ layers });
  mixer.claim('beat', { channels: ['head', 'arms'], at: 0 });
  mixer.claim('task', { channels: ['head'], at: 5 });
  // A nod shows while the head follows a target, and the eyes stay on it.
  const beat = { joints: { head: { pitch: 8 }, elbow_l: { flex: 25 } } }, target = [.3, 1.6, 2];
  human.setPose({ gaze: target });
  const head = turn(bones.head), hand = bones.hand_l.getWorldPosition(new Vector3());
  human.setPose(mixer.mix(2, { gaze: target }, { beat }));
  assert.ok(Math.abs(turn(bones.head).angleTo(head) - 8 * degree) < .3 * degree, label + ' loses the nod');
  const aim = new Vector3(...target).sub(bones.eye_l.getWorldPosition(new Vector3())).normalize();
  assert.ok(sight(human, 'l').angleTo(aim) < 1e-4, label + ' nods its eyes off the target');
  assert.ok(bones.hand_l.getWorldPosition(new Vector3()).distanceTo(hand) > .06, label + ' loses the beat of a hanging arm');
  // A head turned by a target does not drag the eyes along unasked.
  const swing = frames => {
    human.setPose({ eyes: { yaw: 3 } });
    const before = sight(human, 'l'), from = turn(bones.head);
    human.setPose(mixer.mix(9, { eyes: { yaw: 3 } }, frames));
    return [turn(bones.head).angleTo(from) / degree, sight(human, 'l').angleTo(before) / degree];
  };
  const [turned, looked] = swing({ task: { gaze: { target: [.6, 1.65, 2] } } });
  assert.ok(turned > 12 && looked < .35 * turned, label + ' ' + turned + ' drags ' + looked);
}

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
  const ahead = sight(human, 'l'), rest = spots(), face = bones.head.getWorldQuaternion(new Quaternion());
  show(.7);
  assert.ok(bones.head.getWorldQuaternion(new Quaternion()).angleTo(face) > .12);
  assert.ok(sight(human, 'l').angleTo(ahead) < .012, label + ' sight line drifts with a nod');
  show(2.8);
  const aim = new Vector3(...target).sub(bones.eye_l.getWorldPosition(new Vector3())).normalize();
  assert.ok(sight(human, 'l').angleTo(aim) < 1e-4, label + ' misses the target');
  const held = spots();
  human.setPose({ ...base, eyes: undefined, joints: { ...base.joints, ...frames.speech.joints }, gaze: frames.task.gaze });
  spots().forEach((p, i) => assert.ok(p.distanceTo(held[i]) < 1e-5, label + ' differs from a plain pose'));
  // Taking over and letting go, half the time step means half the movement.
  const walk = step => {
    let before = null, look = null, worst = 0, glance = 0;
    for (let t = 1.95; t < 4.5; t += step) {
      show(t);
      const now = spots(), next = sight(human, 'l');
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
  ridesAlong(human, 'synthetic');
});
const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(f => f.endsWith('_base.glb')) : [];
for (const file of files) for (const wardrobe of [['basic_top', 'basic_shorts'], ['jacket', 'trousers']]) {
  test(file + ' in ' + wardrobe + ' hands its gaze and arms over smoothly', async t => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe });
    t.after(() => human.dispose());
    followsTheFigure(human, file);
    ridesAlong(human, file);
  });
}

// Largest step of the sight line in degrees at 60 frames a second.
function widestGlance(human, frame, from, to) {
  let worst = 0, before = null;
  for (let i = Math.round(from * 60); i <= to * 60; i++) {
    human.setPose(frame(i / 60));
    const now = sight(human, 'l');
    if (before) worst = Math.max(worst, now.angleTo(before) * 180 / Math.PI);
    before = now;
  }
  return worst;
}

test('the eyes never snap when a head turn is let go, whether or not the pose below sets them', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const turned = createChannelMixer({ layers });
  turned.claim('task', { channels: ['gaze', 'head'], at: 1, until: 3 });
  for (const base of [{}, { eyes: { yaw: 4 } }]) {
    const step = widestGlance(human, t => turned.mix(t, base, { task: { joints: { head: { yaw: 35 } } } }), .9, 4.5);
    assert.ok(step < 3.5, 'step ' + step);
  }
  // A head pose over a head that follows a target. Nobody claims the gaze.
  const over = createChannelMixer({ layers });
  over.claim('task', { channels: ['head'], at: 1, until: 6 });
  over.claim('grammar', { channels: ['head'], at: 3, until: 4 });
  const frames = { task: { gaze: [-1, 1.5, 2] }, grammar: { joints: { head: { yaw: 20 } } } };
  for (const base of [{}, { eyes: { yaw: 4 } }]) {
    const step = widestGlance(human, t => over.mix(t, base, frames), .9, 7.5);
    assert.ok(step < 3.5, 'step ' + step);
  }
});

test('a beat moves the arms of a seated, kneeling or floor-sitting figure too', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const mixer = createChannelMixer({ layers });
  mixer.claim('beat', { channels: ['arms'], at: 0 });
  const hand = pose => { human.setPose(pose); return human.bones.hand_l.getWorldPosition(new Vector3()); };
  for (const base of [{ seat: true, surfaceY: .45 }, { base: 'kneel' }, { base: 'floor_sit' }]) {
    const beat = { joints: { elbow_l: { flex: 25 } } };
    assert.ok(hand(mixer.mix(2, base, { beat })).distanceTo(hand(base)) > .06, JSON.stringify(base));
  }
});

test('sentences in a row keep the same share of a smile', () => {
  const mixer = createChannelMixer({ layers: { speech: { undertone: .6 }, task: {} } });
  for (let i = 0; i < 5; i++) mixer.claim('speech', { channels: ['mouth'], at: 2 * i, until: 2 * i + 2 });
  const smile = t => mixer.mix(t, { morphs: { expr_smile_duchenne: .5 } }).morphs.expr_smile_duchenne;
  for (let t = 1.6; t < 10; t += .05) assert.ok(Math.abs(smile(t) - .3) < .005, String(smile(t)));
});

test('the eyes of somebody who laughs stay narrow without a jump from sentence to sentence', () => {
  const mood = { expr_smile_duchenne: 1, expr_laugh: 1, expr_lid_tighten: .3 };
  for (const pause of [0, .3, .6]) {
    const mixer = createChannelMixer({ layers: { speech: { undertone: .2 } } });
    mixer.claim('speech', { channels: ['mouth'], at: 0, until: 4 });
    mixer.claim('speech', { channels: ['mouth'], at: 4 + pause, until: 8 });
    const lids = t => mixer.mix(t, { morphs: mood }).morphs.expr_lid_tighten;
    for (let t = 3, last = lids(t); t < 7; t += .001) {
      const now = lids(t);
      assert.ok(Math.abs(now - last) < .005, `${last} to ${now} at ${t} s, ${pause} s between the sentences`);
      assert.ok(now > .29 && now < .7, String(now));
      last = now;
    }
  }
});

test('whoever owns the eyelids opens them over the words of somebody who laughs', () => {
  const mixer = createChannelMixer({ layers: { speech: { undertone: .2 }, task: { priority: 2 } } });
  mixer.claim('speech', { channels: ['mouth'], at: 0, until: 9 });
  mixer.claim('task', { channels: ['eyelids'], at: 4, until: 9 });
  const lids = t => mixer.mix(t, { morphs: { expr_smile_duchenne: 1, expr_laugh: 1 } }, { task: {} }).morphs.expr_lid_tighten;
  assert.ok(lids(3.9) > .2, String(lids(3.9)));
  assert.ok(lids(6) < 1e-9, String(lids(6)));
});

test('a layer that changes its mode replays as it played', () => {
  const mixer = createChannelMixer({ layers: { a: {} } }), frames = { a: { joints: { head: { yaw: 10 } } } };
  mixer.claim('a', { channels: ['head'], at: 0, until: 2 });
  mixer.layer('a', { mode: 'add' });
  mixer.claim('a', { channels: ['head'], at: 4, until: 6 });
  const replay = createChannelMixer({ layers: { a: {} }, log: JSON.parse(JSON.stringify(mixer.log)) });
  const yaw = (m, t) => m.mix(t, { joints: { head: { yaw: 7 } } }, frames).joints.head.yaw;
  assert.deepEqual([yaw(mixer, 1), yaw(mixer, 5)], [10, 17]);
  assert.deepEqual([yaw(replay, 1), yaw(replay, 5)], [10, 17]);
});

test('after seeking back, a live claim starts from the frame on screen', () => {
  const mixer = createChannelMixer({ live: true, layers: { task: {} } });
  mixer.mix(20);
  mixer.mix(5);
  mixer.claim('task', { channels: ['head'], at: 4 });
  assert.equal(mixer.log[0].at, 5);
});

test('an arm without a share hangs on while a layer takes the other one', () => {
  const pose = { joints: { shoulder_r: { raise: 40 }, elbow_r: { flex: 90 } }, armShare: { right: 0 } }, mixer = createChannelMixer({ layers });
  mixer.claim('task', { channels: ['hand_l'], at: 0, fadeIn: 0 });
  const { joints, armShare } = mixer.mix(1, pose, { task: { hands: { hand_l: { position: [0, 1, .3] } } } });
  assert.ok(armShare?.right === 0 || !joints.shoulder_r && !joints.elbow_r, JSON.stringify({ joints, armShare }));
});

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
    // A mood ebbs and flows a little around the score it plays.
    for (const name in face.expressions) near(face.expressions[name], stepped.expressions[name], .31 * stepped.expressions[name] + 1e-7, name + ' at ' + t);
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

test('the example in the guide plays at every common frame rate', async t => {
  const guide = await readFile(new URL('../docs/life.md', import.meta.url), 'utf8');
  const code = [...guide.matchAll(/```js\n([^]*?)```/g)].map(m => m[1]).find(block => block.includes('createChannelMixer({'));
  const [, names] = /import \{([^}]+)\} from 'parametric-human\/solvers';/.exec(code);
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  for (const fps of [24, 25, 30, 50, 60]) {
    const idle = createIdleLife({ seed: 12 }), wanted = names.split(',').map(name => name.trim()).filter(Boolean);
    const draw = new Function('human', 'idle', ...wanted, code.replace(/import[^;]+;/, '') + '\nreturn draw;')(human, idle, ...wanted.map(name => solvers[name]));
    for (let i = 0; i < 8 * fps; i++) draw(i / fps);
  }
});
