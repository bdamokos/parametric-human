import { motionStates } from '../shared/cloth.mjs';

const idle = () => new Promise(resolve => {
  if (globalThis.requestIdleCallback) requestIdleCallback(resolve, { timeout: 100 });
  else setTimeout(resolve);
});

// Work out how the clothes on display fall over a lap and fold at the elbows
// before their wearer sits or bends an arm. Left alone, a figure solves each new
// shape as a pose first needs it, and that frame is late. The work goes on between frames, for up to budget
// milliseconds at a time, while the figure may be posed as usual. Resolves to
// true once every shape is ready, or to false if it was stopped.
export async function prepareClothes(figure, { budget = 5, signal, wait = idle } = {}) {
  if (!motionStates.has(figure)) throw new TypeError('Expected an assembled figure');
  if (!(budget > 0)) throw new RangeError('Expected a positive budget');
  const level = +figure.lod[1].some(mesh => mesh.visible && !figure.lod[0].includes(mesh));
  const work = motionStates.get(figure).ahead(level);
  for (let done = false; !done;) {
    await wait();
    if (signal?.aborted || !motionStates.has(figure)) return false;
    for (const end = performance.now() + budget; !done && performance.now() < end;) done = work.next().done;
  }
  return true;
}
