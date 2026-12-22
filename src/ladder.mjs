// How much work a figure may take. A level is a budget: milliseconds per
// frame, or seconds per picture, at a height on screen. It buys steps for the
// parts of a person, from cheap to rich, until the budget is used up.
import { contract } from './contract.mjs';
import costs from './ladder-costs.mjs';
import { positive } from './math.mjs';

// What a step adds to the look of a figure that fills the picture, against
// the step before. The planner buys the most of this per millisecond.
const gains = {
  body: [0, 10, 1, .5, .3], skin: [0, 6, 1], eyes: [0, 3, 1], hair: [0, 6, 1, 1],
  cloth: [0, 4, 1], trim: [0, 1, .3], motion: [0, 2],
};
const parts = new Map(Object.entries(contract.parts).map(([name, sizes]) => [name, {
  steps: Object.keys(sizes), sizes: Object.values(sizes), gains: gains[name], work: costs.work[name], levels: null,
}]));

// Add a part of your own, for example nails. `steps` run from cheap to rich as
// { name, size, gain, work }: the smallest feature the step adds in
// millimetres, its weight against the built-in parts (about 1), and the work
// it takes. `levels` says how far each named level goes, by default all the way.
export function definePart(name, { steps, levels = {} }) {
  if (parts.has(name)) throw new RangeError('Part ' + name + ' is taken');
  if (!steps?.length || steps.some(step => typeof step.name !== 'string')) throw new TypeError('Expected steps with names');
  parts.set(name, {
    steps: steps.map(step => step.name), sizes: steps.map(step => step.size ?? Infinity), gains: steps.map(step => step.gain ?? 1),
    work: Object.fromEntries(steps.map(step => [step.name, step.work ?? {}])), levels,
  });
  return () => parts.delete(name);
}

const step = (part, name) => {
  const at = parts.get(part)?.steps.indexOf(name) ?? -1;
  if (at < 0) throw new RangeError(parts.has(part) ? `Unknown ${part} step ${name}. Expected ${parts.get(part).steps.join(', ')}` : 'Unknown part ' + part);
  return at;
};

// How many pieces of clothing and accessories a recipe asks for.
export function countOf({ wardrobe = [], accessories = [], hair } = {}) {
  const list = value => (Array.isArray(value) ? value.length : value ? 1 : 0);
  return { cloth: list(wardrobe), trim: list(accessories), hair: hair && hair !== 'none' ? 1 : 0 };
}

// Work in milliseconds on a device. `work` holds draws, thousands of vertices,
// fill (what covering the pixels takes when the figure is 1000 px tall) and
// hook (JavaScript per pose).
export function timeOf({ draws = 0, vertices = 0, fill = 0, hook = 0 }, device, pixels) {
  return draws * device.draw + vertices * device.vertex + fill * device.pixel * (pixels / 1000) ** 2 + hook * device.hook;
}

// `per` is what every garment or accessory adds to a part.
function total({ per = {}, ...work } = {}, count) {
  for (const [thing, more] of Object.entries(per)) for (const [key, value] of Object.entries(more)) work[key] = (work[key] ?? 0) + value * (count[thing] ?? 0);
  return work;
}

// Settle a level into a step for every part. The result follows from its
// arguments alone. Only a `device` measured by the caller brings in the speed
// of a machine. `ceiling` limits parts to steps that exist, with the reason.
export function plan(level = 'live', { recipe, device = costs.device, ceiling = {}, work = {} } = {}) {
  const asked = typeof level === 'string' ? { name: level } : { ...level }, { levels } = contract;
  const { name = asked.seconds === undefined ? 'live' : asked.seconds < 60 ? 'preview' : asked.seconds < 1800 ? 'still' : 'film', ms, seconds, pixels, device: own, ...pins } = asked;
  if (!Object.hasOwn(levels, name)) throw new RangeError(`Unknown level ${name}. Expected ${Object.keys(levels).join(', ')}`);
  if (ms !== undefined && seconds !== undefined) throw new RangeError('Give a budget in ms or in seconds, not both');
  const named = levels[name], budget = { pixels: positive(pixels ?? named.pixels, 'pixels') }, clock = own ?? device;
  if (seconds !== undefined || ms === undefined && named.seconds) budget.seconds = positive(seconds ?? named.seconds, 'seconds');
  else budget.ms = positive(ms ?? named.ms, 'ms');
  for (const part of Object.keys(pins)) step(part, pins[part]);

  const count = countOf(recipe), price = (part, at) => {
    const { steps, work: typical } = parts.get(part);
    return timeOf(work[part]?.[steps[at]] ?? total(typical?.[steps[at]], count), clock, budget.pixels);
  };
  const chosen = {}, skipped = [], top = {}, visible = 872.5 / budget.pixels;
  for (const [part, { steps, sizes, levels: reach }] of parts) {
    let high = named.parts[part] ? step(part, named.parts[part]) : reach?.[name] ? step(part, reach[name]) : steps.length - 1;
    const limit = ceiling[part] && step(part, ceiling[part].step);
    if (limit < high) {
      skipped.push({ part, step: steps[high], reason: ceiling[part].reason });
      high = limit;
    }
    // No detail that the picture can't resolve: under half a pixel.
    while (high > 0 && sizes[high] < visible) {
      skipped.push({ part, step: steps[high], reason: `its ${sizes[high]} mm detail is under half a pixel` });
      high--;
    }
    top[part] = high;
    chosen[part] = 0;
    if (pins[part]) {
      chosen[part] = top[part] = limit === undefined ? step(part, pins[part]) : Math.min(limit, step(part, pins[part]));
      if (steps[chosen[part]] !== pins[part]) skipped.push({ part, step: pins[part], reason: ceiling[part].reason });
    }
  }
  if (budget.seconds) for (const part in top) chosen[part] = top[part];
  else {
    let spent = Object.keys(chosen).reduce((sum, part) => sum + price(part, chosen[part]), 0);
    for (;;) {
      let best;
      for (const part in top) if (chosen[part] < top[part]) {
        const extra = price(part, chosen[part] + 1) - price(part, chosen[part]), worth = parts.get(part).gains[chosen[part] + 1] / Math.max(.01, extra);
        if (!best || worth > best.worth) best = { part, extra, worth };
      }
      if (!best) break;
      if (spent + best.extra > budget.ms) {
        const { steps } = parts.get(best.part);
        for (let at = chosen[best.part] + 1; at <= top[best.part]; at++) skipped.push({ part: best.part, step: steps[at], reason: `about ${(price(best.part, at) - price(best.part, chosen[best.part])).toFixed(1)} ms more than the budget allows` });
        top[best.part] = chosen[best.part];
        continue;
      }
      spent += best.extra;
      chosen[best.part]++;
    }
  }
  const settled = Object.fromEntries(Object.entries(chosen).map(([part, at]) => [part, parts.get(part).steps[at]]));
  const estimate = Object.fromEntries(Object.entries(chosen).map(([part, at]) => [part, +price(part, at).toFixed(2)]));
  estimate.total = +Object.values(estimate).reduce((a, b) => a + b, 0).toFixed(2);
  return { name, budget, parts: settled, estimate, skipped };
}

