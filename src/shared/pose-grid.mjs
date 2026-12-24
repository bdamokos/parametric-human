let wanted = null;

// Cloth solved at fixed poses and blended between them. A shell is simulated
// at the corners of a grid over the few angles that shape it, each corner the
// first time a pose comes near. The corners depend on the grid alone, so the
// blend is the same whatever was shown before.
//
// period closes an axis on itself, in its own unit. simplex blends the fewest
// corners, one more than there are axes, where the full blend takes them all.
// A pose within snap of a corner, as a share of the cell, takes that corner
// alone. A solver written as a generator can also work ahead in small steps.
export function poseGrid(axes, solve, { period = [], simplex = false, snap = 0 } = {}) {
  const sizes = axes.map(a => a.length), corners = new Map(), started = new Map();
  const cell = new Int32Array(axes.length), at = new Int32Array(axes.length), part = new Float64Array(axes.length), order = axes.map((_, a) => a);
  function keyOf(at) {
    let key = 0;
    for (let a = 0; a < at.length; a++) key = key * sizes[a] + at[a];
    return key;
  }
  // Solve a corner, or take up what was begun ahead of time.
  function* work(key, at) {
    let job = started.get(key) ?? solve(Array.from(at, (i, a) => axes[a][i]));
    if (typeof job?.next === 'function') {
      started.set(key, job);
      let step;
      while (!(step = job.next()).done) {
        yield;
        if (corners.has(key)) return;
      }
      started.delete(key);
      job = step.value;
    }
    corners.set(key, job);
  }
  function corner(at) {
    const key = keyOf(at);
    if (!corners.has(key)) {
      if (wanted) return void (wanted.has(solve) ? wanted.get(solve) : wanted.set(solve, new Map()).get(solve)).set(key, work(key, Int32Array.from(at)));
      for (const _ of work(key, at));
    }
    return corners.get(key);
  }
  function show(at, weight, visit) {
    const shape = corner(at);
    if (shape) visit(shape, weight);
  }
  // Every corner still to solve, the nearest to a pose first, handing back
  // after each short step.
  function* ahead(values) {
    let all = [[]];
    for (const size of sizes) all = all.flatMap(at => Array.from({ length: size }, (_, i) => [...at, i]));
    const away = at => Math.hypot(...at.map((i, a) => (axes[a][i] - values[a]) / Math.max(1, axes[a].at(-1) - axes[a][0]) * sizes[a]));
    for (const at of all.sort((p, q) => away(p) - away(q))) if (!corners.has(keyOf(at))) yield* work(keyOf(at), at);
  }
  // The solved shapes around a pose and their weights. Beyond the grid the
  // outermost shape holds, unless the axis closes on itself.
  function around(values, visit, near = 0) {
    // A movement goes furthest between two of the poses it is prepared from,
    // so shapes just out of reach of a pose are asked for as well.
    if (wanted && !near) for (let a = 0; a < axes.length; a++) for (const side of [-.08, .08]) {
      const beside = Array.from(values);
      beside[a] += side * (axes[a].at(-1) - axes[a][0]) / Math.max(1, sizes[a] - 1);
      around(beside, () => {}, 1);
    }
    for (let a = 0; a < axes.length; a++) {
      const knots = axes[a], v = values[a], closed = period[a];
      let i = 0;
      while (i < knots.length - (closed ? 1 : 2) && v > knots[i + 1]) i++;
      const next = i + 1 < knots.length ? knots[i + 1] : closed ? knots[0] + closed : Infinity;
      cell[a] = i;
      part[a] = Math.min(1, Math.max(0, (v - knots[i]) / (next - knots[i]) * (1 + 2 * snap) - snap));
      order[a] = a;
    }
    const step = a => { at[a] = (cell[a] + 1) % sizes[a]; };
    if (simplex) {
      // Walk from the near corner to the far one along the axes, the most
      // advanced first. This visits one corner more than there are axes.
      order.sort((a, b) => part[b] - part[a]);
      at.set(cell);
      for (let n = 0, held = 1; n <= axes.length; n++) {
        const rest = n < axes.length ? part[order[n]] : 0;
        if (held > rest) show(at, held - rest, visit);
        held = rest;
        if (n < axes.length) step(order[n]);
      }
      return;
    }
    for (let c = 0; c < 1 << axes.length; c++) {
      let weight = 1;
      at.set(cell);
      for (let a = 0; a < axes.length; a++) {
        const far = c >> a & 1;
        weight *= far ? part[a] : 1 - part[a];
        if (far) step(a);
      }
      if (weight) show(at, weight, visit);
    }
  }
  return {
    around, ahead,
    blend(values, out) {
      out.fill(0);
      around(values, (shape, weight) => { for (let k = 0; k < out.length; k++) out[k] += weight * shape[k]; });
      return out;
    },
    get solved() { return corners.size; },
  };
}

// The shapes that come up for the first time in what `run` does, each as a
// solver in short steps. Until then they are left out.
export function unsolved(run) {
  wanted = new Map();
  try {
    run();
    return [...wanted.values()].flatMap(jobs => [...jobs.values()]);
  } finally {
    wanted = null;
  }
}
