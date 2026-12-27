// What a person can do, separate from how old they are. Every field can be
// given. Age only fills in what is missing, with a typical value for that age
// and, on request, the spread found between people. Sources: docs/walking.md.
import { EARTH_GRAVITY, floorGravity, resolveGravity } from './gravity.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
// How grown up a walk is, from 0 for the profile 'child' to 1 for 'adult'. A number stays as it is.
export function grownShare(profile = 'adult') {
  const share = profile === 'child' ? 0 : profile === 'adult' ? 1 : profile;
  if (!(typeof share === 'number' && share >= 0 && share <= 1)) throw RangeError("Expected the profile 'adult', 'child' or a number from 0 to 1");
  return share;
}
export const naturalSpeed = (length, profile, gravity) => {
  const share = grownShare(profile);
  return Math.sqrt((share === 1 ? .22 : .245 - .025 * share) * (gravity === undefined ? EARTH_GRAVITY : floorGravity(resolveGravity(gravity).vector)) * length);
};

// Peak knee extension at 60°/s. From 50 on a survey of US adults, below that
// extended towards young adults.
const AGES = [30, 50, 65, 80, 95], EXTENSION = { female: [1.70, 1.43, 1.19, .96, .75], male: [2.30, 1.97, 1.65, 1.29, .95] };
function strengthAt(age, sex) {
  const i = Math.min(AGES.length - 2, Math.max(0, AGES.findIndex(a => a > age) - 1, age >= 95 ? 3 : 0));
  const t = clamp((age - AGES[i]) / (AGES[i + 1] - AGES[i]), 0, 1), of = list => list[i] + (list[i + 1] - list[i]) * t;
  return sex ? of(EXTENSION[sex]) : (of(EXTENSION.female) + of(EXTENSION.male)) / 2;
}

const FIELDS = ['speed', 'strength', 'ankle', 'knee', 'balance', 'weaker'];
// speed: comfortable level walking, m/s. strength: peak knee extension, N·m
// per kg of body mass. ankle: how far the shin leans over a flat foot
// with the knee bent, degrees. knee: how far it bends under load in comfort, degrees. balance: 1
// is steady. weaker: { side, strength, ankle, knee }, strength as a share of
// the other leg.
export function typicalWalker({ age = 30, sex, legLength = .82, spread = 0, seed = 0, gravity, ...given } = {}) {
  const other = [...Object.keys(given).filter(key => !FIELDS.includes(key)), ...Object.keys(given.weaker ?? {}).filter(key => !['side', 'strength', 'ankle', 'knee'].includes(key)).map(key => 'weaker.' + key)][0];
  if (other) throw new TypeError(`Unknown walker field "${other}". Expected age, sex, spread, ${FIELDS.join(', ')}`);
  if (!(age >= 14 && age <= 110)) throw RangeError('Expected an age from 14 to 110');
  if (sex !== undefined && !EXTENSION[sex]) throw RangeError('Expected sex female or male');
  if (!(spread >= 0 && spread <= 3)) throw RangeError('Expected spread from 0 to 3');
  // Fitness runs through all of it: strong people of an age also walk faster.
  const draw = channel => spread * clamp(sampleMotorNoise(0, { seed, channel }).value, -2, 2);
  const fit = draw(80), own = channel => .6 * fit + .8 * draw(channel);
  const late = Math.max(0, age - 45);
  const natural = naturalSpeed(legLength, undefined, gravity);
  const typical = {
    speed: natural * (1 - .00016 * late * late) * (1 + .13 * own(81)),
    strength: strengthAt(age, sex) * (1 + .22 * own(82)),
    ankle: clamp(42 - .1 * Math.max(0, age - 30) + 5 * draw(83), 8, 50),
    knee: clamp(110 - .25 * Math.max(0, age - 40) + 7 * draw(84), 50, 140),
    balance: clamp(1 - .0002 * late * late + .08 * own(85) * Math.min(1, late / 20), .25, 1),
  };
  const walker = { age };
  for (const key of ['speed', 'strength', 'ankle', 'knee', 'balance']) walker[key] = given[key] ?? (key === 'speed' && !natural ? 0 : Math.max(.1, typical[key]));
  const { weaker } = given;
  walker.weaker = weaker ? { strength: .7, ...weaker } : null;
  for (const key of ['speed', 'strength', 'ankle', 'knee'])
    if (!(key === 'speed' && !natural && given.speed === undefined) && !(Number.isFinite(walker[key]) && walker[key] > 0)) throw RangeError('Expected a positive walker ' + key);
  if (!(walker.balance >= 0 && walker.balance <= 1)) throw RangeError('Expected balance from 0 to 1');
  if (weaker && (!['left', 'right'].includes(weaker.side) || !(walker.weaker.strength > 0 && walker.weaker.strength <= 1)))
    throw RangeError('Expected weaker { side, strength } with a share from 0 to 1');
  for (const key of ['ankle', 'knee']) if (weaker?.[key] !== undefined && !(Number.isFinite(weaker[key]) && weaker[key] > 0))
    throw RangeError('Expected a positive weaker ' + key + ', in degrees');
  return walker;
}

// The walk of somebody from 13.5 to 18. Pace and steps go from a child's to an
// adult's in proportion to age, and the steps even out by 18.
const EVEN = [[13.5, 2.5], [14, 2.1], [15, 1.7], [16, 1.4], [17, 1.2], [18, 1]];
export function teenGait(age) {
  const k = Math.max(1, EVEN.findIndex(([at], i) => at >= age || i === EVEN.length - 1));
  const [[a, low], [b, high]] = [EVEN[k - 1], EVEN[k]];
  return { profile: age >= 18 ? 'adult' : +clamp((age - 13.5) / 4.5, 0, 1).toFixed(3), variability: +(low + (high - low) * clamp((age - a) / (b - a), 0, 1)).toFixed(2) };
}

// The same abilities for one leg.
export function legOf(walker, side) {
  const { weaker, strength, ankle, knee } = walker;
  if (weaker?.side !== side) return { strength, ankle, knee };
  return { strength: strength * weaker.strength, ankle: Math.min(ankle, weaker.ankle ?? ankle), knee: Math.min(knee, weaker.knee ?? knee) };
}
