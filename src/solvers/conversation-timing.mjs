// Inputs are seconds relative to the turn's placement on the scene timeline.
const PAUSE = .18;

export function conversationEase(u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return u * u * u * (10 + u * (6 * u - 15));
}

export function finiteTime(value) {
  if (!Number.isFinite(value)) throw new TypeError('Expected finite conversation time');
  return value;
}

export function unit(value, name) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(name + ' must be in [0, 1]');
  return value;
}

function spans(values) {
  let last = -Infinity;
  return values.map(value => {
    const { start, end } = value;
    if (finiteTime(start) < last || finiteTime(end) <= start) throw new RangeError('Expected ordered, non-overlapping timing spans');
    last = end;
    return { ...value };
  });
}

// Binary search for the last event to have started.
export function lastAt(events, time, key = 'from') {
  let lo = 0, hi = events.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (events[mid][key] <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function wordsToTiming(values, pauses) {
  const phrases = [], accents = [];
  let open = [], previous;
  function finish() {
    if (!open.length) return;
    const phrase = phrases.length, start = open[0].start, end = open.at(-1).end;
    const stresses = open.filter(word => word.stress > 0 || word.accent !== undefined && word.stress !== 0);
    // Without stress markup, prefer the final substantial word to short
    // function words. This also works for text without spaces inside words.
    const unmarked = open.filter(word => word.stress === undefined && word.accent === undefined);
    const fallback = unmarked.findLast(word => Array.from(word.word.replace(/[^\p{L}\p{N}]/gu, '')).length >= 4)
      ?? unmarked.at(-1);
    const chosen = stresses.length ? stresses : fallback ? [fallback] : [];
    chosen.forEach((word, i) => {
      const t = finiteTime(word.accent ?? word.start + (word.end - word.start) * .44);
      if (t < word.start || t > word.end) throw new RangeError('Accent falls outside the word');
      accents.push({ t, strength: word.stress ?? 1, word: word.word, phrase, nuclear: i === chosen.length - 1 });
    });
    phrases.push({ start, end });
    open = [];
  }
  for (const word of spans(values)) {
    if (typeof word.word !== 'string') throw new TypeError('Expected word text');
    if (word.stress !== undefined) unit(word.stress, 'Stress');
    const before = lastAt(pauses, word.start, 'end');
    if (previous && (word.start - previous.end >= PAUSE || pauses[before]?.start >= previous.end)) finish();
    open.push(word);
    if (word.phraseEnd || /[,.!?:;…]['"”’)]*$/u.test(word.word)) finish();
    previous = word;
  }
  finish();
  return { phrases, accents };
}

// Audio-only timing. Loudness must be normalised on a linear 0–1 scale.
// Pitch is in Hz, or null during unvoiced frames. Local contrast keeps the
// result insensitive to speaker register.
function prosodyToTiming(values) {
  const frames = values.map(({ t, loudness, pitch = null }, i) => {
    if (i && t <= values[i - 1].t) throw new RangeError('Expected increasing prosody times');
    if (pitch !== null && (!Number.isFinite(pitch) || pitch <= 0)) throw new RangeError('Expected positive pitch in Hz');
    return { t: finiteTime(t), loudness: unit(loudness, 'Loudness'), pitch: pitch === null ? null : 12 * Math.log2(pitch) };
  });
  const phrases = [], accents = [];
  let from = -1, to = -1;
  function finish() {
    if (to < 0) return;
    const phrase = phrases.length;
    const step = frames[to + 1]?.t - frames[to].t || frames[to].t - (frames[to - 1]?.t ?? frames[to].t - .02);
    phrases.push({ start: frames[from].t, end: frames[to].t + Math.min(.035, step) });
    let best, first = accents.length, windowStart = -Infinity;
    const scores = [];
    for (let i = from; i <= to; i++) {
      const f = frames[i], past = Math.max(from, lastAt(frames, f.t - .18, 't'));
      const before = frames[past];
      const lift = f.pitch === null || before.pitch === null ? 0 : Math.min(.32, Math.max(0, f.pitch - before.pitch) * .076);
      const strength = Math.min(1, .77 * f.loudness + lift);
      scores.push({ t: f.t, strength, phrase });
    }
    for (let i = 0; i < scores.length; i++) {
      const accent = scores[i], { t, strength } = accent;
      if (frames[from + i].loudness < .08) continue;
      if (!best || strength >= best.strength) best = accent;
      const previous = scores[i - 1]?.strength ?? strength, next = scores[i + 1]?.strength ?? strength;
      if (strength < .26 || strength < previous || strength <= next) continue;
      if (t - windowStart >= .21) {
        accents.push(accent);
        windowStart = t;
      } else if (strength > accents.at(-1).strength) accents[accents.length - 1] = accent;
    }
    if (accents.length === first) accents.push(best);
    // A phrase ending creates a listener opportunity even if its loudest
    // syllable was earlier in the phrase.
    accents.at(-1).nuclear = frames[to].t - accents.at(-1).t < .25;
  }
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].loudness < .08) continue;
    if (to < 0 || frames[i].t - frames[to].t >= PAUSE) {
      finish();
      from = i;
    }
    to = i;
  }
  finish();
  return { phrases, accents };
}

export function turnTiming({ at = 0, speech, words, prosody, pauses = [] }) {
  finiteTime(at);
  if ([speech, words, prosody].filter(value => value !== undefined).length !== 1) {
    throw new TypeError('Each turn needs one of speech, words or prosody');
  }
  const rest = spans(pauses);
  let timing;
  if (speech) {
    const phrases = spans(speech.phrases);
    const accents = speech.beats.map(({ t, strength, word, phrase }, i) => {
      if (!phrases[phrase]) throw new RangeError('Speech beat refers to an unknown phrase');
      if (i && t < speech.beats[i - 1].t) throw new RangeError('Expected ordered speech beats');
      if (finiteTime(t) < phrases[phrase].start || t > phrases[phrase].end) throw new RangeError('Speech beat falls outside its phrase');
      return { t, strength: unit(strength, 'Strength'), word, phrase, nuclear: speech.beats[i + 1]?.phrase !== phrase };
    });
    timing = { phrases, accents };
  } else {
    timing = words ? wordsToTiming(words, rest) : prosodyToTiming(prosody);
  }
  if (!timing.phrases.length) throw new RangeError('Expected a turn containing speech');
  return {
    accents: timing.accents.map(accent => ({ ...accent, t: accent.t + at })),
    phrases: timing.phrases.map(({ start, end, final }) => ({ from: start + at, to: end + at, final: !!final })),
  };
}

// Numbers from 0 to 1 that only the keys decide.
export function randomOf(...keys) {
  let state = 2166136261;
  for (const char of JSON.stringify(keys)) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ state >>> 15, 1 | state);
    n ^= n + Math.imul(n ^ n >>> 7, 61 | n);
    return ((n ^ n >>> 14) >>> 0) / 4294967296;
  };
}
