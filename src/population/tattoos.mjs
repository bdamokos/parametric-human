// How many adults have tattoos, and what a sampled person who has some wears.
// Shares of adults in the United States in 2023: Pew Research Center, "32% of
// Americans have a tattoo, including 22% who have more than one" (15 August 2023).
// Other countries differ. Drawing, place and year are our choice.
import { createRandom } from './math.mjs';

const { floor, min, round } = Math;
const AGES = [[30, .41], [50, .46], [65, .25], [Infinity, .13]], SEXES = { female: .38, male: .27 }, ALL = .32, SEVERAL = 22 / 32;

/** The share of people of this sex and age with a tattoo, and of those the share with more than one. */
export function tattooRates({ sex, age }) {
  if (!Object.hasOwn(SEXES, sex)) throw new RangeError('Expected sex as female or male');
  return { any: age < 18 ? 0 : min(1, AGES.find(([end]) => age < end)[1] * SEXES[sex] / ALL), several: SEVERAL };
}

const SPOTS = { female: ['forearm', 'inner_forearm', 'shoulder_blade', 'ankle', 'upper_arm', 'thigh', 'inner_wrist'], male: ['upper_arm', 'forearm', 'calf', 'shoulder_blade', 'inner_forearm', 'chest'] };
const SMALL = /ankle|wrist/, ART = ['sprig', 'swallow', 'compass', 'wave', 'rose'];

/** `skin.tattoos` of one sampled person, often empty. Nobody got one before 18. */
export function tattoosOf({ sex, age }, hash) {
  const next = createRandom(hash ^ 0x7a770), { any, several } = tattooRates({ sex, age });
  if (next() >= any) return [];
  const pick = list => list.splice(floor(next() * list.length), 1)[0], spots = [...SPOTS[sex]], art = [...ART], count = next() < several ? 2 + floor(2 * next()) : 1;
  return Array.from({ length: count }, () => {
    const at = pick(spots), side = next() < .5 ? 'left' : 'right', years = round(10 * (age - 18) * next() ** 1.3) / 10;
    if (/^(upper_arm|calf)$/.test(at) && next() < .2) return { art: 'armband', at, side, size: round(28 + 20 * next()), years };
    return { art: pick(art), at, side, size: round(SMALL.test(at) ? 26 + 14 * next() : 50 + 50 * next()), years };
  });
}
