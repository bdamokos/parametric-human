// Cloth and hair of a figure in motion. Both remember where they were, so they
// follow the figure from moment to moment and need a run-up before they swing.
import { createGarmentMotion } from '../solvers/garment-motion.mjs';
import { createHairPhysics } from '../solvers/hair-physics.mjs';

// Longer than this between two moments is a cut: cloth and hair start afresh.
export const cut = .25;

// `move(t)` puts the figure where it is at a moment, in seconds, with its
// matrices up to date.
export function createFlow(human, move) {
  const cloth = createGarmentMotion(human), hair = createHairPhysics(human), last = new Map([[cloth, NaN], [hair, NaN]]);
  function swing(part, t) {
    const gap = t - last.get(part), follows = gap >= 0 && gap <= cut;
    part.step(follows ? gap : cut + .05);
    last.set(part, t);
    return follows ? gap : 0;
  }
  // One step to a moment, however far away it is. Returns how long the cloth
  // has swung for it. Without `drape` the cloth stays on the figure as it is.
  function step(t, drape = true) {
    move(t);
    const swung = drape ? swing(cloth, t) : 0;
    swing(hair, t);
    return swung;
  }
  return {
    // The first steps find every loose edge and take far longer than later
    // ones. Get them over with while the figure loads.
    prepare() {
      for (let i = 0; i < 4; i++) for (const part of last.keys()) part.step(i ? 1 / 60 : cut + .05);
    },
    step,
    follows: t => t >= last.get(cloth) && t - last.get(cloth) <= cut,
    // To a moment in even steps, `rate` a second, from `before` seconds
    // earlier unless it follows the last one.
    reach(t, before, rate = 60) {
      const from = this.follows(t) ? last.get(cloth) : t - before, steps = Math.max(1, Math.round((t - from) * rate));
      if (from !== last.get(cloth)) step(from);
      for (let i = 1; i <= steps; i++) step(from + (t - from) * i / steps);
    },
    // The next moment doesn't follow the last one.
    restart() { for (const part of last.keys()) last.set(part, NaN); },
    dispose() {
      hair.dispose?.();
      cloth.dispose();
    },
  };
}
