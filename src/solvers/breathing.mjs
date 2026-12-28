// Animation envelopes, in seconds and turns. No dependency on a clock or rig.
import { cos } from './exact-math.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
const unit = x => Math.max(0, Math.min(1, finite(x ?? 0)));
const wrap = x => finite(x) - Math.floor(x);
const ease = x => .5 - .5 * cos(Math.PI * unit(x));

function rates({ exertion, arousal }) {
  const work = unit(exertion), alert = unit(arousal);
  return {
    breathsPerMinute: 14 + 17 * work + 8 * alert * (1 - .5 * work),
    beatsPerMinute: 64 + 62 * work + 32 * alert * (1 - .4 * work),
    effort: work + .65 * alert * (1 - work),
    // Work deepens a breath about threefold. Unease mostly quickens it.
    deep: 1 + 2.2 * work + .45 * alert * (1 - work),
  };
}

// Turns per second.
export const breathingRate = state => rates(state).breathsPerMinute / 60;

// `size` scales the breath in hand, `before` the one before it, which the ribs
// are still finishing at the start of the next.
function frame({ effort, deep, ...tempo }, phase, pulsePhase, cue = {}, size = 1, before = size) {
  // A short pause after the longer outflow disappears as effort rises.
  const peak = .38 + .06 * effort, end = .91 + .09 * effort;
  function volume(p) {
    return p < peak ? ease(p / peak) : 1 - ease((p - peak) / (end - peak));
  }
  const intake = Math.max(unit(cue.gasp), unit(cue.yawn));
  const outflow = (1 - .72 * unit(cue.laughPulse)) * (1 - unit(cue.sigh));
  // A laugh spends one deep breath after the other, in jolts.
  const laugh = unit(cue.laugh), air = Math.min(laugh, unit(cue.laughAir));
  const expand = p => (intake + (1 - intake) * volume(p)) * outflow * (1 - laugh) + air;
  const inflation = expand(phase), full = deep + (2.1 - deep) * laugh, depth = Math.max(0, finite(size)) * full;
  // Belly and ribs both move further with effort (Aliverti et al. 1997), the ribs a little more.
  const upper = .34 + Math.max(.2 * effort, .29 * laugh);
  // The ribcage follows the abdomen with a small delay. Excursions in metres.
  const late = Math.max(0, finite(phase < .035 ? before : size)) * full, ribs = expand(wrap(phase - .035));
  const pulse = ease(pulsePhase / .09) * (1 - ease((pulsePhase - .09) / .23));
  return {
    ...tempo, phase, pulsePhase, inflation, pulse,
    abdomen: .008 * depth * (1 - upper) * inflation,
    chest: .0085 * late * upper * ribs + .004 * unit(cue.laughPulse),
    lift: .0085 * late * upper * ribs,
    jolt: .012 * unit(cue.laughPulse),
  };
}

// A timeline [{ at, value }] goes straight from one entry to the next.
const checked = new WeakSet();
function levelAt(level, t) {
  if (typeof level === 'function') return level(t);
  if (!Array.isArray(level)) return level;
  if (!checked.has(level)) {
    if (!level.length) throw RangeError('Expected a timeline with entries');
    for (const [i, { at, value }] of level.entries()) {
      unit(value);
      if (i && !(finite(at) > level[i - 1].at)) throw RangeError('Expected a timeline in order of seconds');
    }
    finite(level[0].at);
    checked.add(level);
  }
  const i = level.findIndex(({ at }) => at > t);
  if (i <= 0) return level.at(i ? -1 : 0).value;
  const { at, value } = level[i - 1], next = level[i], from = unit(value);
  return from + (t - at) / (next.at - at) * (unit(next.value) - from);
}
const levelsAt = ({ exertion, arousal }, t) => ({ exertion: levelAt(exertion, t), arousal: levelAt(arousal, t) });
const ratesAt = (state, t) => rates(levelsAt(state, t));

