// Letters that a reader mixes up when one finger is out of place: where the
// hands meet in them, and which finger stands in front of which.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createSigner } from 'parametric-human/solvers';
import bsl from 'parametric-human/signs/bsl';
import dgs from 'parametric-human/signs/dgs';
import lsf from 'parametric-human/signs/lsf';
import { handSkin, overlap, patch, patchPoint } from '../src/shared/hand-contact.mjs';
import { handModel } from '../src/shared/hand-model.mjs';
import { meet } from '../src/solvers/touch-settle.mjs';

const skip = !process.env.HUMAN_BASES, families = ['female', 'male'];
const open = async (family, pack) => {
  const human = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb')));
  return { human, signer: createSigner(human, pack) };
};
const mm = x => (1e3 * x).toFixed(1) + ' mm';
function hold(human, signer, letter) {
  const posture = signer.posture(letter), [key] = posture.strong;
  human.setPose(key.solved.pose);
  human.root.updateMatrixWorld(true);
  return { posture, key, seen: posture.weak && signer.touch.measure('right', key.asked.place, key.solved.way) };
}
// Nearest skin of the other hand to a part of the dominant one, up to 2 cm.
function gapAt({ skin, now, at }, name) {
  const middle = patchPoint(skin, patch(skin, name), new Vector3()), p = new Vector3();
  let least = .02;
  meet(skin, now.parts, at, least, (part, gap, _normal, _point, hand) => {
    if (part.kind === 'skin' && hand.some(([i]) => p.fromArray(skin.posed, 3 * i).distanceTo(middle) < .009)) least = Math.min(least, gap);
  });
  return least;
}
const joint = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const points = (human, digit, side = 'r') => joint(human, `${digit}_03_${side}`).sub(joint(human, `${digit}_01_${side}`)).normalize();
const degrees = (a, b) => a.angleTo(b) * 180 / Math.PI;

