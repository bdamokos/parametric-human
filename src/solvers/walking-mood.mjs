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
const SHARES = ['speed', 'step', 'swing', 'turn', 'strike', 'sway', 'uneven'];
const ANGLES = ['lean', 'head', 'lift', 'round', 'bend', 'fold', 'tuck', 'soft', 'yield', 'tip'];
const define = values => Object.freeze({ ...Object.fromEntries(SHARES.map(key => [key, 1])), ...Object.fromEntries(ANGLES.map(key => [key, 0])), ...values });

export const WALKING_MOODS = Object.freeze({
  tired: define({ speed: .68, step: .97, swing: .55, turn: .7, strike: .72, sway: 1.25, uneven: 1.5, lean: 8, head: 17, lift: -3, round: 12, bend: -4, soft: 6, yield: 3, tip: 5 }),
  hurried: define({ speed: 1.36, step: .97, swing: 1.2, turn: 1.15, lean: 6, head: 1, lift: 1.5, bend: 30, yield: 1 }),
  cold: define({ speed: 1.08, step: .82, swing: .22, turn: .5, strike: .8, sway: .85, lean: 5, head: 11, lift: 15, round: 13, bend: 86, fold: 36, soft: 4, tip: 2 }),
  relaxed: define({ speed: .86, step: 1.01, swing: 1.15, turn: 1.25, sway: 1.15, uneven: 1.2, lean: -2, head: -1, lift: -2, bend: -2, tip: 2 }),
  confident: define({ speed: 1.1, step: 1.07, swing: 1.35, turn: 1.3, strike: 1.05, lean: -4, head: -5, lift: -1, round: -11, bend: 3, yield: 1.5, tip: -1 }),
  sad: define({ speed: .76, step: .99, swing: .4, turn: .55, strike: .82, sway: 1.3, lean: 5, head: 18, lift: -2, round: 10, bend: -3, soft: 2, yield: -2, tip: 3 }),
});
// However moods add up, a body goes no further than this.
const MOST = { speed: [.5, 1.6], step: [.7, 1.12], swing: [0, 1.6], turn: [.2, 1.6], strike: [.5, 1.1], sway: [.7, 1.5], uneven: [.5, 2.5],
  lean: [-5, 14], head: [-8, 28], lift: [-5, 18], round: [-12, 18], bend: [-8, 95], fold: [0, 50], tuck: [0, 8], soft: [0, 10], yield: [-3, 6], tip: [-3, 7] };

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
    head: mood.head, lift: mood.lift, round: mood.round, bend: mood.bend, fold: mood.fold, tuck: mood.tuck, tip: mood.tip,
  };
}
