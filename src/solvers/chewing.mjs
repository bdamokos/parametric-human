// A mouthful from the moment the lips have closed on it until it is swallowed.
// The jaw opens near the midline, comes up on the side that holds the food
// and rests on it for a moment before the next stroke.
import { draw, keyOf } from '../shared/seeded.mjs';
import { clamp } from './vectors.mjs';

const OPEN = .40, SHUT = .76;   // Shares of one stroke: lowest point, teeth on the food.
const PAUSE = .16, SWALLOW = .66;

export function chewing(seed, index, ease) {
  const key = keyOf(seed, 40 + index), pick = (slot, low, high) => low + (high - low) * draw(key, slot);
  const count = 5 + Math.floor(pick(0, 0, 3.999));
  const cheek = (index % 2 ? -1 : 1) * (draw(keyOf(seed, 39), 0) < .5 ? -1 : 1);
  const strokes = [];
  let end = 0;
  for (let i = 0; i < count; i++) {
    // Large and slow at first. The strokes shrink as the food breaks up.
    const late = i / (count - 1), seconds = pick(10 + i, .60, .74) * (i ? 1 : 1.08);
    strokes.push({ start: end, seconds, jaw: (.42 - .19 * late) * pick(30 + i, .82, 1.1), sway: pick(50 + i, .7, 1.1) * (1 - .35 * late) });
    end += seconds;
  }
  const swallowing = end + PAUSE, duration = swallowing + SWALLOW;
  return {
    duration, count,
    at(t) {
      const full = ease(t / .2) * (1 - ease((t - swallowing) / .3));
      const state = { jaw: 0, sway: 0, clench: 0, cheek, full, swallow: 0 };
      if (t <= 0) return state;
      state.swallow = Math.sin(Math.PI * clamp((t - swallowing) / SWALLOW, 0, 1)) ** 2;
      const stroke = strokes.findLast(s => t >= s.start);
      const u = (t - stroke.start) / stroke.seconds;
      if (u >= 1) return state;
      const down = ease(u / OPEN) * (1 - ease((u - OPEN) / (SHUT - OPEN)));
      state.jaw = stroke.jaw * down;
      state.sway = cheek * stroke.sway * ease((u - .2) / (.58 - .2)) * (1 - ease((u - .58) / (1 - .58)));
      state.clench = Math.sin(Math.PI * clamp((u - SHUT + .1) / (1.1 - SHUT), 0, 1)) ** 2;
      return state;
    },
  };
}
