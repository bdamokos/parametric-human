// What changes with the weeks of a pregnancy, for the body and the solvers alike.
// All amounts are data: nothing here knows about meshes. Lengths are in metres on
// a figure of the base's height, angles in degrees, and the rest are shares or
// factors.
import { contract } from '../contract.mjs';
import { bellies } from './grown.mjs';

export const PREGNANT = 'pregnant';
export const { weeks: PREGNANCY_WEEKS, minAge: PREGNANCY_MIN_AGE } = contract.pregnancy;
const { families } = contract.pregnancy, [none, term] = PREGNANCY_WEEKS;

/** Weeks of pregnancy, checked. Only the body of an adult takes any, a woman's or a man's. */
export function readPregnancy(value, { family, kind, stage, age } = {}) {
  if (value === undefined) return 0;
  if (!Number.isFinite(value)) throw new TypeError('Expected a finite pregnancy in weeks');
  const weeks = value;
  if (weeks < none || weeks > term) throw new RangeError('Expected pregnancy from ' + none + ' to ' + term + ' weeks');
  if (!weeks) return 0;
  if (kind !== undefined && kind !== 'body') throw new RangeError('Only an adult can be pregnant, not a base of kind ' + kind);
  if (stage !== undefined && stage !== 'adult') throw new RangeError('Only an adult can be pregnant, not a base of stage ' + stage);
  if (family !== undefined && !families.includes(family)) throw new RangeError('A ' + family + ' base has no pregnancy, only ' + families.join(', '));
  if (age !== undefined && !(age >= PREGNANCY_MIN_AGE)) throw new RangeError('Expected age from ' + PREGNANCY_MIN_AGE + ' with pregnancy');
  return weeks;
}

const known = new WeakMap();
/** Remember the weeks of a figure for whoever has only its skeleton. */
export const setPregnancy = (skeleton, weeks) => { known.set(skeleton, weeks); bellies.set(skeleton, size(weeks)); };
/** Weeks of pregnancy of the figure with this skeleton, 0 for everybody else. */
export const pregnancyOf = skeleton => known.get(skeleton) ?? 0;

// A smooth curve through points, which never overshoots them (Fritsch and Carlson 1980).
function through(points) {
  const n = points.length, rise = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const slope = points.map((_, i) => !i || i === n - 1 || rise[i - 1] * rise[i] <= 0 ? 0 : 2 / (1 / rise[i - 1] + 1 / rise[i]));
  return x => {
    const k = Math.max(1, points.findIndex(([at], i) => i && x <= at)), [a, from] = points[k - 1], [b, to] = points[k], h = b - a, t = (x - a) / h, s = 1 - t;
    return s * s * ((1 + 2 * t) * from + t * h * slope[k - 1]) + t * t * ((1 + 2 * s) * to - s * h * slope[k]);
  };
}

// The womb stays behind the pubic bone until about week 12. It reaches the navel
// at 20 and the breastbone at 36. Then the head of the child sinks into the
// pelvis and the belly drops by some 2 cm.
const size = through([[0, 0], [6, .01], [12, .06], [16, .18], [20, .35], [28, .68], [34, .92], [38, 1], [40, 1]]);
const height = through([[0, .2], [12, .24], [20, .4], [28, .53], [35, .64], [40, .64]]);
const reach = through([[0, .6], [12, .68], [20, .88], [28, 1.06], [36, 1.26], [40, 1.26]]);
const sinks = through([[0, 0], [36, 0], [40, 1]]);
// Breasts grow from early on, most of it in the first half.
const breasts = through([[0, 0], [8, .2], [20, .6], [40, 1]]);
const LOWER = .085;

/**
 * Amounts for a number of weeks, or null without a pregnancy. `fundus` is where
 * the belly stands out most and `top` where it ends, as shares of the way from
 * the joint `pelvis` to `spine_03`. The chest of a male `family` stays as it is.
 */
export function pregnancyAmounts(weeks, { family } = {}) {
  if (!(readPregnancy(weeks) > 0)) return null;
  const belly = size(weeks), drop = sinks(weeks);
  return {
    weeks, stage: weeks / term, trimester: weeks < 14 ? 1 : weeks < 28 ? 2 : 3,
    belly, drop, fundus: height(weeks) - LOWER * drop, top: reach(weeks) - LOWER * drop,
    projection: .155 * belly, ribFlare: .011 * belly, hipFullness: .01 * belly, breastFullness: family === 'male' ? 0 : .014 * breasts(weeks),
    // The low back hollows to keep the load over the hips. Whitcome et al. 2007
    // measured 18 degrees more between the vertebrae; the outline of the back
    // shows a little less of it.
    lordosis: 14.5 * belly, pelvicTilt: 3.8 * belly,
    // Slower, wider and with less twist, as Foti et al. 2000 and Branco et al. 2013 describe it.
    // The body goes further over the foot that carries it: McCrory et al. 2014.
    gait: { speedFactor: 1 - .12 * belly, stanceWidthAdd: .035 * belly, stepWidthAdd: .022 * belly, twistScale: 1 - .32 * belly, transferAdd: .003 * belly, swayScale: 1 + .19 * belly },
    sitting: { kneeOpenAdd: 6 * belly, trunkLeanScale: 1 - .22 * belly, durationScale: 1 + .18 * belly },
  };
}
