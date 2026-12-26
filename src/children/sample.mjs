// Children as plain data: age, stature and what they wear. No Three.js, so this
// also runs in a worker. Metres and years.
import { asymmetryOf } from '../population/faces.mjs';
import { speakingOf } from '../population/speaking.mjs';
import { createRandom, normalPoint } from '../population/math.mjs';
import { vaccineScars } from '../population/vaccines.mjs';
import { statures } from './stature-data.mjs';
import survey from './survey-data.mjs';
import { loses, toothPlaces } from './teeth.mjs';
import { youngBrows, youngFace } from './traits.mjs';

export const statureRegions = Object.freeze(Object.keys(statures));
export const childAges = Object.freeze([2, 4, 7, 10, 13]);
// Above 13.5 the bases are those of one sex, of 15 and of 17 years.
export const teenBases = Object.freeze(['15_female', '15_male', '17_female', '17_male']);
const [youngest, oldest, grownUp] = [2.5, 13.5, 18];

const own = (table, name) => Object.hasOwn(table, name);
const between = (x, knots, value) => {
  let i = 1;
  while (i < knots.length - 1 && x > knots[i]) i++;
  const [a, b] = [knots[i - 1], knots[i]], t = (x - a) / (b - a);
  return value(a) * (1 - t) + value(b) * t;
};
// The survey's youngest group runs from 2 to 3.5 years, the others half a year
// either side.
const middle = { 2.75: 2, 4: 4, 7: 7, 10: 10, 13: 13 }, groups = [2.75, 4, 7, 10, 13];
// Past 13.5 the survey is that of one sex.
function surveyed(age, k, sex) {
  if (age <= oldest) return between(age, groups, at => survey.dimensions[middle[at]].stature[k]);
  const at = years => (years > 13 && survey.dimensions[years + '_' + sex] || survey.dimensions[13]).stature[k];
  return between(Math.min(age, 17), [13, 15, 17], at);
}

function checkAge(age) {
  if (!(age >= youngest && age < grownUp)) throw new RangeError('Expected an age from ' + youngest + ' to under ' + grownUp);
}

// The base that a child of this age is made from. Above 13.5 it needs the sex.
export function childBase(age, sex) {
  checkAge(age);
  if (age > oldest) {
    if (sex !== 'female' && sex !== 'male') throw new RangeError("Expected sex 'female' or 'male' for ages above " + oldest);
    return (age < 16 ? '15_' : '17_') + sex;
  }
  return age < 3.4 ? 2 : childAges.slice(1).reduce((best, at) => Math.abs(at - age) < Math.abs(best - age) ? at : best);
}

// Mean stature in metres today. Leave out the sex for the mean of both. The
// source starts at five years. Younger children keep their survey share of a
// five-year-old's stature.
export function childStature(age, { sex, region = 'western' } = {}) {
  checkAge(age);
  if (!own(statures, region)) throw new RangeError('Unknown region ' + region + '. Expected ' + statureRegions.join(', '));
  if (sex !== undefined && !['boys', 'girls'].includes(sex)) throw new RangeError("Expected sex as 'boys' or 'girls'");
  const mean = at => (sex ? [sex] : ['boys', 'girls']).reduce((sum, key, _, { length }) => sum + statures[region][key][at] / length, 0);
  if (age < 5) return mean(5) * surveyed(age, 0) / surveyed(5, 0);
  const child = years => between(years, [5, 7, 10, 13], mean);
  if (age <= oldest) return child(age);
  // Up to 14 lead over from the line through the years before.
  if (age < 14) return between(age, [oldest, 14], at => at === 14 ? mean(14) : child(at));
  return between(age, [14, 15, 16, 17, 18], mean);
}

