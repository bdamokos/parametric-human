// Speech from plain audio, without a recogniser. With the words at hand, their
// sounds are fitted to the recording. Without them, loudness and colour of the
// sound give an approximate mouth.
import { parseIpa } from './phonemes.mjs';

const { log10, max, min, PI } = Math;
const STEP = .01, SIZE = 512, RATE = 16000;
const LONGEST = 90; // Seconds to fit with a text: time and memory grow with the square.
const FULL = 47; // Decibels that `spectrum` gives for a sound at full scale.

function resample(samples, rate) {
  const ratio = rate / RATE, out = new Float32Array(Math.floor(samples.length / ratio));
  // The mean over each step keeps higher sounds from folding down.
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * ratio), to = max(from + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let k = from; k < to; k++) sum += samples[min(k, samples.length - 1)];
    out[i] = sum / (to - from);
  }
  return out;
}

const cosine = Float64Array.from({ length: SIZE }, (_, i) => Math.cos(2 * PI * i / SIZE));
const sine = Float64Array.from({ length: SIZE }, (_, i) => Math.sin(2 * PI * i / SIZE));
function spectrum(samples, from) {
  const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
  for (let i = 0, j = 0; i < SIZE; i++) {
    const at = from + i;
    re[j] = (samples[at] ?? 0) * (.5 - .5 * cosine[i]);
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
  }
  for (let size = 2; size <= SIZE; size *= 2) for (let i = 0; i < SIZE; i += size) for (let k = 0; k < size / 2; k++) {
    const a = i + k, b = a + size / 2, w = k * SIZE / size;
    const x = re[b] * cosine[w] + im[b] * sine[w], y = im[b] * cosine[w] - re[b] * sine[w];
    re[b] = re[a] - x;
    im[b] = im[a] - y;
    re[a] += x;
    im[a] += y;
  }
  return re.slice(0, SIZE / 2).map((x, k) => x * x + im[k] * im[k]);
}

// The hum of the room and the loudest vowels, in decibels below full scale.
// Speech may fill all of a recording or a hundredth of it, so vowels are
// sought only among frames that stand out of the room. Nobody speaks in a
// recording that is nearly silent, or quiet and steady.
function levels(loud) {
  const sorted = loud.filter(x => x > -120).sort((a, b) => a - b), at = (list, share) => list[Math.floor(share * (list.length - 1))] ?? -120;
  const room = at(sorted, .05), peak = sorted[max(0, sorted.length - 10)] ?? -120;
  const top = at(sorted.filter(x => x >= max(peak - 30, room + min(10, (peak - room) / 2))), .95);
  return { room, top, spoken: peak > -55 && (peak > room + 12 || peak > -35) };
}

// Every 10 ms: loudness in decibels below the loudest vowels, and how much of
// it is hiss, hum and front vowel colour.
function listen(samples, rate) {
  const sound = resample(samples, rate), frames = [], bin = RATE / SIZE;
  const band = (power, low, high) => {
    let sum = 1e-9;
    for (let k = Math.round(low / bin); k < high / bin; k++) sum += power[k];
    return 10 * log10(sum);
  };
  for (let from = -SIZE / 2; from < sound.length - SIZE / 2; from += STEP * RATE) {
    const power = spectrum(sound, from), all = band(power, 60, 7900);
    frames.push({ loud: all - FULL, hiss: band(power, 3500, 7900) - all, hum: band(power, 60, 450) - all,
      open: band(power, 550, 1200) - band(power, 200, 450), front: band(power, 1700, 3000) - band(power, 500, 1200) });
  }
  const { room, top, spoken } = levels(frames.map(frame => frame.loud));
  for (const frame of frames) frame.loud = max(-60, frame.loud - top);
  return { frames, room: max(-60, room - top), spoken };
}

// Typical [mean, spread] of each measure in a kind of sound.
const kinds = {
  vowel: { loud: [-5, 6], hiss: [-24, 8], hum: [-5, 4] },
  liquid: { loud: [-9, 6], hiss: [-26, 8], hum: [-3, 3] },
  nasal: { loud: [-12, 6], hiss: [-30, 8], hum: [-1, 2] },
  hiss: { loud: [-17, 8], hiss: [-3, 4], hum: [-20, 9] },
  breath: { loud: [-24, 8], hiss: [-9, 7], hum: [-12, 8] },
  stop: { loud: [-30, 10], hiss: [-14, 10], hum: [-6, 7] },
  pause: { loud: [-50, 9], hiss: [-12, 10], hum: [-8, 8] },
};
function kindOf({ pause, vowel, glide, teeth, lips, tongue, symbol, continuant }) {
  if (pause) return 'pause';
  if (vowel) return glide ? 'liquid' : 'vowel';
  if (/^[mnɲŋɳɴɱ]/.test(symbol)) return 'nasal';
  if (teeth) return 'hiss';
  if (/^[lrɹɻɾɭʎɫʋvʁ]/.test(symbol)) return 'liquid';
  return continuant || !lips && !tongue ? 'breath' : 'stop';
}
const usual = { vowel: .085, liquid: .055, nasal: .065, hiss: .095, breath: .075, stop: .07, pause: .12 };

