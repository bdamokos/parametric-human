// Moods over time. Each entry starts a new score from whatever the face was
// showing, so a change of heart halfway through a smile stays smooth, and any
// second can be sampled again. Entries may arrive live, in order.
import { channelRegion } from './channel-mixer.mjs';
import { createFacialExpressionEngine } from './facial-expression.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';

// Longer than the slowest onset and laugh afterglow in the score table.
const settled = 6;
// A mood that lasts still ebbs and flows, each part of the face on its own.
const parts = { brows: 70, eyelids: 71, mouth: 72 };

export function createEmotionTimeline({ seed = 0, initial = 'neutral', entries = [] } = {}) {
  const named = state => typeof state === 'string' ? { emotion: state } : state;
  const events = [];
  function feel(t, state) {
    if (!Number.isFinite(t)) throw new TypeError('Expected finite time');
    if (events.length && t < events.at(-1).at) throw new RangeError('Add moods in order of time');
    createFacialExpressionEngine(named(state), seed); // reject a bad state now, not at playback
    events.push({ at: t, state: structuredClone(named(state)) });
  }
  function sample(t, pixelHeight) {
    if (!Number.isFinite(t)) throw new TypeError('Expected finite time');
    let last = events.length - 1;
    while (last >= 0 && events[last].at > t) last--;
    // A score that ran for this long has forgotten what came before it.
    let first = last;
    while (first >= 0 && !(first < last && events[first + 1].at - events[first].at > settled)) first--;
    const engine = createFacialExpressionEngine(first < 0 ? named(initial) : events[first].state, seed);
    let clock = first < 0 ? Math.min(0, events[0]?.at ?? 0) : events[first].at;
    for (const { at, state } of events.slice(first + 1, last + 1)) {
      engine.step(at - clock);
      engine.setState(state);
      clock = at;
    }
    const face = engine.step(Math.max(0, t - clock), pixelHeight), ebb = {};
    for (const part in parts) {
      const { value } = sampleMotorNoise(t, { seed, channel: parts[part], slowest: .1, fastest: .8 });
      ebb[part] = 1 + .3 * value / Math.sqrt(4 + value * value);
    }
    for (const name in face.expressions) {
      face.expressions[name] = Math.min(1, face.expressions[name] * (ebb[channelRegion(name)] ?? 1));
    }
    return face;
  }
  for (const { at, state } of entries) feel(at, state);
  return { feel, sample, get log() { return structuredClone(events); } };
}
