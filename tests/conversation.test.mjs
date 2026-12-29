import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { createChannelMixer } from '../src/solvers/channel-mixer.mjs';
import { createIdleLife } from '../src/solvers/idle-life.mjs';
import { planArmMotion } from '../src/solvers/arm-motion.mjs';
import { handSpans, planConversation, sampleConversation } from '../src/solvers/conversation.mjs';
import { claimConversation, measureConversationRig } from '../src/solvers/conversation-rig.mjs';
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
  assert.ok(reaction.from > plan.turns[0].to && reaction.from < plan.turns[1].from);
  const answer = sampleConversation(plan, 'b', reaction.from + .5);
  assert.ok(answer.face.expr_lip_press > .05 && answer.face.expr_brow_furrow > .05);
  const restored = JSON.parse(JSON.stringify(plan));
  for (const t of [4.8, 3.2, 1.43, 6, 2.55, .4]) {
    assert.deepEqual(sampleConversation(restored, 'a', t), JSON.parse(JSON.stringify(sampleConversation(plan, 'a', t))));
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
      assert.ok(early.to - early.from >= .48);
      assert.ok(early.acknowledgment && !early.swing);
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
    assert.ok(Object.values(end.face).every(weight => weight === 0));
  }
});

test('a silent no is a whole shake of the head that dies away', () => {
  for (let seed = 0; seed < 12; seed++) {
    const plan = planConversation({ seed, participants, turns: [{ speaker: 'a', words, reactions: { b: 'disagree' } }] });
    const { from, to } = plan.participants.b.responses.at(-1);
    const yaw = Array.from({ length: 100 }, (_, i) => sampleConversation(plan, 'b', from + (to - from) * i / 99).head.yaw - sampleConversation(plan, 'b', from).head.yaw);
    const turns = yaw.filter((x, i) => i > 1 && i < 99 && (x - yaw[i - 1]) * (yaw[i + 1] - x) < 0);
    assert.ok(turns.length >= 4, 'to one side, to the other and back again');
    assert.ok(Math.max(...yaw) > 5 && Math.min(...yaw) < -5, 'both sides');
    assert.ok(to - from > 1.1 && to - from < 1.7);
    assert.ok(Math.abs(turns.at(-1)) < .7 * Math.max(...turns.map(Math.abs)), 'dies away');
  }
});

test('two people never change the rest of their hands together', () => {
  const pair = participants.map(({ occupied, ...person }) => ({ ...person, rate: 0 }));
  const turns = Array.from({ length: 12 }, (_, i) => ({ speaker: i % 2 ? 'b' : 'a', words, at: i * 3 }));
  let changes = 0;
  for (let seed = 0; seed < 24; seed++) {
    const { a, b } = planConversation({ seed, participants: pair, turns }).participants;
    changes += a.rests.length + b.rests.length;
    for (const mine of a.rests) for (const yours of b.rests) assert.ok(Math.abs(mine.from - yours.from) > 2);
  }
  assert.ok(changes > 60);
});

test('a rest change fades the two postures together', () => {
  const turns = Array.from({ length: 10 }, (_, i) => ({ speaker: i % 2 ? 'b' : 'a', words, at: i * 3 }));
  const relaxed = { ...participants[0], rest: 'hanging', occupied: [], rate: 0 };
  const plan = planConversation({ seed: 33, participants: [relaxed, participants[1]], turns });
  const first = plan.participants.a.rests[0];
  assert.equal(sampleConversation(plan, 'a', first.from).rest, 0);
  assert.ok(Math.abs(sampleConversation(plan, 'a', (first.from + first.to) * .5).rest - .5) < 1e-10);
  assert.equal(sampleConversation(plan, 'a', first.to).rest, 1);
});

test('clasped hands both rise for a gesture, and a prop keeps them apart', () => {
  const make = occupied => planConversation({
    participants: [{ ...participants[0], rest: 'clasped', occupied, rate: 0 }],
    turns: [{ speaker: 'a', words, cues: [{ kind: 'present', t: .43 }] }],
  });
  const plan = make([]), [gesture] = plan.participants.a.gestures;
  assert.equal(sampleConversation(plan, 'a', gesture.from - .1).rest, 1);
  assert.deepEqual(Object.keys(sampleConversation(plan, 'a', gesture.from - .01).hands), []);
  const { l, r } = sampleConversation(plan, 'a', Math.max(...['l', 'r'].map(side => plan.participants.a.hands[side][0].up))).hands;
  assert.ok(l.share > .95 && r.share > .95);
  assert.deepEqual(handSpans(plan, 'a').map(({ hand }) => hand).sort(), ['l', 'r']);
  assert.equal(sampleConversation(make(['r']), 'a', -.5).rest, 0);
  assert.deepEqual(handSpans(make(['r']), 'a').map(({ hand }) => hand), ['l']);
});

