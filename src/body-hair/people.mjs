// How much hair the body of a sampled adult has, how it thins and turns grey, and
// who shaves what. Surveys grade hair on scales of their own, so the shares of
// people with hair in a place come from them and the amounts are our estimates.
// Nothing here is a statement about anybody: every group overlaps with every other.
import { normalPoint, normalShare } from '../population/math.mjs';
import { createRandom } from '../shared/random.mjs';

const { floor, max, min, sqrt } = Math;
const clamp = (x, a = 0, b = 1) => min(max(x, a), b), two = x => +x.toFixed(2);
// The value of [[age, value], ...] at an age, on a straight line between its rows.
function atAge(rows, age) {
  const next = rows.findIndex(([a]) => a >= age);
  if (next <= 0) return rows.at(next)[1];
  const [[a, v], [b, w]] = [rows[next - 1], rows[next]];
  return v + (w - v) * (age - a) / (b - a);
}

// Mean and spread at full growth. A mean below 0 leaves the area bare in most
// people. Men: of 1,400 white men 6 % had no hair on the chest (Setty 1965, J Natl
// Med Assoc 57:211), and of some 3,900 soldiers of 18 to 24 with parents born in
// the United States 10 %, while another 10 % had hair over most of it (Danforth and
// Trotter 1922, Am J Phys Anthropol 5:259). Women: terminal hair on the chest of
// 17 %, the belly of 35 %, the upper back of 3 %, the face of 26 %, the upper arm
// or leg of 70 % and the lower of 84 % (McKnight 1964, in Yildiz et al. 2010, doi
// 10.1093/humupd/dmp024). Two in three students of either sex have hair on the
// middle of a finger (Bernstein and Burke 1942, J Hered).
const AMOUNTS = {
  female: { chest: [-.085, .09], belly: [-.04, .1], back: [-.15, .08], shoulders: [-.18, .08], arms: [.25, .12], hands: [.04, .08], underarms: [.5, .14], legs: [.4, .15], feet: [.03, .06] },
  male: { chest: [.44, .22], belly: [.42, .2], back: [.15, .18], shoulders: [.15, .18], arms: [.5, .17], hands: [.32, .2], underarms: [.6, .14], legs: [.6, .17], feet: [.3, .18] },
};
// Coarse hair on the face of women: 26 % when young, three in four past 60 (Melick
// and Taft 1959, J Clin Endocrinol Metab 19:1597).
const FACE = [[30, -.1], [65, .1]], FACE_SPREAD = .15;
// Few women leave it, which is our estimate, and only from an amount that shows.
const LEFT = .1, SHOWS = .1;

// Areas of one person go together, as one level of androgens drives them all.
// How closely is our estimate.
const SHARED = .75;

// Shift in spreads by look. Of 350 American students 25 % with light, 33 % with
// medium and 51 % with dark hair had terminal hair on the trunk (Danforth and
// Trotter 1922). The score that parts much hair from little is 8 in Iran, 7 in Italy
// and Nigeria, 5 in China and Turkey and 4 in Korea and among white Americans
// (Bizuneh et al. 2025, doi 10.1093/ejendo/lvaf030), and Black and white women
// of one American city do not differ (DeUgarte et al. 2006, doi
// 10.1210/jc.2004-2301). Half of 1,010 Korean women score zero (Kim et al. 2011,
// doi 10.1093/humrep/deq303). For men no survey compares groups on one scale: an estimate.
const sparse = ({ folded, broad, tone = 2 } = {}) => folded || broad && tone < 4;
function shiftOf(sex, look = {}) {
  if (sparse(look)) return sex === 'male' ? -1.3 : -.7;
  return look.fair ? -.3 : look.tone === 2 || look.tone === 3 ? .35 : 0;
}
// Legs and underarms are about equally dense in African, Caucasian, Chinese and
// North African people (Bouabbache et al. 2019, doi 10.1111/ics.12510).
const REACH = { arms: .8, legs: .5, underarms: .5 };

