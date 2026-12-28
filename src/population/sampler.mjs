// Adults with correlated body dimensions, drawn from survey statistics.
// Pure data in, pure data out: metres, kilograms, years. fitPerson turns a
// person into a body. Sources and limits: docs/anthropometry.md. Whoever samples
// children and babies among them brings the functions that draw them.
import { drawPregnancy, readShare } from './pregnancy-data.mjs';
import regionData from './region-data.mjs';
import structureData from './structure-data.mjs';
import walkerData from './walker-data.mjs';
import { AIDS, aidTables, drawAid, sharesOf } from './aids.mjs';
import { checkLook, drawLook, lookOf } from './looks.mjs';
import { checkPresentations, drawPresentation } from './presentation.mjs';
import { cholesky, condition, createRandom, evenColumns, evenly, mixSeed, normalPoint, normalShare } from './math.mjs';

const { ages: NODES, powers } = structureData;
const sexes = ['female', 'male'];
const latent = structureData.dimensions, at = Object.fromEntries(latent.map((name, i) => [name, i]));
const youngest = 18, oldest = 95;
const forward = (v, power) => power === 0 ? Math.log(v) : power === 1 ? v : -(v ** power);
const back = (v, power) => power === 0 ? Math.exp(v) : power === 1 ? v : (-v) ** (1 / power);

// Dimensions that follow from two others without any noise of their own.
const derived = {
  weight: d => d.bmi * d.stature ** 2,
  eyeHeight: d => d.stature - d.sittingHeight + d.eyeHeightSitting,
};
export const DIMENSIONS = Object.freeze([...latent.filter(name => name !== 'bmi'), 'bmi', ...Object.keys(derived)]);

function structureOf(name) {
  if (!structureData[name]) throw new RangeError('Unknown structure ' + name + ', only european or pooled');
  return structureData[name];
}

// Value of a list given at NODES. Both ends are flat.
function atAge(list, age) {
  if (typeof list === 'number') return list;
  const t = Math.min(Math.max((age - NODES[0]) / 10, 0), NODES.length - 1), i = Math.min(Math.floor(t), NODES.length - 2);
  return list[i] + (t - i) * (list[i + 1] - list[i]);
}

const aidsOf = aids => typeof aids !== 'string' ? aids
  : aidTables[aids] ?? (() => { throw new RangeError('Unknown table of aids ' + aids + ', only ' + Object.keys(aidTables).join(' or ')); })();

function checkPopulation(p) {
  for (const sex of sexes) {
    const side = p[sex];
    if (!side) throw new TypeError('A population needs female and male tables');
    for (const field of ['people', 'stature', 'bmi', 'bmiSpread']) {
      const ok = typeof side[field] === 'number' ? field !== 'people' : side[field]?.length === NODES.length;
      if (!ok || [side[field]].flat().some(v => !(v >= 0))) throw new TypeError('Expected ' + sex + ' ' + field + ' at ages ' + NODES.join(', '));
    }
    if (!(side.spread > 0)) throw new TypeError('Expected ' + sex + ' spread, the standard deviation of stature in metres');
    for (const [name, value] of Object.entries(side.dimensions ?? {})) {
      if (!(name in at) || at[name] < 2) throw new RangeError('Unknown dimension ' + name + ' in ' + sex + ' dimensions');
      if (!(value.mean > 0) || value.sd !== undefined && !(value.sd > 0)) throw new TypeError('Expected { mean, sd } for ' + sex + ' ' + name);
    }
  }
  structureOf(p.structure ?? 'pooled');
  aidsOf(p.aids ?? 'europe');
  return Object.freeze({ structure: 'pooled', aids: 'europe', ...p, look: Object.freeze(checkLook({ ...lookOf(p.id), ...p.look })) });
}

// A population of your own. See the docs for the fields. Dimensions you
// measured, such as { sittingHeight: { mean, sd } }, move everything that goes
// along with them.
export const definePopulation = checkPopulation;

export const populations = Object.freeze(Object.fromEntries(Object.entries(regionData.regions).map(([id, p]) =>
  [id, checkPopulation({ id, year: regionData.year, source: regionData.source, ...p })])));

