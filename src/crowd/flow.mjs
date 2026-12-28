// Cloth and hair of a figure in motion. Both remember where they were, so they
// follow the figure from moment to moment and need a run-up before they swing.
import { createGarmentMotion } from '../solvers/garment-motion.mjs';
import { createHairPhysics } from '../solvers/hair-physics.mjs';

// Longer than this between two moments is a cut: cloth and hair start afresh.
export const cut = .25;

// `move(t, seen)` puts the figure where it is at a moment, in seconds, with its
// matrices up to date. Without `dressed` only the hair moves.
export function createFlow(human, move, dressed = true) {
  const cloth = dressed && createGarmentMotion(human), hair = createHairPhysics(human), lead = cloth || hair, last = new Map([cloth, hair].filter(Boolean).map(part => [part, NaN]));
  // How long a part swings to a moment, or NaN after a cut.
  const since = (part, t) => { const gap = t - last.get(part); return gap >= 0 && gap <= cut ? gap : NaN; };
  function swing(part, t, seen) {
    const gap = since(part, t);
    // Hair that is taken along to another place would fly there in a storm.
    if (Number.isNaN(gap) && part === hair) hair.reset();
    else part.step(Number.isNaN(gap) ? cut + .05 : gap, { seen });
    last.set(part, t);
    return gap || 0;
  }
  // One step to a moment, however far away it is, or two when that is more than
  // a step at `rate` a second. Cloth and hair fly out further in longer steps.
  // Returns how long the cloth has swung for it. Without `drape` the cloth
  // stays on the figure as it is. Unless it is `seen`, cloth swings without
  // being laid on the figure, which is most of the work.
  function step(t, drape = true, rate = 60, seen = true) {
    const gap = t - last.get(hair), half = gap <= cut && gap * rate > 1.5 ? step(t - gap / 2, drape, 0, false) : 0;
    move(t, seen);
    const swung = drape && cloth ? swing(cloth, t, seen) : 0;
    swing(hair, t, seen);
    return half + swung;
  }
  return {
    // The first steps find every loose edge and take far longer than later
    // ones. Get them over with while the figure loads.
    prepare() {
      for (let i = 0; i < 4; i++) for (const part of last.keys()) part.step(i ? 1 / 60 : cut + .05);
    },
    step,
    // Lay the cloth at a moment in short steps, without the hair. The figure
    // has to keep still until the last of them.
    * laying(t) {
      const gap = since(cloth, t);
      move(t, true);
      last.set(cloth, t);
      yield;
      yield* cloth.stepping(Number.isNaN(gap) ? cut + .05 : gap);
    },
    // Swing the cloth on without laying it, and without the hair.
    swing(t) {
      move(t, false);
      swing(cloth, t, false);
    },
    follows: t => t >= last.get(lead) && t - last.get(lead) <= cut,
    // To a moment in even steps, `rate` a second, from `before` seconds
    // earlier unless it follows the last one.
    reach(t, before, rate = 60) {
      const from = this.follows(t) ? last.get(lead) : t - before, steps = Math.max(1, Math.round((t - from) * rate));
      if (from !== last.get(lead)) step(from, true, 0, false);
      for (let i = 1; i <= steps; i++) step(from + (t - from) * i / steps, true, 0, i === steps);
    },
    // The next moment doesn't follow the last one.
    restart() { for (const part of last.keys()) last.set(part, NaN); },
    dispose() {
      hair.dispose?.();
      cloth?.dispose?.();
    },
  };
}
