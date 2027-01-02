// The breaths between phrases: when they come, that they end before the voice does
// its first closure, and that mouth and chest move without a jump.
import assert from 'node:assert/strict';
import test from 'node:test';
import { claimSpeech, createChannelMixer, planSpeech, sampleViseme } from 'parametric-human/solvers';
import { breatheSpeech, sampleSpeechBreath } from 'parametric-human/solvers/speech-breath';
import { sentences, utter } from './support/speech.mjs';

// Two phrases with a rest of `gap` seconds between them.
function talk(gap, first = 'mˈɑmɑ bˈɔt ə pˈɛn', second = 'mˈaɪ bˈɑbi') {
  const before = utter(first, { start: 1 }), start = before.at(-1).end + gap;
  return { plan: planSpeech([...before, ...utter(second, { start })]), ends: before.at(-1).end, start };
}
const jaw = (plan, t) => sampleViseme(plan, t).morphs.jaw_open;

test('a speaker breathes in before talking and in a rest, not between words that follow each other', () => {
  assert.deepEqual([.15, .3, .6, 1.5].map(gap => breatheSpeech(talk(gap).plan).breaths.length), [1, 1, 2, 2]);
  // After a long phrase a short rest is enough.
  assert.equal(breatheSpeech(talk(.32, sentences.en.slice(0, 90)).plan).breaths.length, 2);
  // A pause that is exactly long enough comes out of a subtraction a little shorter.
  const plain = phrases => ({ phrases: phrases.map(([start, end]) => ({ start, end })), gestures: { clicks: { to: [] } } });
  assert.deepEqual([[[1, 2], [2.4, 3]], [[1, 2], [2.39, 3]], [[1, 5.1], [5.4, 6]], [[1, 5.1], [5.39, 6]]].map(phrases => breatheSpeech(plain(phrases)).breaths.length), [2, 1, 2, 1]);
  const { plan, ends, start } = talk(.6), breathing = breatheSpeech(plan), [, second] = breathing.breaths;
  assert.ok(second.from >= ends && second.until < start && second.until - second.from >= .3);
  const middle = (second.from + second.until) / 2;
  assert.ok(jaw(breathing, middle) > jaw(plan, middle) + .08, 'the mouth stays shut in the breath');
});

test('a breath takes nothing from the sounds beside it', () => {
  for (const gap of [.42, .6, 1.2]) {
    const { plan, start, ends } = talk(gap), breathing = breatheSpeech(plan), times = Array.from({ length: 60 }, (_, i) => start - .1 + i / 200);
    assert.equal(Math.max(...times.map(t => sampleViseme(breathing, t).morphs.expr_lip_seal)), 1, 'the first m stays open after ' + gap);
    for (let t = start + .051; t < start + .5; t += .02) assert.deepEqual(sampleViseme(breathing, t), sampleViseme(plan, t));
    for (let t = ends - .4; t < ends - .02; t += .02) assert.deepEqual(sampleViseme(breathing, t), sampleViseme(plan, t));
  }
});

test('mouth and chest move without a jump, and every second can be drawn by itself', () => {
  const breathing = breatheSpeech(talk(.7).plan), stored = JSON.parse(JSON.stringify(breathing)), step = 1 / 240, times = Array.from({ length: 1900 }, (_, i) => -2 + i * step);
  const chest = times.map(t => sampleSpeechBreath(breathing, t)), open = times.map(t => jaw(breathing, t));
  for (const i of times.map((_, k) => k * 1009 % times.length).slice(0, 200)) {
    assert.deepEqual(sampleSpeechBreath(stored, times[i]), chest[i]);
    assert.equal(jaw(stored, times[i]), open[i]);
  }
  chest.slice(1).forEach(({ inflation, chest: ribs, abdomen }, i) => {
    assert.ok(Math.abs(inflation - chest[i].inflation) < .03, 'the lungs jump at ' + times[i]);
    assert.ok(Math.abs(ribs - chest[i].chest) + Math.abs(abdomen - chest[i].abdomen) < .0004, 'the chest jumps at ' + times[i]);
  });
  // In quickly, and out over the whole phrase.
  const [first, second] = breathing.breaths;
  assert.ok(sampleSpeechBreath(breathing, first.until).inflation > .99 && sampleSpeechBreath(breathing, second.from).inflation < .01);
  assert.ok(sampleSpeechBreath(breathing, (first.until + second.from) / 2).inflation > .3);
  assert.throws(() => sampleSpeechBreath(talk(1).plan, 0), /breatheSpeech/);
  assert.equal(breatheSpeech(breathing), breathing);
});

test('the mouth belongs to speech from the breath on', () => {
  const { plan } = talk(2), mixer = createChannelMixer({ layers: { speech: {} } }), breathing = breatheSpeech(plan), { frame } = claimSpeech(mixer, breathing, { face: false });
  for (const { from, until } of breathing.breaths) {
    const t = (from + until) / 2;
    assert.equal(mixer.mix(t, { morphs: { expr_lip_press: 1 } }, { speech: frame }).morphs.jaw_open, jaw(breathing, t));
  }
  assert.equal(breatheSpeech(planSpeech([])).breaths.length, 0);
});
