// Jobs that go on at the same time take turns, so that all of them together
// take no more of a frame than one. A browser without time to spare still lets
// one have its turn every 30 ms. A page out of sight has no frames to keep, but
// its timers hardly ever ring.
let last = Promise.resolve();
const idle = () => last = last.then(() => new Promise(resolve => {
  if (globalThis.document?.hidden) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(0);
  } else if (globalThis.requestIdleCallback) globalThis.requestIdleCallback(resolve, { timeout: 30 });
  else setTimeout(resolve);
}));

// Does work that comes in small steps between frames, for up to `budget`
// milliseconds at a time. A step may hand back a promise to wait for. Resolves
// to what the work returns, or at once to `stopped` when `signal` is aborted or
// `over` says that it isn't wanted any more. `wait` replaces the pause between
// two turns, and `turn` is called with each.
export const stopped = Symbol('stopped');
export async function inSpareTime(work, { budget, signal, wait = idle, over = () => false, turn = go => go() }) {
  if (!(budget > 0)) throw new RangeError('Expected a positive budget');
  // Whoever stops it doesn't have to wait for a worker or the next frame.
  let stop;
  const abort = new Promise(resolve => { stop = resolve; }), ended = () => signal?.aborted || over();
  signal?.addEventListener('abort', stop);
  try {
    for (let step = {}; ;) {
      // Workers solve the largest part. Nothing else may be left to do meanwhile.
      await Promise.race([step.value, abort]);
      if (ended()) return stopped;
      const left = await Promise.race([wait(), abort]);
      if (ended()) return stopped;
      turn(() => {
        // Stop when the browser wants to draw, unless it never has time to spare.
        const end = performance.now() + (left?.didTimeout === false ? Math.min(budget, left.timeRemaining()) : budget);
        do step = work.next(); while (!step.done && !step.value && performance.now() < end);
      });
      if (step.done) return step.value;
    }
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

// Work in short steps on a figure, for as long as there is one.
export function* lasting(human, work) {
  try {
    for (;;) {
      if (human?.disposed) throw new Error('This figure was disposed');
      const step = work.next();
      if (step.done) return step.value;
      yield step.value;
    }
  } finally { work.return(); }
}

// Things that are made in spare time, one after the other: the first is there
// sooner than if all of them grew together. Rejects with the reason of `signal`
// when that is aborted, and what was begun is given back.
let queue = Promise.resolve();
export async function inTurn(work, { budget = 10, signal, wait } = {}) {
  signal?.throwIfAborted();
  const before = queue;
  let leave;
  queue = new Promise(resolve => { leave = resolve; });
  const job = (function* () {
    yield before;
    return yield* work;
  })();
  try {
    const value = await inSpareTime(job, { budget, signal, wait });
    if (value !== stopped) return value;
    job.return();
    throw signal.reason;
  } finally {
    before.then(leave);
  }
}
