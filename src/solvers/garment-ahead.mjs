import { motionStates } from '../shared/cloth.mjs';
import { inSpareTime, stopped } from '../shared/spare-time.mjs';
import { checkObjectOptions } from './object-options.mjs';

const latest = new WeakMap();

// Work out how the clothes on display fold before their wearer bends or sits.
// Left alone, a figure solves each new fold as a pose first needs it, and that
// frame is late. The work goes on between frames, for up to budget
// milliseconds at a time, while the figure may be posed as usual. `poses` names
// the poses to get ready for, as entries for setPose or functions that pose the
// figure. Without them it is every fold there is. Resolves to true once the
// folds are ready, or to false if it was stopped. A new call for the same figure
// stops the one before, and takes up what that has begun.
export async function prepareClothes(figure, options = {}) {
  checkObjectOptions(options, ['poses', 'budget', 'signal', 'wait']);
  const { poses, budget = 5, signal, wait } = options;
  if (!motionStates.has(figure)) throw new TypeError('Expected an assembled figure');
  if (!(budget > 0)) throw new RangeError('Expected a positive budget');
  if (signal?.aborted) return false;
  const state = motionStates.get(figure), work = state.ahead(state.level(), poses);
  latest.set(figure, work);
  return await inSpareTime(work, {
    budget, signal, wait,
    over: () => latest.get(figure) !== work || !motionStates.has(figure),
    turn: go => state.quietly(() => { state.pause(); try { go(); } finally { state.back(); } }),
  }) !== stopped;
}