// Growth from 18 on and loss with age, as a factor on full growth. Past 60 one man
// in six and half of the women have lost most of the hair under their arms, the
// legs of most are sparse or bare, and the arms stay hairy in men but not in women
// (Melick and Taft 1959). On the trunk women lose it from their twenties on (Zhao et
// al. 2011, doi 10.1016/j.fertnstert.2011.06.040), and men gain some until their
// fifties (True 2021, doi 10.1055/s-0041-1739242). The curves between are estimates.
const TRUNK = [[20, 1], [45, .65], [80, .5]], EXTREMITY = [[18, .7], [30, 1], [55, 1], [85, .7]];
const COURSE = {
  female: { chest: TRUNK, belly: TRUNK, back: TRUNK, shoulders: TRUNK, arms: [[50, 1], [80, .55]], hands: [[50, 1], [80, .5]], underarms: [[45, 1], [65, .6], [80, .3]], legs: [[45, 1], [65, .6], [80, .4]], feet: [[45, 1], [80, .3]] },
  male: {
    chest: [[18, .6], [24, .8], [35, 1], [58, 1.08], [85, .9]], belly: [[18, .7], [30, 1], [58, 1.05], [85, .9]],
    back: [[18, .3], [30, .75], [45, 1], [65, 1.4], [85, 1.3]], shoulders: [[18, .3], [30, .75], [45, 1], [65, 1.35], [85, 1.25]],
    arms: [[18, .85], [26, 1], [65, 1], [85, .85]], hands: EXTREMITY, underarms: [[18, .9], [22, 1], [50, 1], [65, .8], [85, .5]], legs: [[18, .85], [25, 1], [50, 1], [65, .7], [85, .45]], feet: EXTREMITY,
  },
};

const known = (sex, age) => {
  if (sex !== 'female' && sex !== 'male') throw new RangeError('Expected sex as female or male');
  if (!(age >= 18)) throw new RangeError('Body hair is for adults, from an age of 18');
};

/** What is there of an area’s hair at an age, as a factor on its amount at full growth. */
export function thinningOf({ area, sex, age }) {
  known(sex, age);
  return COURSE[sex][area] ? atAge(COURSE[sex][area], age) : 1;
}

// The head goes first, then the face and the body. Chest and underarms keep their
// colour longest (Poonia and Bhalla 2024, doi 10.4103/idoj.idoj_807_23). We found
// no count, so the pace is our estimate: [how far behind the head, the age at which
// none is white yet, the years until it may be as white as the head].
const GREY = { face: [1, 25, 10], chest: [2.4, 38, 38], belly: [2.2, 38, 36], back: [2.2, 38, 36], shoulders: [2.2, 38, 36], arms: [2.2, 38, 38], hands: [2.2, 38, 38], legs: [2.4, 40, 40], feet: [2.4, 40, 40], underarms: [3.2, 45, 50] };
/** Share of white hairs on an area for somebody with a share of `grey` on the head. */
export function greyOf({ area, age, grey }) {
  const [behind, from, years] = GREY[area];
  return clamp(grey) ** behind * clamp((age - from) / years);
}

// Share of people who shave an area. 98.7 % of 678 women in Britain had ever cleared
// their underarms and 93.7 % their legs, 79 % of those past 50, and 8 % listed the
// arms and 11 % the belly (Toerien et al. 2005, doi 10.1007/s11199-005-2682-5). In
// Germany, Austria, Switzerland, France and Italy almost 80 % of women and 8 % of
// men shave their legs, and over 60 % of all trim or shave their underarms
// (YouGov for Galaxus, May 2024). The course over age and the trunk of men are estimates.
const SHAVES = {
  female: { chest: [[18, .3]], belly: [[18, .3]], arms: [[30, .1], [70, .03]], underarms: [[20, .87], [40, .9], [55, .84], [80, .42]], legs: [[20, .86], [40, .86], [55, .76], [80, .36]] },
  male: { face: [[18, 1]], chest: [[20, .22], [40, .13], [65, .03]], belly: [[20, .2], [40, .11], [65, .03]], back: [[20, .1], [65, .04]], underarms: [[20, .32], [40, .2], [70, .06]], legs: [[20, .11], [45, .08], [70, .03]] },
};
// Days from one shave to the next, one drawn for each person. 2,061 British
// women shaved their underarms three times a week and their legs twice a month on
// average (BABTAC 2015). 59 % of American men who shave do so every day (Mintel).
const EVERY = { face: [1, 1, 1, 2, 3], underarms: [1, 2, 2, 3, 4], legs: [3, 6, 10, 14, 21], other: [4, 7, 14, 21] };
// Pseudofolliculitis was found in 45 to 83 % of Black recruits and soldiers who had
// to shave, and less in others (Ogunbiyi 2019, doi 10.2147/CCID.S149250). For
// everyday life and for missed hairs, sore skin and cuts we know no count.
const MARKS = { missed: .07, burn: .05, nicks: .035 };
const bumpsOf = ({ coiled, tone } = {}, area) => coiled && tone > 2 ? area === 'face' ? .45 : .12 : area === 'face' ? .03 : .04;

