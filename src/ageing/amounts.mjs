// How much of each change of age somebody shows. Every curve follows a study of
// living people; docs/ageing.md lists them. All amounts start at none at 25, the
// age of the bases, and are data: nothing here knows about meshes.
import { contract } from '../contract.mjs';
import { finite } from '../math.mjs';

const { min, max, exp } = Math;
const clamp = (x, a, b) => min(max(x, a), b), ramp = (x, a, b) => clamp((x - a) / (b - a), 0, 1);
// A share that starts slowly, is half at `half` and levels off.
const logistic = (x, half, width) => 1 / (1 + exp((half - x) / width));
const from25 = (x, half, width) => max(0, (logistic(x, half, width) - logistic(25, half, width)) / (1 - logistic(25, half, width)));

export const AGE = contract.ageing.age;
/** How somebody differs from others of the same age and sex, each from -1 to 1. */
export const ageingTraits = contract.ageing.traits;
const [least, most] = contract.ageing.range, { hormones } = contract.ageing;

/** Which course the ageing of somebody takes: the one they name, or the usual one of the body. */
export const hormoneOf = (sex, ageing) => ageing?.hormone ?? (sex === 'male' ? 'testosterone' : 'estrogen');

/** `{ sag: .4, hormone: 'estrogen' }` checked, with all traits. They need an `age` to work on. */
export function readAgeing(value = {}, age) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected ageing as an object of traits');
  const out = Object.fromEntries(ageingTraits.map(name => [name, 0]));
  for (const [name, v] of Object.entries(value)) {
    if (name === 'hormone') {
      if (!hormones.includes(v)) throw new RangeError('Expected ageing.hormone as ' + hormones.join(' or ') + ', not ' + v);
      out.hormone = v;
      continue;
    }
    if (!Object.hasOwn(out, name)) throw new RangeError('Unknown ageing trait ' + name);
    if (finite(v, 'ageing.' + name) < least || v > most) throw new RangeError('Expected ageing.' + name + ' from ' + least + ' to ' + most);
    out[name] = v;
  }
  if (age === undefined) throw new RangeError('Expected an age from ' + AGE.join(' to ') + ' with ageing');
  return out;
}

// The shape of a face from 25 on, one at 75 with either hormone. With estrogen it
// changes fastest between 50 and 60, as women's do (Windhager et al. 2019).
export function faceClock(age, hormone) {
  if (hormone === 'testosterone') return max(0, (age - 25) / 50);
  const x = max(age, 25);
  return (2 * (min(x, 50) - 25) + 3 * clamp(x - 50, 0, 10) + 2 * max(x - 60, 0)) / 110;
}

/**
 * Amounts for a person of `age` years. Lengths are in millimetres and angles in
 * degrees, both as a change since 25. The rest are shares from 0 to 1. The face,
 * its lines and the loss of hair follow `ageing.hormone`, all else the `sex`.
 */
