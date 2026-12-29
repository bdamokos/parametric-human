// Children as plain data: age, stature and what they wear. No Three.js, so this
// also runs in a worker. Metres and years.
import { drawYoung } from '../minors/draw.mjs';
import { checkAge, oldest } from '../minors/stature.mjs';
import { teenBase } from '../teenagers/bases.mjs';
import { loses, toothPlaces } from './teeth.mjs';

export { childRecipe } from '../minors/draw.mjs';
export { childRegion, childStature, statureRegions } from '../minors/stature.mjs';
export { teenBases } from '../teenagers/bases.mjs';
export const childAges = Object.freeze([2, 4, 7, 10, 13]);

// The base that a child of this age is made from. Above 13.5 it needs the sex.
export function childBase(age, sex) {
  checkAge(age);
  if (age > oldest) return teenBase(age, sex);
  return age < 3.4 ? 2 : childAges.slice(1).reduce((best, at) => Math.abs(at - age) < Math.abs(best - age) ? at : best);
}

// Between six and eleven every third child has a gap in the front row.
const lose = (base, gap) => loses(+base) && gap < .34 ? toothPlaces[Math.floor(gap / .34 * 4)] : null;

// One child, drawn with `random`, a function that gives numbers from 0 to 1.
// `ages` is [from, to], by default those who walk by themselves, `region` a stature region, a country code or a
// population of the sampler, and `look` { tone, fair, coiled } if you have one.
// It always takes the same numbers from `random`.
export const drawChild = (random, { ages = [3.5, oldest], ...options } = {}) => drawYoung(random, { ages, ...options }, childBase, lose);
