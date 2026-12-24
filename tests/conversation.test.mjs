import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { createChannelMixer } from '../src/solvers/channel-mixer.mjs';
import { createIdleLife } from '../src/solvers/idle-life.mjs';
import { planConversation, sampleConversation } from '../src/solvers/conversation.mjs';
import { claimConversation, measureConversationRig } from '../src/solvers/conversation-rig.mjs';
import { solveHandChain } from '../src/solvers/hand-ik.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const words = [
  { word: 'Take', start: 0, end: .26 },
  { word: 'that', start: .28, end: .54, accent: .43, stress: 1 },
  { word: 'one.', start: .58, end: .86 },
  { word: 'Then', start: 1.24, end: 1.58 },
  { word: 'wait.', start: 1.62, end: 1.96, accent: 1.83, stress: .72 },
];
const participants = [
  { id: 'a', eye: [-.54, 1.56, 0], hand: 'r', size: 1, occupied: ['r'] },
  { id: 'b', eye: [.54, 1.59, 0], responsive: 1 },
];
const script = [{
  speaker: 'a', at: 1, words, cues: [{ kind: 'point', t: .43, target: [-.89, 1.37, 1.6] }],
  reactions: { b: 'disagree' },
}, {
  speaker: 'b', at: 4.3, words,
}];

test('a scene offset moves a speech plan and its gestures together, including preparation', () => {
  const speech = { phrases: [{ start: .13, end: 1.03, final: true }], beats: [{ t: .61, strength: 1, phrase: 0 }] };
  const make = at => planConversation({ participants, turns: [{ speaker: 'a', at, speech }] });
  const a = make(0), b = make(4);
  for (const [plan, offset] of [[a, 0], [b, 4]]) {
    const { gestures: [gesture], breaths: [breath] } = plan.participants.a;
    assert.ok(gesture.accent - gesture.apex > 0 && gesture.accent - gesture.apex < .045);
    assert.ok(gesture.from < gesture.stroke && gesture.stroke < gesture.apex);
    assert.ok(breath.from < offset + .13 && breath.peak < offset + .13);
    assert.equal(sampleConversation(plan, 'a', offset + .12).speaking, false);
    assert.equal(sampleConversation(plan, 'a', offset + .14).speaking, true);
    assert.ok(Math.abs(gesture.accent - offset - .61) < 1e-12);
  }
});

test('phoneme-free prosody finds accents and a pause, even across a change of voice register', () => {
  function make(register) {
    return planConversation({ participants, turns: [{
      speaker: 'a', at: .5,
      prosody: Array.from({ length: 111 }, (_, i) => {
        const t = i / 50;
        const peak = Math.max(0, 1 - Math.abs(t - .48) / .16, .82 - Math.abs(t - 1.56) / .18);
        return { t, loudness: peak, pitch: peak > 0 ? register * (1 + .21 * peak) : null };
      }),
    }] });
  }
  const plan = make(115), high = make(230);
  const { phrases, accents } = plan.turns[0];
  assert.equal(phrases.length, 2);
  assert.ok(phrases[1].from - phrases[0].to > .6);
  assert.deepEqual(accents.map(a => a.t), [.98, 2.06]);
  const offset = high.turns[0].accents.map(a => a.t);
  assert.deepEqual(offset, accents.map(a => a.t));
  assert.ok(plan.participants.a.gestures.length > 0);
});

test('bare word times use an annotated pause and fall back to a substantial word', () => {
  const plan = planConversation({ participants, turns: [{
    speaker: 'a', words: [
      { word: 'Keep', start: 0, end: .26 },
      { word: 'balance', start: .28, end: .55 },
      { word: 'a', start: .56, end: .69 },
      { word: 'while.', start: .81, end: 1.12 },
    ], pauses: [{ start: .69, end: .80 }],
  }] });
  const [{ phrases, accents }] = plan.turns;
  assert.equal(phrases.length, 2);
  assert.deepEqual(accents.map(accent => accent.word), ['balance', 'while.']);
  assert.ok(accents[0].t >= .28 && accents[0].t <= .55);
});