export function ageAmounts({ age, sex = 'female', ageing } = {}) {
  if (finite(age, 'age') < AGE[0] || age > AGE[1]) throw new RangeError('Expected age from ' + AGE.join(' to '));
  if (sex !== 'female' && sex !== 'male') throw new RangeError('Expected sex as female or male');
  const own = readAgeing(ageing, age), male = sex === 'male', hormone = hormoneOf(sex, own), testosterone = hormone === 'testosterone', clock = faceClock(age, hormone);
  // A trait of one is as far as ten to fifteen years ahead of the others.
  const more = (name, by = .45) => 1 + by * own[name], years = (name, by) => age + by * own[name];
  const loss = clock * more('volume'), sag = clock ** 1.1 * more('sag');
  const lines = years('lines', 14), sun = years('sun', 14), grey = years('grey', 12);
  // Hair loss runs in families. A few men have lost most of it at 30.
  const thin = years('thinning', 14) + 40 * max(0, own.thinning) ** 3;
  return {
    clock,
    // Skomina et al. 2022: 3D scans of 120 faces, about 24 against 76 years.
    upperRed: -(testosterone ? .41 : .36) * loss, lowerRed: -(testosterone ? .25 : .31) * loss,
    lipSkin: (testosterone ? 1.5 : .6) * sag, noseLength: (male ? 4.5 : 2) * faceClock(age, hormoneOf(sex)),
    // Sforza et al. 2009, Niemitz et al. 2007: 11 mm between 20 and past 70.
    earLength: .2 * max(0, age - 27),
    // Van den Bosch et al. 1999, 320 people: a tenth of the opening from 45 on.
    // Park et al. 2020, 320 people: less of the eye shows each decade, most is lost in the fifties and sixties.
    eyeShorter: .1 * ramp(age, 42, 85), lowerLid: (male ? .9 : .6) * ramp(age, 40, 85) * more('sag'), upperLid: 1.05 * ramp(age, 42, 82) * more('sag'),
    hood: 1.35 * ramp(age, 30, 80) * more('sag'), bags: 1.5 * ramp(age, 28, 70) * more('sag', .8),
    hollow: loss, sag,
    // From about 60 on, bone and fat go on shrinking and the skin that is left over hangs. Shaped by eye.
    wasted: ramp(age, 58, 88) * more('volume'), slack: ramp(age, 58, 88) * more('sag'),
    // Breasts sink with age. Their size doesn't change with it (Coltman et al. 2017).
    chest: (male ? .3 : .85) * ramp(age, 25, 85) * more('sag'),
    // Skin of the seat and the upper arms gives way to its weight (Gonzalez 2006 for the seat). The amounts are estimates.
    skin: { seat: (male ? .35 : .6) * ramp(age, 35, 85) * more('sag'), arms: (male ? .25 : .5) * ramp(age, 45, 85) * more('sag') },
    // Winn et al. 1994: at one light level, pupils lose about .03 mm of 5 each
    // year. The cornea gets a pale ring and the white turns yellow.
    eyes: { pupil: .35 * ramp(age, 25, 85), arcus: .75 * from25(age, 68, 8), yellow: from25(age, 62, 11) },
    // Onset and pace of each group of lines. Women: beside the eyes first. Men: across the forehead.
    lines: {
      front: from25(lines, testosterone ? 39 : 45, 9), outer: from25(lines, testosterone ? 42 : 38, 9), frown: .6 * from25(lines, 50, 9),
      smile: from25(lines, 40, 9), mouth: from25(lines, 51, 9), lips: from25(lines, testosterone ? 68 : 54, 8), under: from25(lines, 41, 9), neck: from25(lines, 46, 10), hands: from25(lines, 56, 10),
    },
    dry: from25(age, 56, 11), spots: from25(sun, 55, 9),
    // Redness and pigment lie in patches, most on the nose and the cheeks.
    uneven: from25(sun, 48, 10),
    hands: from25(age + 10 * own.hands, 52, 9),
    // Zappala et al. 2021: 26 degrees before 40, 33 after 60. The very old stoop more, by eye. Head: 1.6 degrees a decade.
    stoop: (1.5 * ramp(age, 25, 45) + 5.5 * ramp(age, 45, 72) + 6 * ramp(age, 70, 90)) * (1 + (own.stoop > 0 ? 1.4 : 1) * own.stoop), headForward: .16 * max(0, age - 25) * (1 + own.stoop),
    // What the discs lose. The stoop takes a little more height. Sorkin et al. 1999 found 8 cm in all in women by 80 and 5 in men, more than here.
    shorter: (male ? 22 : 35) * ramp(age, 35, 80) ** 1.6 * (1 + .5 * own.stoop),
    // Panhard et al. 2012, 4,192 people: 27 % of the hair on average from 45 to 65.
    grey: clamp(from25(grey, male ? 60 : 63, 8), 0, 1), thinning: testosterone ? .75 * from25(thin, 58, 13) : .3 * from25(thin, 68, 9),
  };
}
