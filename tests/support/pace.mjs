// Time in milliseconds of the machine that the budgets are set for, however
// busy or slow the one is that runs the test: a fixed piece of the same kind of
// work, before and after each run, tells how fast it goes right now.
const reference = 1.25, data = Float32Array.from({ length: 30000 }, (_, i) => Math.sin(i));

function yardstick() {
  const start = performance.now();
  let sum = 0;
  for (let pass = 0; pass < 12; pass++) for (let i = 3; i < data.length; i += 3) {
    const x = data[i] - data[i - 3], y = data[i + 1] - data[i - 2], z = data[i + 2] - data[i - 1];
    sum += Math.sqrt(x * x + y * y + z * z) * Math.exp(-x * x) + Math.floor(8 * y);
  }
  const elapsed = performance.now() - start;
  return Number.isFinite(sum) ? elapsed : NaN;
}

// The quickest of `runs` calls of `work`, which returns the milliseconds it took.
export function paced(work, runs = 6) {
  for (let i = 0; i < 20; i++) yardstick();
  work();
  let best = Infinity, before = yardstick();
  for (let i = 0; i < runs; i++) {
    const cost = work(), after = yardstick();
    best = Math.min(best, cost * reference / Math.min(before, after));
    before = after;
  }
  return best;
}