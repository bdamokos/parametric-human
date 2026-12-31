// Speech from timed sounds. Vowels and rounding are weighted averages that
// overlap, so they fall short of their shape when speech is fast. Closed lips,
// a lip on the teeth and a tongue against the palate are gestures of their own:
// they always arrive, and stay long enough for a film frame to show them.
import { parseIpa, toIpa, visemes } from './phonemes.mjs';
import { readSpeaking } from '../shared/speaking.mjs';
import { planFace, sampleFace } from './speech-face.mjs';

const { abs, max, min } = Math;
// Quintic, so speed and acceleration start and end at rest.
const ease = u => u <= 0 ? 0 : u >= 1 ? 1 : min(1, u * u * u * (10 + u * (6 * u - 15)));
// Slow at first and quick at the end: `start` is the slope at 0.
const even = (w, start) => start * w / (1 - w + start * w);

// As it is below 1, and rounded off into 1.
const full = x => {
  const soft = .12, u = max(0, min(1, (x - 1 + soft) / (2 * soft)));
  return min(1, x - soft * u * u * u * (2 - u));
};

const HOLD = .045;      // Longer than one frame at 24 fps.
const MEET = .69;       // Lips meet and part at speed, after this share of the way in and
const OVER = 1 / (1 - ease(1 - MEET)); // before it on the way out. The rest presses them together.
const SHUT = .065;      // They stay together this long, or HOLD where sounds crowd
const BRIEF = .1;       // and after a vowel up to this long, which would go under.
const STRESSED = .7;    // Closing may take this share of a stressed vowel, and all of another.
const SHARED = .035;    // Seconds that lips closing beside a vowel take from its time to open.
const LOOKAHEAD = .3;   // Rounding starts this early, if nothing stands in its way.
const MERGE = .1;       // Lips that close twice within this time stay closed.
// Lips reach their peak speed at 17 times their travel per second on the way in and
// at 13 on the way out (lower lip, Huber and Chandrasekaran 2006, PMC3454449).
// The seconds in which that shows between them, with a fifth more as the jaw moves along.
const CLOSE = .11, OPEN = .12;
const TURN = .8;        // In a short vowel each way takes this share, so the lips turn back before they are open.
const LIFT = [.1, .27]; // How far the upper lip rises in consonants and in vowels, in people who show their teeth twice as much as others.
const ALIKE = .3;       // In their widest openings people differ less than in the others (30 speakers of BEAT).
const LEAN = 5;        // The lower lip opens further on one side with the jaw: by a quarter of the opening in people at the end of the range.
const QUICK = .095;     // The least time lips take next to a vowel.
const SHUTS = .8;       // The jaw may take this share of a vowel to shut the teeth for an s or sh, or it would snap.
const BESIDE = .065, ALONG = .8; // They come together or part along another consonant, over this share of it and at least this long.
const GAP = .1;         // Shorter gaps between sounds belong to them.
const REOPEN = .05, CROSS = .025; // Least time between two contacts of one kind, or of two.
const SWITCH = [.035, .07]; // From closed lips to a bite the lower lip has a longer way, as in *time for*. Slow speech gives it more time.
const SOFT = .03;       // Rounding moves the whole mouth, so it comes and goes evenly over this many seconds more.
export const SPEECH_EFFORTS = Object.freeze({
  normal: Object.freeze({ jaw: 1, lips: 1, round: 1, slow: 1 }),
  // How much further jaw and lips go when people speak clearly (Tang et al. 2015).
  clear: Object.freeze({ jaw: 1.25, lips: 1.1, round: 1.6, slow: .85 }),
  mumbled: Object.freeze({ jaw: .45, lips: .5, slow: 1.3 }),
  loud: Object.freeze({ jaw: 1.4, lips: 1.15, slow: .9 }),
  whispered: Object.freeze({ jaw: .85, lips: 1.2, slow: 1 }),
});

