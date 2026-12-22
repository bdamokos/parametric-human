// How much work a figure may take. A named level always takes the same steps
// for the parts of a person. A budget in milliseconds per frame, at a height
// on screen, buys steps from cheap to rich until it is used up.
import { contract } from './contract.mjs';
import costs from './ladder-costs.mjs';
import { positive } from './math.mjs';

// What a step adds to the look of a figure that fills the picture, against
// the step before. The planner buys the most of this per millisecond.
const gains = {
  body: [0, 10, 1, .5, .3], skin: [0, 6, 1], eyes: [0, 3, 1], hair: [0, 6, 1, 1],
  cloth: [0, 4, 1], trim: [0, 1, .3], motion: [0, 6],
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

// The ids of the clothes, accessories and hair that a recipe asks for.
export function piecesOf({ wardrobe, accessories, hair } = {}) {
  const ids = value => (Array.isArray(value) ? value : value ? [value] : []).map(item => item.id ?? item).filter(id => id !== 'none');
  return { cloth: ids(wardrobe), trim: ids(accessories), hair: ids(hair) };
}

// Work in milliseconds on a device. `work` holds draws, thousands of vertices,
// fill (shaded megapixels when the figure is 1000 px tall) and hook
// (JavaScript per pose).
export function timeOf({ draws = 0, vertices = 0, fill = 0, hook = 0 }, device, pixels) {
  return draws * device.draw + vertices * device.vertex + fill * device.pixel * (pixels / 1000) ** 2 + hook * device.hook;
}

// Something that isn't in the tables, such as a garment of your own, counts as
// the average of its kind.
const average = part => {
  const all = Object.values(costs.items).filter(item => item.part === part), mean = pick => all.reduce((sum, item) => sum + pick(item), 0) / all.length;
  const row = pick => [0, 1].map(k => mean(item => pick(item)[k]));
  return { area: mean(item => item.area), light: row(item => item.light), steps: all[0].steps.map((_, i) => row(item => item.steps[i])), hook: mean(item => item.hook) };
};
const averages = {}, known = (id, part) => costs.items[id] ?? (averages[part] ??= average(part));

// The work that one step of a part is likely to take. With a coarse body, the
// whole figure is drawn with its light meshes.
function expected(recipe) {
  const pieces = piecesOf(recipe);
  return (part, at, coarse, settled) => {
    const { steps, work = {} } = parts.get(part), row = work[steps[at]] ?? {}, list = pieces[part], shine = coarse && part !== 'body' ? costs.light : 1;
    if (part === 'motion') return { hook: row.hook + (at ? Object.entries(pieces).reduce((sum, [kind, ids]) => sum + ids.reduce((more, id) => more + known(id, kind).hook, 0), 0) : 0) };
    if (!list) return coarse && (part === 'skin' || part === 'eyes') ? { fill: (row.fill ?? 0) * shine } : row;
    const out = { draws: 0, vertices: 0, fill: 0, hook: 0 };
    for (const id of list) {
      const { area, light, steps: each } = known(id, part), [draws, vertices, fit = 0] = coarse ? light : each[Math.min(at, each.length - 1)];
      out.draws += draws;
      out.vertices += vertices;
      out.fill += (row.fill ?? 0) * area * shine;
      if (settled) out.hook += fit;
    }
    return out;
  };
}

// A level as { name, ms, seconds, pixels, device } and pinned parts. What can't
// be one says what to write instead.
function readLevel(level) {
  if (typeof level === 'number') throw new TypeError(`A level is a name or a budget. For ${level} ms per frame write { ms: ${level} }`);
  if (level === null || typeof level !== 'string' && (typeof level !== 'object' || Array.isArray(level))) throw new TypeError('Expected a level such as \'live\' or { ms: 8, pixels: 1080 }');
  return typeof level === 'string' ? { name: level } : { ...level };
}
function readDevice(device) {
  if (typeof device?.then === 'function') throw new TypeError('measureDevice answers later. Write: await measureDevice(renderer)');
  for (const name of ['draw', 'vertex', 'pixel', 'hook']) if (!(device?.[name] > 0 && device[name] < Infinity)) throw new TypeError(`Expected a device from measureDevice, with a positive time for ${name}`);
  return device;
}

// Settings that other libraries and habits suggest. Without this they would do
// nothing and nobody would notice.
const stepsFor = {
  quality: { low: "'crowd'", medium: "'live'", standard: "'live'", high: "'preview'", studio: "'preview'", ultra: "'film'" },
  lod: { 0: "body: 'full'", 1: "body: 'coarse'" }, textures: { false: "skin: 'plain', eyes: 'painted'", true: "skin: 'mapped', eyes: 'layered'" },
  microSkin: { false: "skin: 'mapped'", true: "skin: 'layered'" }, subdivision: { false: "body: 'full'", true: "body: 'smooth'" }, cloth: { simple: "cloth: 'plain'" },
};
function checkRecipe({ quality, detail } = {}) {
  if (quality !== undefined) throw new RangeError(`A recipe has no quality. Write level: ${stepsFor.quality[quality] ?? "'live'"}`);
  if (detail === undefined) return;
  const pins = Object.entries(Object(detail)).map(([name, value]) => stepsFor[name]?.[value] ?? (parts.has(name) ? `${name}: '${value}'` : null)).filter(Boolean);
  throw new RangeError(`A recipe has no detail. Write level: { ${["name: 'live'", ...pins].join(', ')} }`);
}

// Settle a level into a step for every part. The result follows from its
// arguments alone. Only a `device` measured by the caller brings in the speed
// of a machine. `ceiling` limits parts to steps that exist, with the reason.
// `only` names the parts to settle, by default all.
export function plan(level = 'live', { recipe, device = costs.device, ceiling = {}, only, work = expected(recipe) } = {}) {
  checkRecipe(recipe);
  const asked = readLevel(level), { levels } = contract;
  const { name = asked.seconds === undefined ? 'live' : asked.seconds < 60 ? 'preview' : asked.seconds < 1800 ? 'still' : 'film', ms, seconds, pixels, device: own, ...pins } = asked;
  // A budget alone may buy anything that WebGL draws.
  const reachable = asked.name || ms === undefined ? name : 'preview';
  if (!Object.hasOwn(levels, name)) throw new RangeError(`Unknown level ${name}. Expected ${Object.keys(levels).join(', ')}`);
  if (ms !== undefined && seconds !== undefined) throw new RangeError('Give a budget in ms or in seconds, not both');
  const named = levels[name], budget = { pixels: positive(pixels ?? named.pixels, 'pixels') }, clock = readDevice(own ?? device);
  if (ms !== undefined) budget.ms = positive(ms, 'ms');
  else if (seconds ?? named.seconds) budget.seconds = positive(seconds ?? named.seconds, 'seconds');
  for (const part of Object.keys(pins)) step(part, pins[part]);

  const chosen = {}, skipped = [], top = {}, visible = 872.5 / budget.pixels;
  for (const [part, { steps, sizes, levels: reach }] of parts) {
    if (only && !only.includes(part)) continue;
    const furthest = levels[reachable].parts[part] ?? reach?.[reachable];
    let high = furthest ? step(part, furthest) : steps.length - 1;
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
  const price = (part, steps = chosen) => timeOf(work(part, steps[part], !steps.body, steps.motion > 0), clock, budget.pixels);
  const spend = steps => Object.keys(steps).reduce((sum, part) => sum + price(part, steps), 0);
  if (!budget.ms) Object.assign(chosen, top);
  else {
    do buy(); while (swap());
    const spent = spend(chosen);
    for (const part in top) for (let at = chosen[part] + 1; at <= top[part]; at++) skipped.push({ part, step: parts.get(part).steps[at], reason: `takes ${(spend({ ...chosen, [part]: at }) - spent).toFixed(1)} ms more, over the budget` });
  }
  // The step that adds the most per millisecond comes first.
  function buy() {
    const open = new Set(Object.keys(top));
    for (;;) {
      const spent = spend(chosen);
      let best;
      // Light or full meshes comes first, because it changes the price of the rest.
      for (const part of open.has('body') && chosen.body < Math.min(1, top.body) ? ['body'] : open) if (chosen[part] < top[part]) {
        const total = spend({ ...chosen, [part]: chosen[part] + 1 }), worth = parts.get(part).gains[chosen[part] + 1] / Math.max(.01, total - spent);
        if (!best || worth > best.worth) best = { part, total, worth };
      }
      if (!best) return;
      if (best.total <= budget.ms) chosen[best.part]++;
      else open.delete(best.part);
    }
  }
  // Small steps can stand in the way of a better one. Give one part back then.
  function swap() {
    for (const part in top) if (chosen[part] < top[part]) {
      const { gains } = parts.get(part), next = chosen[part] + 1;
      for (const other in top) if (other !== part && !pins[other]) for (let at = chosen[other], lost = 0; at-- > 0;) {
        lost += parts.get(other).gains[at + 1];
        if (lost >= gains[next]) break;
        if (spend({ ...chosen, [part]: next, [other]: at }) > budget.ms) continue;
        Object.assign(chosen, { [part]: next, [other]: at });
        return true;
      }
    }
    return false;
  }
  const settled = Object.fromEntries(Object.entries(chosen).map(([part, at]) => [part, parts.get(part).steps[at]]));
  const estimate = Object.fromEntries(Object.keys(chosen).map(part => [part, +price(part).toFixed(2)]));
  estimate.total = +spend(chosen).toFixed(2);
  return { name, budget, parts: settled, estimate, skipped };
}

// Has a part been taken as far as this step? A figure from before
// `definePart` has the lightest step of that part.
export const reaches = (chosen, part, name) => (chosen[part] === undefined ? 0 : step(part, chosen[part])) >= step(part, name);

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

// A level for a figure that is already assembled. Its body and motion can move
// to cheaper steps. The other parts stay as they were built, and clothes and
// hair follow the body to its light level. Its own meshes replace the tables.
export function replan(level, figure, { parts: built }) {
  const ceiling = Object.fromEntries(Object.entries(built).map(([part, step]) => [part, { step, reason: 'the figure was assembled without it' }]));
  const typical = expected(figure.recipe), counted = [count(figure, 0), count(figure, 1)], moves = ['body', 'motion'];
  const work = (part, at, coarse) => {
    const each = moves.includes(part) ? at : step(part, built[part]), { hook, fill } = typical(part, each, coarse), rows = counted[coarse ? 1 : 0];
    const { draws, vertices } = rows[part] ?? { draws: 0, vertices: 0 };
    return { hook, fill, draws, vertices };
  };
  const next = plan(level, { recipe: figure.recipe, ceiling, only: Object.keys(built), work });
  for (const part in built) if (!moves.includes(part)) next.parts[part] = built[part];
  next.skipped = next.skipped.filter(({ part }) => moves.includes(part));
  return next;
}

// What the figure takes as it stands: counted per part, and the time of its
// last few poses. The time depends on the machine and on nothing else.
export function costOf(figure, { poses = 5 } = {}) {
  const work = count(figure, figure.lod[0].some(mesh => mesh.visible) ? 0 : 1), entry = figure.state?.pose ?? {}, times = [];
  for (let i = 0; i < poses; i++) {
    const start = performance.now();
    figure.setPose(entry);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { parts: work, pose: times[times.length >> 1] };
}
