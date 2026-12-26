// Who in a crowd is pregnant, and how far along. Pure data.
import { contract } from '../contract.mjs';

const from = contract.pregnancy.minAge, before = 45;
// Share of women who are pregnant on any one day, by age. A rough estimate: the
// shape of the age-specific fertility rates of the EU (Eurostat, demo_frate),
// times the three quarters of a year that a pregnancy lasts.
const SHARES = [[18, .012], [20, .018], [23, .036], [27, .058], [30, .063], [32, .058], [35, .044], [38, .026], [41, .012], [43, .005], [45, 0]];
const WEEKS = [6, 40];

function typical(age) {
  const k = Math.max(1, SHARES.findIndex(([at], i) => i && age < at));
  const [[a, low], [b, high]] = [SHARES[k - 1], SHARES[k]];
  return low + (high - low) * (age - a) / (b - a);
}

/**
 * The `pregnancy` option of samplePeople, checked: null when off, else
 * { share, includeMale }. `true` takes the usual share of women of each age, a
 * number or `share` sets it for every adult up to 44.
 */
export function readShare(option = false) {
  if (option === false) return null;
  if (option === true) return { includeMale: false };
  const given = typeof option === 'number' ? { share: option } : option;
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected pregnancy as true, false, a share or { share, includeMale }');
  const other = Object.keys(given).find(key => key !== 'share' && key !== 'includeMale');
  if (other) throw new TypeError('Unknown pregnancy option ' + other + ', only share and includeMale');
  const { share, includeMale = false } = given;
  if (share !== undefined && !(typeof share === 'number' && share >= 0 && share <= 1)) throw new RangeError('Expected pregnancy as a share from 0 to 1');
  if (typeof includeMale !== 'boolean') throw new TypeError('Expected includeMale as true or false');
  return { share, includeMale };
}

/** Share of people of an age and sex who are pregnant: 0 under 18 and from 45. */
export function pregnancyShareAt(age, sex, options = true) {
  const read = readShare(options);
  if (!read || !(age >= from && age < before) || sex !== 'female' && !(sex === 'male' && read.includeMale)) return 0;
  return read.share ?? typical(age);
}

/** Weeks of pregnancy of one person, 0 for most. `random` gives numbers from 0 to 1. */
export function drawPregnancy(age, sex, random, options = true) {
  const chance = random(), far = random();
  return chance < pregnancyShareAt(age, sex, options) ? WEEKS[0] + Math.floor(far * (WEEKS[1] - WEEKS[0] + 1)) : 0;
}
