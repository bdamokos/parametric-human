import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { claimSpeech, createChannelMixer, createIdleLife, planSpeech, readSpeaking, readSpeech, sampleUpperFace, sampleViseme, SPEAKING } from 'parametric-human/solvers';
import { body } from './support/mouth.mjs';
import { random, sentences, utter } from './support/speech.mjs';

const folder = process.env.HUMAN_BASES;
const text = 'hiː sˈɛd ðæt hɪz dˈɔːtɚ hæd tˈuː ɡˈɹeɪ kˈæts, ænd ʃiː lˈʌvd ðɛm.', sounds = readSpeech(text, { format: 'ipa' });
const film = plan => Array.from({ length: Math.ceil(plan.end * 25) }, (_, k) => sampleViseme(plan, k / 25));
const ends = Object.entries(SPEAKING).flatMap(([name, range]) => range.map(value => ({ [name]: value })));
const worst = [{ jaw: 1.6, lips: 1.4, round: .6, teeth: 2, side: 1 }, { jaw: 1.6, lips: .7, round: 1.6, teeth: 2, side: -1 }];

test('habits are checked by name and range, and a typical speaker is the default', () => {
  assert.throws(() => planSpeech(sounds, { speaking: { mumble: 1 } }), /mumble, only jaw/);
  assert.throws(() => planSpeech(sounds, { speaking: { jaw: 3 } }), /jaw from 0\.6 to 1\.6/);
  assert.throws(() => readSpeaking({ side: NaN }), RangeError);
  assert.deepEqual(planSpeech(sounds, { speaking: readSpeaking() }), planSpeech(sounds));
});

test('clear speech looks alike from everybody', () => {
  const clear = film(planSpeech(sounds, { effort: 'clear' }));
  for (const speaking of worst) assert.deepEqual(film(planSpeech(sounds, { effort: 'clear', speaking })), clear);
  assert.throws(() => planSpeech(sounds, { effort: 'clear', speaking: { jaw: 3 } }), RangeError);
});

test('no habit keeps lips from closing or biting', () => {
  for (const ipa of Object.values(sentences)) for (const speaking of [...ends, ...worst]) for (const tempo of [1, 2]) {
    const plan = planSpeech(utter(ipa, { tempo, next: random(7) }), { speaking });
    for (const { symbol, start, end } of plan.sounds) {
      const name = /[pbmɓ]/.test(symbol) ? 'expr_lip_seal' : /[fv]/.test(symbol) ? 'expr_lip_tuck' : null;
      if (!name) continue;
      let best = 0;
      for (let t = start - .05; t < end + .05; t += .005) best = Math.max(best, sampleViseme(plan, t).morphs[name]);
      assert.ok(best > .95, [JSON.stringify(speaking), symbol, best].join(' '));
    }
    for (const { morphs } of film(plan)) for (const name in morphs) assert.ok(morphs[name] >= 0 && morphs[name] <= 1, name);
  }
});

test('one side of the lower lip opens further, and the other side is its mirror', { skip: !folder && 'set HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb'))), skin = body(human), { uv1 } = skin.geometry.attributes, plan = side => planSpeech([{ phoneme: 'æ', start: 0, end: .4 }], { speaking: { side } });
  const spots = [[], []];
  for (let i = 0; i < uv1.count; i++) {
    const u = 4 * uv1.getX(i) - 2, v = 2 - 4 * uv1.getY(i), r = Math.hypot(u, v);
    if (v < 0 && Math.abs(r - 1) < .06 && Math.abs(u / r) > .4 && Math.abs(u / r) < .8) spots[u > 0 ? 0 : 1].push(i);
  }
  const heights = side => {
    human.setPose(sampleViseme(plan(side), .2));
    return spots.map(list => 1000 * list.reduce((sum, i) => sum + skin.getVertexPosition(i, human.root.position.clone()).applyMatrix4(skin.matrixWorld).y, 0) / list.length);
  };
  const [l, r] = heights(0), [leftL, leftR] = heights(1), [rightL, rightR] = heights(-1);
  assert.ok(l - leftL > 1 && Math.abs(r - leftR) < .35 * (l - leftL), [l - leftL, r - leftR].join(' '));
  assert.ok(r - rightR > 1 && Math.abs(l - rightL) < .35 * (r - rightR), [r - rightR, l - rightL].join(' '));
});

