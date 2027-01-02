import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import {
  claimSpeech, createChannelMixer, hearSpeech, planFacialExpression, planSpeech, poseSound, readSpeech, sampleEmphasis,
  sampleFacialExpression, sampleViseme, spell, SPEECH_EFFORTS,
} from 'parametric-human/solvers';
import { seed } from './support/cover.mjs';
import { band, body, depth, distance, named, rims, seen, shown, surface } from './support/mouth.mjs';
import { random, sentences, twister, utter } from './support/speech.mjs';

const vowels = 'i y ɨ ʉ ɯ u ɪ ʏ ʊ e ø ɘ ɵ ɤ o ə ɛ œ ɜ ɞ ʌ ɔ æ ɐ a ɶ ɑ ɒ'.split(' ');
const consonants = 'p b t d ʈ ɖ c ɟ k ɡ q ɢ ʔ m ɱ n ɳ ɲ ŋ ɴ ʙ r ʀ ⱱ ɾ ɽ ɸ β f v θ ð s z ʃ ʒ ʂ ʐ ç ʝ x ɣ χ ʁ ħ ʕ h ɦ ɬ ɮ ʋ ɹ ɻ j ɰ l ɭ ʎ ʟ'.split(' ');
const clicks = [...'ʘǀǃǂǁ'];
const contactOf = symbol => /[pbmɓ]/.test(symbol) ? 'expr_lip_seal' : /[fv]/.test(symbol) ? 'expr_lip_tuck' : null;

test('every sound of the vowel and consonant charts is a pose', () => {
  const targets = new Set(contract.targets.expression);
  for (const symbol of [...vowels, ...consonants, ...clicks]) {
    const { morphs, tongue } = poseSound(symbol);
    for (const [name, w] of [...Object.entries(morphs), ...Object.entries(tongue)]) assert.ok(w >= 0 && w <= 1, symbol + ' ' + name);
    assert.ok(Object.keys(morphs).every(name => targets.has(name)), symbol);
  }
  const jaw = list => list.map(symbol => poseSound(symbol).morphs.jaw_open), rising = list => list.every((x, i) => !i || x > list[i - 1]);
  assert.ok(rising(jaw(['i', 'ɪ', 'e', 'ɛ', 'æ', 'a'])) && rising(jaw(['u', 'o', 'ɔ', 'ɒ'])));
  // Rounding alone parts these pairs, and marks change a sound.
  for (const [flat, round] of [['i', 'y'], ['e', 'ø'], ['ɯ', 'u'], ['ɤ', 'o'], ['t', 'tʷ']]) {
    assert.ok(poseSound(round).morphs.expr_lip_pucker > poseSound(flat).morphs.expr_lip_pucker + .25, round);
  }
  assert.deepEqual(poseSound('b'), poseSound('p'));
  assert.deepEqual(poseSound('ɛ̃'), poseSound('ɛ'));
  const { morphs, tongue } = poseSound('k͡p');
  assert.ok(morphs.expr_lip_seal === 1 && tongue.velar === 1);
  assert.throws(() => poseSound('%&'), /Unknown phoneme/);
});

test('lips close and bite in time at three times the tempo', () => {
  for (const [language, ipa] of Object.entries(sentences)) for (const effort of Object.keys(SPEECH_EFFORTS)) for (let seed = 0; seed < 12; seed++) {
    const next = random(seed), plan = planSpeech(utter(ipa, { tempo: 1 + seed % 3, next }), { effort }), phase = next() / 25;
    for (const { symbol, start, end } of plan.sounds) {
      const name = contactOf(symbol);
      let best = name ? 0 : 1;
      for (let k = Math.ceil((start - .05 - phase) * 25); name && k / 25 + phase < end + .05; k++) best = Math.max(best, sampleViseme(plan, k / 25 + phase).morphs[name]);
      assert.ok(!name || best > (name === 'expr_lip_seal' ? .85 : .995) * poseSound(symbol).morphs[name], [language, effort, symbol, start, best].join(' '));
    }
  }
});

test('lips open in every vowel and in the middle of s or sh', () => {
  for (const text of ['aʃba', 'esma', 'abʃa', 'opso', 'afsa']) for (const tempo of [1, 1.5]) {
    const plan = planSpeech(utter(text, { tempo }));
    for (const { symbol, start, end } of plan.sounds.filter(({ symbol }) => (tempo > 1 ? /[sʃ]/ : /[sʃaeo]/).test(symbol))) {
      // Lips press only where they meet. Rounding narrows them without that.
      const closed = t => {
        const { expr_lip_press, expr_lip_tuck } = sampleViseme(plan, t).morphs;
        return Math.max(expr_lip_press / .2 / poseSound('m').morphs.expr_lip_press, expr_lip_tuck / .3);
      };
      // A short vowel is open for a moment only, a hiss in its middle.
      const least = Math.min(...(/[sʃ]/.test(symbol) ? [.5] : [.1, .3, .5, .7, .9]).map(x => closed(start + x * (end - start))));
      assert.ok(least < 1, [text, tempo, symbol, least].join(' '));
    }
  }
});

