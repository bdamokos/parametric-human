import { finite } from '../math.mjs';
import { teenGait, teenManner } from '../teenagers/gait.mjs';

// Options of planFootsteps for the walk of a child of this age. Strides vary
// more from one to the next than an adult's, most in the youngest.
export function childGait(age) {
  if (finite(age, 'age') > 13.5) return teenGait(age);
  return { profile: 'child', variability: age < 9 ? 3 : 2.5 };
}

// The same for a figure in a plan. Children shift about more while they wait, and the
// small ones have no phone.
export const childManner = age => age > 13.5 ? teenManner(age)
  : { gait: { ...childGait(age), restlessness: 3 }, ...age < 10 && { waits: ['clasp', 'belly', 'behind', 'hang'] } };