// Has a part been taken as far as this step?
export const reaches = (chosen, part, name) => step(part, chosen[part]) >= step(part, name);

const owner = name => (/^Garment_/.test(name) ? 'cloth' : /^Hair_/.test(name) ? 'hair' : /^Human_(eyes|iris|cornea|pupil|sclera|waterline|tear)/.test(name) ? 'eyes' : /^Human_/.test(name) ? 'body' : 'trim');

// Count what the meshes of a figure ask of the GPU, per part and level of
// detail. A mesh that casts a shadow is drawn once more.
export function count(figure, level) {
  const out = {};
  figure.root.traverse(mesh => {
    if (!mesh.isMesh || figure.lod.flat().includes(mesh) && !figure.lod[level].includes(mesh)) return;
    const { index, attributes: { position } } = mesh.geometry, row = out[owner(mesh.material.name)] ??= { draws: 0, vertices: 0, triangles: 0 }, passes = mesh.castShadow ? 2 : 1;
    row.draws += passes;
    row.vertices += passes * position.count / 1000;
    row.triangles += (index ? index.count : position.count) / 3;
  });
  return out;
}

// The work of a figure as it was built, for each step it can still move to.
function workOf(figure, built) {
  const items = countOf(figure.recipe), [full, light] = [count(figure, 0), count(figure, 1)], out = {};
  for (const [name, { steps, work }] of parts) out[name] = Object.fromEntries(steps.map(each => [each, total(work?.[each], items)]));
  // Everything on the light level changes with the body.
  const sum = (rows, key) => Object.values(rows).reduce((all, row) => all + row[key], 0);
  for (const each of parts.get('body').steps) {
    const rows = each === 'coarse' ? light : full, fill = Object.entries(built).reduce((all, [part, at]) => all + (part === 'body' || part === 'motion' ? 0 : out[part][at]?.fill ?? 0), out.body[each].fill ?? 0);
    out.body[each] = { draws: sum(rows, 'draws'), vertices: sum(rows, 'vertices'), fill: each === 'coarse' ? fill * costs.light : fill };
  }
  for (const name of parts.keys()) if (!['body', 'motion'].includes(name)) for (const each in out[name]) out[name][each] = {};
  return out;
}

// A level for a figure that is already assembled. Its body and motion can move
// to cheaper steps. The other parts stay as they were built, and clothes and
// hair follow the body to its light level.
export function replan(level, figure, { parts: built }) {
  const ceiling = Object.fromEntries(Object.entries(built).map(([part, step]) => [part, { step, reason: 'the figure was assembled without it' }]));
  const next = plan(level, { recipe: figure.recipe, ceiling, work: workOf(figure, built) }), moves = ['body', 'motion'];
  for (const part in built) if (!moves.includes(part)) next.parts[part] = built[part];
  next.skipped = next.skipped.filter(({ part }) => moves.includes(part));
  return next;
}

// What the figure takes as it stands: counted per part, and the time of its
// last few poses. The time depends on the machine and on nothing else.
export function costOf(figure, { poses = 5 } = {}) {
  const work = count(figure, figure.level.parts.body === 'coarse' ? 1 : 0), entry = figure.state?.pose ?? {}, times = [];
  for (let i = 0; i < poses; i++) {
    const start = performance.now();
    figure.setPose(entry);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { parts: work, pose: times[times.length >> 1] };
}