test('a phrase marked with zero stress has no fallback stroke', () => {
  const plan = planConversation({ participants, turns: [{
    speaker: 'a', words: [
      { word: 'Take', start: 0, end: .26, stress: 0 },
      { word: 'a', start: .28, end: .43, stress: 0 },
      { word: 'breath.', start: .47, end: .86, stress: 0 },
    ],
  }] });
  assert.equal(plan.turns[0].accents.length, 0);
  assert.equal(plan.participants.a.gestures.length, 0);
  assert.equal(sampleConversation(plan, 'a', .63).speaking, true);
});

test('a prominent accent takes the hand stroke when an earlier weak accent competes with it', () => {
  const plan = planConversation({
    participants: [{ ...participants[0], rate: 22 }],
    turns: [{ speaker: 'a', words: [
      { word: 'Maybe', start: 0, end: .52, accent: .30, stress: .46 },
      { word: 'just', start: .55, end: .81, stress: 0 },
      { word: 'wait.', start: .84, end: 1.26, accent: 1.06, stress: 1 },
    ] }],
    seed: 33,
  });
  assert.deepEqual(plan.participants.a.gestures.map(g => g.accent), [1.06]);
  assert.ok(sampleConversation(plan, 'a', .285).brows.expr_brow_raise > .05);
});

test('a listener answers in a gap and the same frame can be reconstructed after a seek', () => {
  const plan = planConversation({ participants, turns: script, seed: 33 });
  const { gestures: [point], looks } = plan.participants.a;
  const gaze = looks.find(look => look.target === point.target);
  assert.equal(point.hand, 'l');
  assert.ok(gaze.from < point.bodyFrom && point.bodyFrom < point.from && point.from < point.apex);
  const reaction = plan.participants.b.responses.find(r => r.kind === 'disagree');
  assert.ok(reaction.from > plan.turns[0].to && reaction.to < plan.turns[1].from);
  const answer = sampleConversation(plan, 'b', reaction.from + .2);
  assert.ok(Math.abs(answer.head.yaw) > 3);
  assert.ok(answer.face.expr_lip_press > .05 && answer.face.expr_brow_furrow > .05);
  assert.equal(sampleConversation(plan, 'b', reaction.from - .001).head.yaw, 0);
  const restored = JSON.parse(JSON.stringify(plan));
  for (const t of [4.8, 3.2, 1.43, 6, 2.55, .4]) {
    const { gesture, ...frame } = sampleConversation(restored, 'a', t);
    const original = sampleConversation(plan, 'a', t);
    const { gesture: originalGesture, ...originalFrame } = original;
    assert.deepEqual(frame, originalFrame);
    assert.equal(gesture?.extension, originalGesture?.extension);
  }
});

test('a late acknowledgment cannot displace an authored disagreement', () => {
  const timing = [
    { word: 'Start,', start: 0, end: .58, stress: 1 },
    { word: 'now.', start: .79, end: 1.09, stress: 1 },
  ];
  for (let seed = 0; seed < 10; seed++) {
    const plan = planConversation({ seed, participants, turns: [{ speaker: 'a', words: timing, reactions: { b: 'disagree' } }] });
    const [response] = plan.participants.b.responses;
    assert.equal(response?.kind, 'disagree');
    assert.ok(response.from > timing[1].end);
  }
});

