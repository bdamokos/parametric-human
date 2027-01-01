// Write src/ladder-costs.mjs: what drawing takes, from gpu.mjs, and the
// meshes and posing time of every garment, hairstyle and accessory.
// HUMAN_BASES=build node scripts/ladder/costs.mjs gpu.json
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contract } from '../../src/contract.mjs';
import { assembleHuman, library } from '../../src/index.mjs';
import { count, piecesOf } from '../../src/ladder.mjs';
import { loadHuman } from '../../src/node/index.mjs';
import { areaOf } from './area.mjs';
import { groups, posing, yardstick } from './gpu.mjs';

const folder = process.env.HUMAN_BASES ?? 'build', base = await loadHuman(join(folder, 'female_base.glb')), other = await loadHuman(join(folder, 'male_base.glb'));
const { device, loop, light, work, pose: there } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const kinds = { cloth: ['wardrobe', ['plain', 'woven', 'draped']], hair: ['hair', ['solid', 'cards', 'dense']], trim: ['accessories', ['simple', 'fitted', 'fine']] };
const cheapest = { ms: 1e6, pixels: 1e5, ...Object.fromEntries(Object.entries(contract.parts).map(([part, steps]) => [part, Object.keys(steps)[0]])), body: 'full' };
// Milliseconds of the machine that measured the drawing.
let speed = 1;
const pose = human => posing(human) * speed;
function measure(recipe, pins, look) {
  const make = human => assembleHuman(human, { ...recipe, level: { ...cheapest, ...pins } });
  let human;
  try { human = make(base); } catch { human = make(other); }
  try { return look(human); } finally { human.dispose(); }
}
const tally = (human, level) => Object.values(count(human, level)).reduce(([d, v], row) => [d + row.draws, v + row.vertices], [0, 0]);

const items = {};
// Settling takes its time from the cloth that touches. So bags and jackets are
// measured over a shirt and jeans, trousers over shoes, and shoes under a skirt.
const settled = { cloth: 'woven', motion: 'settled' }, before = new Map(), over = { trim: ['oxford_shirt', 'jeans'], outerwear: ['oxford_shirt', 'jeans'], bottom: ['court_sneaker'], feet: ['pleated_skirt'] };
function without(recipe) {
  const key = JSON.stringify(recipe);
  if (!before.has(key)) before.set(key, { near: measure(recipe, {}, human => tally(human, 0)), areas: measure(recipe, {}, human => Object.fromEntries(Object.keys(kinds).map(part => [part, areaOf(human, groups[part])]))), far: measure(recipe, {}, human => tally(human, 1)), idle: measure(recipe, settled, pose) });
  return before.get(key);
}
// The first figures are slow while the engine warms up.
measure({}, settled, pose);
const dressed = assembleHuman(base, yardstick);
posing(dressed);
speed = there / posing(dressed);
dressed.dispose();
const joints = measure({}, {}, pose), idle = Math.max(joints, without({}).idle);
work.motion = { joints: { hook: +joints.toFixed(2) }, settled: { hook: +idle.toFixed(2) } };
for (const part of Object.keys(kinds)) {
  const [field, steps] = kinds[part];
  for (const id of library[field].ids()) {
    if (field === 'hair' && id === 'none') continue;
    const worn = over[part] ?? over[library[field].get(id).slots?.join()], bare = worn ? { wardrobe: worn } : {}, { near, far, idle, areas } = without(bare);
    const recipe = { ...bare, [field]: field === 'hair' ? id : [...bare[field] ?? [], id] }, less = (now, before) => now.map((v, i) => +(v - before[i]).toFixed(1));
    try {
      const rows = steps.map((step, i) => measure(recipe, { [part]: step }, human => [less(tally(human, 0), near), i ? null : less(tally(human, 1), far)]));
      const hook = Math.max(0, measure(recipe, settled, pose) - idle), full = rows.map(([row]) => row);
      // What the richest cloth adds to a pose, where it adds anything.
      const fit = part === 'cloth' ? measure(recipe, { ...settled, cloth: steps.at(-1) }, pose) - idle - hook : 0;
      if (fit > .5) full.at(-1).push(+fit.toFixed(1));
      const area = measure(recipe, {}, human => areaOf(human, groups[part])) - areas[part];
      items[id] = { part, area: +Math.max(0, area).toFixed(3), light: rows[0][1], steps: full, hook: +hook.toFixed(1) };
      console.log(id, JSON.stringify(items[id]));
    } catch (error) { console.error(id, error.message); }
  }
}
// Two digits say enough about a cost, and every page loads this table.
const digits = v => Number.isInteger(v) ? v : +v.toPrecision(2), brief = value => JSON.stringify(value, (_, v) => typeof v === 'number' ? digits(v) : v);
const write = v => String(digits(v)).replace(/\b0\./, '.');
function tableOf(rows) {
  const meshes = rows.map(([, { light, steps }]) => [light, ...steps]);
  return [rows.map(([id]) => id), rows.map(([, { area }]) => write(area)), rows.map(([, { hook }]) => write(hook)), rows.map(([, { steps }]) => steps.at(-1)[2] ? write(steps.at(-1)[2]) : ''),
    ...meshes[0].flatMap((_, i) => [0, 1].map(j => meshes.map(mesh => i && mesh[i][j] === mesh[i - 1][j] ? '' : write(mesh[i][j]))))].join('\n');
}
const rows = Object.entries(work).map(([part, steps]) => `    ${part}: ${brief(steps)},\n`).join('');
writeFileSync(new URL('../../src/ladder-costs.mjs', import.meta.url), `// Written by scripts/ladder/costs.mjs. Draws, thousands of vertices, shaded
// megapixels for a figure 1000 px tall, and milliseconds per pose. The fill of
// cloth, hair and trim is per megapixel that an item covers, its area. ladder.mjs
// says how to read the items.
export default {
  device: ${JSON.stringify(device)}, loop: ${loop}, light: ${light},
  work: {
${rows}  },
  items: {
${Object.keys(kinds).map(part => `    ${part}: \`${tableOf(Object.entries(items).filter(([, item]) => item.part === part))}\`,\n`).join('')}  },
};
`);
const outfits = [{ hair: 'bob', wardrobe: ['pintuck_blouse', 'pleated_skirt', 'penny_loafer'], accessories: ['watch'] }, { hair: 'long_waves', wardrobe: ['hoodie', 'jeans', 'court_sneaker'], accessories: ['backpack', 'stud'] }, { hair: 'side_part', wardrobe: ['oxford_shirt', 'blazer', 'pleated_trousers', 'derby'], accessories: ['glasses', 'dress_watch'] }];
for (const recipe of outfits) console.log('posing', JSON.stringify(recipe.wardrobe), measure(recipe, settled, pose).toFixed(1), 'table', (work.motion.settled.hook + Object.values(piecesOf(recipe)).flat().reduce((sum, id) => sum + (items[id]?.hook ?? 0), 0)).toFixed(1));
