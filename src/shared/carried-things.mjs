// What a hand can carry by its handle, in metres: `size` as [length, height,
// thickness], `grip` how far the middle of the handle lies over the top, and the
// `radius` of the handle. Length runs along the way, as the thing hangs beside a leg.
const thing = (size, grip, radius) => Object.freeze({ size: Object.freeze(size), grip, radius });
export const CARRIED_THINGS = Object.freeze({
  suitcase: thing([.52, .36, .17], .036, .011),
  tote: thing([.37, .34, .11], .2, .009),
});
