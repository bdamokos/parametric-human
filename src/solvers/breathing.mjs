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