test('stage marks turn the body toward the partner and lean transfers with the floor', () => {
  const posed = participants.map((person, i) => ({ ...person, mark: { x: i ? .6 : -.6, z: 0 } }));
  const plan = planConversation({ participants: posed, turns: script, opening: 110 });
  const [a, b] = [plan.participants.a, plan.participants.b];
  assert.ok(Math.abs((a.root.yaw - b.root.yaw) * 180 / Math.PI - 110) < 1e-10);
  assert.ok(a.root.yaw > 0 && b.root.yaw < 0);
  const z = t => sampleConversation(plan, 'a', t).balance.z;
  assert.ok(z(2.2) > z(0) + .004, 'speakers lean in');
  assert.ok(sampleConversation(plan, 'b', 5.4).balance.x < 0);
});

test('conversation layers preserve the seated support, mouth and reserved hand over idle motion', t => {
  const human = assembleHuman(syntheticHuman(), { level: 'live' });
  t.after(() => human.dispose());
  const pose = { seat: true, joints: { hip_l: { raise: 70 }, hip_r: { raise: 70 } }, morphs: { jaw_open: .38 } };
  human.setPose(pose);
  const rig = measureConversationRig(human);
  assert.equal(rig.seated, true);
  const plan = planConversation({ participants: participants.map(person => ({ ...person, rate: 0 })), turns: script, seed: 33 });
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
  const arm = planArmMotion(human.skeleton, t => frame(t).hands, { from: g.apex - .1, to: g.apex + .1, pose: t => human.setPose(frame(t)), spine: false });
  human.setPose(peak);
  assert.ok(arm.solve(g.apex).left.positionError < .03);
});

test('the chest turns back from a target without a snap when the talk goes on', () => {
  const minute = Array.from({ length: 6 }, (_, i) => i * 2.1).flatMap(t => [
    { word: 'Maybe', start: t, end: t + .33, stress: .7 }, { word: 'another', start: t + .38, end: t + .77, stress: .65 }, { word: 'time.', start: t + .8, end: t + 1.28, stress: 1 }]);
  const arm = x => ({ shoulder: [x, 1.4, 0], length: .54, upper: .28 });
  const rig = { eye: [0, 1.6, 0], forward: [0, 0, 1], left: [1, 0, 0], seated: false, arms: { l: arm(.18), r: arm(-.18) } };
  const aside = [-2, 1.3, .1], ahead = [-.9, 1.3, 1.6], step = 1 / 60;
  for (const cues of [[[5.2, aside]], [[5.2, ahead], [6.5, null]], [[5.2, aside], [6.6, [2, 1.3, .4]]]]) for (let seed = 0; seed < 12; seed++) {
    const plan = planConversation({ seed, participants: [{ id: 'a', eye: rig.eye }], turns: [{ speaker: 'a', words: minute,
      cues: cues.map(([t, target]) => target ? { kind: 'point', t, target } : { kind: 'beat', t }) }] });
    const body = claimConversation(createChannelMixer(), plan, 'a', { rig })['conversation:body'];
    let before = body(3).joints.spine, fastest = 0, turned = 0;
    for (let t = 3 + step; t < 9; t += step) {
      const { spine } = body(t).joints;
      fastest = Math.max(fastest, Math.abs(spine.twist - before.twist) / step);
      turned = Math.max(turned, Math.abs(spine.twist));
      before = spine;
    }
    assert.ok(turned > 5, 'the chest takes part');
    assert.ok(fastest < 140, seed + ': ' + fastest.toFixed(0) + ' degrees a second');
  }
});

test('the hand on the side of a target points to it, whichever way the mark faces', () => {
  for (const yaw of [0, 2]) for (const [angle, metres, hand] of [[70, 2, 'l'], [-70, 2, 'r'], [40, 1.4, 'l'], [-40, 1.4, 'r'], [20, .6, 'l'], [-20, .6, 'r']]) {
    const way = yaw + angle * Math.PI / 180, eye = [1, 1.6, 2];
    const { gestures } = planConversation({ seed: 3, participants: [{ id: 'a', eye, mark: { x: 1, z: 2, yaw } }], turns: [{ speaker: 'a', words,
      cues: [{ kind: 'point', t: .43, target: [eye[0] + metres * Math.sin(way), 1.2, eye[2] + metres * Math.cos(way)] }] }] }).participants.a;
    assert.equal(gestures.find(({ kind }) => kind === 'point').hand, hand);
  }
});

