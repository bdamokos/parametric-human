// The breaths of somebody who speaks: quick through the parted lips before a
// phrase, and slowly out again as they talk. Sources: docs/speech.md.
import { sampleBreathing } from './breathing.mjs';

const { max, min } = Math;
const EDGE = .05;               // Silence between a breath and the first sound.
const LONG = [.4, .7];          // Seconds that a breath takes where the pause has room, more ahead of a long phrase,
const GROWS = .04;              // by this much for each second of it.
const PAUSE = .4, SHORT = .3;   // A pause this long gets a breath, a shorter one only
const NEED = 3;                 // after this many seconds of speech.
const OPEN = [.1, .2];          // How far the jaw drops.
const FULL = .38, EMPTY = .91;  // Where in its turn a breath at rest turns round, and where it is out.
const QUIET = 14 / 60;          // Turns a second at rest.

// A plan of planSpeech with its breaths. It works wherever the plan did.
export function breatheSpeech(plan) {
  if (plan.breaths) return plan;
  const breaths = [], phrases = plan.phrases.map(phrase => ({ ...phrase })), last = phrases.at(-1)?.end;
  phrases.forEach((phrase, i) => {
    const before = phrases[i - 1]?.end ?? -Infinity, gap = phrase.start - before, spoken = phrase.start - (breaths.at(-1)?.until ?? -Infinity);
    if (gap + 1e-6 < (spoken > NEED ? SHORT : PAUSE)) return;
    breaths.push({ until: phrase.start - EDGE, gap, phrase: i });
  });
  breaths.forEach((breath, i) => {
    const { until, gap, phrase } = breath, ends = breaths[i + 1] ? phrases[breaths[i + 1].phrase - 1].end : last, ahead = ends - until;
    const long = min(gap - 2 * EDGE, max(LONG[0], min(LONG[1], LONG[0] + GROWS * ahead)));
    const deep = min(1, ahead / 5) * min(1, long / LONG[0]);
    // The lips part a little before the air comes.
    Object.assign(breath, { from: until - long, open: OPEN[0] + (OPEN[1] - OPEN[0]) * deep, size: 1 + .7 * deep, ends });
    phrases[phrase].breath = breath.from;
  });
  // The jaw drops for a breath as it does for a click, and comes up into the first sound.
  const { clicks } = plan.gestures, names = Object.keys(clicks);
  const moves = [...clicks.to.map((_, k) => Object.fromEntries(names.map(name => [name, clicks[name][k]]))), ...breaths.map(({ from, until, open, gap }) => {
    const long = until - from;
    return { kind: 'drop', depth: open, from: from - min(.06, max(0, gap - long - EDGE)), at: from + .45 * long, until: from + .6 * long, to: until + EDGE + .05 };
  })].sort((a, b) => a.to - b.to);
  return { ...plan, phrases, breaths, gestures: { ...plan.gestures, clicks: Object.fromEntries(names.map(name => [name, moves.map(move => move[name])])) } };
}

// The chest at second `t` of the plan, as `breath` of idle.sample and createTissueMotion.
export function sampleSpeechBreath(plan, t, state) {
  if (!Number.isFinite(t)) throw new TypeError('Expected finite time');
  const { breaths } = plan;
  if (!breaths) throw new TypeError('Expected a plan of breatheSpeech');
  const i = breaths.findLastIndex(({ from }) => from <= t), breath = breaths[i], next = breaths[i + 1];
  let turn, size = 1;
  if (!breath) turn = next ? 1 - QUIET * (next.from - t) : QUIET * t;
  else {
    const { from, until, ends } = breath, out = next?.from ?? ends + .3;
    if (t < until) turn = FULL * (t - from) / (until - from);
    else if (next || t < out) turn = FULL + ((next ? 1 : EMPTY) - FULL) * (t - until) / (out - until);
    else turn = EMPTY + QUIET * (t - out);
    if (turn < 1) size = breath.size;
  }
  return sampleBreathing(t, { ...state, breathPhase: turn - Math.floor(turn), breathDepth: size });
}
