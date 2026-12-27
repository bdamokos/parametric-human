// Dressed child figures for street scenes and for studies of reach and
// sightlines. They have their own bases: each one is a head, two hands and a
// set of complete outfits. An outfit is always worn.
import { assembleDressed, childMeta } from '../minors/figure.mjs';
import { childForm, teenForm } from '../minors/form.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { inTurn } from '../shared/spare-time.mjs';
import { childManner } from './gait.mjs';
import survey from './survey-data.mjs';
import { loses, loseTooth, toothPlaces } from './teeth.mjs';

export { childHair, childOutfits } from '../minors/outfits.mjs';
export { childGait } from './gait.mjs';
export { measureChild, pressButton } from './reach.mjs';
export { childAges, childBase, childRecipe, childRegion, childStature, drawChild, statureRegions, teenBases } from './sample.mjs';
export { survey };

// One child of the age of the base. `stature` in metres scales the whole figure
// and defaults to today's mean in high-income western countries.
export const assembleChild = (base, child, options) => finish(assemblingChild(base, child, options));

// The same child, assembled between frames as prepareHuman does it.
export const prepareChild = (base, child, { signal, budget, wait, ...options } = {}) =>
  inTurn(assemblingChild(base, child, options), { signal, budget, wait });

function teeth(place, age) {
  if (!toothPlaces.includes(place)) throw new RangeError('Expected lostTooth as one of ' + toothPlaces.join(', '));
  if (!loses(age)) throw new RangeError('Only the bases of 7 and 10 lose a tooth');
  return mesh => loseTooth(mesh, age, place);
}

function* assemblingChild(base, child = {}, fit = {}) {
  const from = childMeta(base), { age } = from.meta;
  return yield* assembleDressed(from, child, fit, { form: age > 13.5 ? teenForm : childForm, manner: childManner(age), teeth });
}