test('a hand points at something close without reaching past it, and at the feet from in front of the body', () => {
  const arm = x => ({ shoulder: [x, 1.4, 0], length: .54, upper: .28 });
  const rig = { eye: [0, 1.6, .08], forward: [0, 0, 1], left: [1, 0, 0], seated: false, arms: { l: arm(.18), r: arm(-.18) } };
  for (const seated of [false, true]) for (const hand of ['l', 'r']) for (const target of [[0, 1.3, .45], [0, 1.25, .33], [.1, 1.05, .45], [0, 0, .3], [0, .4, .8], [-1.5, 1.3, 2]]) {
    const plan = planConversation({ seed: 4, participants: [{ id: 'a', eye: rig.eye }], turns: [{ speaker: 'a', words, cues: [{ kind: 'point', t: 1.7, target, hand }] }] });
    const point = plan.participants.a.gestures.find(({ kind }) => kind === 'point');
    const goal = claimConversation(createChannelMixer(), plan, 'a', { rig: { ...rig, seated } })['conversation:hands'](point.apex).hands['hand_' + hand];
    const wrist = new Vector3(...goal.position), way = new Vector3(...target).sub(wrist);
    assert.ok(way.length() > .2, 'the hand fits in front of the target');
    assert.ok(way.angleTo(new Vector3(...goal.fingerDir)) < .3, hand + ' points at ' + target);
    if (target[1] < .5) assert.ok(wrist.z > .14 && wrist.y > (seated ? 1.12 : 1), hand + ' stays off the thigh: ' + goal.position);
  }
});

// Two targets for the same hand, `gap` seconds apart and `angle` degrees to the left.
function pointTwice(seed, rig, gap, angles) {
  const count = Math.round((6 + gap) / .42), [first, second] = angles.map(angle => new Vector3(...rig.forward)
    .applyAxisAngle(new Vector3(0, 1, 0), angle * Math.PI / 180).multiplyScalar(2).add(new Vector3(...rig.eye)).add(new Vector3(0, -.3, 0)).toArray());
  return planConversation({ seed, participants: [{ id: 'a', eye: rig.eye }], turns: [{ speaker: 'a',
    words: Array.from({ length: count }, (_, i) => ({ word: 'other', start: i * .42, end: i * .42 + .36 })),
    cues: [{ kind: 'point', t: 3, target: first, hand: 'r' }, { kind: 'point', t: 3 + gap, target: second, hand: 'r' }] }] });
}

test('the goal of a wrist passes from one target to the next without a jump', () => {
  const arm = x => ({ shoulder: [x, 1.4, 0], length: .54, upper: .28 });
  const rig = { eye: [0, 1.6, 0], forward: [0, 0, 1], left: [1, 0, 0], seated: false, arms: { l: arm(.18), r: arm(-.18) } };
  const place = ({ position, share = 1, over }) => over ? place(over).lerp(new Vector3(...position), share) : new Vector3(...position);
  for (const gap of [1, 1.5, 2]) for (const angles of [[-30, 30], [-60, 60]]) for (let seed = 0; seed < 6; seed++) {
    const hands = claimConversation(createChannelMixer(), pointTwice(seed, rig, gap, angles), 'a', { rig })['conversation:hands'];
    let before = null, path = 0;
    for (let t = 2.8; t < 3.2 + gap; t += 1 / 120) {
      const goal = hands(t).hands.hand_r, now = goal && place(goal);
      if (now && before) {
        const speed = now.distanceTo(before) * 120;
        assert.ok(speed < 6, seed + ': ' + speed.toFixed(1) + ' m/s, ' + gap + ' s apart, at ' + t.toFixed(2) + ' s');
        path += speed / 120;
      }
      before = now;
    }
    assert.ok(path > .3, 'the hand goes to the second target');
  }
});

