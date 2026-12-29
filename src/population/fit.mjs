// From a sampled person to a body with those dimensions: a small recipe for
// assembleHuman. The figure is measured as the survey measured people, and its
// segment proportions change until the measurements agree.
import { readPregnancy } from '../shared/pregnancy.mjs';
import { cholesky } from './math.mjs';
import { AGE } from '../ageing.mjs';
import { SKULLS } from '../face-shape.mjs';
import { measureHuman } from './measure.mjs';

export { measureHuman };

// How far two trained observers may differ on the same person, in metres
// (Natick TR-11/017, table G-1). Nearer than this there is nothing to gain.
export const TOLERANCE = Object.freeze({
  stature: .006, sittingHeight: .006, biacromialBreadth: .008, shoulderElbowLength: .006, waistCircumference: .012,
  hipCircumference: .012, acromialHeight: .007, trochanterionHeight: .004, crotchHeight: .01, wristHeight: .011, span: .01,
  thumbTipReach: .02, overheadReachSitting: .02, eyeHeightSitting: .008, elbowRestHeight: .01, thighClearance: .003,
  kneeHeightSitting: .002, poplitealHeight: .006, buttockKneeLength: .006, buttockPoplitealLength: .007,
  hipBreadthSitting: .006, hipBreadth: .006, bideltoidBreadth: .008, elbowToElbowBreadth: .017, forearmHandLength: .004,
  handLength: .003, handBreadth: .002, footLength: .003, footBreadth: .002, chestCircumference: .014, chestDepth: .004,
  waistBreadth: .006, waistDepth: .006, abdominalDepthSitting: .01, neckCircumference: .006, upperArmCircumference: .006,
  thighCircumference: .006, calfCircumference: .004, headCircumference: .003, headLength: .002, headBreadth: .002,
  eyeHeight: .008,
});
// The length and breadth of the head have a face trait each and don't touch the
// rest of the body. The tape around it sets the size of the head, and a trait
// makes up what its shape still lacks. Weight follows from stature and body mass index.
const REPORTED = ['headLength', 'headBreadth', 'eyeHeight', 'weight'];
const SKULL = { headBreadth: 'skull_width', headLength: 'skull_length', headCircumference: 'skull_fullness' };
// Finer than the skin mesh and the soft parts of a body can be read, a small
// tolerance would only outweigh the others.
const FINEST = .004, MASS = .5;
// How near the dimensions named first should come.
const CLOSE = .001;

// Where dimensions pull against each other, designers ask for these first.
const FIRST = { stature: 2, sittingHeight: 2, eyeHeightSitting: 1.5, thumbTipReach: 3.5, elbowRestHeight: 1.5, poplitealHeight: 1.3, bideltoidBreadth: 2, waistCircumference: 2, trochanterionHeight: .4 };
// Flesh spreads on a seat and the skin of a figure does not, so one body can't
// have both widths of a person. A posture picks the one that shows.
const POSTURES = {
  any: [], standing: ['hipBreadthSitting', 'thighClearance', 'abdominalDepthSitting', 'elbowToElbowBreadth'],
  sitting: ['hipBreadth', 'hipCircumference', 'thighCircumference', 'crotchHeight', 'trochanterionHeight', 'waistBreadth', 'waistDepth'],
};

