// Piercings of sampled adults, as often as a survey of 10,503 people in England
// found them (Bone et al. 2008, BMJ 336:1426, PMC2432173, tables 1 to 3).
// The ear lobe was not counted, so it is left out here too. Sites that figures
// don't have (tongue, nipple, genitals) are left out of what a person gets.
import { createRandom } from './math.mjs';

// Per cent of people with at least one piercing, by age and by sex.
const AGES = [[25, 27.4], [35, 18.7], [45, 11.2], [55, 2.8], [65, 1], [Infinity, .3]];
const ALL = 10, SEX = { female: 14.6, male: 5.1 }, YOUNG = { female: 46.2, male: 13.1 };
// Per cent with one at a site: women, men, both sexes at 16 to 24, and at 25 or over.
const SITES = {
  ear: [2.2, 1.3, 5, 1.2], eyebrow: [1.1, 1.6, 4.7, .8], nose: [5.3, .6, 6.1, 2.5], lip: [.7, .5, 2.7, .2], navel: [9.5, .4, 14.8, 3.4],
};
const BOTH = { ear: 1.8, eyebrow: 1.3, nose: 3, lip: .6, navel: 5 };

/**
 * Share of adults of an age and sex with a piercing: `any`, on any site of the
 * survey, and for each site. The survey gives age and sex together only for
 * `any` from 16 to 24. The rest multiplies the share by age with that by sex.
 */
export function piercingRates({ sex, age }) {
  if (!SEX[sex]) throw new RangeError('Expected sex female or male');
  if (!(age >= 18)) throw new RangeError('Piercings are for adults only: age ' + age + ' is below 18');
  const k = AGES.findIndex(([below]) => age < below), share = AGES[k][1], out = { any: (k ? share * SEX[sex] / ALL : YOUNG[sex]) / 100 };
  // Of those over 25, each age has its part of what the survey found in all of them (7 %).
  for (const [site, [women, men, young, older]] of Object.entries(SITES)) {
    out[site] = Math.min(out.any, (k ? older * share / 7 : young) * (sex === 'female' ? women : men) / BOTH[site] / 100);
  }
  return out;
}

// What goes on a site. How often each piece is worn is a guess.
const PIECES = {
  ear: [['helix_stud', .4], ['helix_ring', .25], ['tragus_stud', .2], ['conch_stud', .15]],
  eyebrow: [['eyebrow_barbell', 1]], nose: [['nostril_stud', .6], ['nostril_ring', .2], ['septum_ring', .12], ['septum_horseshoe', .08]],
  lip: [['lip_stud', .6], ['lip_ring', .4]], navel: [['navel_barbell', 1]],
};
const PLACE = { helix: 'helix', tragus: 'tragus', conch: 'conch', eyebrow: 'eyebrow', nostril: 'nostril' };

/** Entries for the `accessories` of a recipe. `hash` makes them repeatable. */
export function piercingsOf({ sex, age }, hash) {
  if (!(age >= 18)) return [];
  const next = createRandom(hash), rates = piercingRates({ sex, age }), metal = next() < .3 ? 'gold' : next() < .85 ? 'titanium' : 'black', out = [];
  for (const [site, pieces] of Object.entries(PIECES)) {
    // Always the same number of draws, so that one site leaves the others as they are.
    const [has, which, way] = [next(), next(), next()];
    if (has >= rates[site]) continue;
    let left = which;
    const [id] = pieces.find(([, share]) => (left -= share) < 0) ?? pieces[0], place = PLACE[id.split('_')[0]];
    out.push({ id, ...place && { socket: place + (way < .5 ? '_l' : '_r') }, metal });
  }
  return out;
}