test('a short vowel opens the lips between two consonants that need them', () => {
  // The vowel lasts less than three film frames.
  for (const text of ['ðə bɹˈaʊn', 'ðə pˈaɪ', 'əv mˈʌni']) for (const tempo of [1, 1.5]) {
    const plan = planSpeech(utter(text, { tempo })), vowel = plan.sounds.find(({ symbol }) => symbol === 'ə');
    const at = x => sampleViseme(plan, vowel.start + x * (vowel.end - vowel.start)).morphs.expr_lip_press / poseSound('m').morphs.expr_lip_press;
    assert.ok(at(.3) < .15 * tempo, [text, tempo, 'shuts its lips in the vowel', at(.3)].join(' '));
    // And the closure after it holds for more than a frame.
    const { start, end } = plan.sounds.find(({ symbol }) => /[pbm]/.test(symbol));
    let held = 0;
    for (let t = start - .1; t < end + .05; t += .001) held += sampleViseme(plan, t).morphs.expr_lip_press > .85 * poseSound('m').morphs.expr_lip_press ? .001 : 0;
    assert.ok(held > 1 / 30, [text, tempo, 'holds for', held].join(' '));
  }
});

test('lips wait for the end of ng, and the mouth is open soon after they part', () => {
  const plan = planSpeech([['ŋ', 0, .07], ['b', .07, .1], ['ˈa', .1, .28], ['s', .28, .4]].map(([phoneme, start, end]) => ({ phoneme, start, end, ...phoneme === 'b' && { burst: .095 } })));
  const at = t => sampleViseme(plan, t).morphs, times = Array.from({ length: 200 }, (_, i) => i / 500);
  assert.ok(at(.035).expr_lip_seal < .3, 'closes in the middle of ng');
  assert.ok(Math.max(...times.map(t => at(t).expr_lip_seal)) > .99, 'closes for b');
  const open = t => at(t).jaw_open * (1 - at(t).expr_lip_seal), most = Math.max(...times.map(open)), reaches = share => times.find(t => t > .08 && open(t) > share * most);
  assert.ok(reaches(.1) < .12 && reaches(.5) < .15, ['opens late', reaches(.1), reaches(.5)].join(' '));
  assert.ok(reaches(.9) - reaches(.1) > .045 && reaches(.9) - reaches(.1) < .085, 'snaps or crawls: ' + (reaches(.9) - reaches(.1)));
});

test('lips come together along the consonant before them, not in one film frame', () => {
  for (const before of 'szʃntŋɡ') {
    const plan = planSpeech(utter('a' + before + 'mi')), { start, end } = plan.sounds[1], at = t => sampleViseme(plan, t).morphs.expr_lip_seal;
    const track = Array.from({ length: 200 }, (_, i) => at(start - .05 + (end + .1 - start) * i / 199)), least = Math.min(...track), low = track.indexOf(least), most = Math.max(...track);
    const reaches = share => track.findIndex((x, i) => i > low && x > least + share * (most - least)) * (end + .1 - start) / 199;
    assert.ok(reaches(.9) - reaches(.1) > .03, before + 'm in ' + (1000 * (reaches(.9) - reaches(.1))).toFixed(0) + ' ms');
  }
});

test('the jaw does not snap shut for an s in one film frame', () => {
  for (const text of ['hˈæz mˈeɪd', 'pˈæs ɪt']) {
    const plan = planSpeech(utter(text)), jaw = Array.from({ length: Math.ceil(plan.end * 240) }, (_, i) => sampleViseme(plan, i / 240).morphs.jaw_open ?? 0);
    const share = Math.max(...jaw.map((x, i) => x - (jaw[i + 8] ?? 0))) / Math.max(...jaw);
    assert.ok(share < .78, text + ': ' + share.toFixed(2) + ' of its way in 33 ms');
  }
});

test('vowels open less when speech is fast or mumbled', () => {
  const open = (tempo, effort) => {
    const plan = planSpeech(utter('tatatatata', { tempo }), { effort }), { start, end } = plan.sounds[5];
    return sampleViseme(plan, (start + end) / 2).morphs.jaw_open;
  };
  assert.ok(open(3) < .75 * open(1), open(3) + ' of ' + open(1));
  assert.ok(open(1, 'mumbled') < .6 * open(1) && open(1, 'loud') > 1.2 * open(1));
  assert.ok(open(1, 'clear') > 1.15 * open(1));
  const round = (symbol, effort) => sampleViseme(planSpeech(utter('t' + symbol + 't'), { effort }), .12).morphs.expr_lip_pucker;
  for (const symbol of 'ɒouøyʃ') assert.ok(round(symbol, 'clear') > 1.2 * round(symbol) && round(symbol, 'clear') < .98, symbol + ' ' + round(symbol, 'clear'));
  assert.throws(() => planSpeech([], { effort: 'sung' }), /Unknown effort/);
});