// Channels that move together: how early they start for a sound and how late
// they arrive, in seconds.
const groups = {
  jaw: { lead: .09, lag: .08, size: 1 },
  lips: { lead: .1, lag: .04, size: 4 },   // stretch, part, lower lip, upper lip
  round: { lead: .1, lag: .12, size: 3 },  // pucker, funnel, narrow
  body: { lead: .08, lag: .05, size: 3 },  // tongue low, back, palatal
};

const EVERYDAY = .45;   // How far everyday lips go from hardly moving to fully rounded, less for open vowels.
const mix = (from, to, share) => from.map((x, i) => x + (to[i] - x) * share);
function vowelShape([open, back, round], careful) {
  const spread = (1 - round) * (1 - .8 * back) * (1 - open);
  return {
    // Rounded lips close in over the jaw, less so the lower it is: ɒ stays open. In
    // running speech they come forward little at the back, and more at the front,
    // where lips alone part y from i. In i the jaw is as high as in u, behind spread lips.
    jaw: [.05 + .33 * open * (1 - .25 * round) + .03 * round + (.03 + .16 * open) * spread],
    lips: [.5 * spread, .2 + .1 * spread - .15 * round, .06 + (.13 + .35 * open) * spread + .16 * open * (1 - round) - .06 * round, 0],
    // A careful speaker rounds them fully: small and far forward in u, open in ɒ.
    round: mix([(.6 - .2 * back) * (1 - .5 * open), .12 + .2 * open, .1 + .15 * open], [.85 - .15 * open, .25 + .15 * open, .2 - .2 * open], careful + (1 - careful) * EVERYDAY * (1 - .3 * open)).map(x => x * round),
    body: [ease((open - .3) / .7), back * (1 - .55 * open), (1 - back) * (1 - open) ** 2],
  };
}
// Lips and jaw of a consonant, with the pull they have on their neighbours.
function consonantShape({ lips, tongue, teeth = 0, high = 0, round = 0, back = 0, lift = 0 }, careful) {
  const shape = {};
  if (teeth) shape.jaw = [.02, .8];
  else if (lips) shape.jaw = [.03, .7];
  else if (tongue === 'velar') shape.jaw = [.15, .35];
  else if (tongue) shape.jaw = [tongue === 'dental' ? .16 : .07 - .04 * high, .6 + .4 * high];
  if (tongue === 'sibilant') shape.lips = [.16, .2, .6, .2, .7];
  else if (tongue === 'dental') shape.lips = [0, .22, .24, .07, .5];
  else if (tongue === 'alveolar') shape.lips = [0, .35, .26, 0, .4];
  else if (round) shape.lips = teeth ? [0, .2, .4, .25, .6] : [0, .1, .05, .05, .6];
  // r and sh round a little and hardly come forward, unless spoken with care; ʷ does both.
  if (round) shape.round = [...mix([(teeth ? .28 : .35) * round * round, .5 * round, teeth ? 0 : .6 * round], [(teeth ? .65 : .8) * round, .7 * round, teeth ? 0 : .5 * round], careful + (1 - careful) * EVERYDAY), .85];
  // People let go of the rounding between two rounded vowels, or a hiss would sit in a hole.
  else if (tongue === 'sibilant') shape.round = [0, 0, 0, .3];
  if (back || lift) shape.body = [0, back, lift, .6];
  return shape;
}

function effortOf(effort) {
  if (typeof effort === 'string' && !Object.hasOwn(SPEECH_EFFORTS, effort)) throw new RangeError('Unknown effort ' + effort);
  const chosen = { ...SPEECH_EFFORTS.normal, ...typeof effort === 'string' ? SPEECH_EFFORTS[effort] : effort };
  for (const key in chosen) if (!Object.hasOwn(SPEECH_EFFORTS.normal, key) || !(chosen[key] > 0 && chosen[key] <= 2)) throw new RangeError('Unsupported effort ' + key + '=' + chosen[key]);
  return chosen;
}

