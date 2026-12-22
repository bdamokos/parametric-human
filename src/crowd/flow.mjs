// Cloth and hair of a figure in motion. Both remember where they were, so they
// follow the figure from moment to moment and need a run-up before they swing.
import { createGarmentMotion } from '../solvers/garment-motion.mjs';
import { createHairPhysics } from '../solvers/hair-physics.mjs';

// Longer than this between two moments is a cut: cloth and hair start afresh.
export const cut = .25;

// `move(t)` puts the figure where it is at a moment, in seconds, with its
// matrices up to date.
export function createFlow(human, move) {
  const cloth = createGarmentMotion(human), hair = createHairPhysics(human);
  let last = NaN;
  // One step to a moment, however far away it is.
  function step(t) {
    const gap = t - last, seconds = gap >= 0 && gap <= cut ? gap : cut + .05;
    move(t);
    cloth.step(seconds);
    hair.step(seconds);
    last = t;
  }
  return {
    // The first step finds every loose edge, which takes far longer than a
    // step does. Get it over with while the figure loads.
    prepare() {
      cloth.step(cut + .05);
      hair.step(cut + .05);
    },
    step,
    follows: t => t >= last && t - last <= cut,
    // To a moment in even steps, `rate` a second, from `before` seconds
    // earlier unless it follows the last one.
    reach(t, before, rate = 60) {
      const from = this.follows(t) ? last : t - before, steps = Math.max(1, Math.round((t - from) * rate));
      if (from !== last) step(from);
      for (let i = 1; i <= steps; i++) step(from + (t - from) * i / steps);
    },
    // The next moment doesn't follow the last one.
    restart() { last = NaN; },
    dispose() {
      hair.dispose?.();
      cloth.dispose();
    },
  };
}
