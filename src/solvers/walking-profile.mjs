// How a person walks at a given speed. Shape parameters use dimensionless
// speed, geometry uses metres. Keep these choices out of the leg solver.
import { pregnancyAmounts } from '../shared/pregnancy.mjs';
import { grownShare, naturalSpeed } from './walker.mjs';

export { naturalSpeed };

// Children walk a little faster than adults for their legs, with longer steps.
// Leg length stands for age: [leg, step / leg] at comfortable pace for ages
// 5-6, 7-8, 9-10 and 11-13, from Voss et al. (2020), table 2.
const childSteps = [[.503, .984], [.583, .943], [.663, .905], [.752, .878]];
function childStep(length) {
  const k = Math.max(1, childSteps.findIndex(([leg], i) => leg >= length || i === childSteps.length - 1));
  const [[a, low], [b, high]] = [childSteps[k - 1], childSteps[k]];
  return low + (high - low) * Math.min(1, Math.max(0, (length - a) / (b - a)));
}

// `caution` from 0 to 1 is the careful walk of ice, darkness or poor balance:
// shorter steps, a flatter foot, longer on both feet. A `profile` between 0, a
// child, and 1, an adult, is the walk of a teenager. `pregnancy` in weeks keeps
// both feet down longer, turns pelvis and chest less and goes further from side to side.
export function walkingProfile(length, speed, { caution = 0, profile = 'adult', pregnancy = 0 } = {}) {
  const grown = grownShare(profile), ownStep = grown === 1 ? .78 : grown === 0 ? childStep(length) : childStep(length) + (.78 - childStep(length)) * grown;
  const ratio = speed / naturalSpeed(length, profile);
  const pace = Math.min(1.4, Math.max(.35, ratio));
  const stepScale = Math.min(1.14, Math.max(.52, Math.sqrt(ratio)));
  const pushScale = Math.min(1, stepScale) ** .4;
  const carried = pregnancyAmounts(pregnancy)?.gait, twist = carried?.twistScale ?? 1;
  return {
    // Share of a step on each side of the double-support midpoint: longer
    // on both feet the slower the walk.
    transfer: .13 + .08 * (1 - pace) + .04 * caution + (carried?.transferAdd ?? 0),
    stepLength: ownStep * length * stepScale,
    stepScale,
    // Short steps delay heel rise and need less push at toe-off.
    pushExponent: 2.4 / stepScale ** .8 * (1 - .25 * caution),
    pace,
    // Peak angles in degrees. The ankle value is the absolute foot
    // inclination to the floor, not the angle relative to the tibia.
    heelStrike: (12 + 5.5 * pace) * (1 - .7 * caution),
    toeOff: (42 + 19 * pace) * pushScale * (1 - .2 * caution),
    loading: 17.5 + 11 * (pace - 1) + 4 * caution,
    preSwing: 37 + 9 * (pace - 1) - 4 * caution,
    swing: 60 + 9 * (pace - 1) + 3 * caution,
    obliquity: (3.6 + 1.8 * (pace - 1)) * (1 - .7 * caution),
    pelvis: (2 + 3 * pace) * (1 - .7 * caution) * twist,
    thorax: (2 + 2 * pace) * (1 - .5 * caution) * twist,
    elbow: 1,
    shoulder: (5 + 10 * pace) * (1 - .4 * caution),
    lean: 7 * caution,
    // Knees kept a little bent and arms held out, ready for a slip.
    soft: 9 * caution,
    guard: caution,
    // 1 on level ground, down to 0 beside the edge of a stair, filled in per step.
    level: 1,
    // Lean of the trunk over a leg that is spared, filled in per step.
    limp: 0,
    // Share of the usual sway, and what a mood adds. See walking-mood.mjs.
    sway: carried?.swayScale ?? 1, head: 0, lift: 0, round: 0, bend: 0, fold: 0, tuck: 0, tip: 0, grip: 0,
  };
}

// Between two steps the walk changes from one into the other.
export function mixGait(a, b, t) {
  if (a === b || t <= 0) return a;
  if (t >= 1) return b;
  const gait = {};
  for (const key in a) gait[key] = a[key] + (b[key] - a[key]) * t;
  return gait;
}
