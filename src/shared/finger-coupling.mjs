// Fingers do not move alone. Their long tendons cross the wrist, so a loose
// hand curls as the wrist bends back and opens as it drops, and tendons and
// muscles of neighbours are joined, so a finger that bends takes them along.
// Angles are in radians and in the order of a hand model's `angles`.
import { Quaternion, Vector3 } from 'three';
import { FINGERS } from './hand-model.mjs';

const { max, min } = Math, DEG = Math.PI / 180;
const bends = ['mcp', 'pip', 'dip'];
const add = (values, { index, low, high }, more) => {
  const now = values[index];
  // An angle that is past its limit already goes no further.
  values[index] = min(max(high, now), max(min(low, now), now + more));
};

// Flexion for each degree by which the wrist bends back, from the passive hands
// of 50 people between 60 degrees either way, where it is close to a straight
// line (Su et al. 2005, Clin Biomech, doi.org/10.1016/j.clinbiomech.2005.01.002).
const PASSIVE = { mcp: .3, pip: .425, dip: .158 }, WRIST = 60;

/** How much further each joint of a loose finger bends once the wrist is bent back by `extension`, all in degrees. */
export function looseCurl(extension) {
  const back = max(-WRIST, min(WRIST, extension));
  return { mcp: PASSIVE.mcp * back, pip: PASSIVE.pip * back, dip: PASSIVE.dip * back };
}

/** The angles of a loose hand whose wrist bends back by `extension`. */
export function looseFingers(model, values, extension) {
  if (!extension) return values;
  const out = Float64Array.from(values), curl = looseCurl(extension / DEG);
  for (const digit of FINGERS) for (const name of bends) {
    const angle = model.find[digit + '.' + name];
    if (angle) add(out, angle, curl[name] * DEG);
  }
  return out;
}

const dir = new Vector3(), palm = new Vector3(), swing = new Quaternion();
/**
 * How far the wrist bends back. `along` and `normal` point along the straight
 * hand and out of its palm, and `turn` takes the hand from there. Bending
 * towards the thumb or the little finger does not count.
 */
export function wristExtension(along, normal, turn) {
  dir.copy(along).applyQuaternion(turn);
  palm.copy(normal).applyQuaternion(turn).applyQuaternion(swing.setFromUnitVectors(dir, along));
  const cos = max(-1, min(1, dir.dot(along)));
  dir.addScaledVector(along, -cos);
  const sin = dir.length();
  return sin < 1e-9 ? 0 : -Math.acos(cos) * dir.dot(palm) / sin;
}

// How far a finger goes along with a neighbour that bends, as a share of that
// bend. The middle finger follows the index by .26 in the young and .47 at 68 to
// 84 years (van Beek et al. 2019, Exp Brain Res, doi.org/10.1007/s00221-019-05487-1),
// here between 25 and 76. Little and ring finger depend on each other the most;
// their share and that of the next finger but one are our choice.
const INDEX = [.26, .47], YEARS = [25, 76], OUTER = .45, NEXT = .1;
function dragged(a, b, age) {
  const apart = Math.abs(a - b);
  if (apart > 1) return apart === 2 ? NEXT : 0;
  if (min(a, b)) return OUTER;
  return INDEX[0] + (INDEX[1] - INDEX[0]) * max(0, min(1, (age - YEARS[0]) / (YEARS[1] - YEARS[0])));
}

/**
 * One finger, `digit`, bends from the hand `from` to the hand `to`: the other
 * fingers of `to` go along by their share of each joint. `age` is in years.
 * Fingers in `held` hold or touch something and keep their place. The thumb
 * goes its own way.
 */
export function dragNeighbours(model, from, to, digit, { age = YEARS[0], held = [] } = {}) {
  const mover = FINGERS.indexOf(digit), out = Float64Array.from(to);
  if (mover < 0) return out;
  FINGERS.forEach((name, i) => {
    const share = i === mover || held.includes(name) ? 0 : dragged(mover, i, age);
    if (share) for (const bend of bends) {
      const lead = model.find[digit + '.' + bend], angle = model.find[name + '.' + bend];
      if (lead && angle) add(out, angle, share * (to[lead.index] - from[lead.index]));
    }
  });
  return out;
}