// Segments { phoneme | viseme, start, end, burst, word, stress, level, side } as single sounds in time.
function soundsOf(segments, notation) {
  const sounds = [];
  let clock = -Infinity, pending = 0;
  for (const segment of segments) {
    const { start, end, burst, viseme, word, level = 1, side = 'left' } = segment;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new RangeError('Expected a start and a later end for every sound');
    if (burst !== undefined && !(abs(burst - (start + end) / 2) <= (end - start) / 2 + .1)) throw new RangeError('Expected the burst of a sound within 0.1 s of it');
    if (start < clock - 1e-6) throw new RangeError('Expected sounds in order of time');
    if (!(level >= 0 && level <= 2)) throw new RangeError('Expected a level from 0 to 2');
    if (side !== 'left' && side !== 'right') throw new RangeError('Expected the side left or right');
    clock = max(clock, start);
    if (viseme !== undefined && !Object.hasOwn(visemes, viseme)) throw new RangeError('Unknown viseme ' + viseme);
    const text = viseme === undefined ? toIpa(segment.phoneme ?? '', notation) : visemes[viseme];
    const marked = segment.stress ?? (/[ˈ']/.test(text) ? 2 : /ˌ/.test(text) ? 1 : 0);
    if (marked) pending = marked;
    const parts = parseIpa(text.replace(/[ˈˌ']/g, ''));
    // A full stop without a pause still ends the phrase.
    if (parts[0]?.final && sounds.length) sounds.at(-1).closes = true;
    if (!parts.length || end === start) continue;
    // Time that no sound claims is a pause.
    const ended = sounds.at(-1)?.end;
    if (start - ended > GAP) sounds.push({ symbol: 'sil', pause: true, start: ended, end: start, level, side, stress: 0 });
    const closing = parts.findIndex(part => part.lips === 'seal');
    const share = parts.map((part, i) => part.vowel && parts[i - 1]?.vowel ? .5 : part.long ? 1 + part.long : 1);
    const total = share.reduce((sum, x) => sum + x, 0);
    let t = start;
    parts.forEach((part, i) => {
      const until = i === parts.length - 1 ? end : t + (end - start) * share[i] / total;
      const sound = { ...part, start: t, end: until, level, side, word: word ?? part.word, stress: 0, ...i === closing && burst !== undefined && { burst } };
      if (part.vowel && !part.glide && pending) {
        sound.stress = pending;
        pending = 0;
      }
      sounds.push(sound);
      t = until;
    });
  }
  return sounds;
}

// Seconds of the vowels from sound i on, forwards or backwards: a diphthong is one opening.
function vowelsFrom(sounds, i, step) {
  let total = 0;
  for (; sounds[i]?.vowel; i += step) total += sounds[i].end - sounds[i].start;
  return total;
}

// When the contact of a sound lets go.
const letsGo = ({ start, end, until, burst }) => burst ?? start + (end - start) * until;

function averages(sounds, { jaw, lips, round, slow }, own) {
  const careful = max(0, round - 1), accented = new Set(sounds.filter(s => s.stress === 2).map(s => s.word));
  const out = {};
  for (const [name, { lead, lag, size }] of Object.entries(groups)) {
    const keys = [];
    for (const [i, sound] of sounds.entries()) {
      const past = sounds[i - 1];
      let values, weight = 1;
      if (sound.pause) {
        values = { jaw: [.03], lips: [0, .1, 0, 0] }[name] ?? Array(size).fill(0);
        weight = max(.1, min(1, (sound.end - sound.start) / .25));
      } else if (sound.vowel) {
        // The lips round for the end of a diphthong from its start.
        const [open, back, round] = sound.vowel, next = sounds[i + 1], glides = next?.vowel && !next.glide && next.word === sound.word && next.start === sound.end;
        values = vowelShape([open, back, glides ? max(round, .6 * next.vowel[2]) : round], careful)[name];
        weight = sound.glide ? sound.vowel[2] ? 2 : .8 : sound.symbol === 'ə' ? .6 : 1;
        // Stressed syllables open further, and the rest of their word less.
        const accent = sound.stress === 2 ? 1.12 : sound.stress === 1 || !accented.has(sound.word) ? 1 : .85;
        // A short vowel has no time to open (Lindblom 1963),
        // and lips that close beside it take some of what it has. Between two
        // closures they have to turn back on the way, most of all without stress. The
        // shares lean on 493 such vowels of 20 people in BEAT (Liu et al. 2022).
        const meets = beside => beside?.lips === 'seal' || sound.symbol === 'ə' && beside?.lips === 'bite';
        const shuts = meets(past) + meets(next), long = sound.end - sound.start;
        const time = 1 - .5 * Math.exp(-max(0, long - SHARED * shuts) / .06), turn = shuts < 2 ? 1 : 1 - Math.exp(-(((sound.end - min(letsGo(past), sound.end)) / (sound.stress === 2 ? .11 : .17)) ** 2));
        if (name === 'jaw') values = values.map(x => {
          const open = x * accent * min(time, turn) * sound.level * jaw;
          return open * own.jaw ** (1 - ALIKE * ease((open - .2) / .2));
        });
        if (name === 'lips') values = values.map(x => x * turn);
        if (name === 'round' && sound.round) values = [max(values[0], .7 * sound.round), values[1], values[2]];
      } else {
        const shape = consonantShape(sound, careful)[name];
        if (!shape) continue;
        values = shape.slice(0, size);
        weight = shape[size];
      }
      if (name === 'lips') {
        values = values.map(x => x * lips * own.lips);
        if (!sound.pause) values[3] += LIFT[sound.vowel ? 1 : 0] * (own.teeth - 1);
      }
      if (name === 'round') values = values.map(x => x * lips * min(1, round));
      // A mouth that was shut opens with the release, and is open after a third of the vowel.
      // It hurries out of an s or sh too when it has to close again.
      const shut = past?.lips === 'seal', opens = sound.vowel && (shut || past?.teeth && sounds[i + 1]?.lips === 'seal');
      keys.push({ start: opens && shut ? min(sound.start, letsGo(past)) : sound.start, end: sound.end, values, weight, ...opens && name !== 'round' && { lag: max(.02, vowelsFrom(sounds, i, 1) / 3) } });
    }
    // The mouth rests before the first sound and after the last.
    const rest = { values: Array(size).fill(0), weight: 1 };
    keys.unshift({ ...rest, end: sounds[0]?.start ?? 0 });
    keys.push({ ...rest, start: (sounds.at(-1)?.end ?? 0) + .06 });
    const track = { from: [], to: [], weight: keys.map(key => key.weight), values: keys.map(key => key.values) };
    for (let i = 1; i < keys.length; i++) {
      track.from.push(max(keys[i - 1].end - lead * slow, keys[i].start - LOOKAHEAD));
      track.to.push(keys[i].start + min(lag, keys[i].lag ?? lag) * slow);
    }
    // Nothing arrives after what follows it.
    for (let i = track.to.length - 1; i > 0; i--) track.to[i - 1] = min(track.to[i - 1], track.to[i]);
    out[name] = track;
  }
  return out;
}

const along = ({ start, end }) => max(BESIDE, ALONG * (end - start));

// Contacts in order, each { kind, depth, at, until, release }. Contacts that would run
// into each other move apart by as little as possible. A vowel, s or sh needs open
// lips: `room` is the time a contact may take from it on its way. Between two contacts
// of one kind the lips let go in full. In a short vowel the tongue only dips (`dips`).
function gestures(sounds, wanted, slow, attack, release, { room = () => Infinity, dips = false } = {}) {
  const list = [];
  let voiced = true;
  for (const [i, sound] of sounds.entries()) {
    const past = sounds[i - 1], [kind, depth = 1] = wanted(sound) ?? [];
    if (!kind) {
      voiced ||= Boolean(sound.vowel) || Boolean(sound.pause);
      continue;
    }
    const last = list.at(-1);
    const before = i ? kind === 'seal' && past.tongue && !past.lips ? along(past) : room(past, vowelsFrom(sounds, i - 1, -1)) : Infinity, after = i < sounds.length - 1 ? room(sounds[i + 1], vowelsFrom(sounds, i + 1, 1), true) : Infinity;
    const brief = kind === 'seal' && Boolean(past?.vowel) && sound.start - past.start <= BRIEF;
    // A hiss is loud to its end, and a short vowel needs all of its time.
    const hiss = before < Infinity && past.teeth, at = sound.start + (hiss ? 0 : brief ? .005 : -.01);
    // Lips that close too early cut off an ng or l, so there they part later instead.
    const sounding = kind === 'seal' && past?.tongue && !past.teeth && !past.lips;
    const until = max(letsGo(sound), sounding || hiss && sound.burst === undefined ? at + HOLD : -Infinity);
    if (last?.kind === kind && !voiced && at - last.until < MERGE) {
      last.until = max(last.until, until);
      last.depth = max(last.depth, depth);
      last.release = min(after, sound.release ?? release * slow);
    } else list.push({ kind, depth, brief, least: before < Infinity ? sound.start - .1 * before : -Infinity, at: kind === 'seal' ? min(at, until - HOLD) : at, until, hiss, attack: min(before, past?.vowel && past.stress ? max(QUICK, STRESSED * before) : Infinity, attack * slow), release: min(after, sound.release ?? release * slow) });
    voiced = false;
  }
  // Least movement that keeps the order: pool neighbours that overlap.
  const pools = [];
  let offset = 0;
  list.forEach((g, i) => {
    const half = max(HOLD, g.until - g.at) / 2, before = list[i - 1];
    g.half = half;
    if (before) offset += before.half + half + (before.kind === g.kind ? REOPEN : g.kind === 'bite' ? min(SWITCH[1], 2 * (before.half + half - HOLD) + SWITCH[0]) : CROSS);
    g.offset = offset;
    // Closed lips are heard, so a neighbour makes most of the way.
    const weight = g.kind === 'seal' ? 4 : 1;
    pools.push({ sum: weight * ((g.at + g.until) / 2 - offset), weight, size: 1 });
    while (pools.length > 1 && pools.at(-2).sum / pools.at(-2).weight > pools.at(-1).sum / pools.at(-1).weight) {
      const last = pools.pop();
      for (const key in last) pools.at(-1)[key] += last[key];
    }
  });
  const centres = pools.flatMap(({ sum, weight, size }) => Array(size).fill(sum / weight));
  list.forEach((g, i) => Object.assign(g, { at: centres[i] + g.offset - g.half, until: centres[i] + g.offset + g.half }));
  const share = (a, b) => a.kind !== b.kind || dips ? 1 : a.kind === 'seal' ? TURN : .5;
  list.forEach((g, i) => {
    const before = list[i - 1];
    if (g.kind === 'seal' && !g.hiss) g.at = min(g.at, max(g.until - (g.brief ? HOLD : SHUT), g.least, before ? before.until + (before.kind === 'seal' ? REOPEN : CROSS) : -Infinity));
  });
  list.forEach((g, i) => {
    const before = list[i - 1], next = list[i + 1];
    if (before) g.attack = min(g.attack, (g.at - before.until) * share(before, g));
    if (next) g.release = min(g.release, (next.at - g.until) * share(g, next));
  });
  // Lips are still on their way when they meet, and part where the sound lets go.
  const beyond = ({ kind }, time) => kind === 'seal' ? time * (1 / MEET - 1) : 0;
  return {
    kind: list.map(g => g.kind), depth: list.map(g => g.depth),
    from: list.map(g => g.at - g.attack), at: list.map(g => g.at + beyond(g, g.attack)),
    until: list.map(g => g.until - beyond(g, g.release)), to: list.map(g => g.until + g.release),
  };
}

// What follows the release of a click: the jaw falls with the tongue. Before
// it, one corner of the mouth makes way.
function clickMoves(sounds) {
  const moves = { kind: [], depth: [], from: [], at: [], until: [], to: [] };
  const add = (kind, depth, from, at, until, to) => Object.entries({ kind, depth, from, at, until, to }).forEach(([key, value]) => moves[key].push(value));
  for (const { start, end, until, drop, aside, side } of sounds) {
    const release = start + (end - start) * until;
    if (aside) add(side, aside, start - .08, start + .02, release + .03, release + .16);
    if (drop) add('drop', drop, release, release + .04, release + .05, release + .17);
  }
  return moves;
}

// Phrases end at a pause that is long enough to hear, or at a full stop. One
// without any marked stress gets it on its last vowel.
function phrasing(sounds) {
  const phrases = [], beats = [];
  let open = null, late = null;
  const close = () => {
    if (late && beats.at(-1)?.phrase !== late.phrase) beats.push(late);
    open = late = null;
  };
  for (const sound of sounds) {
    const gap = open ? sound.start - open.end : 0;
    if (open && (gap >= .18 || sound.pause && sound.end - sound.start >= .18)) close();
    if (sound.pause) continue;
    if (!open) phrases.push(open = { start: sound.start, end: sound.end, final: false });
    open.end = sound.end;
    if (sound.vowel && !sound.glide) {
      late = { t: sound.start, strength: sound.stress === 1 ? .35 : .7, word: sound.word, phrase: phrases.length - 1 };
      if (sound.stress) beats.push(late);
    }
    if (sound.closes) {
      open.final = true;
      close();
    }
  }
  close();
  // The last full stress of a phrase carries the sentence.
  for (let i = beats.length - 1, done = -1; i >= 0; i--) {
    if (beats[i].strength < .7 || beats[i].phrase === done) continue;
    beats[i].strength = 1;
    done = beats[i].phrase;
  }
  return { phrases, beats };
}

// Turn timed sounds into a timeline: plain data that can be stored, sent to a
// worker and sampled at any second in any order.
// `speaking` is the manner of one person. Clear speech is for viewers who read the
// lips, so it has no manners.
export function planSpeech(segments, { effort = 'normal', notation = 'ipa', speaking, seed = 0 } = {}) {
  if (!Array.isArray(segments)) throw new TypeError('Expected a list of timed sounds');
  const habits = readSpeaking(speaking), own = effort === 'clear' ? readSpeaking() : habits, chosen = effortOf(effort), sounds = soundsOf(segments, notation);
  chosen.round = min(2, chosen.round * own.round);
  // Clear speech blends less, but the lips don't move faster for it.
  const lips = gestures(sounds, s => s.lips && [s.lips, s.depth], max(1, chosen.slow), CLOSE, OPEN, { room: ({ lips, vowel, teeth, start, end }, run) => lips ? Infinity : vowel ? max(QUICK, run) : teeth ? along({ start, end }) : Infinity });
  const tongue = gestures(sounds, s => s.tongue && [s.tongue, s.lips ? 1 : s.depth], chosen.slow, .07, .06, { dips: true });
  const teeth = gestures(sounds, s => s.teeth && ['teeth', s.teeth], chosen.slow, .1, .07, { room: ({ vowel, start, end }, run, opens) => vowel ? max(.05, (opens ? .5 : SHUTS) * (end - start)) : Infinity });
  const phrased = phrasing(sounds);
  return {
    start: sounds[0]?.start ?? 0, end: sounds.at(-1)?.end ?? 0,
    tracks: averages(sounds, chosen, own), side: own.side, gestures: { lips, tongue, teeth, clicks: clickMoves(sounds) }, ...phrased, face: planFace(phrased, own.brows, seed),
    sounds: sounds.map(({ symbol, start, end, word, stress }) => ({ symbol, start, end, word, stress })),
  };
}

// First entry of a rising list that lies after t.
function after(list, t) {
  let low = 0, high = list.length;
  while (low < high) {
    const mid = low + high >> 1;
    if (list[mid] > t) high = mid;
    else low = mid + 1;
  }
  return low;
}

function average({ from, to, weight, values }, t) {
  const size = values[0].length, out = Array(size).fill(0);
  let k = after(to, t), reached = 1, total = 0;
  for (; k < weight.length; k++) {
    const next = k < from.length ? ease((t - from[k]) / (to[k] - from[k])) : 0, w = weight[k] * (reached - next);
    for (let i = 0; i < size; i++) out[i] += w * values[k][i];
    total += w;
    if (!next) break;
    reached = next;
  }
  return out.map(x => x / total);
}

function contacts({ kind, depth, from, at, until, to }, t) {
  const out = {};
  for (let i = after(to, t); i < kind.length && from[i] < t; i++) {
    const near = ease((t - from[i]) / (at[i] - from[i])), away = 1 - ease((t - until[i]) / (to[i] - until[i]));
    const w = depth[i] * (kind[i] === 'seal' ? full(OVER * min(near, away)) : near * away);
    out[kind[i]] = 1 - (1 - (out[kind[i]] ?? 0)) * (1 - w);
  }
  return out;
}

// The mouth at second t as the `morphs` and `tongue` of a pose.
export function sampleViseme(timeline, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected finite time');
  const { tracks, gestures, side } = timeline;
  const [jaw] = average(tracks.jaw, t), [stretch, part, lower, upper] = average(tracks.lips, t);
  const [early, now, late] = [-SOFT, 0, SOFT].map(by => average(tracks.round, t + by)), [pucker, funnel, narrow] = now.map((x, i) => .5 * x + .25 * (early[i] + late[i]));
  const [low, back, palatal] = average(tracks.body, t);
  const { seal = 0, bite = 0 } = contacts(gestures.lips, t), { teeth = 0 } = contacts(gestures.teeth, t), tongue = contacts(gestures.tongue, t);
  const { drop = 0, left = 0, right = 0 } = contacts(gestures.clicks, t);
  const free = (1 - seal) * (1 - bite), flat = 1 - min(1, pucker + funnel);
  // The tongue comes out between the lips only once they let go.
  if (tongue.dental) tongue.dental *= free;
  // The upper lip makes way for a bite, most where the mouth is drawn in, or f would look like p.
  const raise = upper * free * flat + (.28 + .15 * pucker) * bite;
  // The jaw closes with a contact too. These let the opening fall evenly with both.
  const shut = even(seal, .5), bitten = even(bite, .4);
  // Parting the lips takes the jaw along. In a hiss the lower lip parts them alone, or dark
  // wedges show between the teeth.
  const alone = .85 * part * teeth;
  // Everyday p, b and m roll the lips in. Pressing them hard would raise the corners
  // and fold the cheeks.
  const morphs = {
    jaw_open: jaw * (1 - .93 * teeth) * (1 - .3 * seal) * (1 - .6 * bite) * (1 - drop) + drop,
    expr_lip_seal: 1 - (1 - shut) * (1 - narrow * (1 - .8 * bite)), expr_lip_press: .15 * seal ** 3, expr_lip_roll: .5 * seal ** 3 * flat, expr_lip_tuck: bitten,
    expr_lip_stretch: stretch * flat * (1 - .4 * seal), expr_lip_part: (part - alone) * free, expr_lower_lip_depress: (lower * flat + .7 * (alone + .1 * teeth)) * free,
    expr_upper_lip_raise_l: raise, expr_upper_lip_raise_r: raise,
    expr_lip_pucker: pucker * (1 - .7 * bite), expr_lip_funnel: funnel * (1 - .3 * bite) * (1 - .3 * seal),
  };
  // One side opens further, and lets go of it before the lips meet.
  if (side) {
    const lean = min(2, LEAN * abs(side) * morphs.jaw_open);
    morphs['expr_lower_lip_depress_' + (side > 0 ? 'l' : 'r')] = lean * (1 - .25 * lean) * free;
  }
  if (left) morphs.expr_dimpler_smirk_l = left;
  if (right) morphs.expr_dimpler_smirk_r = right;
  if (drop) morphs.expr_lip_part += .5 * drop;
  const busy = min(1, Object.values(tongue).reduce((sum, w) => sum + w, 0));
  for (const [name, w] of [['low', low + 2 * drop], ['back', back], ['palatal', palatal]]) {
    const value = w * (1 - .9 * busy);
    if (value > 0) tongue[name] = max(tongue[name] ?? 0, 0) + value;
  }
  for (const group of [morphs, tongue]) for (const name in group) group[name] = min(1, max(0, group[name]));
  return { morphs, tongue };
}

// Brows and lids at second t, as `morphs` to add to those of the mood.
export function sampleUpperFace(timeline, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected finite time');
  return { morphs: sampleFace(timeline.face, average(timeline.tracks.lips, t)[0], t) };
}

// One sound held still, such as 'y' or 'ʃ'.
export function poseSound(phoneme, options) {
  return sampleViseme(planSpeech([{ phoneme, start: 0, end: 1 }], options), .5);
}

// What head and hands may follow: `stress` rises to a stressed vowel and falls
// after it, `phrase` is the current phrase and `progress` runs from 0 to 1 in it.
export function sampleEmphasis({ beats, phrases }, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected finite time');
  let quiet = 1;
  for (const beat of beats) {
    if (abs(beat.t - t) > .4) continue;
    quiet *= 1 - beat.strength * ease((t - beat.t + .16) / .16) * (1 - ease((t - beat.t - .06) / .28));
  }
  const phrase = phrases.findIndex(({ start, end }) => t >= start && t <= end);
  const { start, end } = phrases[phrase] ?? { start: t, end: t };
  return { stress: 1 - quiet, phrase, progress: phrase < 0 ? 0 : (t - start) / (end - start || 1) };
}

// Give the mouth to speech while it talks, and back to the mood in the pauses.
// `at` is the second of the scene at which the timeline starts. With `face`, brows
// and lids speak along on top of the mood.
export function claimSpeech(mixer, timeline, { layer = 'speech', at = 0, pause = .8, face = true, glances = false, ...options } = {}) {
  const spans = [];
  for (const { start: from, end, breath: start = from } of timeline.phrases) {
    if (spans.length && start - spans.at(-1).end < pause) spans.at(-1).end = end;
    else spans.push({ start, end });
  }
  const claims = spans.map(({ start, end }) => mixer.claim(layer, { channels: ['mouth'], at: at + start - .32, until: at + end + .08, fadeOut: .5, ...options }));
  // Brows and lids add to the mood. Idle life keeps its blinks back meanwhile, or two could meet.
  if (face) for (const { start, end } of spans) for (const [channels, mode] of [[['brows', 'eyelids'], 'add'], [['idle_blink'], 'replace']]) {
    claims.push(mixer.claim(layer, { ...options, channels, at: at + start - .32, until: at + end + .3, fadeOut: .5, mode }));
  }
  const { glances: aside } = timeline.face;
  if (glances) claims.push(...aside.map(({ from, until }) => mixer.claim(layer, { fadeIn: .08, fadeOut: .1, ...options, channels: ['gaze'], at: at + from, until: at + until, mode: 'add' })));
  const frame = t => {
    const mouth = sampleViseme(timeline, t - at);
    const eyes = glances && aside.findLast(({ from }) => at + from <= t);
    return { ...mouth, ...eyes && { eyes: { yaw: eyes.yaw, pitch: eyes.pitch } }, ...face && { morphs: { ...mouth.morphs, ...sampleUpperFace(timeline, t - at).morphs } } };
  };
  return { claims, frame, release: (t, how) => claims.forEach(claim => claim.release(t, how)) };
}