const resolve = population => typeof population !== 'string' ? checkPopulation(population)
  : populations[population] ?? (() => { throw new RangeError('Unknown population ' + population + '. Import one from population/countries'); })();

// Mean and covariance of every dimension, on the scale where they are normal.
const models = new WeakMap();
function modelOf(population, sex, age) {
  if (!models.has(population)) models.set(population, new Map());
  // Every quarter of a year has one model, whoever asks for it first.
  age = Math.round(age * 4) / 4;
  const cache = models.get(population), key = sex + age;
  if (cache.has(key)) return cache.get(key);
  const table = structureOf(population.structure)[sex], side = population[sex], n = latent.length;
  const plain = years => {
    const a = (Math.min(Math.max(years, 20), 90) - 45) / 25;
    const mean = new Float64Array(n), covariance = Array.from({ length: n }, () => new Float64Array(n));
    mean[0] = atAge(side.stature, years);
    mean[1] = forward(atAge(side.bmi, years), powers[1]);
    const [s, b] = [side.spread, atAge(side.bmiSpread, years)], both = table.link * s * b;
    const rows = [[1, 0], [0, 1], ...table.slope];
    for (let i = 2; i < n; i++) {
      const [ds, db] = rows[i], [t1, t2] = table.trend[i - 2];
      mean[i] = table.constant[i - 2] + ds * mean[0] + db * mean[1] + t1 * a + t2 * a * a;
    }
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      const [p, q] = [rows[i], rows[j]];
      const rest = j < 2 ? 0 : table.covariance[(i - 2) * (i - 1) / 2 + j - 2];
      covariance[i][j] = covariance[j][i] = p[0] * q[0] * s * s + p[1] * q[1] * b * b + (p[0] * q[1] + p[1] * q[0]) * both + rest;
    }
    return { mean, covariance };
  };
  let model = plain(age);
  if (side.dimensions) model = measured(model, plain, side, sex);
  cache.set(key, model);
  return model;
}

// Published means and spreads replace the modelled ones. Whatever goes along
// with them in the detailed survey moves too, by its regression on them.
function measured(model, plain, side) {
  const names = Object.keys(side.dimensions), n = latent.length;
  // A published mean covers all ages, so compare it with the average person.
  const total = side.people.reduce((a, b) => a + b), average = new Float64Array(n), ageing = new Float64Array(n);
  NODES.forEach((years, k) => plain(years).mean.forEach((v, i) => { average[i] += v * side.people[k] / total; }));
  // Part of a published spread is the difference between old and young.
  NODES.forEach((years, k) => plain(years).mean.forEach((v, i) => { ageing[i] += (v - average[i]) ** 2 * side.people[k] / total; }));
  let { mean, covariance } = model;
  mean = Float64Array.from(mean);
  covariance = covariance.map(row => Float64Array.from(row));
  // Given stature and body mass index, which have tables of their own.
  const free = condition(mean, covariance, [[0, mean[0]], [1, mean[1]]]).covariance;
  const done = [];
  for (const name of names) {
    const k = at[name], power = powers[k], { mean: value, sd } = side.dimensions[name];
    const variance = free[k][k], gain = free.map(row => row[k] / variance);
    const shift = forward(value, power) - average[k];
    for (let i = 0; i < n; i++) if (!done.includes(i)) {
      mean[i] += gain[i] * shift;
      average[i] += gain[i] * shift;
    }
    if (sd) {
      // Only the part that stature and mass leave open can be wider or narrower.
      const slope = power === 1 ? 1 : (forward(value * 1.001, power) - forward(value * .999, power)) / (.002 * value);
      const want = Math.max((sd * slope) ** 2 - ageing[k] - (covariance[k][k] - variance), .1 * variance) - variance;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) covariance[i][j] += gain[i] * gain[j] * want;
    }
    for (let i = 0, row = Float64Array.from(free[k]); i < n; i++) for (let j = 0; j < n; j++) free[i][j] -= gain[i] * row[j];
    done.push(k);
  }
  return { mean, covariance };
}

const known = (name, value) => {
  if (!(name in at)) throw new RangeError(name in derived ? 'Give ' + (name === 'weight' ? 'stature and bmi' : 'its parts') + ' instead of ' + name : 'Unknown dimension ' + name);
  if (!(value > 0)) throw new TypeError('Expected a positive ' + name);
  return [at[name], forward(value, powers[at[name]])];
};

