// Dressed teenagers from 13.5 to under 18, on the bases of 15 and of 17 years. They are
// figures like those of ../children, without what belongs to younger ages.
import { drawYoung } from '../minors/draw.mjs';
import { assembleDressed, childMeta } from '../minors/figure.mjs';
import { teenForm } from '../minors/form.mjs';
import { checkAge, oldest } from '../minors/stature.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { inTurn } from '../shared/spare-time.mjs';
import { teenBase } from './bases.mjs';
import { teenManner } from './gait.mjs';

export { childRecipe as teenRecipe } from '../minors/draw.mjs';
export { teenBase, teenBases } from './bases.mjs';
export { teenGait } from './gait.mjs';

// One teenager of the age of the base, which takes the same recipe and options as
// assembleChild. `stature` in metres defaults to today's mean in high-income western countries.
export const assembleTeenager = (base, teenager, options) => finish(assemblingTeenager(base, teenager, options));

// The same teenager, assembled between frames as prepareHuman does it.
export const prepareTeenager = (base, teenager, { signal, budget, wait, ...options } = {}) =>
  inTurn(assemblingTeenager(base, teenager, options), { signal, budget, wait });

const teeth = () => { throw new RangeError('Teenagers lose no teeth'); };

function* assemblingTeenager(base, teenager = {}, fit = {}) {
  const from = childMeta(base), { age } = from.meta;
  if (!(age >= oldest)) throw new RangeError('Expected the base of a teenager, from ' + oldest + ' years. This one is ' + age + ': use parametric-human/children');
  return yield* assembleDressed(from, teenager, fit, { form: teenForm, manner: teenManner(age), teeth });
}

// One teenager, drawn with `random` as drawChild does it. `ages` is [from, to].
export function drawTeenager(random, { ages = [oldest, 17.99], ...options } = {}) {
  checkAge([ages].flat()[0], oldest);
  return drawYoung(random, { ages, ...options }, teenBase);
}