test('a scripted stance stays clear of early nods and glances away', () => {
  const timing = [
    { word: 'Start,', start: 0, end: .58, stress: 1 },
    { word: 'when', start: 1.1, end: 1.38 },
    { word: 'ready.', start: 1.43, end: 2.27, stress: 1 },
  ];
  for (const kind of ['agree', 'disagree']) {
    for (let seed = 0; seed < 4; seed++) {
      const plan = planConversation({ seed, participants, turns: [{ speaker: 'a', words: timing, reactions: { b: kind } }] });
      const { responses: [early, closing], looks } = plan.participants.b;
      assert.equal(early?.kind, 'neutral');
      assert.ok(early.to < plan.turns[0].to);
      const { head } = sampleConversation(plan, 'b', (early.from + early.to) / 2);
      assert.ok(early.to - early.from >= .48);
      assert.ok(head.pitch > 0 && head.pitch < 3);
      assert.equal(head.yaw, 0);
      assert.equal(closing?.kind, kind);
      assert.ok(closing.from > plan.turns[0].to);
      assert.ok(looks.every(look => !look.aside));
      assert.ok(looks.some(look => look.person === 'a' && look.from <= closing.from && look.to >= closing.to));
    }
  }
});

test('a closing reaction leaves a quiet trace through the pause', () => {
  for (const kind of ['agree', 'disagree']) {
    const plan = planConversation({ seed: 12, participants, turns: [{ speaker: 'a', words, reactions: { b: kind } }] });
    const { responses, looks } = plan.participants.b;
    const closing = responses.at(-1), settle = sampleConversation(plan, 'b', closing.to + .25);
    assert.ok(Object.values(settle.face).some(weight => weight > .025), 'a trace of expression remains');
    assert.ok(Math.abs(settle.trunk.lean) > .3, 'the torso settles with the face');
    assert.ok(Math.abs(settle.balance.z) > .001, 'the listener shifts their weight');
    assert.ok(looks.some(look => look.person === 'a' && look.to >= closing.to + .25));
    assert.ok(closing.settleTo > closing.to + .9 && plan.to >= closing.settleTo);
    const end = sampleConversation(plan, 'b', closing.settleTo);
    assert.equal(end.trunk.lean, 0);
    assert.equal(end.balance.z, 0);
    assert.ok(Object.values(end.face).every(weight => weight === 0));
    if (kind === 'disagree') {
      const { head } = sampleConversation(plan, 'b', closing.from + .27 * (closing.to - closing.from));
      assert.ok(Math.abs(head.yaw) >= 13 * closing.size);
    }
  }
});

test('hands settle at different times when both people change their rest', () => {
  const pair = participants.map(({ occupied, ...person }) => ({ ...person, rate: 0 }));
  const offsets = [];
  for (let seed = 0; seed < 32; seed++) {
    const plan = planConversation({ seed, participants: pair, turns: [{ speaker: 'a', words, reactions: { b: 'disagree' } }] });
    const [speaker, listener] = pair.map(({ id }) => plan.participants[id].rests[0]);
    if (speaker && listener) offsets.push(listener.from - speaker.from);
  }
  assert.ok(new Set(offsets).size > 1, 'seeds vary the delay');
  assert.ok(offsets.every(delay => delay > .32), 'the listener settles after the speaker');
});

test('a rest change takes place after the turn and fades the two postures together', () => {
  const turns = Array.from({ length: 10 }, (_, i) => ({ speaker: i % 2 ? 'b' : 'a', words, at: i * 3 }));
  const relaxed = { ...participants[0], rest: 'hanging', occupied: [], rate: 0 };
  const plan = planConversation({ seed: 33, participants: [relaxed, participants[1]], turns });
  const first = plan.participants.a.rests[0];
  assert.ok(first?.from > plan.turns[0].to);
  assert.equal(sampleConversation(plan, 'a', first.from).rest, 0);
  assert.ok(Math.abs(sampleConversation(plan, 'a', (first.from + first.to) * .5).rest - .5) < 1e-10);
  assert.equal(sampleConversation(plan, 'a', first.to).rest, 1);
});