// What the fit may change: [segment, axes, how far from one it usually goes].
const FREE = [
  ['neck', ['height'], .035], ['neck', ['width', 'depth'], .15], ['shoulders', ['width'], .25],
  ['chest', ['height'], .1], ['chest', ['width'], .2], ['chest', ['depth'], .2],
  ['waist', ['height'], .1], ['waist', ['width'], .2], ['waist', ['depth'], .2],
  ['pelvis', ['height'], .1], ['pelvis', ['width'], .25], ['pelvis', ['depth'], .2],
  ['upperarm', ['length'], .12], ['upperarm', ['girth'], .2], ['forearm', ['length'], .12], ['forearm', ['girth'], .2],
  ['hand', ['length'], .12], ['hand', ['width', 'depth'], .12], ['thigh', ['length'], .12], ['thigh', ['girth'], .2],
  ['shin', ['length'], .2], ['shin', ['girth'], .2], ['foot', ['length'], .12], ['foot', ['width', 'height'], .12],
];
const index = (segment, axis) => 1 + FREE.findIndex(([s, axes]) => s === segment && axes.includes(axis));
// Neighbours that no survey dimension separates change together.
const TIES = [[['chest', 'height'], ['waist', 'height'], .06], [['waist', 'height'], ['pelvis', 'height'], .06], [['chest', 'width'], ['chest', 'depth'], .1],
  [['pelvis', 'width'], ['pelvis', 'depth'], .1], [['waist', 'width'], ['waist', 'depth'], .1], [['upperarm', 'girth'], ['forearm', 'girth'], .08],
  [['thigh', 'girth'], ['shin', 'girth'], .12]].map(([a, b, sd]) => [index(...a), index(...b), sd]);
// How far each change may go. A shorter neck would leave no room for a collar.
const LIMITS = { neck: [.9, 1.15], hand: [.8, 1.25], foot: [.8, 1.25] }, LIMIT = [.7, 1.6];
const bounds = [[.8, 1.25], ...FREE.map(([segment, axes]) => segment === 'neck' && axes[0] !== 'height' ? [.75, 1.5] : LIMITS[segment] ?? LIMIT)].map(range => range.map(Math.log)).concat([[-1, 1]]);

// Fat and lean change the shape and not only the size. These are the identity
// targets along the way from thin to heavy, by step.
const flesh = step => ({ weight: Math.min(Math.max(step, -1), 1), body_fat_soft: Math.min(Math.max(step - 1, 0), 1) });
const STEPS = [-1, 0, 1, 2];

// One more change: how much the hips stand out from the waist.
const CURVY = FREE.length + 1, COUNT = FREE.length + 2;

const recipeOf = (theta, morphs) => {
  const proportions = {};
  FREE.forEach(([segment, axes], k) => {
    for (const axis of axes) (proportions[segment] ??= {})[axis] = +Math.exp(theta[k + 1]).toFixed(4);
  });
  const curvy = +theta[CURVY].toFixed(3);
  return { heightScale: +Math.exp(theta[0]).toFixed(4), morphs: { ...morphs, ...curvy && { curvy } }, proportions };
};

// A fitter for the figures that `assemble(base, recipe)` makes, such as assembleHuman.
export function createFitter({ assemble }) {
  const responses = new WeakMap();
  function measure(base, recipe) {
    const figure = assemble(base, { ...recipe, level: 'crowd' });
    try { return measureHuman(figure); } finally { figure.dispose(); }
  }
  // It takes a few seconds, so callers may do it ahead of time.
  const prepareFit = base => respond(base, measure, responses);
  return Object.freeze({ TOLERANCE, measureHuman, prepareFit, fitPerson: (base, person, options) => fit(base, person, options, { measure, prepareFit }) });
}

// How every measure answers to every change, found once per base.
function respond(base, measure, responses) {
  if (responses.has(base)) return responses.get(base);
  const rest = new Float64Array(COUNT), flat = measure(base, recipeOf(rest, {}));
  const names = Object.keys(TOLERANCE).filter(name => !REPORTED.includes(name)).concat('bmi');
  const slope = names.map(() => new Float64Array(rest.length));
  for (let k = 0; k < rest.length; k++) {
    const theta = Float64Array.from(rest), step = k === CURVY ? .5 : .05;
    theta[k] = step;
    const moved = measure(base, recipeOf(theta, {}));
    names.forEach((name, i) => { slope[i][k] = Math.log(moved[name] / flat[name]) / step; });
  }
  const mass = STEPS.map(at => at === 0 ? flat.bmi : measure(base, recipeOf(rest, flesh(at))).bmi);
  const response = { names, slope, mass };
  responses.set(base, response);
  return response;
}

