// Who may import whom. A page that asks for a part of the package gets that part, and
// one that asks for adults gets nothing of children and babies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Code } from '../scripts/test/parts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), code = new Code(root), { exports } = JSON.parse(readFileSync(root + 'package.json', 'utf8'));
const entries = Object.entries(exports).filter(([, file]) => file.endsWith('.mjs')), own = path => path.startsWith('src/');
const ofMinors = /^src\/(minors|children|teenagers|babies)\/|^src\/props\/prams\.mjs$|^src\/node\/(children|babies)\.mjs$/;

// Paths that offer minors beside adults, or minors alone. All others are for adults.
const withMinors = ['./children', './children/sample', './babies', './babies/sample', './population', './node', './props/aids'];
// Violations of today, as `from → to`. The list may only get shorter.
const known = new Set(`
src/population/index.mjs → src/babies/sample.mjs
src/population/index.mjs → src/children/sample.mjs
src/population/countries.mjs → src/population/index.mjs
`.trim().split('\n'));

// The chain of imports from one module to the first that matches.
function chain(from, wanted) {
  const queue = [[from]], seen = new Set([from]);
  for (const way of queue) for (const id of code.module(way.at(-1)).imports) {
    const to = code.resolve(way.at(-1), id);
    if (seen.has(to) || known.has(way.at(-1) + ' → ' + to)) continue;
    seen.add(to);
    if (wanted(to)) return [...way, to].map(path => path.replace('src/', '')).join(' → ');
    if (own(to)) queue.push([...way, to]);
  }
  return null;
}

test('what is for adults loads nothing of children and babies', () => {
  assert.deepEqual(entries.filter(([path]) => !withMinors.includes(path)).map(([, file]) => chain(file, to => ofMinors.test(to))).filter(Boolean), []);
});

// Styles of hair, against the tools beside them that hats and hearing devices use too.
const styles = /^src\/hair\/(short|medium|long|updos|coils|index)\.mjs$/;
test('a family of clothes, hair or accessories brings no other kind along', () => {
  const others = { wardrobe: /^src\/accessories\//, hair: /^src\/(wardrobe|accessories)\/(?!eyewear-ids\.mjs)/, accessories: { test: to => to.startsWith('src/wardrobe/') || styles.test(to) } };
  for (const [kind, foreign] of Object.entries(others)) {
    assert.deepEqual(entries.filter(([path]) => path.startsWith(`./${kind}/`)).map(([, file]) => chain(file, to => foreign.test(to))).filter(Boolean), [], kind);
  }
});

test('cutting a garment needs no clothes, and playing a crowd no figures', () => {
  assert.equal(chain('src/garment.mjs', to => to.startsWith('src/wardrobe/')), null);
  assert.equal(chain('src/crowd/play.mjs', to => /^src\/(assemble|garment|library|crowd\/hero)\.mjs$|^src\/(wardrobe|hair|accessories)\//.test(to)), null);
});

// All modules of `src` that a page with this module loads.
function closure(from, found = new Set([from])) {
  for (const id of code.module(from).imports) {
    const to = code.resolve(from, id);
    if (own(to) && !found.has(to)) closure(to, found.add(to));
  }
  return found;
}

// Where the features live. What several of them share is not in the list.
const homes = {
  skin: /^src\/skin\.mjs$/, optics: /^src\/optics\.mjs$/, mouth: /^src\/mouth\.mjs$/, nails: /^src\/hands\/nail-art\.mjs$/, hands: /^src\/hands\/(relief|round)\.mjs$/,
  face: /^src\/face-shape\.mjs$/, ageing: /^src\/ageing\/(face|posture)\.mjs$/, chest: /^src\/chest\.mjs$/, 'body-fat': /^src\/body-fat\//, feet: /^src\/feet\//,
  navel: /^src\/navel\.mjs$/, pregnancy: /^src\/pregnancy\/shape\.mjs$/, proportions: /^src\/proportions\.mjs$/, 'hair-loss': /^src\/hair\/loss\.mjs$/,
  'body-hair': /^src\/body-hair\/index\.mjs$/, swelling: /^src\/physiology\/swelling\.mjs$/,
};

test('the core is small and brings no feature, clothes or hair', () => {
  const core = [...closure(exports['./core'].slice(2))];
  assert.deepEqual(core.filter(path => /^src\/(features|wardrobe|hair|accessories|skin|optics|mouth|hands|population|props|solvers|crowd|node)\//.test(path) || Object.values(homes).some(home => home.test(path))), []);
  assert.ok(core.length <= 60, core.length + ' modules');
  assert.ok(closure(exports['./plugin'].slice(2)).size <= 5);
});

test('a feature loads the features it needs and no others', async () => {
  const { adultFeatures } = await import('../src/features/adult.mjs'), found = {};
  for (const { id } of adultFeatures) {
    const files = [...closure(`src/features/${id}.mjs`)], all = new Set([id]);
    for (const known of all) for (const need of adultFeatures.find(feature => feature.id === known).needs) all.add(need);
    const extra = Object.keys(homes).filter(name => !all.has(name) && files.some(path => homes[name].test(path)));
    if (extra.length) found[id] = extra;
  }
  assert.deepEqual(found, {});
});
