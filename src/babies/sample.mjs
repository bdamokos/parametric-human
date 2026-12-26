// Babies as plain data: age, length, weight, how they travel and what they
// wear. No Three.js, so this also runs in a worker. Metres, kilograms and months.
import { expectNames } from '../shared/pose-names.mjs';
import survey from './survey-data.mjs';

export const BABY_MONTHS = Object.freeze([...survey.rangeMonths]);
export const BABY_MODES = Object.freeze(['pram', 'held', 'sling']);

const knots = Object.keys(survey.who).map(Number).sort((a, b) => a - b), [youngest, oldest] = BABY_MONTHS;
const sexes = { boys: 'boys', girls: 'girls', male: 'boys', female: 'girls' };

export function checkMonths(months) {
  if (!(Number.isFinite(months) && months >= youngest && months <= oldest)) throw new RangeError('Expected an age from ' + youngest + ' to ' + oldest + ' months');
  return months;
}

// The curves of the growth standards bend, so a smooth curve goes through them.
function median(months, measure, options = {}) {
  checkMonths(months);
  expectNames(options, ['sex'], 'the options');
  const { sex } = options;
  if (sex !== undefined && !Object.hasOwn(sexes, sex)) throw new RangeError("Expected sex as 'boys' or 'girls'");
  const y = knots.map(at => survey.who[at][measure][sex === undefined ? 'mean' : sexes[sex]]);
  let i = 0;
  while (i < knots.length - 2 && months > knots[i + 1]) i++;
  const wide = knots[i + 1] - knots[i], t = (months - knots[i]) / wide;
  const slope = k => k === 0 ? 1.5 * (y[1] - y[0]) - .25 * (y[2] - y[0]) : k === y.length - 1 ? 1.5 * (y[k] - y[k - 1]) - .25 * (y[k] - y[k - 2]) : (y[k + 1] - y[k - 1]) / 2;
  const [a, b, m, n] = [y[i], y[i + 1], slope(i), slope(i + 1)];
  return a + t * (m + t * (3 * (b - a) - 2 * m - n + t * (2 * (a - b) + m + n)));
}

// Median length and weight at an age, of both sexes unless you name one.
export const babyLength = (months, options) => median(months, 'length', options);
export const babyWeight = (months, options) => median(months, 'weight', options);

// How much a baby weighs who is longer or shorter than the median of its age.
export const weightAt = (months, length, options) => babyWeight(months, options) * (length / babyLength(months, options)) ** 2;

// Colouring for skin tones 1 (light) to 5 (dark), and clothes, none of them in a
// colour of skin. Our own choices.
const SKIN = [['#ecc0a6', '#e9bca0', '#e3b498'], ['#ddab88', '#d49e7a', '#d9a886'], ['#c6926b', '#bd8a66', '#b07d58'], ['#9c6a46', '#936548', '#815439'], ['#6d4730', '#64412e', '#523525']];
const IRIS = [['#6f8796', '#5f7480', '#6b5138'], ['#5a4330', '#4c3826'], ['#4c3826', '#3a2a1e'], ['#35261b', '#2c2019'], ['#2c2019', '#261b15']];
const COLORS = {
  sleepsuit: [['#dfe6e2', '#9fb4a8'], ['#e9dcc6', '#c8a878'], ['#a9c1cf', '#7f9fb2'], ['#d9b44a', '#a07c26'], ['#bccbb0', '#8ba077'], ['#e7e2d8', '#b5a893']],
  snowsuit: [['#b8402f', '#74271c'], ['#3f6d86', '#28495c'], ['#d3a545', '#8d6a24'], ['#6b8461', '#44583d'], ['#7d3f5c', '#522439'], ['#c4c9cc', '#858e94']],
  swaddle: [['#dcd8c8', '#b3ab93'], ['#cfdad6', '#a5b7b0'], ['#b9c7d3', '#8a9dae'], ['#d5d9c4', '#aab190']],
};
const fields = ['months', 'sex', 'look', 'modes'];

// One baby, drawn with `random`, a function that gives numbers from 0 to 1.
// `months` is [from, to] and `look` { tone } from 1 to 5 if you have one. It
// always takes the same numbers from `random`.
export function drawBaby(random, options = {}) {
  if (typeof random !== 'function') throw new TypeError('Expected a function that gives numbers from 0 to 1');
  expectNames(options, fields, 'the options');
  const { months = BABY_MONTHS, sex, look, modes = BABY_MODES } = options, [from, to = from] = [months].flat();
  checkMonths(from);
  checkMonths(to);
  if (from > to) throw new RangeError('Expected months as [from, to]');
  if (sex !== undefined && !['female', 'male'].includes(sex)) throw new RangeError('Expected sex female or male');
  if (!Array.isArray(modes) || !modes.length) throw new RangeError('Expected modes as a list of ' + BABY_MODES.join(', '));
  for (const mode of modes) if (!BABY_MODES.includes(mode)) throw new RangeError('Unknown mode ' + mode + '. Expected ' + BABY_MODES.join(', '));
  const u = Array.from({ length: 12 }, () => random()), pick = (list, x) => list[Math.min(list.length - 1, Math.floor(x * list.length))];
  const ageMonths = from + (to - from) * u[0], gender = sex ?? (u[1] < .5 ? 'female' : 'male'), mode = pick(modes, u[2]);
  const { length: { mean, sd } } = survey.who[knots.reduce((best, at) => Math.abs(at - ageMonths) < Math.abs(best - ageMonths) ? at : best)];
  const z = Math.max(-2, Math.min(2, Math.sqrt(-2 * Math.log(Math.max(u[3], 1e-9))) * Math.cos(2 * Math.PI * u[4])));
  const length = babyLength(ageMonths, { sex: gender }) * (1 + z * sd / mean), weight = weightAt(ageMonths, length, { sex: gender });
  const tone = look?.tone ?? 1 + Math.min(4, Math.floor(5 * u[5]));
  if (!SKIN[tone - 1]) throw new RangeError('Expected look.tone as a whole number from 1 to 5');
  // Legs that go round somebody's waist are not wrapped, and a baby that
  // begins to roll over is not either.
  const outfit = pick(mode === 'sling' || ageMonths >= 5 ? ['sleepsuit', 'snowsuit'] : ['sleepsuit', 'snowsuit', 'swaddle'], u[6]);
  const [main, trim] = pick(COLORS[outfit], u[7]), colors = { main, trim, cap: u[8] < .6 ? trim : main };
  return { sex: gender, ageMonths, mode, dimensions: { length, weight }, baby: { outfit, colors, cap: outfit !== 'sleepsuit' || u[8] < .35,
    skinHex: pick(SKIN[tone - 1], u[9]), irisHex: pick(IRIS[tone - 1], u[10]),
    expression: pick(mode === 'pram' ? ['sleeping', 'sleeping', 'calm', 'alert', 'smile'] : ['sleeping', 'calm', 'calm', 'alert', 'smile'], u[11]) } };
}

// Options of assembleBaby for a baby that was drawn.
export function babyRecipe(drawn) {
  if (!drawn?.baby) throw new TypeError('This person is not a baby');
  return { ...drawn.baby, ageMonths: drawn.ageMonths, length: drawn.dimensions.length };
}