// Three points per piece (Gauss) are exact between two entries of a timeline.
const APART = Math.sqrt(.6);
function piece(state, a, b) {
  const middle = (a + b) / 2, half = (b - a) / 2, [first, second, third] = [-APART, 0, APART].map(x => ratesAt(state, middle + x * half));
  const turns = name => half * (5 * first[name] + 8 * second[name] + 5 * third[name]) / 9 / 60;
  return [turns('breathsPerMinute'), turns('beatsPerMinute')];
}
const add = ([a, b], [c, d]) => [a + c, b + d];

// A function is added up from second 0 in fixed cells and kept, so that every
// second has one phase, wherever a scene is entered.
const CELL = .25, DAY = 86400;
const kept = new WeakMap();
function table(state) {
  const parts = [state.exertion, state.arousal], owner = parts.find(part => typeof part === 'function');
  if (!kept.has(owner)) kept.set(owner, []);
  const tables = kept.get(owner);
  let found = tables.find(({ of }) => of[0] === parts[0] && of[1] === parts[1]);
  if (!found) {
    tables.push(found = { of: parts, ways: [[[0, 0]], [[0, 0]]] });
    if (tables.length > 4) tables.shift();
  }
  return found.ways;
}

// Turns of the breath and of the pulse since second 0.
function turnsAt(state, t) {
  const levels = [state.exertion, state.arousal];
  if (levels.some(level => typeof level === 'function')) {
    if (Math.abs(t) > DAY) throw RangeError('Expected seconds within a day of 0 for a function. Use a timeline instead');
    const sign = t < 0 ? -1 : 1, sums = table(state)[t < 0 ? 1 : 0], k = Math.floor(Math.abs(t) / CELL);
    while (sums.length <= k) sums.push(add(sums.at(-1), piece(state, sign * (sums.length - 1) * CELL, sign * sums.length * CELL)));
    return add(sums[k], piece(state, sign * k * CELL, t));
  }
  const lines = levels.filter(Array.isArray);
  if (!lines.length) {
    const { breathsPerMinute, beatsPerMinute } = rates(state);
    return [t * (breathsPerMinute / 60), t * (beatsPerMinute / 60)];
  }
  const low = Math.min(0, t), high = Math.max(0, t), stops = [low, ...lines.flat().map(({ at }) => at).filter(at => at > low && at < high).sort((a, b) => a - b), high];
  const sum = stops.slice(1).reduce((sum, stop, i) => add(sum, piece(state, stops[i], stop)), [0, 0]);
  return t < 0 ? sum.map(x => -x) : sum;
}

// `exertion` and `arousal` that change over time come as a function of seconds or
// a timeline. A number that changes from call to call would rephase the breath.
export function sampleBreathing(t, state = {}) {
  finite(t);
  const [breaths, beats] = state.breathPhase != null && state.pulsePhase != null ? [] : turnsAt(state, t);
  return frame(ratesAt(state, t), wrap(state.breathPhase ?? breaths + (state.breathOffset ?? 0)), wrap(state.pulsePhase ?? beats), state.breathCue, state.breathDepth);
}

// Integrate a linear change of rate without rephasing the whole performance.
export function stepBreathing(previous, dt, state = {}) {
  if (finite(dt) < 0) throw RangeError('Expected nonnegative seconds');
  const next = rates(state);
  function advance(phase, rate) {
    const turnsPerSecond = (finite(previous[rate]) + next[rate]) / 120;
    return wrap(finite(previous[phase]) + dt * turnsPerSecond);
  }
  return frame(next, advance('phase', 'breathsPerMinute'), advance('pulsePhase', 'beatsPerMinute'), state.breathCue, state.breathDepth);
}

// Getting the breath back. Breathing and heartbeat fall quickly at first and
// then slowly, the sum of two exponentials, the heart ahead of the breath.
// `quick` is the share of the quick part, the rest are seconds to 1/e in
// somebody of ordinary fitness. Sources: docs/life.md.
const BREATH = { quick: .5, fast: 60, slow: 250 }, HEART = { quick: .6, fast: 44, slow: 120 };
const left = ({ quick, fast, slow }, t, slower) => t <= 0 ? 1 : quick * Math.exp(-t / (fast * slower)) + (1 - quick) * Math.exp(-t / (slow * slower));