// Countries by the regions of the stature data. Whole continents and anything
// else fall back to the names below.
const countries = Object.fromEntries(Object.entries({
  western: 'AND AUT BEL CHE CYP DEU DNK ESP FIN FRA GBR GRC GRL IRL ISL ISR ITA LUX MLT NLD NOR PRT SWE AUS CAN NZL USA',
  eastern_europe: 'ALB BIH BGR BLR CZE EST HRV HUN LTU LVA MDA MKD MNE POL ROU RUS SRB SVK SVN UKR',
  middle_east_north_africa: 'ARE ARM AZE BHR DZA EGY GEO IRN IRQ JOR KAZ KGZ KWT LBN LBY MAR MNG OMN PSE QAT SAU SYR TJK TKM TUN TUR UZB YEM',
  east_asia: 'CHN IDN KHM LAO LKA MDV MMR MYS PHL PRK THA TLS TWN VNM',
  asia_pacific: 'BRN JPN KOR SGP',
  latin_america: 'ARG ATG BHS BLZ BMU BOL BRA BRB CHL COL CRI CUB DMA DOM ECU GRD GTM GUY HND HTI JAM KNA LCA MEX NIC PAN PER PRI PRY SLV SUR TTO URY VCT VEN',
  oceania: 'ASM COK FJI FSM KIR MHL NIU NRU PLW PNG PYF SLB TKL TON TUV VUT WSM',
  south_asia: 'AFG BGD BTN IND NPL PAK',
  sub_saharan_africa: 'AGO BDI BEN BFA BWA CAF CIV CMR COD COG COM CPV DJI ERI ETH GAB GHA GIN GMB GNB GNQ KEN LBR LSO MDG MLI MOZ MRT MUS MWI NAM NER NGA RWA SDN SEN SLE SOM STP SWZ SYC TCD TGO TZA UGA ZAF ZMB ZWE',
}).flatMap(([region, codes]) => codes.split(' ').map(code => [code, region])));
export const childRegion = population => own(statures, population) ? population
  : countries[population] ?? ({ europe: 'western', eu: 'western' }[population] ?? 'world');

// Colouring for skin tones 1 (light) to 5 (dark), and clothes. Our own choices.
const COLOURING = [
  { skin: ['#e8b99c', '#e6b597', '#dfae90'], hair: ['#4a3425', '#3a2a1e', '#5a3f2b'], eyes: ['#6b5138', '#4c3826', '#5f6a55'] },
  { skin: ['#d9a27d', '#cf9670', '#d4a17c'], hair: ['#33251b', '#241a15', '#3f2d20'], eyes: ['#5a4330', '#4c3826'] },
  { skin: ['#c08a62', '#b8835e', '#a9754f'], hair: ['#241a15', '#1c1613'], eyes: ['#4c3826', '#3a2a1e'] },
  { skin: ['#96643f', '#8d5f42', '#7a4e33'], hair: ['#1b1512', '#231a15'], eyes: ['#35261b', '#2c2019'] },
  { skin: ['#66412b', '#5d3b29', '#4a2e20'], hair: ['#171210', '#1b1512'], eyes: ['#2c2019', '#261b15'] },
];
const FAIR = { hair: ['#c39a63', '#b98d55', '#8a5f3a', '#6d4a2f', '#a35a32'], eyes: ['#5d7f95', '#6b8a9c', '#6d8272'] };
const STYLES = {
  female: { straight: ['bob', 'french_bob', 'lob', 'ponytail', 'low_ponytail', 'twin_braids', 'side_braid', 'half_up', 'long_straight'], coiled: ['afro', 'twist_out', 'short_curls', 'twin_braids'] },
  male: { straight: ['textured_crop', 'textured_crop', 'side_part', 'short'], coiled: ['short_curls', 'afro', 'textured_crop'] },
};
const TOPS = ['#4f7f8f', '#c7843f', '#a8485a', '#6f8f5a', '#8c9299', '#3f5f8a', '#d2b24c', '#7a6a9a', '#b9563a', '#e2ddd0'];
const JACKETS = ['#c2512f', '#2f5d8a', '#3f6b4f', '#7a3550', '#d0a23a', '#2e3542'];
const BOTTOMS = { sweatshirt: ['#3a4152', '#5b6470', '#2b2f36', '#6d6252'], hoodie: ['#3f5a7a', '#2f4661', '#54708c'],
  dress: ['#2c3040', '#5a5f66', '#3b2f3f'], jacket: ['#56503f', '#3a4152', '#2f4661'] };

// How far the wide eyes of a child have narrowed, from 0 at 13 to 1 at 17.
function grownEyes(age) {
  const t = Math.min(1, Math.max(0, (age - 13) / 4));
  return t * t * (3 - 2 * t);
}

// Traits of the face in which children differ, in units of `recipe.face`.
const FACE = ['nose_width', 'nose_length', 'nose_bridge', 'nose_tilt', 'jaw_width', 'chin_height', 'cheeks', 'cheekbones', 'lips', 'mouth_width',
  'brow_height', 'brow_tilt', 'eye_distance', 'eye_tilt', 'eye_opening', 'brow_arch', 'brow_thickness'];
