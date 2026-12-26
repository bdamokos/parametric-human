// A navel for a sampled person: its kind as often as surveys find it, then the
// person's own size, depth and fold.
import { createRandom, normalPoint } from './math.mjs';

const { max, min } = Math;
// Shares by kind, between two counts of adults in photographs. Of 153 women in Kenya
// 8 % had an upright one, 29 % a T, 24 % an oval, 19 % one that lies across and 19 % one
// that stands out, and of 258 men 3, 7, 65, 7 and 19 % (Plast Reconstr Surg Glob Open 2025,
// 13:e7274). Of 81 men in the United States 9 % had an upright one, 4 % a T, 42 % a round
// one, 36 % one that lies across and 10 % one that stands out (Graham and Livingston 2022,
// Aesthetic Plast Surg 46:2167). Lying down, as in the first count, more stand out.
export const KINDS = {
  female: { upright: .11, tee: .3, round: .27, across: .2, out: .12 },
  male: { upright: .06, tee: .05, round: .55, across: .22, out: .12 },
};

/** Shares of the kinds at an age and body mass. Weight and age pull an upright navel round and across (Fell et al. 2023). By how much is our estimate. */
export function navelRates({ sex, age, bmi = 25 }) {
  const own = KINDS[sex], pull = min(.75, max(0, .03 * (bmi - 23)) + max(0, .006 * (age - 30)));
  const upright = own.upright * (1 - pull), tee = own.tee * (1 - pull), round = (own.round + .4 * pull * (own.upright + own.tee)) * (1 - .4 * pull);
  return { upright, tee, round, across: 1 - own.out - upright - tee - round, out: own.out };
}

// Most raised navels are flush or only slightly raised. The top fifth can stand fully out.
function raisedButton(draw) {
  if (draw >= .8) return .85 + .15 * (draw - .8) / .2;
  const lower = draw / .8;
  return .5 + .025 * lower + .325 * lower ** 12;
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
  const aspect = { upright: some(.72, .16), tee: some(.62, .14), round: some(sex === 'female' ? .2 : .05, .14), across: some(-.6, .18), out: some(0, .2) }[kind];
  // 21 by 23 mm with a spread of 6 to 7 mm (Yu et al. 2016, Ann Plast Surg 76:346).
  const size = within(some(0, .6)), roundHood = kind === 'round' ? .18 * max(0, size) : 0;
  return {
    size, aspect: within(aspect), depth: within(some(kind === 'round' ? -.2 : 0, .4)),
    button: kind === 'out' ? within(raisedButton(next()), .5) : within(max(0, kind === 'round' ? some(.34, .08) : some(.08, .12)), 0, .45),
    // Hardly any adult navel is without a fold above it (Graham and Livingston 2022).
    hood: kind === 'out' ? within(some(.1, .1), 0) : within(some(kind === 'tee' || kind === 'across' ? .65 : .5, .15) + roundHood, .05),
    bar: kind === 'tee' ? within(some(.85, .12), .6) : within(max(0, some(kind === 'across' ? .15 : -.1, .18)), 0, .5),
    height: within(some(0, .4)), turn: within(some(0, .3)),
  };
}
