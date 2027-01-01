let wanted = null, hurry = false;

// A solver may be a generator, which goes on in small steps. A step hands back
// nothing when there is more to do, or a promise while it waits for a worker.
// Whoever needs the shape at once finishes it here and now: `hurried` tells the
// solver not to wait. The same goes for whoever comes back before the promise
// has settled, as a plain loop does: it would never hear from a worker.
export const hurried = () => hurry;
export function finish(work) {
  const before = hurry;
  hurry = true;
  try {
    let step;
    while (!(step = work.next()).done);
    return step.value;
  } finally {
    hurry = before;
  }
}

// The same work, just as hurried, in short steps.
export function* hurrying(work) {
  try {
    for (;;) {
      const before = hurry;
      let step;
      hurry = true;
      try { step = work.next(); } finally { hurry = before; }
      if (step.done) return step.value;
      yield;
    }
  } finally {
    work.return();
  }
}

// What a call hands back, which may take short steps to make.
export function* made(work) {
  return typeof work?.next === 'function' ? yield* work : work;
}

// A pose in short steps, where nobody else touches the figure meanwhile.
export const poseInSteps = ({ setPose }, entry) => made(setPose.inSteps ? setPose.inSteps(entry) : setPose(entry));

// The rows of a picture, some fifty thousand texels at a time.
export function* rows(height, visit, width = height) {
  const most = Math.max(1, Math.floor(49152 / width));
  for (let y = 0; y < height; y++) {
    if (y && y % most === 0) yield;
    visit(y);
  }
}

// The same work with each of its steps done by `run`.
export function* within(run, work) {
  for (;;) {
    const step = run(() => work.next());
    if (step.done) return step.value;
    yield step.value;
  }
}

// Remembers what a job waits for until that has settled.
function waits(job, promise) {
  const until = job.until = promise.then(() => { if (job.until === until) job.until = null; });
}

// Work that several may ask for. The next one takes it up from where it is, or
// waits for the same worker.
export function* shared(begun, key, begin) {
  if (!begun.has(key)) begun.set(key, { work: begin(), until: null });
  const job = begun.get(key);
  while (job.work) {
    const { until } = job;
    if (until && !hurry) {
      yield until;
      if (job.until !== until) continue;
    }
    job.until = null;
    let step;
    try { step = job.work.next(); } catch (error) {
      begun.delete(key);
      throw error;
    }
    if (step.done) Object.assign(job, { work: null, value: step.value });
    else if (step.value) waits(job, step.value);
    else yield;
  }
  begun.delete(key);
  return job.value;
}

// Several pieces of work, a few open at a time. The first that does not wait
// takes the next step, so without workers they are done one after the other.
export function* together(works, most = 8) {
  const rest = works[Symbol.iterator](), open = [];
  for (let more = true; ;) {
    while (more && open.length < most) {
      const { done, value } = rest.next();
      if (done) more = false;
      else open.push({ work: value, until: null });
    }
    if (!open.length) return;
    const free = () => open.find(({ until }) => !until || hurry);
    let job = free();
    if (!job) {
      yield Promise.race(open.map(({ until }) => until));
      job = free() ?? open[0];
    }
    job.until = null;
    const { done, value } = job.work.next();
    if (done) open.splice(open.indexOf(job), 1);
    else if (value) waits(job, value);
    yield;
  }
}

// Notes a shape that is not solved yet for whoever only asks what is missing,
// as a solver in short steps. False while the shape itself is asked for.
export function missing(owner, key, solve) {
  if (!wanted) return false;
  if (!wanted.has(owner)) wanted.set(owner, new Map());
  wanted.get(owner).set(key, solve());
  return true;
}

// Whether somebody only asks what is missing just now.
export const asked = () => !!wanted;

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
    if (corners.has(key)) return;
    const shape = yield* shared(started, key, function* () {
      const shape = solve(Array.from(at, (i, a) => axes[a][i]));
      return typeof shape?.next === 'function' ? yield* shape : shape;
    });
    if (!corners.has(key)) corners.set(key, shape);
  }
  function corner(at) {
    const key = keyOf(at);
    if (!corners.has(key)) {
      if (missing(solve, key, () => work(key, Int32Array.from(at)))) return;
      finish(work(key, at));
    }
    return corners.get(key);
  }
  function show(at, weight, visit) {
    const shape = corner(at);
    if (shape) visit(shape, weight);
  }
  // Every corner still to solve, the nearest to a pose first, in short steps.
  function* ahead(values) {
    let all = [[]];
    for (const size of sizes) all = all.flatMap(at => Array.from({ length: size }, (_, i) => [...at, i]));
    const away = at => Math.hypot(...at.map((i, a) => (axes[a][i] - values[a]) / Math.max(1, axes[a].at(-1) - axes[a][0]) * sizes[a]));
    yield* together(all.sort((p, q) => away(p) - away(q)).filter(at => !corners.has(keyOf(at))).map(at => work(keyOf(at), at)));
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
    // Solve what one pose needs, in short steps.
    * ready(values) { yield* together(unsolved(() => around(values, () => {}, 1))); },
    blend(values, out) {
      out.fill(0);
      around(values, (shape, weight) => { for (let k = 0; k < out.length; k++) out[k] += weight * shape[k]; });
      return out;
    },
    get solved() { return corners.size; },
  };
}

// The shapes that come up for the first time in what `run` does, each as a
// solver in short steps. Until then they are left out. Once one is missing,
// what rests on it has to wait and can be spared: `incomplete` tells.
export const incomplete = () => Boolean(wanted?.size);
export function unsolved(run) {
  const before = wanted;
  wanted = new Map();
  try {
    run();
    return [...wanted.values()].flatMap(jobs => [...jobs.values()]);
  } finally {
    wanted = before;
  }
}
// The same for work in short steps. Whatever happens between them is not asked for.
export function* asking(work) {
  const jobs = new Map();
  for (;;) {
    let step;
    wanted = jobs;
    try { step = work.next(); } finally { wanted = null; }
    if (step.done) return [...jobs.values()].flatMap(jobs => [...jobs.values()]);
    yield step.value;
  }
}
