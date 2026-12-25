// Finger-spelling and signs: the packs as data, and the contacts and the
// movement as they are solved on the figure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { claimSigning, createChannelMixer, createIdleLife, createSigner } from 'parametric-human/solvers';
import bsl from 'parametric-human/signs/bsl';
import dgs from 'parametric-human/signs/dgs';
import lsf from 'parametric-human/signs/lsf';
import { handSkin, overlap, patch, patchPoint } from '../src/shared/hand-contact.mjs';
import { readSignShape } from '../src/shared/sign-shapes.mjs';
import { meet } from '../src/solvers/touch-settle.mjs';

// A letter that names a missing shape or a wrong word for a bend would only
// fail when somebody spells it.
test('every sign of every pack has a readable shape and says where it comes from', () => {
  for (const pack of [bsl, dgs, lsf]) {
    assert.ok(pack.sources.length && pack.sources.every(source => /^https:/.test(source)), pack.id);
    assert.equal(pack.reviewed, null, pack.id);
    for (const [name, { strong, weak }] of Object.entries(pack.letters)) for (const hand of [strong, weak]) if (hand)
      for (const { shape = hand.shape, place, space } of [hand, ...hand.path ?? []]) {
        assert.ok(pack.shapes[shape], `${pack.id} ${name}: ${shape}`);
        assert.ok(place ?? hand.place ?? space ?? hand.space, `${pack.id} ${name} is nowhere`);
      }
    for (const [name, shape] of Object.entries(pack.shapes)) assert.doesNotThrow(() => readSignShape(shape), pack.id + ' ' + name);
  }
  for (const pack of [bsl, dgs, lsf]) for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') assert.ok(pack.letters[letter], pack.id + ' ' + letter);
});

// Nearest skin of the other hand to the part that has to touch it.
function gapAt({ skin, now, at }, name) {
  const middle = patchPoint(skin, patch(skin, name), new Vector3()), p = new Vector3();
  let least = .02;
  meet(skin, now.parts, at, least, (part, gap, _normal, _point, hand) => {
    if (part.kind === 'skin' && hand.some(([i]) => p.fromArray(skin.posed, 3 * i).distanceTo(middle) < (name === 'palm' ? .03 : .009))) least = Math.min(least, gap);
  });
  return least;
}

// Skin on skin at every hold, no hand inside the other on the way, no jump, and
// no finger that snaps from one shape into the next: a viewer has to see it move.
function follow(human, signer, plan, { deep, fastest }) {
  const at = name => human.bones[name].getWorldPosition(new Vector3()), names = ['hand_r', 'index_03_r', 'lowerarm_r', 'hand_l', 'lowerarm_l'], from = plan.stations[0].start, to = plan.stations.at(-1).end;
  for (const { label, posture, start, end } of plan.stations) {
    assert.ok(posture.reached, label + ' is out of reach');
    if (!posture.weak || posture.strong.length > 1) continue;
    human.setPose(plan.pose((start + end) / 2));
    const [key] = posture.strong, seen = signer.touch.measure('right', key.asked.place, key.solved.way), gap = Math.max(...(key.asked.lie ?? [key.asked]).map(({ patch }) => gapAt(seen, patch)));
    assert.ok(gap < .001 && seen.sink.depth < .001, `${label} stays ${(1e3 * gap).toFixed(1)} mm away and sinks in ${(1e3 * seen.sink.depth).toFixed(1)} mm`);
  }
  // The bends of the drawn skin say nothing about the way of the hands.
  for (const { geometry, userData } of human.lod[0]) if (geometry.userData.rounded) userData.stillness = Infinity;
  let before = null, digits = {};
  for (let i = 0; i <= plan.duration * 30; i++) {
    const time = i / 30;
    const pose = plan.pose(time), last = digits;
    digits = Object.fromEntries(Object.entries(pose.hands ?? {}).map(([hand, { digits }]) => [hand, digits]));
    for (const hand in digits) digits[hand].forEach((angle, k) => assert.ok(!last[hand] || Math.abs(angle - last[hand][k]) < .47, `a finger of ${hand} snaps at ${time.toFixed(2)} s`));
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    const now = names.map(at);
    before?.forEach((p, k) => assert.ok(p.distanceTo(now[k]) * 30 < fastest, `${names[k]} jumps at ${time.toFixed(2)} s`));
    before = now;
    if (i % 2 || time < from || time > to || !plan.stations.some(({ posture }) => posture.weak)) continue;
    const { depth } = signer.touch.measure('right', 'palm').sink;
    assert.ok(depth < deep, `hands ${(1e3 * depth).toFixed(1)} mm in each other at ${time.toFixed(2)} s`);
  }
}