// What to expect of one sound: its kind, and for a vowel also the colour that
// its place gives. An open jaw lifts the first formant, a tongue drawn back
// lowers the second.
function shapeOf({ vowel }, kind) {
  if (!vowel) return kinds[kind];
  const [open, back] = vowel;
  return { ...kinds[kind], open: [-20 + 35 * open - 12 * open * open, 8], front: [-2 - 12 * open - 20 * back * (1 - .5 * open), 8] };
}

// Where each sound of a known sentence lies in the recording: the split with
// the least total cost, in three rounds that adapt to the voice.
function align(sounds, frames, room) {
  const count = frames.length, longest = 60, talk = sounds.map(kindOf);
  const expected = talk.map((kind, n) => usual[kind] * (1 + .6 * (sounds[n].long ?? 0)) * (sounds[n].stress === 2 ? 1.2 : 1) / STEP);
  // A room is never quite silent: its pauses are as loud as the quietest frames.
  const hush = { ...kinds.pause, loud: [max(kinds.pause.loud[0], room + 1), min(9, max(3, -20 - room))] };
  const shapes = sounds.map((sound, n) => sound.pause ? hush : shapeOf(sound, talk[n]));
  const same = sounds.map(({ symbol, vowel }, n) => vowel ? symbol : talk[n]);
  let voice = {}, cuts;
  for (let round = 0; round < 3; round++) {
    const sums = {};
    sounds.forEach((_, n) => {
      if (sums[same[n]]) return;
      const sum = sums[same[n]] = new Float64Array(count + 1), measures = Object.entries(shapes[n]);
      frames.forEach((frame, t) => {
        // The colour of a vowel costs about 1 a measure even where it fits.
        let cost = 3 - measures.length;
        for (const [name, [mean, spread]] of measures) cost += min(9, ((frame[name] - mean - (voice[talk[n]]?.[name] ?? 0)) / spread) ** 2) + 2 * Math.log(spread / 8);
        sum[t + 1] = sum[t] + cost;
      });
    });
    let best = new Float64Array(count + 1).fill(Infinity);
    best[0] = 0;
    const back = [];
    sounds.forEach((sound, n) => {
      const next = new Float64Array(count + 1).fill(Infinity), from = new Int32Array(count + 1), sum = sums[same[n]];
      back.push(from);
      if (sound.pause) {
        // A pause may last any time, so it starts wherever that was cheapest so far.
        for (let t = 0, k = 0; t <= count; t++) {
          if (best[t] - sum[t] <= best[k] - sum[k]) k = t;
          next[t] = best[k] + sum[t] - sum[k];
          from[t] = k;
        }
        best = next;
        return;
      }
      // Without a firm price on odd lengths a sound that fits badly is skipped
      // in two frames, and all that follow slip.
      const length = Float64Array.from({ length: longest + 1 }, (_, d) => 11 * Math.log(d / expected[n]) ** 2);
      for (let t = 0; t <= count; t++) for (let d = 2; d <= min(longest, t); d++) {
        const cost = best[t - d] + sum[t] - sum[t - d] + length[d];
        if (cost < next[t]) {
          next[t] = cost;
          from[t] = t - d;
        }
      }
      best = next;
    });
    cuts = [count];
    for (let n = sounds.length - 1; n >= 0; n--) cuts.unshift(back[n][cuts[0]]);
    // How far this voice lies from the usual one, held back where little was heard.
    voice = {};
    sounds.forEach((_, n) => {
      const own = voice[talk[n]] ??= {};
      for (const [name, [mean]] of Object.entries(shapes[n])) {
        const [sum, size] = own[name] ?? [0, 20];
        own[name] = [frames.slice(cuts[n], cuts[n + 1]).reduce((total, frame) => total + frame[name] - mean, sum), size + cuts[n + 1] - cuts[n]];
      }
    });
    for (const own of Object.values(voice)) for (const name in own) own[name] = own[name][0] / own[name][1];
  }
  return sounds.map((sound, n) => ({ phoneme: sound.pause ? sound.final ? '.' : ',' : sound.text, word: sound.word, stress: sound.stress, start: cuts[n] * STEP, end: cuts[n + 1] * STEP }));
}

// Without words: silence, hiss and vowels between /i/, /a/ and /u/. It cannot
// know a closed lip from a tongue behind the teeth, so it claims neither.
function guess(frames, room) {
  const out = [], hush = max(-36, min(-12, room + 8));
  frames.forEach(({ loud, hiss, open, front }, i) => {
    const phoneme = loud < hush ? ',' : hiss > -7 ? 's' : loud < -17 ? 'n' : open > 3 ? front > -6 ? 'ɛ' : 'a' : front > -4 ? 'i' : front > -14 ? 'ə' : open > -4 ? 'o' : 'u';
    if (out.at(-1)?.phoneme === phoneme) out.at(-1).end = (i + 1) * STEP;
    else out.push({ phoneme, start: i * STEP, end: (i + 1) * STEP });
  });
  // Shorter than any sound: leave it to the one before.
  return out.filter((segment, i) => {
    if (segment.end - segment.start > .025 || !i) return true;
    out[i - 1].end = segment.end;
    return false;
  });
}

