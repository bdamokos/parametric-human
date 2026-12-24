// The chest of a sampled person, in units of `recipe.chest`, on top of what
// weight and age do to every figure.
import { normalPoint } from './math.mjs';

const limit = (x, size = 1) => +Math.min(Math.max(x, -size), size).toFixed(2), { log } = Math;

// Litres of a woman's breast. 97 women of 26 years and a body mass index of 25.4 had
// .365 with a deviation of .168 (Coltman et al. 2022). It more than doubles from normal
// weight to obesity and doesn't change with age (Coltman et al. 2017, 356 women, .05 to 3.1).
const VOLUME = { mean: log(.365) - .5 * .44 ** 2, slope: .08, spread: .35 };
// The figure has this much by itself at a body mass index of 25, and this much more by each point.
const OWN = { mean: log(.40), slope: .02 };

export function chestOf(sex, age, bmi = 25, random) {
  const normal = () => normalPoint(.003 + .994 * random()), heavy = bmi - 25, [a, b, c, d, e, f, g] = Array.from({ length: 7 }, normal);
  if (sex === 'female') {
    const more = VOLUME.mean - OWN.mean + (VOLUME.slope - OWN.slope) * heavy + VOLUME.spread * a, size = limit(more / (more < 0 ? 1.35 : 1.25));
    // Large breasts, a high body mass and pregnancies lower them (Rinker et al. 2010). The amounts are rough estimates.
    return { chest: { size, droop: limit(.12 * size + .012 * heavy + .2 * b, .8), fullness: limit(-.05 + .38 * c), projection: limit(.38 * d), spacing: limit(.35 * e), splay: limit(.3 * f) },
      // One side in five has a tenth more than the other or beyond (Cheong et al. 2019, 87 women; mean difference .13 on MRI). The left is larger a little more often.
      uneven: limit(.1 + .42 * g) };
  }
  // The chest of a man gets softer with fat and with age (Rohrich et al. 2003), and lower and further out
  // with body mass (Arambula-Sanchez et al. 2025, 100 men). Shares and spread are rough estimates.
  const size = limit(-.12 + .04 * heavy + .003 * (age - 30) + .16 * a), soft = Math.max(size, 0);
  return { chest: { size, droop: limit(.35 * soft + .12 * b, .7), fullness: limit(.3 * c), projection: limit(-.1 + .25 * d), spacing: limit(.03 * heavy + .3 * e), splay: limit(.2 * f), pectoral: limit(.1 - .009 * (age - 30) - .02 * Math.max(heavy, 0) + .33 * g) },
    uneven: limit(.04 + .3 * normal()) };
}
