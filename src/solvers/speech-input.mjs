// Timed sounds from what speech engines, aligners and lip-sync tools write.
// Every reader returns segments for planSpeech: { phoneme, start, end, word }
// in the International Phonetic Alphabet and seconds.
import { parseIpa, toIpa } from './phonemes.mjs';
import { readSpeaking } from '../shared/speaking.mjs';
import { spell } from './spelling.mjs';

const { max } = Math;
const azure = [',', 'ə', 'ɑ', 'ɔ', 'ɛ', 'ɝ', 'i', 'u', 'o', 'aʊ', 'ɔɪ', 'aɪ', 'h', 'ɹ', 'l', 's', 'ʃ', 'ð', 'f', 't', 'k', 'p'];
const polly = { sil: ',', p: 'p', t: 't', S: 'ʃ', T: 'θ', f: 'f', k: 'k', r: 'ɹ', s: 's', i: 'i', u: 'u', '@': 'ə', a: 'a', e: 'e', E: 'ɛ', o: 'o', O: 'ɔ' };
const drawn = { A: 'm', B: 'e', C: 'ɛ', D: 'a', E: 'ɔ', F: 'u', G: 'f', H: 'l', X: ',' };
const oculus = ['sil', 'PP', 'FF', 'TH', 'DD', 'kk', 'CH', 'SS', 'nn', 'RR', 'aa', 'E', 'I', 'O', 'U'];
// espeak-ng and the voices trained on it write the rounded Hungarian a as ɑ.
const habits = { hu: { ɑ: 'ɒ' } };

const json = source => typeof source === 'string' ? JSON.parse(source) : source;
// Tools that give only a start let a sound last until the next one.
function runOn(marks, end) {
  return marks.map((mark, i) => ({ ...mark, end: marks[i + 1]?.start ?? max(mark.start, end ?? mark.start + .15) }));
}

// Marks that a tool times as sounds of their own go to the sound they belong
// to: stress to the next one, length and spaces to the one before.
function joinMarks(list) {
  const out = [];
  let ahead = null, word = 0;
  for (const { phoneme, start, end, ...rest } of list) {
    const last = out.at(-1);
    if (/^[ˈˌ]$/.test(phoneme)) ahead = { phoneme, start };
    else if (/^\s+$/.test(phoneme)) {
      word++;
      if (last) last.end = end;
    } else if (last && /^[\p{M}\p{Lm}˞]+$/u.test(phoneme)) {
      last.phoneme += phoneme;
      last.end = end;
    } else {
      const silent = !phoneme || /^[\p{P}\p{S}]+$|^(?:sil|sp|spn|pau)$/iu.test(phoneme);
      out.push({ word, ...rest, phoneme: silent ? /[.!?]/.test(phoneme) ? '.' : ',' : (ahead?.phoneme ?? '') + phoneme, start: ahead?.start ?? start, end });
      ahead = null;
    }
  }
  return out;
}

// Praat TextGrid in its long or short form, as written by the Montreal Forced Aligner.
function textGrid(source, { tier = /phone/i, words = /word/i }) {
  const tokens = [...source.matchAll(/"((?:[^"]|"")*)"|(?<![\w[])-?\d+(?:\.\d+)?(?![\w\]])/g)].map(([all, text]) => text === undefined ? +all : text.replaceAll('""', '"'));
  const tiers = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'IntervalTier') continue;
    const [name, , , count] = tokens.slice(i + 1, i + 5), entries = [];
    for (let k = 0; k < count; k++) {
      const [start, end, label] = tokens.slice(i + 5 + 3 * k, i + 8 + 3 * k);
      entries.push({ start, end, label });
    }
    tiers.push({ name, entries });
    i += 4 + 3 * count;
  }
  const find = want => tiers.find(({ name }) => typeof want === 'string' ? name === want : want.test(name))?.entries;
  const phones = find(tier) ?? (tiers.length === 1 ? tiers[0].entries : null);
  if (!phones) throw new RangeError('The TextGrid has no phone tier');
  const text = find(words)?.filter(({ label }) => label) ?? [];
  const arpabet = phones.some(({ label }) => /^[A-Z]{2}[012]$/.test(label));
  let w = 0;
  return phones.map(({ label, start, end }) => {
    while (w < text.length - 1 && text[w].end <= start + 1e-6) w++;
    return { phoneme: !label || !arpabet ? label : toIpa(label, 'arpabet'), start, end, word: text[w]?.label };
  });
}

// The strongest of 15 viseme weights in each frame.
function visemeFrames(frames) {
  const out = [];
  for (const { t, weights } of frames) {
    const own = Array.isArray(weights) ? Object.fromEntries(oculus.map((name, i) => [name, weights[i] ?? 0])) : weights;
    // Closed lips and a bite show as short, weak peaks in smoothed tracks.
    const force = name => (own[name] ?? 0) * (name === 'PP' || name === 'FF' ? 1.6 : 1) + (out.at(-1)?.viseme === name ? .06 : 0);
    const viseme = oculus.reduce((best, name) => force(name) > force(best) ? name : best);
    if (out.at(-1)?.viseme !== viseme) out.push({ viseme, start: t });
  }
  return runOn(out, frames.at(-1)?.t);
}

