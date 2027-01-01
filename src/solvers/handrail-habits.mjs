// A rail choice is made once per flight. The tread numbers count changes of
// level, so a walker bringing both feet onto each tread counts it only once.
import { draw, keyOf } from '../shared/seeded.mjs';

// A route may cross a kerb or other flights before it gets to this rail.
// Find the edge between the planted feet. A foot can land beside a rail
// even though the kerb it just cleared was before the rail.
function riserAt({ support, to }, ground) {
  const halfway = (support.rest.height + to.rest.height) / 2;
  const up = to.rest.height > support.rest.height;
  const p = support.position.clone();
  let lo = 0, hi = 1;
  for (let k = 0; k < 12; k++) {
    const t = (lo + hi) / 2;
    p.lerpVectors(support.position, to.position, t);
    if ((ground.height(p.x, p.z) < halfway) === up) lo = t;
    else hi = t;
  }
  return p;
}

// A riser belongs to the sloping piece beside it that rises or falls
// in the same direction.
// For a level rail use its whole extent.
export function railTreads({ steps, ground, legLength }, { list }) {
  const pieces = list.slice(1).map((b, i) => {
    const a = list[i], dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
    return { a, dx, dz, length, rise: b.y - a.y };
  }).filter(p => p.length > 1e-6);
  const slopes = pieces.filter(p => Math.abs(p.rise) > .05 * p.length);
  return steps.filter(step => {
    if (!(Math.abs(step.ledge) > .06)) return false;
    const from = step.support.position, to = step.to.position, edge = riserAt(step, ground);
    return (slopes.length ? slopes : pieces).some(({ a, dx, dz, length, rise }) => {
      const along = ((edge.x - a.x) * dx + (edge.z - a.z) * dz) / length;
      // Include a riser right at the end of the piece, within the search precision.
      if (along < -.0005 || along > length + .0005) return false;
      const travel = (to.x - from.x) * dx + (to.z - from.z) * dz;
      if (slopes.length && travel * rise * step.ledge <= 0) return false;
      return Math.abs((edge.x - a.x) * dz - (edge.z - a.z) * dx) / length <= legLength;
    });
  });
}

export function needsSupport({ age = 30, weaker, strength = 2, balance = 1 } = {}, down, stairs) {
  return !!stairs || !!weaker || strength < 1.1 || balance < .7 || down && age >= 75;
}

export function railUse({ steps, walker = {}, stairs }, policy, seed) {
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
  if (needsSupport(walker, down, stairs)) return 'hold';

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
