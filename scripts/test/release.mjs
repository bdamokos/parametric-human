// Node keeps each `t.after` callback, and with it the figure that it disposes,
// until the whole file has run: 350 MB for every live figure. Loaded before a test
// file (--import), this lets go of a callback once it has run.
import { beforeEach } from 'node:test';

let done = false;
beforeEach(t => {
  if (done) return;
  done = true;
  const context = Object.getPrototypeOf(t), { after } = context;
  context.after = function (callback, options) {
    return after.call(this, (...args) => {
      const last = callback;
      callback = undefined;
      return last(...args);
    }, options);
  };
});