test('one hand can go to its target while the other one still points', () => {
  const eye = [0, 1.6, 0], cue = (t, hand, target) => ({ kind: 'point', t, hand, target }), left = [1.3, 1.3, 1.6], right = [-1.3, 1.3, 1.6];
  const people = occupied => [{ id: 'a', eye, occupied }];
  const line = Array.from({ length: 16 }, (_, i) => ({ word: 'other', start: i * .42, end: i * .42 + .36 }));
  const plan = (gap, seed, occupied = []) => planConversation({ seed, participants: people(occupied), turns: [{ speaker: 'a', words: line,
    cues: [cue(3, 'r', right), cue(3 + gap, 'l', left)] }] }).participants.a;
  for (const gap of [.25, .5, 1]) for (let seed = 0; seed < 20; seed++) {
    const [first, then] = plan(gap, seed).gestures.filter(({ kind }) => kind === 'point');
    assert.ok(then.apex - then.from > .55, seed + ': the second hand takes ' + (then.apex - then.from).toFixed(2) + ' s');
    assert.ok(then.lookFrom >= first.apex && first.release > first.apex);
  }
  // The cues, not the seed, decide whether there is time enough.
  for (let seed = 0; seed < 20; seed++) assert.throws(() => plan(.2, seed), /3\.00 s and the point at 3\.20 s/);
  // With both hands full the eyes and the chest still go there.
  const full = plan(1, 0, ['l', 'r']);
  assert.deepEqual(full.gestures.map(({ hand }) => hand), [null, null]);
  assert.deepEqual(full.looks.filter(look => look.target).map(({ target }) => target), [right, left]);
});

