// How skin answers to a day in the sun, from the dose and the time since. Doses are in
// SED, standard erythema doses of 100 J/m2 on flat ground. An hour at noon in a southern
// summer brings about seven.
import { labOf } from '../skin/tone.mjs';

const { exp, log, max, min } = Math;
const smooth = (a, b, x) => {
  const t = min(1, max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Mean lightness L* and minimal erythema dose of volunteers of each Fitzpatrick phototype
// (Shih et al. 2020, Free Radic Biol Med 160:40, table 1). They lie inside the usual ranges, 15 to 30 mJ/cm2
// for type I up to 90 to 150 for type VI (D'Orazio et al. 2013, Int J Mol Sci 14:12222).
const TYPES = [[73.9, 2.1], [72, 2.6], [69.7, 4.2], [63.1, 5.7], [50.2, 7.5], [40.5, 14.1]];
// How readily each type tans and peels, after the same table of D'Orazio: I never tans,
// I and II peel, V and VI hardly ever burn.
const TANS = [0, .14, .34, .56, .6, .5], PEELS = [1, 1, .7, .25, .08, .03];
const between = (list, type) => {
  const i = max(0, min(4, Math.floor(type - 1))), t = min(1, max(0, type - 1 - i));
  return list[i] + t * (list[i + 1] - list[i]);
};

/**
 * The phototype of a linear skin colour, from 1 to 6 without steps. Instruments also see
 * the gloss of the surface, 2.8 %, and the colour of a figure is that of its face, which
 * has some tan at any time: 2.5 steps of lightness here.
 */
export function phototypeOf(rgb) {
  const l = labOf(rgb.map(c => .028 + .972 * c))[0] + 2.5, i = TYPES.findIndex(([light]) => light <= l);
  if (i <= 0) return i ? 6 : 1;
  return i + (TYPES[i - 1][0] - l) / (TYPES[i - 1][0] - TYPES[i][0]);
}

/** The dose in SED that just reddens skin of this phototype. */
export const erythemaDose = type => exp(between(TYPES.map(([, dose]) => log(dose)), type));

/**
 * The state of skin that took `dose` SED, `days` later: `redness` from 0 to 1, the `tan`
 * in units of melanin, `swelling`, `dryness` and how likely it is to peel, `peeling`.
 *
 * Redness comes up within hours, is greatest after about a day (Farr et al. 1988, J Invest
 * Dermatol 91:454, Ibbotson and Farr 1999, J Invest Dermatol 113:346) and lasts longer
 * the worse the burn. The tan appears three to five days after exposure and may stay for
 * months (Fajuyigbe and Young 2016, Pigment Cell Melanoma Res 29:607).
 */
export function skinAfterSun(dose, days, type) {
  const burn = dose / erythemaDose(type), hours = 24 * days, depth = min(burn, 6);
  const most = burn > .7 ? 1 - exp(-.5 * (burn - .7)) : 0;
  const redness = most * smooth(1.5, 15, hours) * exp(-((max(0, days - 1.1) / (3.7 + 1.1 * depth)) ** 1.6));
  const sun = 1 - exp(-.7 * burn), at = smooth(1.5, 7, days) * exp(-max(0, days - 10) / 35);
  // UVA darkens the pigment that is there already for some hours, on skin that has some.
  const tan = between(TANS, type) * sun * (at + .25 * smooth(0, .05, days) * exp(-days / .6));
  const hurt = smooth(1.3, 3.6, burn);
  return {
    redness, tan, swelling: hurt * smooth(.15, .8, days) * (1 - smooth(2, 4, days)),
    dryness: smooth(.9, 2.5, burn) * smooth(2, 4, days) * (1 - smooth(9, 15, days)), peeling: hurt * between(PEELS, type),
  };
}

/** The day on which a burn begins to peel. A worse one begins sooner. */
export const peelsFrom = burn => 4.4 - .28 * min(burn, 5);
