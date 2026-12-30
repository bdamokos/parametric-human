// How somebody in a wheelchair, a power chair or on a scooter gets from place
// to place, for planners that only need the floor it takes. Yaws in radians to
// the right from +Z.
const { abs, atan2, cos, hypot, max, min, sin, sqrt } = Math;
const wrap = a => atan2(sin(a), cos(a));

// Corners as the arcs of a wide enough turn, every few centimetres a point.
function rounded(points, radius) {
  const out = [points[0]];
  points.slice(1).forEach((p, i) => {
    const a = points[i], next = points[i + 2], far = hypot(p.x - a.x, p.z - a.z) || 1;
    const cut = next ? min(radius, .45 * far, .45 * hypot(next.x - p.x, next.z - p.z)) : 0;
    const from = { x: p.x + (a.x - p.x) * cut / far, z: p.z + (a.z - p.z) * cut / far }, last = out.at(-1), rest = hypot(from.x - last.x, from.z - last.z);
    for (let k = 1, n = max(1, Math.ceil(rest / .05)); k <= n; k++) out.push({ x: last.x + (from.x - last.x) * k / n, z: last.z + (from.z - last.z) * k / n });
    if (!cut) return;
    const on = hypot(next.x - p.x, next.z - p.z), to = { x: p.x + (next.x - p.x) * cut / on, z: p.z + (next.z - p.z) * cut / on };
    for (let k = 1; k <= 12; k++) {
      const u = k / 12, v = 1 - u;
      out.push({ x: v * v * from.x + 2 * u * v * p.x + u * u * to.x, z: v * v * from.z + 2 * u * v * p.z + u * u * to.z });
    }
  });
  return out.filter((p, i) => !i || hypot(p.x - out[i - 1].x, p.z - out[i - 1].z) > 1e-6);
}

/**
 * Turn on the spot, roll along, turn on the spot. `pace(s)` is a share of
 * `speed` along the way. With `rolling`, the ride starts at full pace. `swing`
 * is the fastest turn on the way in radians a second: it slows down for corners.
 */
export function planRide({ startPos, startYaw = 0, targetPos = startPos, targetYaw, waypoints = [], speed = 1.1, acceleration = .7, turning = 1.2, radius = .7, pace = () => 1, rolling = false, swing }) {
  const points = rounded([startPos, ...waypoints, targetPos], radius), at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  const length = at.at(-1), heading = i => atan2(points[i].x - points[i + 1].x, points[i + 1].z - points[i].z);
  // A few centimetres back or aside are rolled without turning for them.
  const short = length < .06, first = short ? startYaw : heading(0), final = targetYaw ?? (short ? startYaw : heading(points.length - 2));
  const turn = (a, b) => abs(wrap(b - a)) < .02 ? 0 : max(.4, 1.9 * abs(wrap(b - a)) / turning), before = rolling ? 0 : turn(startYaw, first), last = short ? startYaw : heading(points.length - 2), after = turn(last, final);
  const place = s => {
    let lo = 0, hi = at.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (at[mid] <= s) lo = mid; else hi = mid;
    }
    const u = at.length > 1 ? min(1, (s - at[lo]) / (at[hi] - at[lo])) : 0, a = points[lo], b = points[hi] ?? a;
    // The heading runs from the middle of one piece to the middle of the next.
    const own = short ? startYaw : heading(lo), other = short ? own : u < .5 ? heading(max(0, lo - 1)) : heading(min(at.length - 2, lo + 1));
    return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, yaw: own + wrap(other - own) * abs(u - .5) };
  };
  // Seconds at each centimetre or so of the way.
  const pass = (step, turning = () => 0) => {
    const N = max(2, Math.ceil(length / step)), clock = [0], fast = Array.from({ length: N + 1 }, (_, i) => {
      const s = length * i / N, near = max(0, min(rolling ? Infinity : s, length - s));
      return max(.03, min(speed * pace(s), sqrt(2 * acceleration * near)));
    });
    const turns = Array.from({ length: N }, (_, i) => turning(length * i / N, length * (i + 1) / N));
    turns.forEach((long, i) => long && [i, i + 1].forEach(k => (fast[k] = min(fast[k], max(.01, length / N / long)))));
    if (turns.some(Boolean)) {
      for (let i = 1; i <= N; i++) fast[i] = min(fast[i], sqrt(fast[i - 1] ** 2 + 2 * acceleration * length / N));
      for (let i = N; i--;) fast[i] = min(fast[i], sqrt(fast[i + 1] ** 2 + 2 * acceleration * length / N));
    }
    if (length > 1e-6) for (let i = 1; i <= N; i++) clock.push(clock[i - 1] + max(2 * length / N / (fast[i - 1] + fast[i]), turns[i - 1]));
    return { N, clock };
  };
  let { N, clock } = pass(.02);
  if (swing && !short) {
    // Corners that would be taken too fast get the time that their turn needs.
    const turned = (a, b) => abs(wrap(place(b).yaw - place(a).yaw)) / swing, step = length / N;
    if (clock.some((t, i) => i && turned(step * (i - 1), step * i) > t - clock[i - 1])) ({ N, clock } = pass(.0015, turned));
  }
  const rolled = clock.at(-1), duration = before + rolled + after, ease = x => x * x * (3 - 2 * x);
  return {
    kind: 'ride', duration, targetPos: { ...points.at(-1) }, targetYaw: final, arrival: { start: before + rolled }, distance: length,
    sample(t) {
      if (t <= before) return { ...points[0], yaw: startYaw + wrap(first - startYaw) * (before ? ease(max(0, t) / before) : 1) };
      if (t >= before + rolled) return { ...points.at(-1), yaw: last + wrap(final - last) * (after ? ease(min(1, (t - before - rolled) / after)) : 1) };
      let lo = 0, hi = clock.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (clock[mid] <= t - before) lo = mid; else hi = mid;
      }
      return place(length / N * (lo + (t - before - clock[lo]) / (clock[hi] - clock[lo])));
    },
  };
}