test('curves are smooth, and a frame does not depend on the others', () => {
  const plan = planSpeech(utter(twister, { tempo: 2, next: random(3) })), stored = JSON.parse(JSON.stringify(plan));
  const times = Array.from({ length: 400 }, (_, i) => i * .013 - .3), forwards = times.map(t => sampleViseme(plan, t));
  for (const i of times.map((_, i) => (i * 149) % 400)) assert.deepEqual(sampleViseme(stored, times[i]), forwards[i]);
  // Halving the step halves the change in acceleration, unless there is a jump.
  const jolt = h => {
    let worst = 0;
    for (let t = -.3; t < 3; t += h) {
      const [a, b, c, d] = [0, 1, 2, 3].map(k => sampleViseme(plan, t + k * h).morphs);
      for (const name in a) worst = Math.max(worst, Math.abs(d[name] - 3 * c[name] + 3 * b[name] - a[name]) / h ** 2);
    }
    return worst;
  };
  assert.ok(jolt(.0005) < .65 * jolt(.001));
  // Time may start anywhere, also before 0.
  const early = planSpeech(utter(twister, { tempo: 2, next: random(3) }).map(s => ({ ...s, start: s.start - 8, end: s.end - 8 })));
  plan.gestures.lips.at.forEach((t, i) => assert.ok(Math.abs(early.gestures.lips.at[i] + 8 - t) < 1e-6));
  // The rest of a sentence may arrive later.
  const all = utter(sentences.en), part = planSpeech(all.slice(0, 30)), whole = planSpeech(all);
  for (let t = 0; t < part.end - .4; t += .05) assert.deepEqual(sampleViseme(part, t), sampleViseme(whole, t));
});

test('the tip of the tongue dips in a short vowel between t and n, and lies low in a long one', () => {
  const lowest = length => {
    const plan = planSpeech([{ phoneme: 't', start: 0, end: .06 }, { phoneme: 'ʌ', start: .06, end: .06 + length }, { phoneme: 'n', start: .06 + length, end: .12 + length }]);
    return Math.min(...Array.from({ length: 40 }, (_, i) => sampleViseme(plan, .04 + (length + .04) * i / 39).tongue.alveolar ?? 0));
  };
  assert.ok(lowest(.06) > .4 && lowest(.06) < .9, String(lowest(.06)));
  assert.ok(lowest(.25) < .02);
});

test('speech owns the mouth while it talks and leaves the rest to the mood', () => {
  const plan = planSpeech([...utter('mˈama', {}), ...utter('pˈapa.', { start: 3 })]), mixer = createChannelMixer({ layers: { speech: { undertone: .6 } } });
  const { claims, frame, release } = claimSpeech(mixer, plan, { at: 2, face: false }), mood = planFacialExpression('belly_laugh', 4);
  assert.equal(claims.length, 2);
  const at = t => ({ mood: sampleFacialExpression(mood, t).expressions, own: mixer.mix(t, { morphs: sampleFacialExpression(mood, t).expressions }, { speech: frame }).morphs });
  for (const { symbol, start, end } of plan.sounds.filter(({ symbol }) => symbol !== 'sil')) {
    const { mood, own } = at(2 + (start + end) / 2), spoken = sampleViseme(plan, (start + end) / 2).morphs;
    assert.ok(Math.abs(own.jaw_open - spoken.jaw_open) < 1e-9, symbol + ' ' + own.jaw_open + ' for ' + spoken.jaw_open);
    if (contactOf(symbol)) assert.ok(own.expr_lip_seal > .9);
    for (const name in mood) if (/brow|blink|lid(?!_tighten)|nose/.test(name)) assert.equal(own[name], mood[name]);
    // The laugh that words take from the mouth stays in the lower lids: never wider, and narrower by no more than a third of it.
    const taken = ['expr_smile_duchenne', 'expr_laugh'].reduce((sum, name) => sum + (mood[name] ?? 0) - (own[name] ?? 0), 0), squeeze = own.expr_lid_tighten - mood.expr_lid_tighten;
    assert.ok(squeeze >= 0 && squeeze <= taken / 3, symbol + ' tightens the lids by ' + squeeze.toFixed(3) + ' for ' + taken.toFixed(3));
  }
  assert.deepEqual(at(4.2).own, { ...at(4.2).own, ...at(4.2).mood });
  release(5);
  assert.deepEqual(at(6).own, { ...at(6).own, ...at(6).mood });
});

test('a click closes twice, lets go within a frame and moves the jaw or a corner of the mouth', () => {
  const at = (phoneme, t, side) => sampleViseme(planSpeech([{ phoneme, start: 0, end: .1, side }]), t);
  assert.ok(at('ʘ', .05).morphs.expr_lip_seal === 1 && at('ʘ', .05).tongue.velar === 1 && at('ʘ', .085).morphs.expr_lip_seal === 0);
  assert.ok(at('ǃ', .05).tongue.click === 1 && !at('ǃ', .085).tongue.click);
  assert.ok(at('ǃ', .11).morphs.jaw_open > at('ǃ', .05).morphs.jaw_open + .25);
  assert.ok(at('ǁ', .05).morphs.expr_dimpler_smirk_l > .5 && at('ǁ', .05, 'right').morphs.expr_dimpler_smirk_r > .5);
  assert.equal(planSpeech([{ phoneme: 'ɡ͡ǃʰ', start: 0, end: .1 }]).sounds.length, 1);
});

test('stress and phrases are there for head and hands', () => {
  const plan = planSpeech(readSpeech('ðə bˈɪɡ blˈu bˈoʊt, ˌɪts mˈaɪn.', { format: 'ipa' }));
  assert.deepEqual(plan.phrases.map(({ final }) => final), [false, true]);
  assert.deepEqual(plan.beats.map(({ strength }) => strength), [.7, .7, 1, .35, 1]);
  for (const { t, strength } of plan.beats) assert.ok(sampleEmphasis(plan, t + .03).stress >= strength - 1e-9);
  const { start, end } = plan.phrases[0];
  assert.deepEqual(sampleEmphasis(plan, (start + end) / 2).phrase, 0);
  assert.equal(sampleEmphasis(plan, end + .1).phrase, -1);
  assert.equal(sampleEmphasis(plan, plan.end + 1).stress, 0);
});