test('brows rise with stressed words, further in people who use them more', () => {
  const highest = (brows, seed) => {
    const plan = planSpeech(sounds, { speaking: { brows }, seed });
    let most = 0;
    assert.ok(plan.face.raises.from.every(from => plan.beats.some(beat => Math.abs(beat.t - .06 - from) < 1e-9)));
    for (let t = 0; t < plan.end; t += .02) {
      const { expr_brow_raise } = sampleUpperFace(plan, t).morphs;
      if (expr_brow_raise > most) most = expr_brow_raise;
    }
    return most;
  };
  const mean = brows => Array.from({ length: 40 }, (_, seed) => highest(brows, seed)).reduce((a, b) => a + b) / 40;
  assert.ok(mean(2.2) > 1.6 * mean(1) && mean(1) > 2 * mean(.4));
});

test('brows and lids move without a jump and come to rest', () => {
  for (let seed = 0; seed < 20; seed++) {
    const plan = planSpeech(sounds, { speaking: { brows: 2.2 }, seed }), at = t => sampleUpperFace(plan, t).morphs;
    for (let t = -.5; t < plan.end + 1; t += .005) {
      const now = at(t), next = at(t + .005);
      for (const name in now) assert.ok(now[name] >= 0 && now[name] <= 1 && Math.abs(next[name] - now[name]) < (name === 'blink' ? .12 : .05), [seed, name, t].join(' '));
    }
    assert.ok(Object.values(at(plan.end + 1)).every(x => x < 1e-9));
  }
});

test('speech blinks mostly where a phrase ends or before its main word, on top of the mood', () => {
  const people = Array.from({ length: 60 }, (_, seed) => planSpeech(sounds, { seed })), all = people.flatMap(({ face }) => face.blinks);
  assert.ok(all.length > 30 && people.every(({ face }) => face.blinks.every((t, i) => !i || t - face.blinks[i - 1] >= 1)));
  const called = people.flatMap(({ face, phrases, beats }) => face.blinks.filter(t => phrases.some(({ end }) => t > end - .06 && t < end + .11) || beats.some(beat => beat.strength === 1 && Math.abs(beat.t - .3 - t) < 1e-9)));
  assert.ok(called.length > .6 * all.length);
  const plan = people.find(({ face }) => face.blinks.length > 1), mixer = createChannelMixer({ layers: { speech: {} } }), { frame } = claimSpeech(mixer, plan);
  const lids = t => mixer.mix(t, { morphs: { blink: 1, expr_brow_raise: .2 } }, { speech: frame }).morphs;
  for (let t = 0; t < plan.end; t += .02) assert.ok(lids(t).blink === 1 && lids(t).expr_brow_raise >= .2);
});

test('glances turn the eyes away from a target for a moment', () => {
  for (let seed = 0; seed < 20; seed++) {
    const plan = planSpeech(sounds, { seed }), mixer = createChannelMixer({ layers: { look: {}, speech: { priority: 1 } } }), target = [0, 1.6, 2];
    mixer.claim('look', { channels: ['gaze'], at: -5 });
    const speech = claimSpeech(mixer, plan, { glances: true }), look = { gaze: { target } };
    const aside = t => {
      const { gaze } = mixer.mix(t, {}, { speech: speech.frame, look });
      assert.deepEqual([gaze.target, gaze.weight], [target, 1]);
      return Math.abs(gaze.eyeOffset?.yaw ?? 0);
    };
    for (const { from, until } of plan.face.glances) assert.ok(aside((from + until) / 2) >= 8 && aside(from - .05) < .01 && aside(until + .2) < .01);
    assert.ok(aside(plan.end) < .01);
  }
});

test('a speaker with idle life never goes long without a blink, and never blinks twice at once', () => {
  for (let seed = 0; seed < 8; seed++) {
    const plan = planSpeech(readSpeech(Array(4).fill(text).join(' '), { format: 'ipa' }), { seed }), mixer = createChannelMixer({ layers: { speech: {} } });
    const { frame } = claimSpeech(mixer, plan), idle = createIdleLife({ seed, seekable: true }), shut = [];
    let was = 0;
    for (let t = plan.start; t < plan.end; t += .02) {
      const { blink } = idle.sample(t, { mixer, layers: { speech: frame } }).pose.morphs;
      if (blink > .9 && was <= .9) shut.push(t);
      was = blink;
    }
    const gaps = shut.slice(1).map((t, i) => t - shut[i]);
    assert.ok(shut[0] < 5 && gaps.every(gap => gap > .8 && gap < 5.5), gaps.map(gap => gap.toFixed(1)).join(' '));
  }
});
