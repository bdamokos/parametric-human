// Clothes, hair and accessories taken one family at a time.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman, createLibrary, library } from 'parametric-human';
import { catalog as eyewear } from '../src/accessories/eyewear.mjs';
import { eyewearIds } from '../src/accessories/eyewear-ids.mjs';
import { accessoryCatalog } from '../src/accessories.mjs';
import { hairCatalog } from '../src/hair.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const kinds = {
  wardrobe: ['wardrobe', 'basics', 'shirts', 'knits', 'coats', 'pants', 'skirts', 'footwear', 'evening'],
  hair: ['hair', 'short', 'medium', 'long', 'coils', 'updos'],
  facialHair: ['hair', 'facial'],
  accessories: ['accessories', 'classic', 'eyewear', 'headwear', 'hairpieces', 'ears', 'neck', 'wrist', 'watches', 'watches-digital', 'watches-sport', 'watches-smart',
    'hands', 'wraps', 'carry', 'audio', 'hearing', 'piercings', 'medical'],
};
const direct = ['basics', 'shirts', 'knits', 'skirts', 'evening'];
const families = [];
for (const [kind, [folder, ...names]] of Object.entries(kinds)) for (const name of names) {
  const entry = await import(folder === 'wardrobe' && direct.includes(name) ? `../src/wardrobe/${name}.mjs` : `../src/library/${folder}/${name}.mjs`);
  const lists = Object.entries(entry), isList = ([, value]) => Array.isArray(value);
  families.push({ kind, name, parts: lists.find(([, value]) => typeof value === 'object' && !Array.isArray(value))[1], catalog: lists.find(isList)?.[1] });
}
const of = kind => families.filter(family => family.kind === kind), base = syntheticHuman();

test('the families together are the default library', () => {
  for (const kind of Object.keys(kinds)) {
    const all = Object.assign({}, ...of(kind).map(({ parts }) => parts)), ids = library[kind].ids();
    // Hair lists the six basic cuts last.
    if (kind === 'hair') assert.deepEqual(Object.keys(all).sort(), ids.toSorted());
    else assert.deepEqual(Object.keys(all), ids);
    for (const id of ids) assert.equal(all[id].install, library[kind].get(id).install, id);
  }
  const sorted = list => list.toSorted((a, b) => a.id < b.id ? -1 : 1);
  assert.deepEqual(sorted(of('hair').flatMap(({ catalog }) => catalog)), sorted(hairCatalog));
  assert.deepEqual(of('accessories').flatMap(({ catalog = [] }) => catalog), accessoryCatalog);
});

for (const { kind, name, parts, catalog } of families) test(`a figure takes from ${kind} ${name} alone`, () => {
  const own = createLibrary({ [kind]: parts }), id = Object.keys(parts)[0];
  for (const entry of catalog ?? []) assert.ok(own[kind].has(entry.id), entry.id);
  const human = assembleHuman(base, { level: 'crowd', [kind]: kind === 'hair' || kind === 'facialHair' ? id : [id] }, { library: own });
  assert.ok([...human.plugins.keys()].some(key => kind === 'facialHair' ? key === 'facial-hair' : key.startsWith(kind + '/' + id)), id);
  human.dispose();
});

test('hair makes room for every pair of glasses', () => {
  assert.deepEqual(eyewearIds, eyewear.map(({ id }) => id));
});