test('the wrist itself swings to a target far aside and from one target to the next', t => {
  const human = assembleHuman(syntheticHuman(), { level: 'live' }), rig = measureConversationRig(human), fps = 60;
  t.after(() => human.dispose());
  for (const [gap, angles, most] of [[1, [-60, 60], 2.6], [1.5, [-60, 60], 1.9], [3, [-90, 0], 1.9]]) {
    const plan = pointTwice(2, rig, gap, angles), mixer = createChannelMixer(), layers = claimConversation(mixer, plan, 'a', { rig });
    const frame = t => mixer.mix(t, { surfaceY: 0 }, layers), show = t => human.setPose(frame(t)), from = 2, to = 3.3 + gap;
    const arm = planArmMotion(human.skeleton, t => frame(t).hands, { from, to, pose: show, spine: false });
    let before = null, fastest = 0;
    for (let t = from; t < to; t += 1 / fps) {
      show(t);
      arm.solve(t);
      human.root.updateMatrixWorld(true);
      const now = human.bones.hand_r.getWorldPosition(new Vector3());
      if (before) fastest = Math.max(fastest, now.distanceTo(before) * fps);
      before = now;
    }
    assert.ok(fastest > .8 && fastest < most, fastest.toFixed(2) + ' m/s with ' + gap + ' s between the targets');
  }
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

test('the shoulders come down from a shrug smoothly when another gesture follows at once', () => {
  const speech = Array.from({ length: 14 }, (_, i) => ({ word: 'other', start: i * .42, end: i * .42 + .36 }));
  for (const gap of [.45, .6, .9]) for (let seed = 0; seed < 8; seed++) {
    const plan = planConversation({ seed, participants: [participants[1]], turns: [{ speaker: 'b', words: speech, cues: [{ kind: 'shrug', t: 2 }, { kind: 'beat', t: 2 + gap }] }] });
    let before = 0, most = 0;
    for (let t = 1; t < 4.5; t += 1 / 120) {
      const { shrug } = sampleConversation(plan, 'b', t);
      assert.ok(Math.abs(shrug - before) < .08, seed + ': ' + before.toFixed(2) + ' to ' + shrug.toFixed(2) + ' at ' + t.toFixed(2) + ' s');
      most = Math.max(most, before = shrug);
    }
    assert.ok(most > .5);
  }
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
  const early = pose(gesture.from + .2 * (gesture.stroke - gesture.from), true);
  assert.ok(early.palmNormal[1] < .3 && early.weight < .3);
  assert.ok(pose(gesture.apex, true).palmNormal[1] > .5);
  assert.ok(pose(gesture.apex, true).position[1] > 1.05 - .55 * .58);
});

// A minute of phrased speech without a script for the hands.
const minute = Array.from({ length: 28 }, (_, i) => i * 2.12 + (i % 3) * .17).flatMap(t => [
  { word: 'Maybe', start: t, end: t + .33, stress: .7 },
  { word: 'another', start: t + .38, end: t + .77, stress: .65 },
  { word: 'time.', start: t + .80, end: t + 1.28, stress: 1 },
]);
const monologue = (seed, person = {}) => planConversation({ seed, participants: [{ id: 'a', ...person }], turns: [{ speaker: 'a', words: minute }] });
const seeds = Array.from({ length: 16 }, (_, i) => i);

test('hands stay up between strokes while the speech goes on', () => {
  let strokes = 0, returns = 0;
  for (const seed of seeds) {
    const { gestures, hands } = monologue(seed).participants.a;
    const speed = gestures.length;
    assert.ok(speed >= 18 && speed <= 42, 'strokes a minute: ' + speed);
    assert.ok(gestures.every((g, i) => !i || g.from >= gestures[i - 1].apex));
    strokes += speed;
    returns += Math.max(hands.l.length, hands.r.length);
  }
  assert.ok(strokes / returns > 4, 'strokes to a visit: ' + (strokes / returns).toFixed(1));
});

test('hands move at the speed of people who talk, and never snap', () => {
  const arm = .56, step = 1 / 120, peaks = [];
  for (const seed of seeds) {
    const plan = monologue(seed, { size: 1.3, rate: 40 }), { hands, gestures } = plan.participants.a;
    for (const side of ['l', 'r']) for (const span of hands[side]) {
      assert.ok(span.up - span.from >= .45 && span.to - span.down >= .5, 'time to leave and to return');
      let before;
      for (let t = span.from; t < span.to; t += step) {
        const { pose } = sampleConversation(plan, 'a', t).hands[side];
        if (before) {
          const speed = arm * Math.hypot(pose[0] - before[0], pose[1] - before[1], pose[2] - before[2]) / step;
          assert.ok(speed < 1.7, 'wrist at ' + speed.toFixed(2) + ' m/s');
          assert.ok(Math.abs(pose[3] - before[3]) / step < 620, 'forearm turns');
        }
        before = pose;
      }
    }
    for (const g of gestures) {
      let peak = 0;
      for (let t = g.stroke; t < g.apex; t += .01) {
        const [a, b] = [t, t + .01].map(t => sampleConversation(plan, 'a', t).hands[g.hand].pose);
        peak = Math.max(peak, 100 * arm * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
      }
      peaks.push(peak);
    }
  }
  peaks.sort((a, b) => a - b);
  const middle = peaks[Math.floor(peaks.length / 2)];
  assert.ok(middle > .35 && middle < 1.1, 'a stroke peaks near ' + middle.toFixed(2) + ' m/s');
});

test('head and trunk of a speaker move with the strokes, without a jerk', () => {
  const step = 1 / 60;
  for (const seed of seeds) {
    const plan = monologue(seed), tracks = {};
    for (let t = 1; t < plan.to - 1; t += step) {
      const { head, trunk } = sampleConversation(plan, 'a', t);
      for (const [key, angle] of Object.entries({ ...head, ...trunk })) (tracks[key] ??= []).push(angle);
    }
    for (const [key, least] of Object.entries({ pitch: 6, yaw: 7, tilt: 6, lean: 6, twist: 8 })) {
      const track = tracks[key], sorted = track.slice().sort((a, b) => a - b), at = share => sorted[Math.floor(share * (sorted.length - 1))];
      assert.ok(at(.95) - at(.05) > least, key + ' covers ' + (at(.95) - at(.05)).toFixed(1) + ' degrees');
      const fastest = track.reduce((high, angle, i) => i ? Math.max(high, Math.abs(angle - track[i - 1]) / step) : 0, 0);
      assert.ok(fastest < 90, key + ' turns at ' + fastest.toFixed(0) + ' degrees a second');
    }
  }
});

test('a hand held up above the waist does not freeze there', () => {
  const step = 1 / 24;
  for (const seed of seeds) {
    const plan = monologue(seed);
    for (const side of ['l', 'r']) {
      let still = null;
      for (let t = plan.from; t < plan.to; t += step) {
        const hand = sampleConversation(plan, 'a', t).hands[side], pose = hand?.share > .98 && hand.pose[1] > -.55 ? hand.pose : null;
        const moved = !pose || !still || Math.hypot(...[0, 1, 2].map(i => pose[i] - still.pose[i])) > .045;
        if (moved) still = pose && { pose, t };
        else assert.ok(t - still.t < 1.7, 'still for ' + (t - still.t).toFixed(1) + ' s at ' + t.toFixed(1));
      }
    }
  }
});

test('no hand waits in the air for long without a stroke', () => {
  for (const seed of seeds) {
    const plan = monologue(seed), { gestures, hands } = plan.participants.a;
    for (const side of ['l', 'r']) for (const { from, up, down, to } of hands[side]) {
      const own = gestures.filter(g => (g.hand === side || g.support?.hand === side) && g.apex > from && g.apex < to);
      own.forEach((g, i) => {
        // After the last word an open palm may ask for an answer.
        const next = own[i + 1]?.from ?? down, most = g === gestures.at(-1) ? 2.5 : 1.3;
        assert.ok(next - g.apex < most, side + ' waits ' + (next - g.apex).toFixed(1) + ' s after ' + g.apex.toFixed(1));
      });
      if (!own.length) assert.ok(down - up < .8, side + ' is up for nothing at ' + up.toFixed(1));
      for (let t = up; t < down; t += .1) {
        const [, height, ahead] = sampleConversation(plan, 'a', t).hands[side].pose;
        assert.ok(height > -.53 || ahead > .25, 'beside the hip at ' + t.toFixed(1));
      }
    }
  }
});

test('the hands never come back to the rest they left, and only change it in the air', () => {
  const pair = [{ id: 'a' }, { id: 'b', occupied: ['l'] }];
  const turns = Array.from({ length: 10 }, (_, i) => ({ speaker: i % 2 ? 'b' : 'a', words, at: i * 6 }));
  let changes = 0, folds = 0;
  for (const seated of [false, true]) for (const seed of seeds) {
    const { participants: people } = planConversation({ seed, participants: pair.map(person => ({ ...person, seated })), turns });
    for (const { rest, rests, hands, occupied } of Object.values(people)) {
      const place = (rest, side) => rest.over ?? rest[side];
      [rest, ...rests].forEach((next, i, all) => {
        for (const side of ['l', 'r']) if (i && !occupied.includes(side) && place(next, side) !== place(all[i - 1], side))
          assert.ok(hands[side].some(span => span.up <= next.at + 1e-9 && next.at <= span.down + 1e-9), side + ' lies still at ' + next.at);
      });
      // Folded hands that part are not at rest yet.
      const landed = [rest, ...rests.filter(({ at, from }) => at === from)];
      landed.forEach((next, i) => {
        if (i) assert.ok(['over', 'l', 'r'].some(key => next[key] !== landed[i - 1][key]), 'the same rest at ' + next.at);
        assert.ok(!next.over || !occupied.length);
        folds += !!next.over;
      });
      changes += landed.length - 1;
    }
  }
  assert.ok(changes > 200 && folds > 30, changes + ' changes, ' + folds + ' of them to folded hands');
});

test('hands of two people who stand close stay on their own side of the middle', () => {
  const metres = .95, half = metres / 2;
  for (const seed of seeds) {
    const plan = planConversation({ seed, participants: [
      { id: 'a', size: 1.4, rate: 50, mark: { x: -half, z: 0 } }, { id: 'b', size: 1.4, rate: 50, mark: { x: half, z: 0 } },
    ], turns: [{ speaker: 'a', at: 1, words: minute }, { speaker: 'b', at: 1.4, words: minute }] });
    for (const [id, way] of [['a', 1], ['b', -1]]) {
      const { yaw } = plan.participants[id].root;
      for (let t = plan.from; t < plan.to; t += .1) for (const [side, sign] of [['l', 1], ['r', -1]]) {
        const hand = sampleConversation(plan, id, t).hands[side];
        if (!hand) continue;
        // Shoulders .35 m apart, arms of .54 m and .18 m from the wrist to the fingertips.
        const across = sign * (.175 + .54 * hand.pose[0]), ahead = .54 * hand.pose[2];
        const reach = hand.share * (way * (across * Math.cos(yaw) + ahead * Math.sin(yaw)) + .18);
        assert.ok(reach < half, id + ' reaches ' + reach.toFixed(2) + ' m at ' + t.toFixed(1));
      }
    }
  }
});

test('wrists, elbows and fingers of a figure keep to that speed, standing and seated', t => {
  const human = assembleHuman(syntheticHuman(), { level: 'live' }), fps = 60;
  t.after(() => human.dispose());
  const joints = Object.keys(human.bones).filter(name => /^(thumb|index|pinky)_0[1-3]_[lr]$/.test(name));
  const legs = { hip_l: { raise: 91 }, hip_r: { raise: 90 }, knee_l: { flex: 92 }, knee_r: { flex: 89 } };
  for (const pose of [{ surfaceY: 0 }, { seat: true, surfaceY: .47, joints: legs }]) {
    human.setPose(pose);
    const plan = planConversation({ seed: 5, participants: [{ id: 'a', size: 1.2, rate: 40 }],
      turns: [{ speaker: 'a', at: 1, words: minute.filter(word => word.end < 4.5) }] });
    const mixer = createChannelMixer(), layers = claimConversation(mixer, plan, 'a', { rig: measureConversationRig(human) });
    const frame = t => mixer.mix(t, pose, layers), show = t => human.setPose(frame(t));
    const arm = planArmMotion(human.skeleton, t => frame(t).hands, { from: plan.from, to: plan.to, pose: show, spine: false });
    const last = {};
    for (let i = 0; i < (plan.to - plan.from) * fps; i++) {
      const t = plan.from + i / fps;
      show(t);
      arm.solve(t);
      human.root.updateMatrixWorld(true);
      for (const [name, limit] of [['hand_l', 1.9], ['hand_r', 1.9], ['lowerarm_l', 1.3], ['lowerarm_r', 1.3]]) {
        const now = human.bones[name].getWorldPosition(new Vector3());
        const speed = last[name] ? now.distanceTo(last[name]) * fps : 0;
        assert.ok(speed < limit, name + ' at ' + speed.toFixed(2) + ' m/s after ' + t.toFixed(2) + ' s');
        last[name] = now;
      }
      // Above all where a hand leaves its rest and comes back.
      for (const name of joints) {
        const now = human.bones[name].quaternion.clone(), turn = last[name] ? now.angleTo(last[name]) * fps * 180 / Math.PI : 0;
        assert.ok(turn < 600, name + ' at ' + turn.toFixed(0) + ' degrees a second after ' + t.toFixed(2) + ' s');
        last[name] = now;
      }
    }
  }
});

test('no stroke comes back within a minute', () => {
  for (const seed of seeds) {
    // A beat that repeats the stroke before it says so.
    const plan = monologue(seed), gestures = plan.participants.a.gestures.filter(g => !g.again);
    const shapes = gestures.map(g => [g.stroke, g.apex].map(t => sampleConversation(plan, 'a', t).hands[g.hand].pose));
    for (let i = 0; i < shapes.length; i++) for (let j = 0; j < i; j++) {
      const [a, b] = [shapes[i], shapes[j]];
      const place = Math.hypot(...[0, 1, 2].flatMap(k => [a[0][k] - b[0][k], a[1][k] - b[1][k]]));
      const palm = Math.abs(a[1][3] - b[1][3]) / 60, fingers = Math.hypot(...[6, 7, 8, 9, 10, 12].map(k => a[1][k] - b[1][k]));
      assert.ok(gestures[i].hand !== gestures[j].hand || place * 3 + palm + fingers > .35, 'strokes ' + j + ' and ' + i + ' look alike');
    }
    assert.ok(new Set(gestures.map(g => g.kind)).size >= 5);
  }
});

test('the fingers of one speaker take many shapes, and seldom the same twice in a row', () => {
  // Reach of the thumb and the fingers and the pinch, told apart from this far on.
  const other = (a, b) => Math.hypot(...[6, 7, 8, 9, 10, 12].map(k => a[k] - b[k])) > .55;
  let strokes = 0, same = 0, long = 0;
  for (const seed of seeds) {
    const plan = monologue(seed), ends = plan.participants.a.gestures.filter(g => !g.again).map(g => sampleConversation(plan, 'a', g.apex).hands[g.hand].pose);
    const kinds = [];
    for (const end of ends) if (kinds.every(kind => other(kind, end))) kinds.push(end);
    assert.ok(kinds.length >= 5, seed + ': ' + kinds.length + ' shapes');
    ends.forEach((end, i) => {
      if (!i) return;
      strokes++;
      same += !other(end, ends[i - 1]);
      long += i > 1 && !other(end, ends[i - 1]) && !other(ends[i - 1], ends[i - 2]);
    });
  }
  assert.ok(same < .3 * strokes, same + ' of ' + strokes + ' keep the shape');
  assert.ok(long < .08 * strokes, long + ' of ' + strokes + ' keep it twice');
});

test('a nod stands out from how the listener moves otherwise', () => {
  let answers = 0;
  for (const seed of seeds) for (const reactions of [{}, { b: 'agree' }]) {
    const plan = planConversation({ seed, participants: [{ id: 'a' }, { id: 'b', responsive: 1 }], turns: [{ speaker: 'a', words: minute, reactions }] });
    const { responses } = plan.participants.b, at = t => sampleConversation(plan, 'b', t).head.pitch;
    for (const r of responses) if (r.swing && r.kind === 'agree') {
      answers++;
      const track = Array.from({ length: 80 }, (_, i) => at(r.from + (r.to - r.from) * i / 79)), low = track.indexOf(Math.max(...track));
      const down = track[low] - Math.min(...track.slice(0, low + 1)), up = track[low] - Math.min(...track.slice(low));
      const least = reactions.b ? 10 : 6.5;
      assert.ok(down > least && up > .75 * least, seed + ': ' + down.toFixed(1) + ' degrees down and ' + up.toFixed(1) + ' up at ' + r.from.toFixed(1) + ' s');
    }
  }
  assert.ok(answers > 5 * seeds.length, answers + ' nods');
});

test('the gaze leaves the listener for a second or two and blinks keep no beat', () => {
  for (const seed of seeds) {
    const { looks, blinks } = monologue(seed).participants.a, away = looks.filter(look => look.aside);
    assert.ok(away.length >= 5 && away.length <= 14);
    assert.ok(away.every(({ from, to }) => to - from >= .5 && to - from < 3.2));
    assert.ok(new Set(away.map(look => Math.sign(look.down) + ':' + Math.sign(look.aside))).size >= 3, 'in several directions');
    const gaps = blinks.slice(1).map((blink, i) => blink.from - blinks[i].from), mean = gaps.reduce((sum, x) => sum + x, 0) / gaps.length;
    assert.ok(mean > 1.7 && mean < 5, 'a blink every ' + mean.toFixed(1) + ' s');
    assert.ok(Math.sqrt(gaps.reduce((sum, x) => sum + (x - mean) ** 2, 0) / gaps.length) > .38 * mean);
  }
});

test('a listener keeps moving through a long turn', () => {
  let away = 0;
  for (const seed of seeds) {
    const plan = planConversation({ seed, participants, turns: [{ speaker: 'a', words: minute }] });
    const { posture, looks } = plan.participants.b;
    const at = posture.map(move => move.from).filter(t => t < 58);
    assert.ok(at.every((t, i) => !i || t - at[i - 1] < 9), 'a shift every few seconds');
    away += looks.filter(look => look.aside && look.person === 'a').length;
  }
  assert.ok(away > 2 * seeds.length, 'looks away now and then');
});

test('gestures leave a quiet stretch alone', () => {
  const plan = monologue(3), rig = { eye: [0, 1.6, .1], left: [1, 0, 0], forward: [0, 0, 1],
    arms: { l: { length: .55, shoulder: [.17, 1.4, 0] }, r: { length: .55, shoulder: [-.17, 1.4, 0] } } };
  const mixer = createChannelMixer(), quiet = [{ from: 20, to: 24, hands: ['r'] }];
  const layers = claimConversation(mixer, plan, 'a', { rig, quiet });
  let busy = 0;
  for (let t = 20; t < 24; t += .05) {
    const { hands = {} } = mixer.mix(t, {}, layers);
    assert.equal(hands.hand_r, undefined);
    busy += Number(!!hands.hand_l);
  }
  assert.ok(busy);
  assert.throws(() => claimConversation(createChannelMixer(), plan, 'a', { rig, quiet: [{ from: 2, to: 1 }] }), RangeError);
});

test('misspelled fields throw', () => {
  const turns = [{ speaker: 'a', words }], people = [{ id: 'a' }];
  for (const change of [{ sede: 1 }, { participants: [{ id: 'a', handed: 'l' }] }, { turns: [{ ...turns[0], adressee: 'a' }] },
    { turns: [{ ...turns[0], cues: [{ kind: 'beat', t: .4, side: 'l' }] }] }]) {
    assert.throws(() => planConversation({ participants: people, turns, ...change }), /^RangeError: Unknown /);
  }
  assert.throws(() => planConversation({ participants: people, turns: [{ ...turns[0], cues: [{ kind: 'present', t: .4, target: [0, 1, 2] }] }] }), /A present has no target/);
  const plan = planConversation({ participants: people, turns });
  assert.throws(() => claimConversation(createChannelMixer(), plan, 'a', { rigg: {} }), /^RangeError: Unknown /);
});
