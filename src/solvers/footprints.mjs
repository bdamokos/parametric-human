// The marks a walk leaves in soft ground, at any moment of the route.
const smooth = x => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const outlines = new WeakMap();
// Left and right edge of a sole, every centimetre from heel to toe.
function outline(sole) {
  if (outlines.has(sole)) return outlines.get(sole);
  const n = Math.ceil((sole.front - sole.back) / .01) + 1;
  const rows = Array.from({ length: n }, (_, i) => {
    const z = sole.back + .01 * i;
    let lo = Infinity, hi = -Infinity, near = Infinity;
    // Reach further along a sole drawn with few points.
    for (let reach = .016; lo > hi; reach *= 2) for (const q of sole.points) if (Math.abs(q.z - z) < reach) {
      lo = Math.min(lo, q.x);
      hi = Math.max(hi, q.x);
      near = Math.min(near, q.r);
    }
    return { lo: lo - .006, hi: hi + .006, r: near };
  });
  outlines.set(sole, rows);
  return rows;
}

// Every print so far: where the foot stood, how it lay and how deep it went.
export function footprintsAt(plan, time) {
  if (!plan.ground) return [];
  const { steps } = plan, prints = [], seen = new Set();
  const add = (side, foot, land, lift, press) => {
    if (seen.has(foot) || time < land) return;
    seen.add(foot);
    const depth = foot.rest.sink * press, dig = .3 * foot.rest.sink * smooth((time - lift) / .2 + 1);
    if (depth > 1e-5) prints.push({ side, x: foot.position.x, z: foot.position.z, yaw: foot.yaw, height: foot.rest.height, across: foot.rest.across, along: foot.rest.along, depth, dig });
  };
  if (steps.length) for (const [side, foot] of [[steps[0].side, steps[0].from], [steps[0].side === 'left' ? 'right' : 'left', steps[0].support]]) add(side, foot, -Infinity, steps.find(s => s.from === foot)?.lift ?? Infinity, 1);
  else for (const side of ['left', 'right']) add(side, plan.feet[side], -Infinity, Infinity, 1);
  for (const step of steps) add(step.side, step.to, step.land, steps.find(s => s.from === step.to)?.lift ?? Infinity, smooth((time - step.land) / (.3 * step.duration)));
  return prints;
}

// Press the prints into a mesh of the ground. `rest` holds its points in
// world space as xyz triples, `out` receives them. What is pushed down also
// wells up a little round the edge.
export function pressFootprints(plan, time, rest, out = rest.slice()) {
  out.set(rest);
  const reach = .05;
  for (const print of footprintsAt(plan, time)) {
    const sole = plan.soles[print.side], rows = outline(sole), c = Math.cos(print.yaw), s = Math.sin(print.yaw);
    const far = Math.max(sole.front, -sole.back) + reach;
    for (let i = 0; i < rest.length; i += 3) {
      const dx = rest[i] - print.x, dz = rest[i + 2] - print.z;
      if (dx * dx + dz * dz > far * far) continue;
      const u = dx * c + dz * s, v = -dx * s + dz * c, k = (v - sole.back) / .01;
      const row = rows[Math.min(rows.length - 1, Math.max(0, Math.round(k)))];
      const beyond = Math.max(sole.back - v, v - sole.front, 0), aside = Math.max(row.lo - u, u - row.hi, 0), away = Math.hypot(beyond, aside);
      if (away > reach) continue;
      const floor = print.height + print.across * u + print.along * v - print.depth - print.dig * smooth((v - .5 * sole.ball) / (.6 * sole.ball)) + row.r;
      const wall = smooth(away / .014), rim = .16 * print.depth * smooth(away / .014) * (1 - smooth((away - .014) / (reach - .014)));
      out[i + 1] = Math.min(out[i + 1] + rim, floor + (rest[i + 1] + rim - floor) * wall);
    }
  }
  return out;
}