function solve(a, b) {
  const l = cholesky(a), n = b.length, x = Float64Array.from(b);
  for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= l[i][k] * x[k]; x[i] /= l[i][i]; }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= l[k][i] * x[k]; x[i] /= l[i][i]; }
  return x;
}

// `base` is a loaded base of the person's sex. `dimensions` may hold only some
// of a person's dimensions: the others stay as the base has them. `recipe` adds
// hair, clothes and face, for example from appearanceOf. Returns the finished
// recipe, the figure's own dimensions, their difference from the person, and
// the names of those further off than twice the survey's tolerance. `first`
// names the dimensions a design depends on: the others give way to them.
function fit(base, { age, dimensions, child, pregnancy }, { posture = 'any', first = [], recipe: look = {}, steps = 4 } = {}, { measure, prepareFit }) {
  if (!Object.hasOwn(POSTURES, posture)) throw new RangeError('Unknown posture ' + posture + ', only ' + Object.keys(POSTURES).join(', '));
  if (child) throw new TypeError('This person is a child. Only adults are fitted');
  // Surveys leave out pregnancy: the body is fitted as it was before, and the
  // recipe adds the weeks.
  const weeks = readPregnancy(pregnancy, { age });
  const aside = new Set(POSTURES[posture]);
  const { names, slope, mass } = prepareFit(base);
  for (const [name, value] of Object.entries(dimensions)) {
    if (!(name in TOLERANCE) && name !== 'bmi' && name !== 'weight') throw new RangeError('Unknown dimension ' + name);
    if (!(value > 0)) throw new TypeError('Expected a positive ' + name);
  }
  const strange = first.find(name => !names.includes(name));
  if (strange) throw new RangeError('Unknown dimension ' + strange + ' in first');
  const want = { ...dimensions };
  if (!want.bmi && want.weight && want.stature) want.bmi = want.weight / want.stature ** 2;
  const rows = names.map((name, i) => ({ name, i })).filter(({ name }) => want[name]);
  let fat = 0;
  if (want.bmi) {
    const k = Math.min(Math.max(mass.findIndex(value => value > want.bmi), 1), STEPS.length - 1);
    const i = want.bmi > mass.at(-1) ? STEPS.length - 1 : k;
    fat = Math.min(Math.max(STEPS[i - 1] + (want.bmi - mass[i - 1]) / (mass[i] - mass[i - 1]), -1), 2);
  }
  // The stoop and the lost height of an older person count in every measure, and
  // so do the places where somebody carries fat and the form of the seat.
  const old = age ?? look.age, own = { ...look.bodyFat && { bodyFat: look.bodyFat }, ...look.glutes && { glutes: look.glutes }, ...old && { age: Math.min(Math.max(old, AGE[0]), AGE[1]) }, ...look.ageing && { ageing: look.ageing } };
  const morphs = Object.fromEntries(Object.entries({ ...look.morphs, ...flesh(fat) })
    .filter(([, v]) => v).map(([name, v]) => [name, +v.toFixed(3)]));

  const n = COUNT, local = slope.map(row => Float64Array.from(row));
  const tolerance = name => {
    const usual = name === 'bmi' ? MASS : Math.max(TOLERANCE[name], FINEST);
    if (first.includes(name)) return name === 'bmi' ? usual / 6.5 : Math.min(usual / 6.5, CLOSE);
    return usual / (FIRST[name] ?? 1) * (aside.has(name) ? 5 : 1);
  };
  const free = Object.entries(SKULL).filter(([name, trait]) => want[name] && look.face?.[trait] === undefined);
  // The traits that bring the skull to its measures from where it is.
  const shape = (now, measured, size) => Object.fromEntries(free.map(([name, trait]) => [trait, +Math.min(Math.max(
    (now[trait] ?? 0) + (want[name] - measured[name]) / size / SKULLS[trait], -1), 1).toFixed(2)]));
  let theta = new Float64Array(n), last, best, skull = {};
  for (let round = 0; round <= steps; round++) {
    const recipe = { ...recipeOf(theta, morphs), ...own, ...free.length && { face: skull } }, whole = measure(base, recipe);
    const measured = { ...whole, headCircumference: whole.headCircumference - SKULLS.skull_fullness * (skull.skull_fullness ?? 0) * recipe.heightScale };
    const miss = rows.reduce((sum, { name }) => sum + ((want[name] - measured[name]) / tolerance(name)) ** 2, 0) / Math.max(rows.length, 1);
    if (!best || miss < best.miss) best = { recipe, measured: whole, miss };
    if (round === steps || last && miss > .97 * last.miss && miss <= last.miss) break;
    // Learn from the last step how this body answers (Broyden).
    if (last) {
      const step = theta.map((v, k) => v - last.theta[k]), size = step.reduce((sum, v) => sum + v * v, 0);
      if (size > 1e-10) for (const { name, i } of rows) {
        const off = Math.log(measured[name] / last.measured[name]) - local[i].reduce((sum, v, k) => sum + v * step[k], 0);
        for (let k = 0; k < n; k++) local[i][k] += off * step[k] / size;
      }
    }
    last = { theta, measured, miss };
    const a = Array.from({ length: n }, () => new Float64Array(n)), b = new Float64Array(n);
    const add = (row, value, weight) => {
      for (let p = 0; p < n; p++) if (row[p]) {
        b[p] += weight * row[p] * value;
        for (let q = 0; q < n; q++) a[p][q] += weight * row[p] * row[q];
      }
    };
    for (const { name, i } of rows) {
      const now = local[i].reduce((sum, v, k) => sum + v * theta[k], 0);
      add(local[i], now + Math.log(want[name] / measured[name]), (want[name] / tolerance(name)) ** 2);
    }
    const unit = (...at) => { const row = new Float64Array(n); at.forEach((k, sign) => { row[k] = sign ? -1 : 1; }); return row; };
    add(unit(0), 0, 1 / .1 ** 2);
    FREE.forEach(([, , sd], k) => add(unit(k + 1), 0, 1 / sd ** 2));
    add(unit(CURVY), 0, 1 / .5 ** 2);
    for (const [p, q, sd] of TIES) add(unit(p, q), 0, 1 / sd ** 2);
    theta = solve(a, b).map((v, k) => Math.min(Math.max(v, bounds[k][0]), bounds[k][1]));
    skull = shape(skull, Object.fromEntries(free.map(([name]) => [name, whole[name] * Math.exp(theta[0]) / recipe.heightScale])), Math.exp(theta[0]));
  }
  for (let k = 0; k < 3 && free.length; k++) {
    const { recipe, measured } = best, face = shape(recipe.face, measured, recipe.heightScale);
    if (free.every(([, trait]) => Math.abs(face[trait] - (recipe.face[trait] ?? 0)) < .03)) break;
    const next = { ...recipe, face };
    best = { recipe: next, measured: measure(base, next) };
  }
  const residuals = {}, beyond = [];
  for (const [name, value] of Object.entries(want)) {
    residuals[name] = best.measured[name] - value;
    const limit = name === 'bmi' ? MASS : name === 'weight' ? MASS * best.measured.stature ** 2 : Math.max(TOLERANCE[name], .005);
    if (Math.abs(residuals[name]) > 2 * limit) beyond.push(name);
  }
  const face = { ...look.face, ...best.recipe.face };
  return { recipe: { ...look, ...best.recipe, ...Object.keys(face).length && { face }, ...weeks && { pregnancy: weeks } }, measured: best.measured, residuals, beyond };
}