function person(sex, age, values, extra) {
  const dimensions = {};
  latent.forEach((name, i) => { dimensions[name] = back(values[i], powers[i]); });
  for (const [name, from] of Object.entries(derived)) dimensions[name] = from(dimensions);
  return { sex, age, dimensions, ...extra };
}

// How somebody walks: usual speed on the flat in m/s and knee extension
// strength in N m per kg, from age, stature and build. Two shares from 0 to 1
// place the person among others like them. Below 50 there is no survey behind
// it, so only the age is given.
function walkerOf(structure, { sex, age, dimensions: { stature, bmi } }, a = .5, b = .5) {
  const [from, to] = walkerData.ages;
  if (age < from) return { age };
  const { speed, strength, spread: [u, v, link] } = walkerData[structure][sex], t = (Math.min(age, to) - 65) / 10;
  const mean = c => c[0] + c[1] * t + c[2] * t * t + c[3] * (stature - 1.65) + c[4] * Math.log(bmi / 27);
  const [p, q] = [a, b].map(share => inside(-2.5, 2.5, share));
  return {
    age,
    speed: Math.max(mean(speed) + u * p, .3),
    strength: Math.max(mean(strength) + v * (link * p + Math.sqrt(1 - link * link) * q), .3),
  };
}

// Share of people of one age and sex who are out with each aid or pram.
export function aidShares({ population = 'europe', sex, age, aids = true }) {
  if (!sexes.includes(sex)) throw new RangeError('Expected sex female or male');
  const table = resolve(population), [years] = checkAges(age);
  return aids ? sharesOf(aidsOf(aids === true ? table.aids : aids), table[sex], sex, years, atAge) : {};
}
export { AIDS, aidTables };

// Weight in `given` is a body mass index once stature is known.
function fixed({ weight, ...given }) {
  if (weight === undefined) return given;
  if (!given.stature) throw new RangeError('A given weight needs a given stature');
  return { ...given, bmi: weight / given.stature ** 2 };
}

// The most likely person with the dimensions you know:
// typicalPerson({ sex: 'female', age: 70, given: { stature: 1.58, weight: 70 } })
export function typicalPerson({ population = 'europe', sex, age, given = {} }) {
  if (!sexes.includes(sex)) throw new RangeError('Expected sex female or male');
  const table = resolve(population), model = modelOf(table, sex, checkAges(age)[0]);
  const typical = person(sex, age, condition(model.mean, model.covariance, Object.entries(fixed(given)).map(([n, v]) => known(n, v))).mean);
  return { ...typical, walker: walkerOf(table.structure, typical) };
}

function checkAges(value) {
  const [from, to = from] = [value].flat();
  if (!(from >= youngest && to <= oldest && from <= to)) throw new RangeError('Expected ages from ' + youngest + ' to ' + oldest);
  return [from, to];
}

// The share of each age in a band, in slices of one year or less.
const crowd = (side, age) => Math.max(atAge(side.people, age), 1e-6);
function ageSteps(side, [from, to]) {
  const count = Math.max(1, Math.round(to - from));
  const steps = Array.from({ length: count }, (_, i) => from + (to - from) * (i + .5) / count).map(age => [age, crowd(side, age)]);
  const total = steps.reduce((sum, [, w]) => sum + w, 0);
  return steps.map(([age, w]) => [age, w / total]);
}

// Among all adults there are as many women as men. In a band of ages there are
// as many of each as live to see it.
function shareOfWomen(population, { women, sex }, [from, to]) {
  if (sex !== undefined) {
    if (!sexes.includes(sex)) throw new RangeError('Expected sex female or male');
    return Number(sex === 'female');
  }
  if (women !== undefined) {
    if (!(women >= 0 && women <= 1)) throw new RangeError('Expected women as a share from 0 to 1');
    return women;
  }
  const [f, m] = sexes.map(name => {
    const mean = (a, b) => { let sum = 0; for (let i = 0; i < 40; i++) sum += crowd(population[name], a + (b - a) * (i + .5) / 40) / 40; return sum; };
    return mean(from, to) / mean(youngest, oldest);
  });
  return f / (f + m);
}