function drawFace(random) {
  return Object.fromEntries(FACE.map(name => [name, +Math.max(-1, Math.min(1, (youngFace[name] ?? 0) + .4 * normalPoint(.003 + .994 * random()))).toFixed(2)]));
}

// One child, drawn with `random`, a function that gives numbers from 0 to 1.
// `ages` is [from, to], by default those who walk by themselves, `region` a stature region, a country code or a
// population of the sampler, and `look` { tone, fair, coiled } if you have one.
// It always takes the same numbers from `random`.
export function drawChild(random, { ages = [3.5, oldest], sex, region = 'western', look } = {}) {
  const [from, to = from] = [ages].flat();
  checkAge(from);
  checkAge(to);
  if (from > to) throw new RangeError('Expected ages as [from, to]');
  if (sex !== undefined && !['female', 'male'].includes(sex)) throw new RangeError('Expected sex female or male');
  const u = Array.from({ length: 14 }, () => random()), pick = (list, x) => list[Math.floor(x * list.length)];
  const age = from + (to - from) * u[0], gender = sex ?? (u[1] < .5 ? 'female' : 'male');
  // Statures vary as much around the mean as in the survey.
  const z = Math.max(-2.2, Math.min(2.2, Math.sqrt(-2 * Math.log(Math.max(u[2], 1e-9))) * Math.cos(2 * Math.PI * u[3])));
  const mean = childStature(age, { sex: gender === 'female' ? 'girls' : 'boys', region: childRegion(region) });
  const stature = mean * (1 + z * surveyed(age, 1, gender) / surveyed(age, 0, gender));
  const teen = age > oldest;
  const { tone, fair, coiled } = look ?? { tone: 1 + Math.floor(5 * u[4]), fair: u[5] < .4 && u[4] < .3, coiled: u[4] > .6 };
  const colours = { ...COLOURING[tone - 1], ...fair && FAIR };
  const outfit = pick(gender === 'male' ? ['sweatshirt', 'hoodie', 'hoodie', 'jacket']
    : teen ? ['sweatshirt', 'hoodie', 'hoodie', 'dress', 'jacket'] : ['sweatshirt', 'hoodie', 'dress', 'dress', 'jacket'], u[6]);
  const top = pick(outfit === 'jacket' ? JACKETS : TOPS, u[7]), colors = { top, bottom: pick(BOTTOMS[outfit], u[8]) };
  if (outfit !== 'jacket') colors.trim = top;
  const features = createRandom(Math.floor(u[13] * 4294967296));
  const base = childBase(age, gender), face = drawFace(features), asymmetry = asymmetryOf(gender, age, features);
  // The wide eyes of a child narrow to those of an adult.
  if (teen) {
    face.eye_opening = +Math.max(-1, face.eye_opening - youngFace.eye_opening * grownEyes(age)).toFixed(2);
    face.brow_thickness = +Math.min(1, face.brow_thickness + youngBrows(age, gender).thickness).toFixed(2);
  }
  // Between six and eleven every third child has a gap in the front row.
  const gap = features(), lostTooth = loses(+base) && gap < .34 ? toothPlaces[Math.floor(gap / .34 * 4)] : null;
  return { sex: gender, age, dimensions: { stature }, child: { base, outfit, colors,
    hair: { id: pick(STYLES[gender][coiled ? 'coiled' : 'straight'], u[9]), color: pick(colours.hair, u[10]) },
    skinHex: pick(colours.skin, u[11]), irisHex: pick(colours.eyes, u[12]), face, asymmetry, lostTooth, speaking: speakingOf(gender, features) } };
}

// Options of assembleChild for a child that was drawn. Load the base of the age
// in `person.child.base`. A child that grew up in a country has the scars of the
// vaccines given there, by its age in `year`.
export function childRecipe({ child, dimensions: { stature }, age, grewUpIn }, { year = 2026 } = {}) {
  if (!child) throw new TypeError('This person is not a child');
  const { base, ...recipe } = child, marks = grewUpIn ? vaccineScars({ country: grewUpIn, born: year - age, age }, Math.round(1e9 * stature)) : [];
  return { ...recipe, stature, ...marks.length && { skin: { marks } } };
}