test('timings of speech engines, aligners and lip-sync tools become the same kind of plan', () => {
  const symbols = (source, options) => readSpeech(source, options).map(s => s.viseme ?? s.phoneme).join(' ');
  const grid = ['File type = "ooTextFile"', 'Object class = "TextGrid"', '0', '1', '<exists>', '2',
    '"IntervalTier"', '"words"', '0', '1', '2', '0', '.5', '"map"', '.5', '1', '""',
    '"IntervalTier"', '"phones"', '0', '1', '4', '0', '.1', '"M"', '.1', '.3', '"AE1"', '.3', '.5', '"P"', '.5', '1', '""'].join('\n');
  assert.equal(symbols(grid, { format: 'textgrid' }), 'm ˈæ p ,');
  const long = grid.replace('"AE1"', 'text = "AE1"').replace('.1\n.3', 'intervals [2]:\nxmin = .1\nxmax = .3');
  assert.deepEqual(readSpeech(long, { format: 'textgrid' }), readSpeech(grid, { format: 'textgrid' }));
  const piper = [['ˈ', 100], ['ɑ', 400], ['ː', 100], ['m', 400], [' ', 100], ['.', 900]].map(([phoneme, num_samples]) => ({ phoneme, num_samples }));
  assert.deepEqual(readSpeech(piper, { format: 'piper', sampleRate: 1000, language: 'hu', start: 1 }).map(({ phoneme, start, end }) => [phoneme, start, end]),
    [['ˈɒː', 1, 1.6], ['m', 1.6, 2.1], ['.', 2.1, 3]]);
  assert.equal(symbols([{ audioOffset: 0, visemeId: 21 }, { audioOffset: 1e6, visemeId: 9 }, { audioOffset: 3e6, visemeId: 0 }], { format: 'azure' }), 'p aʊ ,');
  assert.equal(symbols('{"time":0,"type":"word","value":"via"}\n{"time":6,"type":"viseme","value":"f"}\n{"time":90,"type":"viseme","value":"i"}', { format: 'polly' }), 'f i');
  assert.equal(symbols({ mouthCues: [{ start: 0, end: .1, value: 'A' }, { start: .1, end: .3, value: 'D' }] }, { format: 'rhubarb' }), 'm a');
  assert.equal(symbols([0, 1, 2, 3].map(i => ({ t: i / 10, weights: { PP: i === 1 ? .5 : 0, aa: i === 1 ? .4 : .8 } })), { format: 'oculus' }), 'aa PP aa');
  assert.equal(symbols([{ t: 0, weights: [0, 1] }, { t: .1, weights: Array(15).fill(0).with(10, 1) }], { format: 'oculus' }), 'PP aa');
  assert.equal(symbols([['m', 0, .1], ['a', .1, .3]], { format: 'phonemes' }), 'm a');
  assert.equal(symbols('HH AH0 L OW1', { format: 'ipa', notation: 'arpabet' }), symbols('h@"loU', { format: 'ipa', notation: 'x-sampa' }));
  const spoken = { characters: [...'Bon vin.'], character_start_times_seconds: [0, 1, 2, 3, 4, 5, 6, 7], character_end_times_seconds: [1, 2, 3, 4, 5, 6, 7, 8] };
  const { characters, character_start_times_seconds: from, character_end_times_seconds: to } = spoken, read = source => readSpeech(source, { format: 'elevenlabs', language: 'fr' });
  assert.equal(symbols(spoken, { format: 'elevenlabs', language: 'fr' }), 'b ɔ̃ v ɛ̃ .');
  assert.deepEqual(read({ characters, characterStartTimesSeconds: from, characterEndTimesSeconds: to }), read(spoken));
  assert.deepEqual(read({ chars: characters, charStartTimesMs: from.map(t => t * 1000), charDurationsMs: from.map(() => 1000) }), read(spoken));
  assert.throws(() => read({ alignment: spoken }), /Expected the alignment/);
  assert.equal(symbols([{ word: 'Bon', start: 0, end: .3 }, { word: 'vin.', start: .3, end: .8 }], { format: 'words', language: 'fr' }), 'b ɔ̃ v ɛ̃ .');
  assert.throws(() => readSpeech('', { format: 'mp3' }), /Unknown format/);
  assert.throws(() => readSpeech([{ audioOffset: 0, visemeId: 40 }], { format: 'azure' }), /Unknown sound/);
  assert.ok(Math.abs(readSpeech('Mama, papa.', { format: 'text', language: 'hu', duration: 2 }).at(-1).end - 2) < 1e-9);
});

