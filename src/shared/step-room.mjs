// How much wider than usual somebody walks because the thighs are full, for the
// solvers, which have only the skeleton.
const known = new WeakMap();
/** Remember the extra step width of a figure, in metres on a figure of the base's height. */
export const setStepRoom = (skeleton, metres) => { known.set(skeleton, metres); };
export const stepRoomOf = skeleton => known.get(skeleton) ?? 0;
