// How much higher the heels of worn shoes stand than the ball of the foot, for
// the solvers, which have only the skeleton. Metres.
const known = new WeakMap();
/**
 * Remember the heels of a figure: one height for both shoes, or `{ left, right }`.
 * Returns a function that forgets them, unless other shoes came since.
 */
export function setHeels(skeleton, metres) {
  const mine = { metres };
  known.set(skeleton, mine);
  return () => { if (known.get(skeleton) === mine) known.delete(skeleton); };
}
export const heelsOf = skeleton => known.get(skeleton)?.metres ?? 0;
