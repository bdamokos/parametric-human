// A navel for a sampled person: its kind as often as surveys find it, then the
// person's own size, depth and fold.
import { createRandom, normalPoint } from './math.mjs';

const { max, min } = Math;
// Shares by kind. Of 81 men in photographs 9 % had an upright oval, 4 % a T, 42 % a
// round one, 36 % one that lies across and 10 % one that stands out (Graham and
// Livingston 2022, Aesthetic Plast Surg 46:2167). No open source counts women.
// Slim young women's are 1.4 times as tall as wide on average (Visconti et al. 2015,
// as cited by Fell et al. 2023, Eplasty 23:e38), so more of them are upright. The shares are our estimate.
export const KINDS = {
  female: { upright: .32, tee: .14, round: .27, across: .19, out: .08 },
  male: { upright: .09, tee: .04, round: .42, across: .36, out: .09 },
};

/** Shares of the kinds at an age and body mass. Weight and age pull an upright navel round and across (Fell et al. 2023). By how much is our estimate. */
export function navelRates({ sex, age, bmi = 25 }) {
  const own = KINDS[sex], pull = min(.75, max(0, .03 * (bmi - 23)) + max(0, .006 * (age - 30)));
  const upright = own.upright * (1 - pull), tee = own.tee * (1 - pull), round = (own.round + .4 * pull * (own.upright + own.tee)) * (1 - .4 * pull);
  return { upright, tee, round, across: 1 - own.out - upright - tee - round, out: own.out };
}

/** The `navel` of a recipe for a sampled person. `hash` makes it repeatable. */
export function navelOf({ sex, age, bmi }, hash) {
  const next = createRandom(hash), normal = () => normalPoint(.003 + .994 * next()), rates = navelRates({ sex, age, bmi });
  let left = next(), kind = 'round';
  for (const [name, share] of Object.entries(rates)) if ((left -= share) < 0) {
    kind = name;
    break;
  }
  const within = (x, low = -1, high = 1) => +min(high, max(low, x)).toFixed(2), some = (mean, spread) => mean + spread * normal();
  const aspect = { upright: some(.72, .16), tee: some(.62, .14), round: some(.05, .14), across: some(-.6, .18), out: some(0, .2) }[kind];
  return {
    // 21 by 23 mm with a spread of 6 to 7 mm (Yu et al. 2016, Ann Plast Surg 76:346).
    size: within(some(0, .6)), aspect: within(aspect), depth: within(some(0, .45)),
    button: kind === 'out' ? within(some(.8, .15), .5) : within(max(0, some(.02, .1)), 0, .35),
    // Hardly any adult navel is without a fold above it (Graham and Livingston 2022).
    hood: kind === 'out' ? within(some(.1, .1), 0) : within(some(kind === 'tee' || kind === 'across' ? .65 : .42, .18), .05), bar: kind === 'tee' ? within(some(.85, .12), .6) : within(max(0, some(-.1, .15)), 0),
    height: within(some(0, .4)), turn: within(some(0, .3)),
  };
}