// Doubled letters, a letter that moves and tips that meet, on both families.
const spelling = { male: 'JO', female: 'ALL' };
for (const [family, word] of Object.entries(spelling)) test(`the ${family} spells ${word} with fingertips that meet`, { skip: !process.env.HUMAN_BASES }, async () => {
  const human = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb')));
  const signer = createSigner(human, bsl);
  // One of them while the page goes on drawing. The poses of others must not get into the plan.
  let turned = 0;
  const plan = family === 'male' ? await signer.prepareSpelling(word, { budget: 500, wait: async () => { human.setPose({ joints: { spine: { twist: 20 * (turned++ % 2) } } }); } }) : signer.spell(word);
  follow(human, signer, plan, { deep: .002, fastest: 3.2 });
  // Hands in front of the mouth hide what the lips say. The P stands highest.
  human.setPose(signer.posture('P').strong[0].solved.pose);
  human.root.updateMatrixWorld(true);
  const height = name => human.bones[name].getWorldPosition(new Vector3()).y;
  for (const digit of ['index', 'middle', 'ring']) assert.ok(height(digit + '_03_r') < height('neck_01'), `the ${digit} finger of a P stands before the face`);
  human.dispose();
});

// The thumb of an E lies under fingers that stay closed for an I or a Y, and
// passed through them on its way out.
test('the thumb comes out from under closed fingers between two letters', { skip: !process.env.HUMAN_BASES }, async () => {
  const human = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb'))), skin = handSkin(human.skeleton, 'right');
  const word = createSigner(human, dgs).spell('IEY', { mouth: false }), deep = [];
  for (let t = word.stations[0].end; t < word.stations[2].start; t += 1 / 60) deep.push(overlap(skin, word.pose(t).hands.hand_r.digits).digits);
  assert.ok(Math.max(...deep) < .0012, `${(1e3 * Math.max(...deep)).toFixed(1)} mm in each other`);
  human.dispose();
});

// A signer whose face freezes or whose doubled letters look like one cannot be read.
test('one hand spells double letters while the face says the word and stays alive', { skip: !process.env.HUMAN_BASES }, async () => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), human = assembleHuman(base);
  // Clothes cut the drawn skin. If hands met with that finer skin, every letter would take four times as long to plan.
  const dressed = assembleHuman(base, { wardrobe: ['basic_top'] });
  assert.equal(handSkin(human.skeleton, 'right').count, handSkin(dressed.skeleton, 'right').count);
  dressed.dispose();
  const signer = createSigner(human, dgs), word = signer.spell('Bett', { mouth: { ipa: 'bɛt' } }), [, , one, two] = word.stations, at = t => word.pose(t).hands.hand_r.position;
  assert.deepEqual(word.stations.map(({ label }) => label), ['B', 'E', 'T', 'T']);
  assert.ok(new Vector3(...at(one.end)).distanceTo(new Vector3(...at(two.start))) > .03, 'the second T does not move aside');
  assert.throws(() => signer.spell('Bett', { speed: 2 }), /Unknown option speed.*rate/);
  const mixer = createChannelMixer({ layers: { signs: { priority: 1 } } }), idle = createIdleLife({ seed: 3, seekable: true }), claimed = claimSigning(mixer, word, { at: 1 });
  const lids = [], lips = [];
  for (let t = 0; t < word.duration + 5; t += .05) {
    const { morphs, hands } = idle.sample(t, { mixer, layers: { signs: claimed.frame } }).pose;
    lids.push(morphs.blink ?? Math.max(0, ...Object.entries(morphs).filter(([name]) => /blink/.test(name)).map(([, value]) => value)));
    lips.push(morphs.expr_lip_seal ?? 0);
    assert.equal(!!hands?.hand_r, t > 1 + 1e-6 && t < 1 + word.duration && !!word.pose(t - 1).hands, 'the hand at ' + t.toFixed(2));
  }
  assert.ok(Math.max(...lids) > .5, 'no blink');
  assert.ok(Math.max(...lips) > .8, 'the lips never close for the b');
  human.dispose();
});

// Signs described by hand: a fingertip on the temple, then on the cheek of a
// tilted head. The brows dropped in between, and the hand jumped off the head.
test('signs described by hand reach the face, under brows that stay up', { skip: !process.env.HUMAN_BASES }, async () => {
  const human = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')));
  const shapes = { point: dgs.shapes.point }, signs = {
    know: { time: .3, strong: { shape: 'point', place: 'temple', patch: 'index.tip', along: [-.6, .6, -.4], palm: [-.6, -.5, -.6], turn: 16 } },
    sweet: { time: .3, head: { tilt: 12 }, strong: { shape: 'point', place: 'cheek', patch: 'index.tip', along: [-.6, .6, -.4], palm: [-.6, -.5, -.6], turn: 16 } },
  };
  const asked = createSigner(human, { id: 'own', name: 'Own signs', shapes, signs }).sign([{ sign: 'know', brows: 'raise' }, { sign: 'sweet', brows: 'raise' }]), [first, last] = asked.stations;
  assert.ok(first.posture.reached && last.posture.reached, 'a sign described by hand is out of reach');
  for (let t = first.start; t < last.end; t += .1) assert.ok(asked.pose(t).morphs.expr_brow_raise > .79, 'the brows drop at ' + t.toFixed(1));
  // The hand goes from the frame of a tilted head to that of the chest.
  const wrist = t => {
    human.setPose(asked.pose(t));
    human.root.updateMatrixWorld(true);
    return human.bones.hand_r.getWorldPosition(new Vector3());
  };
  assert.ok(wrist(last.end - .005).distanceTo(wrist(last.end + .005)) < .002, 'the hand jumps off the cheek');
  human.dispose();
});
