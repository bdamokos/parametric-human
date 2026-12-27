// How common varicose and spider veins of the legs are. They are drawn with the skin.
import { finite } from '../math.mjs';
import { smooth } from '../skin/chart.mjs';

export { legVeins } from '../skin/leg-veins.mjs';

const { min } = Math;

/**
 * Typical amounts of `varicose` and `spider_veins` for a picker: how far an average
 * person with these traits has them, not a diagnosis. See docs/veins.md.
 */
export function legVeinsFor({ age, sex, pregnant = false, standing = false, bmi = 24 } = {}) {
  if (finite(age, 'age') < 0 || age > 120) throw new RangeError('Expected age from 0 to 120');
  if (!['female', 'male'].includes(sex)) throw new RangeError('Expected sex as female or male');
  if (finite(bmi, 'bmi') < 10 || bmi > 80) throw new RangeError('Expected bmi from 10 to 80');
  for (const [name, value] of Object.entries({ pregnant, standing })) if (typeof value !== 'boolean') throw new TypeError('Expected ' + name + ' as true or false');
  if (pregnant && sex === 'male') throw new RangeError('Expected sex female with pregnant');
  const years = smooth(14, 82, age), odds = (p, by) => p * by / (1 - p + p * by);
  // Shares of people with trunk varices and with telangiectasias. At the mean age of
  // the Edinburgh sample, about 45, they meet its 32 and 40, 88 and 79 per cent.
  let trunk = min(.75, (sex === 'female' ? .75 : .94) * years), fine = min(.97, (sex === 'female' ? 1.15 : 1.03) * smooth(8, 62, age));
  if (pregnant) [trunk, fine] = [odds(trunk, 1.82), odds(fine, 1.82)];
  if (sex === 'female') trunk = odds(trunk, 1.26 ** ((min(45, bmi) - 24) / 5));
  // Long standing is a likely cause with uneven evidence, so it weighs little.
  if (standing) trunk = odds(trunk, 1.25);
  // Most cases are mild: nine in ten webs are of the first of three grades.
  return { varicose: +(.62 * trunk).toFixed(3), spider_veins: +(.42 * fine).toFixed(3) };
}