for (const family of families) {
  // For a B only the index fingers met and the hands lay across each other. For a D
  // the thumb hung 8 mm off the base finger, for a Z two of three fingertips did.
  test(`every fingertip of B, D, S and Z is on the other hand of the ${family}`, { skip }, async () => {
    const { human, signer } = await open(family, bsl);
    for (const [letter, most, parts] of [['B', .0015, ['index.distal.back', 'thumb.distal.back']], ['D', .0015, ['index.tip', 'thumb.tip']], ['S', .0015, ['pinky.middle.pad']], ['Z', .005, ['index.tip', 'middle.tip', 'ring.tip']]]) {
      const { posture, seen } = hold(human, signer, letter);
      assert.ok(posture.reached, letter + ' is out of reach');
      for (const part of parts) assert.ok(gapAt(seen, part) < most, `${letter}: ${part} is ${mm(gapAt(seen, part))} off`);
      assert.ok(seen.sink.depth < .001, `${letter}: the hands are ${mm(seen.sink.depth)} in each other`);
      // Both rings of a B stand up side by side.
      if (letter === 'B') assert.ok(Math.abs(joint(human, 'middle_01_r').y - joint(human, 'middle_01_l').y) < .02 && degrees(points(human, 'thumb'), points(human, 'thumb', 'l')) > 90, 'the rings of a B are not mirrored');
    }
    human.dispose();
  });

  // The fingertips of a W only brushed past each other: from afar that is an X.
  test(`fingers of both hands of the ${family} take turns in a W`, { skip }, async () => {
    const { human, signer } = await open(family, bsl), { posture, seen } = hold(human, signer, 'W');
    assert.ok(posture.reached && seen.sink.depth < .001, `the hands are ${mm(seen.sink.depth)} in each other`);
    for (const finger of ['index', 'middle', 'ring']) assert.ok(gapAt(seen, finger + '.middle.ulnar') < .0025, `${finger} is ${mm(gapAt(seen, finger + '.middle.ulnar'))} off`);
    // From the index finger down, along the row of knuckles of both hands.
    const down = ['r', 'l'].reduce((sum, side) => sum.add(joint(human, 'pinky_01_' + side)).sub(joint(human, 'index_01_' + side)), new Vector3()).normalize();
    const row = ['index', 'middle', 'ring', 'pinky'].flatMap(finger => ['r', 'l'].map(side => joint(human, `${finger}_02_${side}`).lerp(joint(human, `${finger}_03_${side}`), .5).dot(down)));
    row.forEach((at, i) => assert.ok(!i || at > row[i - 1] + .004, 'two fingers of one hand lie next to each other: ' + row.map(x => (1e3 * (x - row[0])).toFixed(0))));
    assert.ok(degrees(points(human, 'middle'), points(human, 'middle', 'l')) > 45, 'the fingers do not cross');
    human.dispose();
  });

  // On the palm the two fingers of a V were pulled together, and it read as an N.
  test(`the ${family} spreads the fingers of a V on the palm and closes those of an N`, { skip }, async () => {
    const { human, signer } = await open(family, bsl), apart = letter => {
      const { seen } = hold(human, signer, letter);
      for (const finger of ['index', 'middle']) assert.ok(gapAt(seen, finger + '.distal.pad') < .0015, `${letter}: ${finger} is ${mm(gapAt(seen, finger + '.distal.pad'))} off`);
      return joint(human, 'index_03_r').distanceTo(joint(human, 'middle_03_r'));
    };
    const [v, n] = ['V', 'N'].map(apart);
    assert.ok(v > .03 && v > 1.5 * n, `the fingertips are ${mm(v)} apart in a V and ${mm(n)} in an N`);
    human.dispose();
  });

  // Seen from the front the middle finger of a K pointed at the reader, who took it
  // for an index finger alone, and the thumb of a T lay along the hand like that of a G.
  test(`the ${family} shows both fingers of a K and the cross of a T`, { skip }, async () => {
    const flat = v => v.setZ(0);
    for (const pack of [dgs, lsf]) {
      const { human, signer } = await open(family, pack);
      hold(human, signer, 'K');
      const [index, middle] = ['index', 'middle'].map(finger => flat(joint(human, finger + '_03_r').sub(joint(human, finger + '_01_r'))));
      assert.ok(degrees(index, middle) > 25 && middle.length() > .025, `${pack.id} K: ${degrees(index, middle).toFixed(0)} degrees apart, ${mm(middle.length())} to be seen`);
      if (pack === dgs) {
        hold(human, signer, 'T');
        const thumb = flat(joint(human, 'thumb_03_r').sub(joint(human, 'thumb_02_r'))), finger = flat(joint(human, 'index_03_r').sub(joint(human, 'index_01_r')));
        assert.ok(degrees(thumb, finger) > 60 && degrees(thumb, finger) < 120, `T: thumb and index finger cross at ${degrees(thumb, finger).toFixed(0)} degrees`);
      } else {
        // The index finger passes in front of the thumb for an F and behind it for a T.
        const front = letter => { hold(human, signer, letter); return joint(human, 'index_03_r').z - joint(human, 'thumb_03_r').z; };
        const [f, t] = ['F', 'T'].map(front);
        assert.ok(f > .008 && t < f - .008, `F: the index finger is ${mm(f)} in front of the thumb, T: ${mm(t)}`);
      }
      human.dispose();
    }
  });

  // The way between two shapes was free, but letters that lay their fingers on a palm
  // bend them a little more: a thumb then went 4 mm through the finger beside it.
  test(`the ${family} moves no finger through another between letters on the other hand`, { skip }, async () => {
    const { human, signer } = await open(family, bsl), skin = handSkin(human.skeleton, 'right');
    for (const word of ['EV', 'LM', 'ML', 'CR', 'AZ']) {
      const plan = signer.spell(word, { mouth: false }), [from, to] = plan.stations, deep = t => overlap(skin, plan.pose(t).hands.hand_r.digits).digits;
      const held = Math.max(deep(from.end), deep(to.start));
      for (let k = 1; k < 60; k++) {
        const now = deep(from.end + (to.start - from.end) * k / 60);
        assert.ok(now < held + .001, `fingers are ${mm(now)} in each other between ${word[0]} and ${word[1]}, ${mm(held)} in the letters`);
      }
    }
    human.dispose();
  });

  // F lies across the back of the other hand and L in its palm. The way round the edge
  // of that hand was too narrow: the palms went 12 mm into each other. The hand also
  // left a letter with a jolt, at .8 m/s from one frame to the next.
  test(`the ${family} brings a hand round the other from the palm to the back`, { skip }, async () => {
    const { human, signer } = await open(family, bsl);
    for (const word of ['LF', 'FH']) {
      const plan = signer.spell(word, { mouth: false }), [from, to] = plan.stations;
      for (let k = 1; k < 40; k++) {
        human.setPose(plan.pose(from.end + (to.start - from.end) * k / 40));
        const { depth } = signer.touch.measure('right', 'palm').sink;
        assert.ok(depth < .003, `the hands are ${mm(depth)} in each other between ${word[0]} and ${word[1]}`);
      }
      const wrist = t => { human.setPose(plan.pose(t)); return human.bones.spine_03.worldToLocal(joint(human, 'hand_r')); }, dt = 1 / 240;
      for (const [t, dir] of [[from.end, 1], [to.start, -1]]) {
        const speed = wrist(t + dir * dt).distanceTo(wrist(t)) / dt;
        assert.ok(speed < .3, `the hand moves at ${speed.toFixed(2)} m/s next to a letter of ${word}`);
      }
    }
    human.dispose();
  });

  // The thumb came last to an E, met fingers that were closed already, and the hand
  // opened for it: a K took twice as long to become an E as its fingers need.
  test(`the ${family} goes from K to E without opening the hand`, { skip }, async () => {
    const { human, signer } = await open(family, lsf), plan = signer.spell('KEK', { rate: 5, mouth: false }), skin = handSkin(human.skeleton, 'right'), { angles } = handModel(human.skeleton, 'right');
    for (const i of [0, 1]) {
      const [from, to] = [plan.stations[i], plan.stations[i + 1]], digits = t => plan.pose(t).hands.hand_r.digits, [a, b] = [digits(from.end), digits(to.start)];
      assert.ok(to.start - from.end < .17, `${from.label} to ${to.label} takes ${(to.start - from.end).toFixed(3)} s`);
      const held = Math.max(overlap(skin, a).digits, overlap(skin, b).digits), pip = angles.filter(({ digit, control }) => control === 'pip' && ['ring', 'pinky'].includes(digit)).map(({ index }) => index);
      for (let t = from.end; t < to.start; t += 1 / 480) {
        const now = digits(t), deep = overlap(skin, now).digits;
        assert.ok(deep < held + .0008, `fingers are ${mm(deep)} in each other between ${from.label} and ${to.label}`);
        for (const k of pip) assert.ok(now[k] > Math.min(a[k], b[k]) - .15, 'a closed finger opens on the way');
      }
    }
    human.dispose();
  });
}
