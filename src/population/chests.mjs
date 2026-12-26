// The chest of a sampled person, in units of `recipe.chest`, on top of what
// weight and age do to every figure.
import { normalPoint } from './math.mjs';

const limit = (x, size = 1) => +Math.min(Math.max(x, -size), size).toFixed(2), { exp, log } = Math;

// Litres of a woman's breast. 97 women of 26 years and a body mass index of 25.4 had
// .365 with a deviation of .168 (Coltman et al. 2022). It more than doubles from normal
// weight to obesity and doesn't change with age (Coltman et al. 2017, 356 women, .05 to 3.1).
const VOLUME = { mean: log(.365) - .5 * .44 ** 2, slope: .08, spread: .35 };
// The figure has this much by itself, whatever its weight.
const OWN = log(.355);
// The size that changes the volume by the factor `share`: the inverse of `chestVolume.female`.
const sizeFor = share => share < 1 ? share ** (1 / 1.4) - 1 : log(share) / 1.25;

export function chestOf(sex, age, bmi = 25, random) {
  const normal = () => normalPoint(.003 + .994 * random()), heavy = bmi - 25, [a, b, c, d, e, f, g] = Array.from({ length: 7 }, normal);
  if (sex === 'female') {
    const size = limit(sizeFor(exp(VOLUME.mean - OWN + VOLUME.slope * heavy + VOLUME.spread * a)));
    // Large breasts, a high body mass and pregnancies lower them. The amounts are rough estimates.
    return { chest: { size, droop: limit(.12 * size + .012 * heavy + .2 * b, .8), fullness: limit(-.05 + .38 * c), projection: limit(.38 * d), spacing: limit(.35 * e), splay: limit(.3 * f) },
      // One side in five has a tenth more than the other or beyond (Cheong et al. 2019, 87 women; mean difference .13 on MRI). The left is larger a little more often.
      uneven: limit(.1 + .42 * g) };
  }
  // The chest of a man gets softer with fat and with age, and lower and further out
  // with body mass (Arambula-Sanchez et al. 2025, 100 men). Shares and spread are rough estimates.
  const size = limit(-.08 + .03 * heavy + .003 * (age - 30) + .14 * a), soft = Math.max(size, 0);
  return { chest: { size, droop: limit(.35 * soft + .12 * b, .7), fullness: limit(.3 * c), projection: limit(-.1 + .25 * d), spacing: limit(.03 * heavy + .3 * e), splay: limit(.2 * f), pectoral: limit(.1 - .009 * (age - 30) - .02 * Math.max(heavy, 0) + .33 * g) },
    uneven: limit(.04 + .3 * normal()) };
}

// Shares of adults in the United States with a trace of an operation, by age. They are
// rounded and rough: 4.3 million people live with a history of breast cancer (American
// Cancer Society, 2025) and about a third of 32 % of births by caesarean (CDC, 2024)
// carries over to women with one. Which share had a mastectomy, implants or a tuck is an estimate.
const between = (x, a, b) => Math.min(Math.max((x - a) / (b - a), 0), 1);
const SURGERY = {
  // Past breast cancer: hardly anybody at 35, about one woman in twelve at 80.
  cancer: age => .085 * between(age, 35, 80) ** 1.6,
  mastectomy: .38, bothSides: .3, rebuilt: .45, fromBelly: .25,
  // Implants for looks.
  implants: age => .035 * between(age, 20, 34) * (1 - .6 * between(age, 55, 75)),
  reduction: age => .012 * between(age, 20, 45),
  caesarean: age => .27 * between(age, 20, 42),
  tuck: age => .012 * between(age, 28, 48),
  // Chest masculinisation, by age: a matter of the young.
  masculinised: age => .004 * (1 - between(age, 30, 60)),
};

/**
 * Operations on the chest and the belly, drawn on demand. `share` multiplies how
 * common they are. Returns what goes into `recipe.chest` and `recipe.skin.marks`.
 */
export function surgeryOf(sex, age, random, share = 1) {
  const u = Array.from({ length: 12 }, random), chest = {}, marks = [], rare = p => Math.min(1, share * p), side = u[0] < .5 ? 'left' : 'right', months = Math.round(6 + 200 * u[1] ** 1.5), scar = (id, more) => marks.push({ id, months, ...more });
  if (sex !== 'female') {
    if (u[2] < rare(SURGERY.masculinised(age))) {
      chest.mastectomy = 'both';
      scar('chest_masculinisation_scar');
    }
    return { chest, marks };
  }
  if (u[2] < rare(SURGERY.cancer(age)) && u[3] < SURGERY.mastectomy) {
    const both = u[4] < SURGERY.bothSides, where = both ? 'both' : side, on = both ? {} : { side };
    if (u[5] < SURGERY.rebuilt * (1 - .6 * between(age, 60, 80))) {
      const flap = u[6] < SURGERY.fromBelly;
      chest[flap ? 'flap' : 'implant'] = where;
      if (flap) scar('abdominal_scar');
    } else chest.mastectomy = where;
    scar('mastectomy_scar', on);
  } else if (u[7] < rare(SURGERY.implants(age))) {
    chest.implant = 'both';
    scar('inframammary_scar');
  } else if (u[7] > 1 - rare(SURGERY.reduction(age))) scar(u[8] < .7 ? 'anchor_scar' : 'lollipop_scar');
  if (!marks.some(({ id }) => id === 'abdominal_scar')) {
    if (u[9] < rare(SURGERY.tuck(age))) scar('abdominal_scar');
    else if (u[10] < rare(SURGERY.caesarean(age))) scar('caesarean_scar');
  }
  return { chest, marks };
}

/** What an adult wears next to the skin, drawn on demand. The shares are estimates. */
export function underlayerOf(sex, age, { size = 0, mastectomy } = {}, random) {
  const u = random();
  if (sex !== 'female' || mastectomy === 'both') return 'none';
  const none = .22 - .16 * between(size, -.3, .4), bralette = .24 - .16 * between(age, 25, 55), sports = .16 - .1 * between(age, 30, 65);
  return u < none ? 'none' : u < none + bralette ? 'bralette' : u < none + bralette + sports ? 'sports' : 'everyday';
}