test('the mouth rests in a gap between sounds, however they were timed', () => {
  // A full stop lasts through the pause, or the space after it does.
  const signs = [...'Papa. Papa.'], spoken = stop => {
    let t = 0;
    const times = signs.map((sign, i) => [t, t += i === (stop ? 4 : 5) ? .7 : .1]);
    return { characters: signs, character_start_times_seconds: times.map(([start]) => start), character_end_times_seconds: times.map(([, end]) => end) };
  };
  const words = [{ word: 'Papa.', start: 0, end: .5 }, { word: 'Papa.', start: 1.2, end: 1.7 }];
  for (const [name, list] of Object.entries({
    stop: readSpeech(spoken(true), { format: 'elevenlabs', language: 'hu' }), space: readSpeech(spoken(false), { format: 'elevenlabs', language: 'hu' }),
    words: readSpeech(words, { format: 'words', language: 'hu' }), plain: [['p', 0, .1], ['a', .1, .5], ['p', 1.2, 1.3], ['a', 1.3, 1.7]].map(([phoneme, start, end]) => ({ phoneme, start, end })),
  })) {
    const plan = planSpeech(list), { jaw_open, expr_lip_stretch } = sampleViseme(plan, .8).morphs;
    assert.ok(jaw_open < .05 && expr_lip_stretch < .1, [name, jaw_open, expr_lip_stretch].join(' '));
    assert.equal(plan.phrases.length, 2, name);
  }
});

test('a word that cannot be read keeps its time in a list, and a list of such words fails', () => {
  const list = [['We', 0, .2], ['sold', .2, .5], ['25', .5, 1.1], ['boats.', 1.1, 1.6]].map(([word, start, end]) => ({ word, start, end }));
  const sounds = readSpeech(list, { format: 'words', language: 'en' }), number = sounds.filter(({ word }) => word === '25');
  assert.deepEqual([number[0].start, number.at(-1).end, sounds.find(({ word }) => word === 'boats.').phoneme], [.5, 1.1, 'b']);
  assert.throws(() => readSpeech([{ word: 'Привет', start: 0, end: 1 }], { format: 'words', language: 'en' }), /привет/);
});

test('text in four languages gets its own sounds', () => {
  assert.equal(spell('Gyönyörű, hosszú cipőfűző!', 'hu'), 'ɟˈøɲøryː, hˈosːuː tsˈipøːfyːzøː!');
  assert.equal(spell('Je voudrais un petit verre de vin blanc.', 'fr'), 'ʒə vudʁɛ œ̃ pəti vɛʁ də vɛ̃ blˈɑ̃.');
  assert.equal(spell('L’ami', 'fr'), 'lamˈi');
  assert.equal(spell('không uống nước', 'vi'), 'xoŋ͡m uəŋ nɯək');
  assert.equal(spell('The big boat moves.', 'en'), 'ðə bˈɪɡ bˈoʊt mˈuvz.');
  assert.throws(() => spell('Hallo', 'de'), /as IPA/);
  assert.equal(spell('„Señor” Jó', 'HU-hu'), spell('Senor Jó', 'hu').replace(' ', '” '));
  for (const [text, language, name] of [['3 boats', 'en', '3'], ['about 50% off', 'en', '50%'], ['Hi 👍🏽!', 'en', '👍🏽!'], ['say Привет', 'en', 'привет'], ['jó 你好', 'hu', '你好'], ['trên Facebook', 'vi', 'facebook']]) {
    assert.throws(() => spell(text, language), error => error.message.includes('“' + name + '”'), text);
  }
});

// A made-up voice at 120 Hz: sounds as [symbol, seconds], and the hum of a room.
const sampleRate = 22050, formants = { a: [750, 1250], i: [300, 2300], u: [300, 800], m: [240, 1000] };
function sing(parts, { room = 0 } = {}) {
  const next = random(5), samples = [], starts = [];
  let hum = 0;
  for (const [symbol, length] of parts) {
    starts.push(samples.length / sampleRate);
    let last = 0;
    for (let i = 0; i < length * sampleRate; i++) {
      const t = i / sampleRate, noise = next() - .5;
      hum = .97 * hum + .25 * noise;
      let x = .002 * noise + room * hum;
      if (symbol === 's') x += .25 * (noise - last);
      for (let h = 1; formants[symbol] && h < 40; h++) for (const [k, f] of formants[symbol].entries()) x += (symbol === 'm' ? .3 : 1) * ((k ? .1 : .3) / (1 + ((120 * h - f) / 90) ** 2) + .06 / h) * Math.sin(2 * Math.PI * 120 * h * t);
      samples.push(x);
      last = noise;
    }
  }
  return { samples, starts };
}
function findsAll(ipa, parts, options, tolerance = .031) {
  const { samples, starts } = sing(parts, options), found = hearSpeech(samples, { sampleRate, ipa }).filter(({ phoneme }) => !/[.,]/.test(phoneme));
  assert.deepEqual(found.map(({ phoneme }) => phoneme), [...ipa]);
  found.forEach(({ start }, i) => assert.ok(Math.abs(start - starts[i + 1]) < tolerance, ipa + ' sound ' + i + ' at ' + start + ' for ' + starts[i + 1]));
}

test('sounds of a known text are found in a recording, and roughly without it', () => {
  const parts = [[',', .2], ['a', .1], ['s', .14], ['a', .2], ['t', .08], ['i', .18], [',', .2]], { samples } = sing(parts);
  findsAll('asati', parts);
  const heard = hearSpeech(samples, { sampleRate }), at = t => heard.find(({ end }) => end > t)?.phoneme;
  assert.deepEqual([.1, .37, .54, .81].map(at), [',', 's', 'a', 'i']);
  assert.throws(() => hearSpeech(samples, { sampleRate, ipa: 'a'.repeat(200) }), /too short/);
  assert.throws(() => hearSpeech(new Float32Array(91 * sampleRate), { sampleRate, ipa: 'a' }), /90 s/);
});