function groupOf(population, options) {
  const band = checkAges(options.age ?? [youngest, oldest]), share = shareOfWomen(population, options, band);
  return sexes.flatMap((sex, i) => {
    const w = i ? 1 - share : share;
    return w ? ageSteps(population[sex], band).map(([age, p]) => ({ sex, age, w: w * p })) : [];
  });
}

const groupShare = (group, population, name, value) => {
  const k = at[name], x = forward(value, powers[k]);
  return group.reduce((sum, { sex, age, w }) => {
    const { mean, covariance } = modelOf(population, sex, age);
    return sum + w * normalShare((x - mean[k]) / Math.sqrt(covariance[k][k]));
  }, 0);
};

function groupPoint(group, population, name, share) {
  if (share <= 0) return 0;
  if (share >= 1) return Infinity;
  let [lo, hi] = [Infinity, 0];
  const k = at[name], z = normalPoint(share), power = powers[k];
  for (const { sex, age } of group) {
    const { mean, covariance } = modelOf(population, sex, age), v = back(mean[k] + z * Math.sqrt(covariance[k][k]), power);
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  for (let i = 0; i < 50; i++) {
    const middle = (lo + hi) / 2;
    if (groupShare(group, population, name, middle) < share) lo = middle;
    else hi = middle;
  }
  return (lo + hi) / 2;
}

const measurable = name => {
  if (!(name in at)) throw new RangeError((name in derived ? 'Percentiles need a surveyed dimension, not ' : 'Unknown dimension ') + name);
};

// The value of a dimension at a percentile (0 to 100) of a group.
export function percentile(name, p, { population = 'europe', ...options } = {}) {
  measurable(name);
  const table = resolve(population);
  return groupPoint(groupOf(table, options), table, name, p / 100);
}

// And back: which percentile of the group has this value?
export function percentileOf(name, value, { population = 'europe', ...options } = {}) {
  measurable(name);
  const table = resolve(population);
  return 100 * groupShare(groupOf(table, options), table, name, value);
}

// Share of the people of a normal model that meet several limits, by separation
// of variables (Genz) on a fixed set of even points.
function shareInside({ mean, l }, limit) {
  const n = limit.length, z = new Float64Array(n), points = n > 1 ? 256 : 1;
  let sum = 0;
  for (let i = 0; i < points; i++) {
    let share = 1;
    for (let r = 0; r < n && share > 0; r++) {
      let centre = mean[r];
      for (let j = 0; j < r; j++) centre += l[r][j] * z[j];
      const [a, b] = limit[r].map(v => (v - centre) / l[r][r]);
      share *= a > 0 ? normalShare(-a) - normalShare(-b) : normalShare(b) - normalShare(a);
      if (r < n - 1) z[r] = inside(Math.max(a, -8.2), Math.min(b, 8.2), evenly(1, i, r % evenColumns));
    }
    sum += share / points;
  }
  return sum;
}

// How likely the known values are, up to a factor that is the same for everybody.
function likelihood({ mean, covariance }, pinned) {
  if (!pinned.length) return 1;
  const l = cholesky(pinned.map(([i]) => pinned.map(([j]) => covariance[i][j]))), z = [];
  let log = 0;
  pinned.forEach(([k, value], r) => {
    let off = value - mean[k];
    for (let j = 0; j < r; j++) off -= l[r][j] * z[j];
    z[r] = off / l[r][r];
    log -= z[r] ** 2 / 2 + Math.log(l[r][r]);
  });
  return Math.exp(log);
}

// `drawMinor(random, options)` and `drawInfant(random, options)` draw those. Without them
// a sampler has adults only.
export const createSampler = ({ drawMinor, drawInfant } = {}) => options => sample(options, { drawMinor, drawInfant });

// Draw people. Everything is optional:
//   population   'europe' (default), 'eu', 'world', a country or your own
//   count, seed
//   women, sex   share of women, or one sex. By default as many as meet the
//                age and the limits, out of as many women as men
//   age          [from, to] or one age
//   percentiles  { thumbTipReach: [5, 95] }, of the group itself, or of the
//                group in `percentilesOf`, for example { age: [18, 90] }
//   limits       { stature: [1.5, 1.9] }
//   given        { stature: 1.7 }, the same for everybody
//   aids         false for nobody, 'europe' or 'usa' for one of `aidTables`, or
//                shares of your own: { rollator: .3 }
//   children     share of children among them, for street scenes, or
//                { share, ages: [4, 12] }. Off by default. The rest of the
//                options is for adults
//   surgery      true for operations of the chest and the belly as common as they
//                are, or a factor. Off by default. `appearanceOf` draws them
//   babies       share of the adults who have a baby with them, as `baby`, or
//                { share, months: [3, 12], modes: ['pram', 'held', 'sling'] }.
//                Off by default. Nobody with a walking aid gets one
//   pregnancy    true for the usual share of women from 18 to 44, a share of
//                them, or { share, includeMale }. Off by default. Adds
//                `pregnancy` in weeks to those who are. The dimensions are the
//                ones from before the pregnancy
//   look         { tones, fair, coiled }, in place of the population's own
//   presentation 'feminine', 'masculine' or 'neutral' for everybody, or shares:
//                { feminine: .5, neutral: .2, masculine: .3 }
//   piercings, tattoos   true lets `appearanceOf` give them to these adults, as
//                often as surveys found them. The people stay the same
//   dyedHair     true lets `appearanceOf` dye the hair of some of these adults
//   accept       person => boolean, for any other rule
// The limits enter the draw itself: each sex and age counts by its share within
// them, as if the others had been sent away. Person i depends on the options, the
// seed and i alone, and the people are spread evenly however many there are.
function sample({
  population = 'europe', count = 1, seed = 1, women, sex, age = [youngest, oldest],
  percentiles = {}, percentilesOf, limits = {}, given = {}, aids = true, children = 0, babies = 0, pregnancy = false, look, presentation, surgery = false, piercings = false, tattoos = false, dyedHair = false, accept,
} = {}, { drawMinor, drawInfant }) {
  if (!(Number.isInteger(count) && count > 0)) throw new RangeError('Expected count as a positive whole number');
  if (!Number.isInteger(seed)) throw new TypeError('Expected seed as a whole number');
  const { share: young, ...childhood } = typeof children === 'object' ? children : { share: children };
  if (!(young >= 0 && young <= 1)) throw new RangeError('Expected children as a share from 0 to 1, or { share, ages }');
  if (!(+surgery >= 0)) throw new RangeError('Expected surgery as true, false or a factor from 0');
  const { share: parents, ...infancy } = typeof babies === 'object' ? babies : { share: babies };
  if (!(parents >= 0 && parents <= 1)) throw new RangeError('Expected babies as a share from 0 to 1, or { share, months, modes }');
  if (young && !drawMinor) throw new RangeError('A share of children needs parametric-human/population');
  if (parents && !drawInfant) throw new RangeError('A share of babies needs parametric-human/population');
  // A wrong option shows even when no baby happens to be drawn.
  if (parents) drawInfant(() => .5, infancy);
  const carrying = readShare(pregnancy);
  const table = resolve(population), band = checkAges(age), presentations = presentation !== undefined && checkPresentations(presentation);
  const share = shareOfWomen(table, { women, sex }, band), bounds = {};
  const narrow = (name, [low = 0, high = Infinity]) => {
    measurable(name);
    const [a, b] = bounds[name] ?? [0, Infinity];
    bounds[name] = [Math.max(a, low ?? 0), Math.min(b, high ?? Infinity)];
    if (!(bounds[name][0] < bounds[name][1])) throw new RangeError('No room between the limits of ' + name);
  };
  for (const [name, range] of Object.entries(limits)) narrow(name, range);
  if (Object.keys(percentiles).length) {
    const group = groupOf(table, percentilesOf ? { age, women, sex, ...percentilesOf } : { age: band, women: share });
    for (const [name, [low, high]] of Object.entries(percentiles)) {
      measurable(name);
      narrow(name, [groupPoint(group, table, name, low / 100), groupPoint(group, table, name, high / 100)]);
    }
  }
  const pinned = Object.entries(fixed(given)).map(([name, value]) => known(name, value));
  const held = Object.keys(bounds).filter(name => !pinned.some(([k]) => k === at[name])).map(name => at[name]);
  const order = [...held, ...[...latent.keys()].filter(k => !held.includes(k) && !pinned.some(([p]) => p === k))];
  const limit = held.map(k => bounds[latent[k]].map(v => v === 0 ? -Infinity : v === Infinity ? Infinity : forward(v, powers[k])));

  // Everybody of one sex and quarter year, once the known values are known.
  const drawn = new Map();
  const drawOf = (s, years) => {
    const model = modelOf(table, s, years);
    if (!drawn.has(model)) {
      const { mean, covariance } = condition(model.mean, model.covariance, pinned);
      drawn.set(model, { mean, covariance, l: cholesky(order.map(i => order.map(j => covariance[i][j]))) });
    }
    return drawn.get(model);
  };

  // Every sex and year of age with its share of the group.
  const cells = sexes.flatMap((s, i) => {
    const part = i ? 1 - share : share;
    if (!part) return [];
    const steps = ageSteps(table[s], band).map(([years, w]) => {
      if (!held.length && !pinned.length) return [years, w];
      const draw = drawOf(s, years);
      return [years, w * likelihood(modelOf(table, s, years), pinned) * shareInside({ mean: held.map(k => draw.mean[k]), l: draw.l }, limit)];
    });
    const total = steps.reduce((sum, [, w]) => sum + w, 0);
    // A share of women that the caller asked for stays, whatever the limits do.
    const scale = part * (women === undefined && sex === undefined ? 1 : 1 / total);
    return steps.map(([years, w]) => ({ sex: s, age: years, w: w * scale }));
  });
  const nobody = names => new RangeError('Nobody in ' + (table.id ?? 'this population') + ' meets the limits of ' + names.map(k => latent[k]).join(', '));
  const everybody = cells.reduce((sum, { w }) => sum + w, 0), width = (band[1] - band[0]) / Math.max(1, Math.round(band[1] - band[0]));
  if (!(everybody > 1e-300)) throw nobody([...held, ...pinned.map(([k]) => k)]);
  const pick = (u, only) => {
    const group = only ? cells.filter(cell => cell.sex === only) : cells;
    let left = u * group.reduce((sum, { w }) => sum + w, 0), k = 0;
    while (k < group.length - 1 && left >= group[k].w) left -= group[k++].w;
    while (k && !group[k].w) k--;
    return { sex: group[k].sex, age: group[k].age + width * (Math.min(left / group[k].w, 1) - .5) };
  };

  // Columns of the even sequence: who, the tone of the skin, then the first dimensions.
  const [who, tone, first] = [0, 1, 2], shares = look ? checkLook({ ...table.look, ...look }) : table.look;
  const dealt = { female: 0, male: 0 }, home = /^[A-Z]{3}$/.test(table.id) && { grewUpIn: table.id };
  return Array.from({ length: count }, (_, id) => {
    // Gait, aids, looks and presentations draw their own numbers, so they never change who is drawn.
    const [random, steps, needs, paint, fold, style] = [0, 1, 2, 3, 5, 19].map(stream => createRandom(mixSeed(mixSeed(seed, stream), id)));
    if (young) {
      const child = createRandom(mixSeed(mixSeed(seed, 4), id));
      if (child() < young) {
        // The clothes of the adults don't depend on who else is a child.
        dealt[pick(evenly(seed, id, who)).sex]++;
        return { id, ...home, ...drawMinor(child, { region: table.id, ...childhood, look: drawLook(shares, child(), child(), child(), fold()) }) };
      }
    }
    // Its own stream as well, clear of those that `appearanceOf` draws from, and
    // the same numbers for whoever `accept` sees.
    const carried = carrying && createRandom(mixSeed(mixSeed(seed, 9), id)), fate = carried && [carried(), carried()];
    let chosen;
    for (let attempt = 0; ; attempt++) {
      chosen = attempt ? pick(random(), women === undefined ? undefined : chosen.sex) : pick(evenly(seed, id, who));
      const { sex: s, age: years } = chosen, { mean, covariance, l } = drawOf(s, years);
      const z = new Float64Array(order.length), x = Float64Array.from(mean);
      order.forEach((k, r) => {
        let centre = mean[k];
        for (let j = 0; j < r; j++) centre += l[r][j] * z[j];
        // Three deviations either way: nobody rarer than one in 370 per dimension.
        let [a, b] = [-3, 3];
        if (r < held.length) [a, b] = limit[r].map((v, side) => Math.min(Math.max((v - centre) / l[r][r], side ? -8 : -8.2), side ? 8.2 : 8));
        z[r] = inside(a, b, !attempt && first + r < evenColumns ? evenly(seed, id, first + r) : random());
        x[k] = centre + l[r][r] * z[r];
      });
      if (held.length > 1) settle(x, z, { held, limit, order, l, mean, covariance }, random);
      held.forEach((k, r) => {
        if (x[k] < limit[r][0] - 1e-6 || x[k] > limit[r][1] + 1e-6) throw nobody([k]);
      });
      const drawn = person(s, years, x, { id, nth: dealt[s], ...home }), pace = [steps(), steps()];
      drawn.walker = walkerOf(table.structure, drawn, ...pace);
      const aid = drawAid(aidShares({ population: table, sex: s, age: years, aids }), pace[0], needs);
      if (aid) drawn.aid = aid;
      // The survey of walkers left out people who cannot walk alone.
      if (/chair/.test(aid?.type)) drawn.walker = { age: years };
      let k = 0;
      const weeks = fate ? drawPregnancy(years, s, () => fate[k++], pregnancy) : 0;
      if (weeks) drawn.pregnancy = weeks;
      drawn.look = drawLook(shares, attempt ? paint() : evenly(seed, id, tone), paint(), paint(), fold());
      if (+surgery) drawn.surgery = +surgery;
      if (presentations) drawn.presentation = drawPresentation(presentations, style());
      if (piercings) drawn.piercings = true;
      if (tattoos) drawn.tattoos = true;
      if (dyedHair) drawn.dyedHair = true;
      // Babies draw their own numbers too, and take the colouring of their adult.
      if (parents && !drawn.aid) {
        const infant = createRandom(mixSeed(mixSeed(seed, 8), id));
        if (infant() < parents) drawn.baby = drawInfant(infant, { ...infancy, look: drawn.look });
      }
      if (!accept || accept(drawn)) {
        dealt[s]++;
        return drawn;
      }
      if (attempt === 2000) throw new RangeError('Nobody met `accept` in 2000 draws');
    }
  });
}

// The normal point at share u of the part between a and b.
function inside(a, b, u) {
  if (a > 0) return -inside(-b, -a, 1 - u);
  const low = normalShare(a), high = normalShare(b);
  return high - low < 1e-12 ? (Math.abs(a) < Math.abs(b) ? a : b) : Math.min(Math.max(normalPoint(low + u * (high - low)), a), b);
}

// Several limits at once: drawing one after the other favours the wrong
// corners, so let the constrained dimensions trade places (Gibbs sampling)
// before the rest follow from them.
function settle(x, z, { held, limit, order, l, mean, covariance }, random) {
  const n = held.length, block = held.map(i => held.map(j => covariance[i][j]));
  const inverse = invert(block);
  for (let sweep = 0; sweep < 25; sweep++) for (let i = 0; i < n; i++) {
    let pull = 0;
    for (let j = 0; j < n; j++) if (j !== i) pull += inverse[i][j] * (x[held[j]] - mean[held[j]]);
    const centre = mean[held[i]] - pull / inverse[i][i], sd = Math.sqrt(1 / inverse[i][i]);
    x[held[i]] = centre + sd * inside((limit[i][0] - centre) / sd, (limit[i][1] - centre) / sd, random());
  }
  order.forEach((k, r) => {
    let centre = mean[k];
    for (let j = 0; j < r; j++) centre += l[r][j] * z[j];
    if (r < n) z[r] = (x[k] - centre) / l[r][r];
    else x[k] = centre + l[r][r] * z[r];
  });
}

function invert(a) {
  const n = a.length, m = a.map((row, i) => [...row, ...row.map((_, j) => Number(i === j))]);
  for (let i = 0; i < n; i++) {
    const p = m[i][i];
    for (let j = 0; j < 2 * n; j++) m[i][j] /= p;
    for (let k = 0; k < n; k++) if (k !== i) for (let j = 2 * n - 1, f = m[k][i]; j >= 0; j--) m[k][j] -= f * m[i][j];
  }
  return m.map(row => row.slice(n));
}