/**
 * What `bodyHairOf` draws from: `amounts`, the mean and spread of each area
 * before it is held between 0 and 1, `shaves`, the share of people who shave
 * an area that has hair, and `marks`, the share of shaved areas with a trace.
 * `sex` is the one whose hair grows, and `habits` lists the ones whose shaving they share.
 */
export function bodyHairRates({ sex, age, look, habits = [sex] }) {
  known(sex, age);
  const shift = shiftOf(sex, look), amounts = {};
  for (const [area, [mean, spread]] of Object.entries(AMOUNTS[sex])) {
    const factor = thinningOf({ area, sex, age });
    amounts[area] = { mean: factor * (mean + (REACH[area] ?? 1) * shift * spread), spread: factor * spread };
  }
  if (sex === 'female') amounts.face = { mean: atAge(FACE, age) + shift * FACE_SPREAD, spread: FACE_SPREAD };
  return {
    amounts, shaves: Object.fromEntries(Object.entries(SHAVES[sex]).map(([area, rows]) => [area, habits.reduce((sum, name) => sum + atAge(SHAVES[name][area] ?? rows, age), 0) / habits.length])),
    marks: { ...MARKS, bumps: { face: bumpsOf(look, 'face'), body: bumpsOf(look, 'body') } },
  };
}

/**
 * The recipe fields `bodyHair`, `shaving` and, for the few women who leave the
 * hair on their face, `facialHair`. For men whose beard does not close, `beard` has
 * its `density` and `patchy`. `hash` makes them repeatable. A man who
 * `wearsBeard` does not shave his face.
 */
export function bodyHairOf({ sex, age, look = {}, habits, wearsBeard = false }, hash) {
  const { amounts, shaves, marks } = bodyHairRates({ sex, age, look, habits }), next = createRandom(hash), normal = () => normalPoint(.001 + .998 * next());
  const level = normal(), habit = normal(), bodyHair = {}, shaving = {};
  // Every draw is made, so that a changed share leaves the rest of a person alone.
  const grown = Object.fromEntries(Object.entries(amounts).map(([area, { mean, spread }]) => [area, two(clamp(mean + spread * (SHARED * level + sqrt(1 - SHARED ** 2) * normal())))]));
  const { face = 0, ...body } = grown;
  for (const [area, amount] of Object.entries(body)) if (amount) bodyHair[area] = amount;
  bodyHair.down = two(clamp(.45 + .14 * normal() + (look.fair ? .08 : 0) - (sparse(look) ? .12 : 0)));
  bodyHair.curl = two(clamp((look.coiled && look.tone > 2 ? .85 : sparse(look) ? .15 : .38) + .1 * normal()));
  bodyHair.seed = floor(1e6 * next());
  for (const [area, share] of Object.entries(shaves)) {
    const shaved = normalShare(.7 * habit + sqrt(.51) * normal()) < share, times = EVERY[area] ?? EVERY.other;
    const every = times[floor(next() * times.length)], days = floor(next() * every);
    const draws = Object.fromEntries(['missed', 'burn', 'bumps', 'nicks'].map(name => [name, [next(), next()]]));
    if (!shaved || (area === 'face' ? wearsBeard : !(grown[area] > .04))) continue;
    const has = (name, share, value) => draws[name][0] < share && { [name]: value(draws[name][1]) }, fresh = days < 3;
    const entry = {
      ...has('missed', marks.missed, u => two(.04 + .2 * u * u)), ...fresh && has('burn', marks.burn, u => two(.1 + .4 * u * u)),
      ...has('bumps', marks.bumps[area === 'face' ? 'face' : 'body'], u => two(.08 + .5 * u * u)), ...fresh && has('nicks', marks.nicks, u => 1 + floor(2.4 * u * u)),
    };
    shaving[area] = Object.keys(entry).length ? { days, ...entry } : days;
  }
  const left = next() < LEFT && face > SHOWS;
  // A beard closes in the twenties, on some men never. How many is an estimate.
  const full = two(clamp(1.08 - (sparse(look) ? .42 : 0) - .03 * max(0, 26 - age) + .09 * level + .09 * normal())), uneven = two(clamp(1.1 * (.9 - full)));
  const beard = sex === 'male' && full < .95 ? { density: max(.25, full), ...uneven && { patchy: uneven } } : null;
  if (beard && shaving.face !== undefined) shaving.face = { ...typeof shaving.face === 'object' ? shaving.face : { days: shaving.face }, ...beard };
  return { bodyHair, ...Object.keys(shaving).length && { shaving }, ...left && { facialHair: { id: 'wisps', density: min(face, .6) } }, ...beard && { beard } };
}
