// Animation envelopes, in seconds and turns. No dependency on a clock or rig.
import { cos } from './exact-math.mjs';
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

function frame({ effort, deep, ...tempo }, phase, pulsePhase, cue = {}, size = 1) {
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
  const inflation = expand(phase), depth = Math.max(0, finite(size)) * (deep + (2.1 - deep) * laugh);
  // Belly and ribs both move further with effort (Aliverti et al. 1997), the ribs a little more.
  const upper = .34 + Math.max(.2 * effort, .29 * laugh);
  // The ribcage follows the abdomen with a small delay. Excursions in metres.
  const ribs = expand(wrap(phase - .035));
  const pulse = ease(pulsePhase / .09) * (1 - ease((pulsePhase - .09) / .23));
  return {
    ...tempo, phase, pulsePhase, inflation, pulse,
    abdomen: .008 * depth * (1 - upper) * inflation,
    chest: .0085 * depth * upper * ribs + .004 * unit(cue.laughPulse),
    lift: .0085 * depth * upper * ribs,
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