test('times that are late move to where the recording has them, and the moment the lips let go is heard', () => {
  const parts = [[',', .2], ['a', .15], ['p', .08], ['a', .15], ['m', .09], ['i', .15], ['m', .1], [',', .3]];
  for (const room of [0, .01]) {
    const { samples, starts } = sing(parts, { room }), late = parts.map(([phoneme, length], i) => ({ phoneme, start: starts[i] + 4.04, end: starts[i] + length + 4.04 }));
    const found = hearSpeech(samples, { sampleRate, segments: late, start: 4 });
    // Nothing tells when lips part that close before a pause.
    assert.deepEqual(found.map(({ burst }) => burst !== undefined), [false, false, true, false, true, false, false, false]);
    for (const i of [2, 4]) assert.ok(Math.abs(found[i].burst - 4 - starts[i + 1]) < .01, parts[i][0] + ' at ' + found[i].burst + ' for ' + (4 + starts[i + 1]));
    found.slice(1).forEach(({ phoneme, start }, i) => assert.ok(phoneme === parts[i + 1][0] && Math.abs(start - 4 - starts[i + 1]) < .025, phoneme + ' at ' + start + ' for ' + (4 + starts[i + 1])));
  }
});

test('the hum of a room before the first word is not taken for speech', () =>
  findsAll('masim', [[',', .8], ['m', .08], ['a', .12], ['s', .1], ['i', .1], ['m', .08], [',', .6]], { room: .05 }));

test('silence stays silent without a text, whatever share of a recording is speech', () => {
  const heard = (parts, options) => {
    const list = hearSpeech(sing(parts, options).samples, { sampleRate }), share = (from, to, wanted) => list.filter(({ phoneme }) => phoneme !== ',' === wanted)
      .reduce((sum, { start, end }) => sum + Math.max(0, Math.min(end, to) - Math.max(start, from)), 0) / (to - from);
    return share;
  };
  const word = [['m', .08], ['a', .2], ['m', .08], ['i', .2]];
  for (const room of [0, .004, .03]) {
    assert.ok(heard([[',', 4]], { room })(0, 4, true) === 0, 'silence in room ' + room);
    const once = heard([[',', 9], ...word, [',', 9]], { room });
    assert.ok(once(.1, 8.9, true) < .02 && once(9.7, 18.4, true) < .02 && once(9.1, 9.5, false) < .1, 'one word in room ' + room);
  }
  assert.ok(heard([...word, ...word, ...word])(.05, 1.6, false) < .05);
  assert.deepEqual(hearSpeech(new Float32Array(sampleRate), { sampleRate }).map(({ phoneme }) => phoneme), [',']);
});

test('vowels that touch are told apart by their colour', () =>
  findsAll('aiuai', [[',', .2], ['a', .16], ['i', .06], ['u', .15], ['a', .06], ['i', .14], [',', .2]]));

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : [];

// The lower lip alone reaches 119 mm/s on average (SD 43), and the jaw below it 111 (SD 58): 30 adults
// (Huber and Chandrasekaran 2006, PMC3454449). Two deviations above that is fast for a person. Nobody found
// the upper lip or the corners faster than the lower lip (Birkholz and Hoole 2012).
const LIP = 119 + 2 * 43, LIP_AND_JAW = 119 + 111 + 2 * Math.hypot(43, 58);