// How long sounds last beside each other. Open and stressed vowels take
// longer, and so does the last syllable before a pause.
function weigh(sounds) {
  return sounds.map((sound, i) => {
    if (sound.pause) return i === sounds.length - 1 ? .5 : sound.final ? 4 : 2.4;
    const { vowel, glide, long = 0, stress = 0, symbol, tongue, teeth } = sound;
    let last = i + 1;
    while (last < sounds.length && !sounds[last].pause && (!sounds[last].vowel || sounds[last].glide)) last++;
    const closing = last === sounds.length || sounds[last].pause ? 1.35 : 1;
    const own = glide ? .7 : vowel ? (symbol === 'ə' ? .6 : .95 + .35 * vowel[0]) * (stress === 2 ? 1.25 : 1) : teeth ? 1.05 : tongue === 'alveolar' ? .7 : .85;
    return own * (1 + .7 * long) * closing;
  });
}
function spread(sounds, start, end) {
  const share = weigh(sounds), total = share.reduce((sum, x) => sum + x, 0);
  let t = start;
  return sounds.map((sound, i) => {
    const from = t;
    t += (end - start) * share[i] / total;
    return { phoneme: sound.pause ? sound.final ? '.' : ',' : sound.text, word: sound.word, stress: sound.stress, start: from, end: t };
  });
}
const pace = sounds => weigh(sounds).reduce((sum, x) => sum + x, 0) * .078;

// Words with times, as from a recogniser, with their IPA or their spelling. One
// that cannot be read, such as a number, gets plain syllables for its time.
function timedWords(words, language) {
  const out = [];
  let failed, read = 0;
  const sounds = words.map(({ word, text = word, ipa, start, end }) => {
    try {
      const own = parseIpa(ipa ?? spell(text, language));
      read++;
      return own.filter(sound => !sound.pause);
    } catch (error) {
      if (ipa !== undefined || !(error instanceof RangeError)) throw error;
      failed ??= error;
      return parseIpa('də'.repeat(max(1, Math.round((end - start) / .2))));
    }
  });
  if (failed && !read) throw failed;
  for (const [i, { word, text = word, start, end }] of words.entries()) {
    if (sounds[i].length) out.push(...spread(sounds[i], start, end).map(segment => ({ ...segment, word: text ?? i })));
    if (/[.!?…]["”»)]?$/.test(text ?? '')) out.push({ phoneme: '.', start: end, end });
  }
  return out;
}
// ElevenLabs names its times differently in its web API, its JavaScript library
// and its live stream.
function characters(source) {
  const { characters: list = source.chars, character_start_times_seconds: from = source.characterStartTimesSeconds ?? source.charStartTimesMs?.map(t => t / 1000),
    character_end_times_seconds: to = source.characterEndTimesSeconds ?? source.charDurationsMs?.map((t, i) => from[i] + t / 1000) } = source;
  if (!list || !from || !to) throw new TypeError('Expected the alignment of ElevenLabs, with characters and their times');
  const words = [];
  let open = null;
  list.forEach((sign, i) => {
    if (/\s/.test(sign)) return open = null;
    if (!open) words.push(open = { word: '', start: from[i], end: to[i] });
    open.word += sign;
    // A full stop or comma lasts as long as the pause after it.
    if (/[\p{L}\p{N}]/u.test(sign)) open.end = to[i];
  });
  return words;
}

const readers = {
  phonemes: source => joinMarks(json(source).map(entry => Array.isArray(entry) ? { phoneme: entry[0], start: entry[1], end: entry[2] }
    : { ...entry, phoneme: entry.phoneme ?? entry.phone ?? entry.label ?? '' })),
  textgrid: (source, options) => joinMarks(textGrid(source, options)),
  // Sample counts for each phoneme, as Piper writes them.
  piper(source, { sampleRate }) {
    if (!(sampleRate > 0)) throw new RangeError('Expected the sampleRate of the voice');
    let t = 0;
    return joinMarks(json(source).map(({ phoneme, num_samples: samples = 0 }) => ({ phoneme, start: t / sampleRate, end: (t += samples) / sampleRate })));
  },
  azure: source => runOn(json(source).map(({ audioOffset, visemeId }) => ({ phoneme: azure[visemeId], start: audioOffset / 1e7 }))),
  polly(source) {
    const marks = typeof source === 'string' ? source.trim().split('\n').map(line => JSON.parse(line)) : source;
    return runOn(marks.filter(({ type }) => type === 'viseme').map(({ time, value }) => ({ phoneme: polly[value], start: time / 1000 })));
  },
  rhubarb: source => json(source).mouthCues.map(({ start, end, value }) => ({ phoneme: drawn[value], start, end })),
  oculus: source => visemeFrames(json(source)),
  words: (source, { language }) => timedWords(json(source), language),
  elevenlabs: (source, { language }) => timedWords(characters(json(source)), language),
  ipa(source, { duration, notation, speaking }) {
    const sounds = parseIpa(toIpa(source, notation));
    return spread(sounds, 0, duration ?? pace(sounds) / readSpeaking(speaking).tempo);
  },
  text: (source, options) => readers.ipa(spell(source, options.language), { duration: options.duration, speaking: options.speaking }),
};

export const SPEECH_FORMATS = Object.freeze(Object.keys(readers));

// `start` shifts the result in time. `speaking` is the manner of one person, whose
// tempo sets the pace of text without a duration. `language` is a code such as 'hu'.
export function readSpeech(source, { format, start = 0, ...options } = {}) {
  if (!Object.hasOwn(readers, format)) throw new RangeError('Unknown format. Use ' + SPEECH_FORMATS.join(', '));
  const swaps = format === 'text' || format === 'ipa' ? {} : habits[options.language?.slice(0, 2).toLowerCase()] ?? {};
  return readers[format](source, options).map(segment => {
    if (segment.phoneme === undefined && !segment.viseme) throw new RangeError('Unknown sound in ' + format + ' at ' + segment.start + ' s');
    const own = segment.viseme ? {} : { phoneme: segment.phoneme.replace(/./gu, sign => swaps[sign] ?? sign) };
    return { ...segment, ...own, start: segment.start + start, end: segment.end + start };
  });
}
