// A rail choice is made once per flight. The tread numbers count changes of
// level, so a walker bringing both feet onto each tread counts it only once.
import { draw, keyOf } from '../shared/seeded.mjs';

// A route may cross a kerb or other flights before it gets to this rail.
// Project successive footfalls onto the rail in plan. A riser belongs to
// the sloping piece it crosses in the same direction of ascent or descent.
// For a level rail use its whole extent.
export function railTreads({ steps, legLength }, { list }) {
  const pieces = list.slice(1).map((b, i) => {
    const a = list[i], dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
    return { a, dx, dz, length, rise: b.y - a.y };
  }).filter(p => p.length > 1e-6);
  const slopes = pieces.filter(p => Math.abs(p.rise) > .05 * p.length);
  return steps.filter((step, i) => {
    if (!(Math.abs(step.ledge) > .06)) return false;
    const from = (steps[i - 1]?.to ?? step.from).position, to = step.to.position;
    return (slopes.length ? slopes : pieces).some(({ a, dx, dz, length, rise }) => {
      const along = p => ((p.x - a.x) * dx + (p.z - a.z) * dz) / length;
      const u = along(from), v = along(to);
      if (Math.max(u, v) < 0 || Math.min(u, v) > length) return false;
      if (slopes.length && (v - u) * rise * step.ledge <= 0) return false;
      const across = p => Math.abs((p.x - a.x) * dz - (p.z - a.z) * dx) / length;
      return Math.min(across(from), across(to)) <= legLength;
    });
  });
}

export function needsSupport({ age = 30, weaker, strength = 2, balance = 1 } = {}, down) {
  return !!weaker || strength < 1.1 || balance < .7 || down && age >= 75;
}

export function railUse({ steps, walker = {} }, policy, seed) {
  if (policy === 'hold' || policy === 'off') return policy;
  const flight = steps.filter(s => Math.abs(s.ledge) > .06), count = flight.length;
  if (policy !== 'auto') {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy) ||
        !('from' in policy || 'to' in policy) || Object.keys(policy).some(key => key !== 'from' && key !== 'to'))
      throw new TypeError("Expected rail 'auto', 'hold', 'off' or { from, to } in tread numbers");
    const { from = 1, to = count } = policy;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > to || to > count)
      throw new RangeError('Expected an inclusive range of treads from 1 to ' + count);
    return { from, to };
  }
  if (!count) return 'hold';
  const { age = 30, balance = 1 } = walker, down = flight.some(s => s.ledge < 0);
  if (needsSupport(walker, down)) return 'hold';

  // These are animation choices. With a longer climb a walker who started
  // unaided can tire. A steady walker may let go a few treads from the end.
  const key = keyOf(seed, 94), late = Math.max(0, (age - 40) / 45);
  const steep = Math.min(1, Math.abs(flight[0].grade) / .75);
  const load = Math.max(0, ...flight.map(s => 1 - (s.load?.pace ?? 1)));
  const need = .08 + .14 * steep + .34 * late + .45 * (1 - balance) + .3 * load + (down ? .18 : 0);
  const fatigue = Math.min(.38, Math.max(0, count - 3) * .022 * (1 + late + load));
  const choice = draw(key, 0);
  if (choice >= need + fatigue) return 'off';
  if (count < 4) return 'hold';
  const change = 2 + Math.floor(draw(key, 1) * (count - 3));
  if (choice >= need) return { from: change + 1, to: count };
  if (draw(key, 2) > .7 + .28 * late) return { from: 1, to: change };
  return 'hold';
}
