// Moods over time. Each entry starts a new score from whatever the face was
// showing, so a change of heart halfway through a smile stays smooth, and any
// second can be sampled again. Entries may arrive live, in order.
import { createFacialExpressionEngine } from './facial-expression.mjs';

// Longer than the slowest onset in the score table.
const settled = 3;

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
    return engine.step(Math.max(0, t - clock), pixelHeight);
  }
  for (const { at, state } of entries) feel(at, state);
  return { feel, sample, get log() { return structuredClone(events); } };
}