// The breaths after an effort that ends at second `at`, one by one. `exertion`
// from 0 to 1 is how hard it was, and goes on up to that moment. `fitness` from
// 0 to 1 is how quickly somebody recovers. Now and then a deep breath with a long
// way out comes between the others, less and less often. `sighs` scales
// how many: 0 for none. The plan is plain data and any second can be sampled.
export function planRecovery({ exertion = 1, at = 0, fitness = .5, sighs = 1, seed = 0 } = {}) {
  for (const [name, value, most] of [['exertion', exertion, 1], ['fitness', fitness, 1], ['sighs', sighs, 3]])
    if (!(value >= 0 && value <= most)) throw RangeError(`Expected ${name} from 0 to ${most}`);
  finite(at);
  const key = keyOf(seed, 28), slower = 1.5 - fitness;
  const work = t => exertion * left(BREATH, t, slower), breaths = [];
  // Until next to nothing is left of it. From there on breath follows breath at rest.
  const over = exertion > .02 ? BREATH.slow * slower * Math.log((1 - BREATH.quick) * exertion / .008) : 0;
  let t = 0, next = 5 + 5 * draw(key, 0, 9);
  for (let k = 0; t < Math.max(over, 1); k++) {
    // Somebody who pants hard cannot stop for a long breath yet.
    const w = work(t), sigh = sighs > 0 && k >= next && w < .72 && exertion > .1;
    if (sigh) next = k + (7 + 9 * draw(key, k, 1) + 26 * (1 - Math.min(1, w / .45))) / sighs;
    const seconds = 60 / rates({ exertion: w }).breathsPerMinute * (1 + (.16 - .1 * w) * (draw(key, k, 2) - .5)) * (sigh ? 1.55 : 1);
    breaths.push({ start: t, seconds, size: (1 + (.3 - .18 * w) * (draw(key, k, 3) - .5)) * (sigh ? 1.75 - .45 * w : 1), ...sigh && { sigh } });
    t += seconds;
  }
  return { exertion, at, slower, breaths, end: at + t };
}

const still = { size: 1 };
// The breath at second `t`, for `state.breath` of createIdleLife and for
// createTissueMotion. `exertion` is what is left of the effort, for
// sampleBloodFlow, and `morphs` open the mouth while the nose is not enough.
export function sampleRecovery({ exertion, at, slower, breaths, end }, t) {
  const now = finite(t) - at, work = exertion * left(BREATH, now, slower), { breathsPerMinute, effort, deep } = rates({ exertion: work });
  let breath, before = still, phase;
  if (now < 0) {
    phase = wrap(now * breathsPerMinute / 60);
    breath = still;
  } else if (t >= end) {
    phase = wrap((t - end) * breathsPerMinute / 60);
    breath = still;
    if ((t - end) * breathsPerMinute < 60) before = breaths.at(-1);
  } else {
    let low = 0, high = breaths.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (breaths[middle].start <= now) low = middle;
      else high = middle - 1;
    }
    breath = breaths[low];
    before = breaths[low - 1] ?? still;
    phase = Math.min(1, (now - breath.start) / breath.seconds) % 1;
  }
  // The pulse is the integral of its rate, so it never skips a beat.
  const beats = t => t <= 0 ? t * (64 + 62 * exertion) / 60
    : (64 * t + 62 * exertion * slower * (HEART.quick * HEART.fast * (1 - Math.exp(-t / (HEART.fast * slower))) + (1 - HEART.quick) * HEART.slow * (1 - Math.exp(-t / (HEART.slow * slower))))) / 60;
  const out = frame({ breathsPerMinute, beatsPerMinute: 64 + 62 * exertion * left(HEART, now, slower), effort, deep }, phase, wrap(beats(now)), undefined, breath.size, before.size);
  // Above a third of the most, air goes through the mouth too: wider on the way in.
  const open = ease((work - .22) / .5), sigh = breath.sigh ? 1 : 0, way = out.inflation;
  // Somebody spent hangs forward and straightens a little with every breath in.
  const slump = ease((work - .2) / .7) * (1 - .45 * way);
  return { ...out, exertion: work, slump, sigh: Boolean(sigh),
    morphs: { expr_jaw_drop: open * (.1 + .16 * way) + sigh * (1 - open) * .1 * way, expr_nostril_flare: .45 * ease(work / .5) * way } };
}