test('a clasp opens before the reach and stays open when a hand holds a prop', () => {
  const make = occupied => planConversation({
    participants: [{ ...participants[0], rest: 'clasped', occupied, rate: 0 }],
    turns: [{ speaker: 'a', words, cues: [{ kind: 'present', t: .43 }] }],
  });
  const plan = make([]), [gesture] = plan.participants.a.gestures;
  assert.equal(sampleConversation(plan, 'a', gesture.from - .66).rest, 1);
  assert.ok(sampleConversation(plan, 'a', gesture.from - .325).rest < .6);
  assert.equal(sampleConversation(plan, 'a', gesture.from).rest, 0);
  assert.equal(sampleConversation(plan, 'a', gesture.to + .75).rest, 1);
  assert.equal(sampleConversation(make(['r']), 'a', -.5).rest, 0);
});

test('stage marks turn the body toward the partner and lean transfers with the floor', () => {
  const posed = participants.map((person, i) => ({ ...person, mark: { x: i ? .6 : -.6, z: 0 } }));
  const plan = planConversation({ participants: posed, turns: script, opening: 110 });
  const [a, b] = [plan.participants.a, plan.participants.b];
  assert.ok(Math.abs((a.root.yaw - b.root.yaw) * 180 / Math.PI - 110) < 1e-10);
  assert.ok(a.root.yaw > 0 && b.root.yaw < 0);
  assert.equal(sampleConversation(plan, 'a', 0).balance.z, 0);
  assert.ok(sampleConversation(plan, 'a', 1.8).balance.z > .012);
  assert.ok(sampleConversation(plan, 'b', 4.94).balance.x < 0);
});

test('conversation layers preserve the seated support, mouth and reserved hand over idle motion', t => {
  const human = assembleHuman(syntheticHuman(), { level: 'live' });
  t.after(() => human.dispose());
  const pose = { seat: true, joints: { hip_l: { raise: 70 }, hip_r: { raise: 70 } }, morphs: { jaw_open: .38 } };
  human.setPose(pose);
  const rig = measureConversationRig(human);
  assert.equal(rig.seated, true);
  const plan = planConversation({ participants, turns: script, seed: 33 });
  const mixer = createChannelMixer({ layers: { prop: { priority: 3 } } }), idle = createIdleLife({ seed: 5 });
  mixer.claim('prop', { channels: ['hand_r'], at: 0, until: 7, fadeIn: 0, fadeOut: 0 });
  const held = { position: [-.18, 1.1, .31], grasp: 'cylinder' };
  const layers = { ...claimConversation(mixer, plan, 'a', { rig }), prop: { hands: { hand_r: held } } };
  const frame = t => idle.sample(t, { pose, mixer, layers }).pose;
  const g = plan.participants.a.gestures[0], peak = frame(g.apex), almost = frame(g.from + .00001), after = frame(g.to + .001);
  assert.equal(peak.seat, true);
  assert.equal(peak.joints.hip_l.raise, 70);
  assert.equal(peak.morphs.jaw_open, .38);
  assert.deepEqual(peak.hands.hand_r, after.hands.hand_r);
  assert.deepEqual(peak.hands.hand_r.position, held.position);
  assert.equal(peak.hands.hand_l.weight, 1);
  assert.ok(almost.hands.hand_l.weight < 1e-8);
  assert.equal(after.hands.hand_l, undefined);
  assert.deepEqual(frame(g.apex), peak);
  human.setPose(peak);
  const goal = peak.hands.hand_l, vec = x => new Vector3().fromArray(x);
  const wrist = solveHandChain(human.skeleton, 'l', {
    ...goal, position: vec(goal.position), palmNormal: vec(goal.palmNormal), fingerDir: vec(goal.fingerDir),
  });
  assert.ok(Number.isFinite(wrist.positionError));
});