// The bases share the work: each sound goes to one of them.
for (const [i, file] of files.entries()) {
  const turn = i + seed;
  test(file + ' closes its lips and bites in fast speech on top of a laugh', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { age: 72, morphs: { face_narrow: .5 } });
    const teeth = named(human, 'LOD0_teeth');
    if (!teeth) return human.dispose();
    const plan = planSpeech(utter(sentences.en, { tempo: 3, next: random(9) }), { effort: 'loud' }), mood = planFacialExpression('belly_laugh', 2);
    const mixer = createChannelMixer({ layers: { speech: { undertone: .6 } } }), { frame } = claimSpeech(mixer, plan, { at: 1 });
    const { uv1 } = body(human).geometry.attributes, near = v => Math.hypot(4 * uv1.getX(v) - 2, 2 - 4 * uv1.getY(v)) < 1.2;
    const chosen = plan.sounds.filter(({ symbol }) => contactOf(symbol)).filter((_, k) => (k + turn) % 6 < 1);
    for (const { symbol, start, end } of chosen) {
      const name = contactOf(symbol), poses = [];
      for (let k = Math.ceil((start - .05) * 25); k / 25 < end + .05; k++) poses.push(mixer.mix(1 + k / 25, { morphs: sampleFacialExpression(mood, 1 + k / 25).expressions }, { speech: frame }));
      human.setPose(poses.reduce((a, b) => b.morphs[name] > a.morphs[name] ? b : a));
      if (name === 'expr_lip_seal') assert.deepEqual([seen(human, 0), seen(human, 1)], [['skin'], ['skin']], symbol + ' at ' + start);
      else {
        const row = surface(teeth), skin = surface(body(human), near), front = p => Math.abs(p.x) < .009;
        const gap = Math.min(...band(human, -14, 12, true).filter(front).map(p => distance(p, row)), ...row.points.filter(front).map(p => distance(p, skin)));
        assert.ok(gap < .5, symbol + ' at ' + start + ' stays ' + gap + ' mm away');
      }
    }
    human.dispose();
  });

  test(file + ' parts its lips within a frame of the burst', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    if (!named(human, 'LOD0_teeth')) return human.dispose();
    for (const text of ['juː ʃʊd tʃˈuːz ðə blˈuː bˈuːts ɒn ðə tˈɒp ʃˈɛlf', 'stˈɒp ɪt ðɛm əbˈaʊt mˈʌni fɔː mˈiː']) for (const tempo of [1, 1.6]) for (const effort of ['normal', 'clear']) {
      const segments = utter(text, { tempo }).map(s => /[pbm]/.test(s.phoneme) ? { ...s, burst: s.start + .6 * (s.end - s.start) } : s), plan = planSpeech(segments, { effort });
      const open = t => {
        human.setPose(sampleViseme(plan, t));
        return human.mouth.opening;
      };
      for (const { phoneme, burst } of segments) if (burst) assert.ok(open(burst - 1 / 50) < .5 && open(burst + 1 / 30) > .25, [text, tempo, effort, phoneme, burst, open(burst - 1 / 50), open(burst + 1 / 30)].join(' '));
    }
    human.dispose();
  });

  test(file + ' opens its lips in a short vowel before p, b or m', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    const widest = (segments, effort, k) => {
      const plan = planSpeech(segments, { effort }), { start, end } = segments[k];
      return Math.max(...Array.from({ length: 13 }, (_, i) => {
        human.setPose(sampleViseme(plan, start + (end - start) * i / 12));
        return human.mouth?.opening ?? 1;
      }));
    };
    for (const [text, symbol, least] of [['ə dʒˈɒb ɪz', 'ɒ', .42], ['ə tˈɛmpəl', 'ɛ', .68], ['tə ɹɪmˈɛmbɚ ðə', 'ɪ', .6], ['ðə əmˈaʊnt', 'ə', .6]]) {
      for (const [effort, tempo] of [['normal', 1], ['normal', 1.5], ['clear', 1]]) {
        const segments = utter(text, { tempo }), k = segments.findLastIndex(({ phoneme }, i) => phoneme === symbol && /[pbm]/.test(segments[i + 1]?.phoneme));
        // Next to the same vowel before sounds that leave the lips alone.
        const free = segments.map((s, i) => i > k && /[pbm]/.test(s.phoneme) ? { ...s, phoneme: 'd' } : s);
        const share = widest(segments, effort, k) / widest(free, effort, k);
        assert.ok(share > (tempo > 1 ? least : Math.max(.75, least)), [text, symbol, effort, tempo, share].join(' '));
      }
    }
    // Between two closures it turns back on the way, or the mouth would snap open and shut.
    const between = utter('ɹɪmˈɛmbɐ maɪ');
    for (const [symbol, least, most] of [['ɛ', .3, .9], ['ɐ', .05, .6]]) {
      const k = between.findIndex(({ phoneme }) => phoneme.endsWith(symbol)), free = between.map((s, i) => /[pbm]/.test(s.phoneme) ? { ...s, phoneme: 'd' } : s);
      const share = widest(between, 'normal', k) / widest(free, 'normal', k);
      assert.ok(share > least && share < most, ['remember my', symbol, share].join(' '));
    }
    human.dispose();
  });

  test(file + ' rounds its lips to a small opening in the middle', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    if (!named(human, 'LOD0_teeth')) return human.dispose();
    const { uv1 } = body(human).geometry.attributes, columns = 24, edges = { up: [], low: [] }, p = new Vector3();
    // The rims of both lips, from corner to corner.
    for (let i = 0; i < uv1.count; i++) {
      const u = 4 * uv1.getX(i) - 2, v = 2 - 4 * uv1.getY(i), r = Math.hypot(u, v), d = 60 * (r - 1);
      if (Math.abs(d) < 5) (edges[v > 0 ? 'up' : 'low'][Math.round((u / r + 1) * columns / 2)] ??= []).push(i);
    }
    const height = i => 1000 * body(human).getVertexPosition(i, p).applyMatrix4(body(human).matrixWorld).y;
    const mean = list => list.reduce((sum, x) => sum + x, 0) / list.length;
    const measure = pose => {
      human.setPose(pose);
      const tops = edges.up.map(list => Math.min(...list.map(height))), open = tops.map((y, j) => edges.low[j] ? y - Math.max(...edges.low[j].map(height)) : 0);
      return { share: open.filter(x => x > .6).length / open.length, middle: open[columns / 2], lip: mean(tops.slice(columns / 4, 3 * columns / 4 + 1)), arch: tops[columns / 2] - (tops[columns / 4] + tops[3 * columns / 4]) / 2 };
    };
    const rest = measure({}), a = measure(poseSound('a'));
    for (const [symbol, most] of [['u', .7], ['w', .7], ['ʃ', .75], ['ɔ', .85]]) {
      const m = measure(poseSound(symbol));
      assert.ok(m.middle > 1 && m.share < most * a.share, [symbol, 'opens', m.middle, 'mm over', m.share, 'of the lips, a over', a.share].join(' '));
      if (symbol !== 'ʃ') assert.ok(m.lip < rest.lip, symbol + ' leaves the upper lip up');
      if (/[uw]/.test(symbol)) assert.ok(m.arch > .5, [symbol, 'leaves a slot under a straight upper lip', m.arch].join(' '));
    }
    human.dispose();
  });

  // Lips once went from the hole of w to the slit of ee in a frame, and shut for one after a z.
  test(file + ' moves lips and corners no faster than people do', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    if (!named(human, 'LOD0_teeth')) return human.dispose();
    const read = rims(human);
    for (const ipa of ['mˈuv ðə bˈɪɡ wˈʊdən bˈɒks ˈəʊvə ðˈɛː, plˈiːz. ðˈɛn wiːl bˈəʊθ hˈæv tˈaɪm fɔː lˈʌntʃ, ɪf juː lˈaɪk.', 'wiː tˈuː swˈiːt twˈɪnz sˈɪt sˈəʊ hˈuːd sˈuː ʌs tˈuː.']) {
      const plan = planSpeech(utter(ipa)), opened = [], said = t => plan.sounds.find(({ start, end }) => t >= start && t < end)?.symbol ?? 'a pause';
      let last;
      for (let n = -12; n / 60 < plan.end + .3; n++) {
        human.setPose(sampleViseme(plan, n / 60));
        const now = read();
        opened.push([n / 60, Math.max(...now.open.map(({ gap }) => gap))]);
        if (last) now.points.forEach((p, i) => {
          const speed = 60 * p.distanceTo(last.points[i]), corner = now.column[i] % 24 === 0;
          assert.ok(speed < (corner || now.upper[i] ? LIP : LIP_AND_JAW), [corner ? 'a corner' : now.upper[i] ? 'the upper lip' : 'the lower lip', 'moves at', Math.round(speed), 'mm/s in', said(n / 60), 'at', (n / 60).toFixed(2)].join(' '));
        });
        last = now;
      }
      for (let i = 2; i < opened.length - 2; i++) {
        const [t, gap] = opened[i];
        assert.ok(gap > .3 || opened[i - 2][1] < .5 || opened[i + 2][1] < .5, 'the lips shut for a moment in ' + said(t) + ' at ' + t.toFixed(2));
      }
    }
    human.dispose();
  });

  // From the front f and v once looked like p, and ee as wide open as e.
  test(file + ' shows its upper teeth in f and v, and opens little for ee', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    if (!named(human, 'LOD0_teeth')) return human.dispose();
    const teeth = pose => (human.setPose(pose), shown(human).LOD0_teeth ?? 0), plan = planSpeech(utter('mˈuv ðə pˈaɪ fɔː vˈiː'));
    for (const { symbol, start, end } of plan.sounds.filter(({ symbol }) => /[fvp]/.test(symbol))) {
      const most = Math.max(...[.3, .5, .7].map(x => teeth(sampleViseme(plan, start + x * (end - start)))));
      assert.ok(symbol === 'p' || most > 20, symbol + ' at ' + start + ' shows ' + most + ' mm² of the teeth');
    }
    assert.equal(teeth(poseSound('p')), 0);
    const [i, small, e] = ['i', 'ɪ', 'e'].map(symbol => (human.setPose(poseSound(symbol)), human.mouth.opening));
    assert.ok(i > 4.5 && i < small && small < e && i < .72 * e, ['ee, i and e open', i, small, e, 'mm'].join(' '));
    human.dispose();
  });

  test(file + ' lets its lips travel as fast as people do', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    if (!named(human, 'LOD0_teeth')) return human.dispose();
    const { uv1 } = body(human).geometry.attributes, middle = [-1, 1].map(side => {
      // The skin in the middle of each lip, where it meets the other.
      const off = i => Math.hypot(4 * uv1.getX(i) - 2, 2 - 4 * uv1.getY(i) - side);
      return Array.from({ length: uv1.count }, (_, i) => i).reduce((a, b) => off(b) < off(a) ? b : a);
    });
    const p = new Vector3(), height = i => body(human).getVertexPosition(i, p).applyMatrix4(body(human).matrixWorld).y;
    const plan = planSpeech([...'ababavava'].map((phoneme, i) => ({ phoneme, start: .12 * i, end: .12 * i + .12 })));
    const open = Array.from({ length: 110 }, (_, k) => {
      human.setPose(sampleViseme(plan, k / 100));
      return height(middle[1]) - height(middle[0]);
    });
    const travel = Math.max(...open) - Math.min(...open), step = Math.max(...open.slice(1).map((x, k) => Math.abs(x - open[k])));
    assert.ok(100 * step < 30 * travel, [step * 100, travel].join(' '));
    human.dispose();
  });

  test(file + ' makes the sounds of the charts without clipping', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file))), teeth = named(human, 'LOD0_teeth');
    if (!teeth) return human.dispose();
    const poses = new Map([...vowels, ...consonants, ...clicks].map(symbol => [JSON.stringify(poseSound(symbol)), symbol]));
    for (const [key, symbol] of [...poses].filter((_, k) => (k + turn) % 2)) {
      const pose = JSON.parse(key);
      human.setPose(pose);
      const row = surface(teeth), tongue = surface(named(human, 'LOD0_tongue'));
      assert.ok(depth(tongue.points, row) < .5 && depth(row.points, tongue) < .5, symbol + ' puts the tongue through the teeth');
      assert.ok(depth(band(human, -20, 12), row) < .5, symbol + ' puts the lips through the teeth');
    }
    human.dispose();
  });
}
