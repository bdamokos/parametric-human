// How somebody feels shows in how they walk. A mood changes the pace, the
// share of step and beat in it, the trunk, shoulders, head and arms. What the
// feet do on the ground stays with the planner, so a mood goes together with
// any ground, age, load or weaker leg. Sources: docs/walking.md.
//
// Shares, 1 for no change:
//   speed    of the comfortable pace      step    length of a step at that pace
//   swing    of the arms                  turn    of shoulders and hips against each other
//   strike   how far the toes come up as the heel lands, and the heel as it leaves
//   sway     of the hips from side to side
//   uneven   of the variation from step to step
// Added, in degrees:
//   lean     trunk forward                head    face down
//   lift     shoulders up                 round   shoulders forward
//   bend     elbows bent                  fold    forearms turned in over the front of the body
//   tuck     upper arms held to the ribs  soft    knees kept bent
//   yield    knee as the weight comes on  tip     top of the pelvis back
// Added, in per cent:
//   grip     fingers closed towards a loose fist
const SHARES = ['speed', 'step', 'swing', 'turn', 'strike', 'sway', 'uneven'];
const ANGLES = ['lean', 'head', 'lift', 'round', 'bend', 'fold', 'tuck', 'soft', 'yield', 'tip', 'grip'];
const define = values => Object.freeze({ ...Object.fromEntries(SHARES.map(key => [key, 1])), ...Object.fromEntries(ANGLES.map(key => [key, 0])), ...values });

export const WALKING_MOODS = Object.freeze({
  tired: define({ speed: .66, step: .93, swing: 0.65, turn: .8, strike: .6, sway: 1.35, uneven: 1.5, lean: 19, head: 8, lift: -4, round: 15, bend: -5, soft: 10, yield: 4, tip: 6 }),
  hurried: define({ speed: 1.36, step: .97, swing: 1.1, turn: 1.15, lean: 15, head: -5, lift: 1.5, bend: 42, yield: 1, grip: 85 }),
  cold: define({ speed: 1.08, step: .82, swing: .22, turn: .5, strike: .8, sway: .85, lean: 8, head: 11, lift: 15, round: 13, bend: 86, fold: 36, soft: 4, tip: 2, grip: 100 }),
  relaxed: define({ speed: .84, step: 1.03, swing: 1.5, turn: 1.45, sway: 1.35, uneven: 1.2, lean: -9, head: 1, lift: -5, round: 2, bend: -8, soft: 3, tip: 7 }),
  confident: define({ speed: 1.1, step: 1.1, swing: 1.55, turn: 1.35, strike: 1.05, lean: -8, head: -8, lift: 1, round: -14, bend: 5, tuck: -6, yield: 1.5, tip: -2, grip: 30 }),
  sad: define({ speed: .74, step: .86, swing: .2, turn: .45, strike: .8, sway: 1.2, lean: 6, head: 25, lift: 2, round: 15, bend: 2, tuck: 3, yield: -2, tip: 1 }),
});
// However moods add up, a body goes no further than this.
const MOST = { speed: [.5, 1.6], step: [.7, 1.12], swing: [0, 1.6], turn: [.2, 1.6], strike: [.5, 1.1], sway: [.7, 1.5], uneven: [.5, 2.5],
  lean: [-9, 22], head: [-8, 30], lift: [-5, 18], round: [-14, 20], bend: [-8, 95], fold: [0, 50], tuck: [-8, 8], soft: [0, 10], yield: [-3, 6], tip: [-3, 7], grip: [0, 100] };

// 'cold', or how much of each: { tired: .6, cold: .4 }. Amounts run from 0 to
// 1 each and need not add up to one: somebody can be both at once. Returns
// what all of them ask for, or null for nothing.
export function readMood(mood) {
  if (mood == null) return null;
  const parts = typeof mood === 'string' ? { [mood]: 1 } : mood;
  if (typeof parts !== 'object' || Array.isArray(parts)) throw new TypeError('Expected a mood as a name or as { name: amount }');
  const sum = { ...define({}) };
  let any = false;
  for (const [name, amount] of Object.entries(parts)) {
    const own = Object.hasOwn(WALKING_MOODS, name) && WALKING_MOODS[name];
    if (!own) throw new RangeError(`Unknown mood ${name}. Expected ${Object.keys(WALKING_MOODS).join(', ')}`);
    if (!(amount >= 0 && amount <= 1)) throw new RangeError(`Expected ${name} from 0 to 1`);
    any ||= amount > 0;
    for (const key of SHARES) sum[key] *= own[key] ** amount;
    for (const key of ANGLES) sum[key] += own[key] * amount;
  }
  if (!any) return null;
  for (const key in sum) sum[key] = Math.min(MOST[key][1], Math.max(MOST[key][0], sum[key]));
  // Forearms turn in only once the elbows bring the hands up to the belly.
  const up = Math.min(1, Math.max(0, (sum.bend - 45) / 37));
  sum.fold *= up * up * (3 - 2 * up);
  return sum;
}

// The pelvis stays level, so the upper back leans this much for each degree by
// which a load leans the whole trunk.
export const SPINE = 1.5;

// Whoever hangs forward already is over part of the load, so both together lean
// less than their sum. `mood` and `load` are the leans of the upper back. Returns
// what is left of either.
export const sharedLean = (mood, load) => mood * load > 0 ? Math.hypot(mood, load) / Math.abs(mood + load) : 1;

// The profile of a walk in a mood.
export function moodyGait(gait, mood) {
  if (!mood) return gait;
  return { ...gait,
    stepLength: gait.stepLength * mood.step,
    heelStrike: gait.heelStrike * mood.strike, toeOff: gait.toeOff * mood.strike,
    // The hips drop and turn less in a body that holds itself together.
    pelvis: gait.pelvis * mood.turn, thorax: gait.thorax * mood.turn, obliquity: gait.obliquity * mood.turn ** .5,
    shoulder: gait.shoulder * mood.swing, elbow: gait.elbow * mood.swing,
    loading: gait.loading + mood.yield + mood.soft, soft: gait.soft + mood.soft,
    lean: gait.lean + mood.lean, sway: gait.sway * mood.sway,
    head: mood.head, lift: mood.lift, round: mood.round, bend: mood.bend, fold: mood.fold, tuck: mood.tuck, tip: mood.tip, grip: mood.grip,
  };
}
