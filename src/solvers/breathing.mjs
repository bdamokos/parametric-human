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
  };
}

// Turns per second.
export const breathingRate = state => rates(state).breathsPerMinute / 60;

// `size` scales the breath in hand, `before` the one before it, which the ribs
// are still finishing at the start of the next.
function frame({ effort, ...tempo }, phase, pulsePhase, cue = {}, size = 1, before = size) {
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
  const inflation = expand(phase), deep = 1 + .68 * effort + (1.1 - .68 * effort) * laugh, depth = Math.max(0, finite(size)) * deep;
  const upper = .34 + .36 * Math.max(effort, .8 * laugh);
  // The ribcage follows the abdomen with a small delay. Excursions in metres.
  const late = Math.max(0, finite(phase < .035 ? before : size)) * deep, ribs = expand(wrap(phase - .035));
  const pulse = ease(pulsePhase / .09) * (1 - ease((pulsePhase - .09) / .23));
  return {
    ...tempo, phase, pulsePhase, inflation, pulse,
    abdomen: .008 * depth * (1 - upper) * inflation,
    chest: .0085 * late * upper * ribs + .004 * unit(cue.laughPulse),
    lift: .0085 * late * upper * ribs,
    jolt: .012 * unit(cue.laughPulse),
  };
}

export function sampleBreathing(t, state = {}) {
  finite(t);
  const tempo = rates(state);
  const phase = wrap(state.breathPhase ?? t * breathingRate(state));
  const pulsePhase = wrap(state.pulsePhase ?? t * (tempo.beatsPerMinute / 60));
  return frame(tempo, phase, pulsePhase, state.breathCue, state.breathDepth);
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
  const now = finite(t) - at, work = exertion * left(BREATH, now, slower), { breathsPerMinute, effort } = rates({ exertion: work });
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
  const out = frame({ breathsPerMinute, beatsPerMinute: 64 + 62 * exertion * left(HEART, now, slower), effort }, phase, wrap(beats(now)), undefined, breath.size, before.size);
  // Above a third of the most, air goes through the mouth too: wider on the way in.
  const open = ease((work - .22) / .5), sigh = breath.sigh ? 1 : 0, way = out.inflation;
  // Somebody spent hangs forward and straightens a little with every breath in.
  const slump = ease((work - .2) / .7) * (1 - .45 * way);
  return { ...out, exertion: work, slump, sigh: Boolean(sigh),
    morphs: { expr_jaw_drop: open * (.1 + .16 * way) + sigh * (1 - open) * .1 * way, expr_nostril_flare: .45 * ease(work / .5) * way } };
}
