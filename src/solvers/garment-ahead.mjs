import { motionStates } from '../shared/cloth.mjs';

const latest = new WeakMap();

// Figures that get ready at the same time take turns, so that all of them
// together take no more of a frame than one. A browser without time to spare
// still lets one have its turn every 30 ms.
let last = Promise.resolve();
const idle = () => last = last.then(() => new Promise(resolve => {
  if (globalThis.requestIdleCallback) globalThis.requestIdleCallback(resolve, { timeout: 30 });
  else setTimeout(resolve);
}));

// Work out how the clothes on display fold before their wearer bends or sits.
// Left alone, a figure solves each new fold as a pose first needs it, and that
// frame is late. The work goes on between frames, for up to budget
// milliseconds at a time, while the figure may be posed as usual. `poses` names
// the poses to get ready for, as entries for setPose or functions that pose the
// figure. Without them it is every fold there is. Resolves to true once the
// folds are ready, or to false if it was stopped. A new call for the same figure
// stops the one before, and takes up what that has begun.
export async function prepareClothes(figure, { poses, budget = 5, signal, wait = idle } = {}) {
  if (!motionStates.has(figure)) throw new TypeError('Expected an assembled figure');
  if (!(budget > 0)) throw new RangeError('Expected a positive budget');
  const state = motionStates.get(figure), work = state.ahead(state.level(), poses);
  const over = () => signal?.aborted || latest.get(figure) !== work || !motionStates.has(figure);
  latest.set(figure, work);
  for (let done = false, busy; !done;) {
    // Workers solve the largest part. Nothing else may be left to do meanwhile.
    await busy;
    if (over()) return false;
    const left = await wait();
    if (over()) return false;
    busy = undefined;
    state.quietly(() => {
      try {
        // Stop when the browser wants to draw, unless it never has time to spare.
        const end = performance.now() + (left?.didTimeout === false ? Math.min(budget, left.timeRemaining()) : budget);
        do ({ done, value: busy } = work.next()); while (!done && !busy && performance.now() < end);
      } finally {
        state.back();
      }
    });
  }
  return true;
}