// Loudness every 2 ms of what lies above the hum of the voice, in decibels.
const BEAT = .002;
function brightness(samples, rate, from, to) {
  const lag = max(1, Math.round(rate / 8000)), half = Math.round(.005 * rate), at = i => samples[i] ?? 0;
  return Array.from({ length: max(0, Math.ceil((to - from) / BEAT)) }, (_, k) => {
    const middle = Math.round((from + k * BEAT) * rate);
    let sum = 0;
    for (let i = -half; i <= half; i++) sum += (at(middle + i) - 2 * at(middle + i - lag) + at(middle + i - 2 * lag)) ** 2 * (1 - Math.abs(i) / half);
    return 10 * log10(sum / half + 1e-9);
  });
}

// The moment the lips let go of p, b or m: sound that was shut in bursts out, and
// the hum of m turns bright. The times of engines and aligners are up to 60 ms late
// for it. Without a clear jump the sound keeps the times it has.
function burstOf(samples, rate, { start, end }, hum, next) {
  const from = hum ? start + .4 * (end - start) : start - .03, to = min(end + .03, next);
  const list = brightness(samples, rate, from - 3 * BEAT, to + 4 * BEAT), rise = list.map((_, k) => list[k + 3] - list[k - 3] || 0);
  const least = hum ? 5 : 8, stop = list.length - 4, top = k => rise.slice(k, stop).reduce((a, b) => max(a, b), 0);
  let k = 3;
  if (!hum) for (let i = 3; i < stop && from + (i - 3) * BEAT <= end; i++) if (list[i] < list[k]) k = i;
  const wanted = hum ? top(k) : max(least, .5 * top(k));
  if (wanted < least) return;
  while (k < stop && rise[k] < wanted) k++;
  while (k < stop - 1 && rise[k + 1] > rise[k]) k++;
  return k < stop ? from + (k - 3) * BEAT : undefined;
}

function withBursts(segments, samples, rate, shift) {
  return segments.map((segment, i) => {
    const text = segment.viseme === 'PP' ? 'p' : segment.phoneme ?? '', next = segments[i + 1];
    if (!/[pbm]/.test(text) || !next || !(next.viseme ?? next.phoneme) || /^[.,]$|^sil$/.test(next.viseme ?? next.phoneme)) return segment;
    const own = { start: segment.start - shift, end: segment.end - shift };
    const burst = burstOf(samples, rate, own, !/[pb]/.test(text), (next.start + next.end) / 2 - shift);
    return burst === undefined ? segment : { ...segment, burst: burst + shift };
  });
}

// `samples` are one channel from -1 to 1, as in AudioBuffer.getChannelData(0).
// `ipa` is what is said, or `segments` when its times are known. Returns segments
// for planSpeech.
export function hearSpeech(samples, { sampleRate, ipa, segments, start = 0 } = {}) {
  if (!(sampleRate >= 8000)) throw new RangeError('Expected a sampleRate of 8000 or more');
  if (!samples?.length) throw new TypeError('Expected audio samples');
  if (segments) return withBursts(segments, samples, sampleRate, start);
  if (ipa !== undefined && samples.length > LONGEST * sampleRate) throw new RangeError(`A text can be fitted to ${LONGEST} s of sound at most. Cut the recording in a pause, and pass each part with its own text and its \`start\``);
  const { frames, room, spoken } = listen(samples, sampleRate);
  if (ipa === undefined) return (spoken ? guess(frames, room) : [{ phoneme: ',', start: 0, end: frames.length * STEP }]).map(s => ({ ...s, start: s.start + start, end: s.end + start }));
  const said = parseIpa(ipa), sounds = said.flatMap((sound, i) => i && sound.word !== said[i - 1].word && !sound.pause && !said[i - 1].pause
    ? [{ symbol: 'sil', pause: true, word: sound.word }, sound] : [sound]);
  if (!sounds[0]?.pause) sounds.unshift({ symbol: 'sil', pause: true });
  if (!sounds.at(-1).pause) sounds.push({ symbol: 'sil', pause: true });
  // Every sound takes two frames or more.
  if (2 * sounds.filter(({ pause }) => !pause).length > frames.length) throw new RangeError('The recording is too short for its text');
  const timed = align(sounds, frames, room).map(s => ({ ...s, start: s.start + start, end: s.end + start })).filter(s => s.end > s.start || s.phoneme === '.');
  return withBursts(timed, samples, sampleRate, start);
}