test('finger counting changes the intended digit and blends the next count in on the beat', () => {
  function frame(countFrom) {
    const plan = planConversation({ participants: [{ ...participants[0], countFrom }], turns: [{
      speaker: 'a', words, at: 1,
      cues: [{ kind: 'count', count: 1, t: .43 }, { kind: 'count', count: 2, t: .78 }],
    }] });
    const trace = plan.participants.a.gestures[0], mixer = createChannelMixer();
    const rig = { eye: participants[0].eye, arms: { l: { length: .55, shoulder: [-.4, 1.34, 0] } }, left: [1, 0, 0], forward: [0, 0, 1] };
    const layers = claimConversation(mixer, plan, 'a', { rig });
    return trace.counts.map(({ at }) => mixer.mix(at, {}, layers).hands.hand_l.grasp.angles);
  }
  const [one, two] = frame('thumb'), [other] = frame('index');
  assert.ok(one.thumb.flex < 0 && one.index.mcp > 55);
  assert.ok(two.index.mcp < 5 && two.middle.mcp > 55);
  assert.ok(other.index.mcp < 5 && other.thumb.flex > 16);
});

test('a shrug lifts both shoulders while both hands stay with their props', () => {
  const plan = planConversation({
    participants: [{ ...participants[0], occupied: ['l', 'r'] }],
    turns: [{ speaker: 'a', words, at: 1, cues: [{ kind: 'shrug', t: .43 }] }],
  });
  const [gesture] = plan.participants.a.gestures;
  const mixer = createChannelMixer();
  const layers = claimConversation(mixer, plan, 'a');
  const pose = { hands: { hand_l: { position: [.2, 1, .2] }, hand_r: { position: [-.2, 1, .2] } } };
  const peak = mixer.mix(gesture.apex, pose, layers);
  assert.ok(peak.joints.clavicle_l.lift > 7 && peak.joints.clavicle_r.lift > peak.joints.clavicle_l.lift);
  assert.ok(peak.joints.clavicle_l.protract > 0);
  assert.equal(gesture.hand, null);
  assert.deepEqual(peak.hands.hand_l.position, pose.hands.hand_l.position);
  assert.deepEqual(peak.hands.hand_r.position, pose.hands.hand_r.position);
});

test('a seated presentation lifts before rolling the palm up', () => {
  const plan = planConversation({
    participants: [{ ...participants[0], rate: 0 }],
    turns: [{ speaker: 'a', words, cues: [{ kind: 'present', t: .43 }] }],
  });
  const [gesture] = plan.participants.a.gestures;
  const rig = { eye: participants[0].eye, arms: { l: { length: .55, shoulder: [-.4, 1.05, 0] } }, left: [1, 0, 0], forward: [0, 0, 1] };
  const pose = (t, seated) => {
    const mixer = createChannelMixer();
    const layers = claimConversation(mixer, plan, 'a', { rig: { ...rig, seated } });
    return mixer.mix(t, {}, layers).hands.hand_l;
  };
  const lifting = gesture.from + .28 * (gesture.stroke - gesture.from);
  const prepared = pose(lifting, true);
  assert.ok(prepared.position[1] > pose(lifting, false).position[1] + .06);
  assert.ok(prepared.palmNormal[1] < -.8);
  assert.ok(pose(gesture.apex, true).palmNormal[1] > .8);
});

test('a minute of phrased speech leaves visible rest between varied strokes', () => {
  const starts = Array.from({ length: 28 }, (_, i) => i * 2.12 + (i % 3) * .17);
  const words = starts.flatMap(t => [
    { word: 'Maybe', start: t, end: t + .33, stress: .7 },
    { word: 'another', start: t + .38, end: t + .77, stress: .65 },
    { word: 'time.', start: t + .80, end: t + 1.28, stress: 1 },
  ]);
  const plan = planConversation({ seed: 33, participants: [{ id: 'a', rate: 17 }], turns: [{ speaker: 'a', words }] });
  const { gestures } = plan.participants.a, active = gestures.reduce((sum, g) => sum + g.to - g.from, 0);
  assert.ok(gestures.length >= 10 && gestures.length <= 27, 'keep manual strokes sparser than vocal accents');
  assert.ok(active < 34, 'leave at least 26 seconds out of gesture in a minute');
  assert.ok(new Set(gestures.map(g => Math.round((g.apex - g.from) * 100))).size >= 6);
  assert.ok(gestures.every((g, i) => !i || g.from >= gestures[i - 1].to));
});
