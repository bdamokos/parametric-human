// Where a sampled person carries fat, the form of the seat and the feet, the
// toenails and cellulite. Every draw is made, so that a changed share leaves the
// rest of a person alone. What says nothing is left out.
import { createRandom, normalPoint } from './math.mjs';
import { polish } from './nails.mjs';
import { usualFor } from './presentation.mjs';

const { abs, floor, max, min, round } = Math;
const two = x => round(100 * x) / 100, between = (x, a, b) => min(max((x - a) / (b - a), 0), 1), within = x => min(max(x, -1), 1);
/** The fields that have something to say, or null. */
const told = fields => {
  const list = Object.entries(fields).filter(([, v]) => typeof v === 'number' ? abs(v) >= .02 : v);
  return list.length ? Object.fromEntries(list) : null;
};

// Fat of the belly over fat of the hips at 25, 35, ... 75, from 3,327 adults in
// the United States (Imboden et al. 2017, PLoS One 12:e0175110).
export const ANDROID = { female: [.33, .39, .44, .48, .5, .46], male: [.47, .57, .66, .73, .77, .76] };
/** The mean of `bodyFat.distribution`. The scale from the ratio to our unit and the part of body mass are estimates. */
export function distributionMean({ sex, age, bmi = 26 }) {
  const list = ANDROID[sex], t = min(max((age - 25) / 10, 0), list.length - 1), i = min(floor(t), list.length - 2);
  return within(1.8 * (list[i] + (t - i) * (list[i + 1] - list[i]) - .51) + .02 * (min(bmi, 45) - 26));
}

/**
 * Share of people with a bunion (Nix et al. 2010, J Foot Ankle Res 3:21), with a
 * second toe longer than the big one (Habib et al. 2026, F1000Research 15:664),
 * and with cellulite (Friedmann et al. 2017, Clin Cosmet Investig Dermatol 10:17,
 * who call it rare in men without a number). Swelling and polish are estimates.
 */
export function formRates({ sex, age, bmi = 26, presentation = usualFor(sex) }) {
  const woman = sex === 'female', heavy = between(bmi, 28, 42), polished = { feminine: .36 - .16 * between(age, 30, 75), masculine: .005 };
  return {
    bunion: woman ? (age > 65 ? .36 : .263) : age > 65 ? .16 : .085, greek: .4, roman: .15,
    swelling: .01 + .11 * between(age, 50, 85) + .07 * heavy,
    cellulite: woman ? .85 : .02 + .06 * heavy, toenail_polish: polished[presentation] ?? (polished.feminine + polished.masculine) / 2,
  };
}

/** The recipe fields `bodyFat`, `glutes` and `feet` of an adult, each only where it says something. */
export function bodyFormOf({ sex, age, bmi = 26 }, random) {
  const woman = sex === 'female', rates = formRates({ sex, age, bmi }), normal = () => normalPoint(.003 + .994 * random());
  const distribution = two(within(distributionMean({ sex, age, bmi }) + .35 * normal()));
  // Skin gives way in old and in heavy people. A few people have lost a great deal of weight, which leaves loose skin everywhere.
  const old = between(age, 58, 88), heavy = between(bmi, 32, 46), either = max(old, heavy), [arms, neck, fold, lost, much] = Array.from({ length: 5 }, random);
  const slimmed = age > 24 && bmi > 21 && lost < .008, slack = (share, by) => two(min(1, max(either * share * (.4 + 1.2 * by), slimmed ? .35 + .5 * much : 0)));
  const bodyFat = told({ distribution, loose_arms: slack(.45, arms), neck: slack(.4, neck), belly_fold: two(max(bmi >= 33 ? (.15 + .6 * between(bmi, 33, 46)) * (.5 + .7 * fold) : 0, slimmed ? .3 + .5 * much : 0)) });
  // A seat that is wide below goes with fat on the hips: about half of young women in one group had that shape (Cao et al. 2018, Ann Plast Surg 81:S76).
  const fullness = .35 * normal(), lift = .35 * normal() - .025 * max(-6, bmi - 26), width = .35 * normal() + (woman ? .45 * max(0, -distribution - .15) : 0);
  const glutes = told({ fullness: two(within(fullness)), lift: two(within(lift)), width: two(within(width)) });
  const arch = two(within(.4 * normal())), [toe, has, size, side, other, swells, swollen, way] = Array.from({ length: 8 }, random);
  // Mostly mild, and on both feet but not alike.
  const worse = two(.15 + .8 * size ** 2.4), less = side < .3 ? 0 : two(worse * (.35 + .6 * other)), left = way < .5;
  const feet = told({
    arch, toes: toe < rates.greek ? 'greek' : toe < rates.greek + rates.roman ? 'roman' : 'egyptian',
    bunion: has < rates.bunion && { l: left ? worse : less, r: left ? less : worse }, swelling: swells < rates.swelling ? two(.15 + .6 * swollen ** 2) : 0,
  });
  return { ...bodyFat && { bodyFat }, ...glutes && { glutes }, feet };
}

/** `skin.cellulite`: a mild form in most women, rare in men, more with body mass. How strong it is, is an estimate. */
export function celluliteOf({ sex, age, bmi = 26 }, random) {
  const [has, much] = [random(), random()], grown = .08 + .22 * between(bmi, 19, 36) + .06 * between(age, 25, 60);
  return has < formRates({ sex, age, bmi }).cellulite ? two(min(.95, grown + .5 * much ** 2.6)) : 0;
}

/** The recipe field `toenails`, or null for short, plain ones. */
export function toenailsOf({ sex, age, presentation }, random) {
  const [painted, color, worn, aged, long] = Array.from({ length: 5 }, random), one = x => round(10 * x) / 10;
  if (painted < formRates({ sex, age, presentation }).toenail_polish) return { color: polish[floor(color * polish.length)], ...aged < .5 && { chips: one(.1 + .4 * worn), grown: one(3 * aged) } };
  return told({ length: one(2.5 * max(0, long - .6)) });
}
