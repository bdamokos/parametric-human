import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { modules, render } from '../scripts/make-contract.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('the published exports match the contract', async () => {
  const { exports } = JSON.parse(await read('contract.json')), published = Object.keys(JSON.parse(await read('package.json')).exports);
  assert.deepEqual(published.filter(path => !path.endsWith('.json')).sort(), Object.keys(exports).sort());
  for (const [path, names] of Object.entries(exports)) {
    const module = await import('parametric-human' + path.slice(1));
    assert.deepEqual(Object.keys(module).sort(), [...names].sort(), path);
  }
});

test('the generated modules are current', async () => {
  for (const [source, target] of Object.entries(modules)) assert.equal(await read(target), render(await read(source), source));
});

test('the tables of the contract page name every export and field, and nothing that is gone', async () => {
  const page = await read('CONTRACT.md'), { exports, recipe, options, poseEntry, schema } = JSON.parse(await read('contract.json'));
  const table = heading => page.split('\n' + heading + '\n')[1].match(/(?:^\|.*\n)+/m)[0].trim().split('\n').slice(2).map(row => row.split('|').slice(1, -1));
  const names = cell => [...cell.matchAll(/`([\w$]+)(?=[`(:.])/g)].map(([, name]) => name);
  const paths = Object.fromEntries(table('## Package exports').map(([path, cell]) => [path.trim().replace(/^`parametric-human(.*)`$/, '.$1'), names(cell)]));
  // Some solvers have an entry of their own only, so that nobody loads them by accident.
  for (const [path, list] of Object.entries(exports)) if (path.startsWith('./solvers/')) paths['./solvers'].push(...list.filter(name => exports['./solvers'].includes(name)));
  for (const [path, list] of Object.entries(exports)) assert.deepEqual([...new Set(paths[path])].sort(), [...list].sort(), path);
  for (const [heading, fields] of [['## Assembling a human', recipe], ['### Pose entries', poseEntry]]) {
    assert.deepEqual([...new Set(table(heading).flatMap(([field]) => names(field)))].sort(), [...fields].sort(), heading);
  }
  assert.deepEqual(names(page.match(/^The third argument takes .*$/m)[0]).sort(), [...options].sort());
  assert.ok(page.includes('require schema ' + schema + '.'));
});

// A gallery change can leave either a broken image or an old plate in the package.
test('the README embeds every gallery sheet and the WebP files are complete', async () => {
  const markdown = await read('README.md');
  const images = [...markdown.matchAll(/!\[[^\]]+\]\(docs\/media\/([^)]+)\)/g)].map(m => m[1]);
  assert.ok(images.length > 0);
  const sheets = await readdir(new URL('docs/media/', root));
  assert.deepEqual(images.sort(), sheets.filter(name => name.endsWith('.webp')).sort());
  for (const name of images) {
    const data = await readFile(new URL('docs/media/' + name, root));
    assert.equal(data.toString('ascii', 0, 4), 'RIFF', name);
    assert.equal(data.toString('ascii', 8, 12), 'WEBP', name);
    assert.equal(data.readUInt32LE(4) + 8, data.length, name);
  }
});

// A browser has no Node built-ins and needs an import map entry per package.
test('browser modules import only each other and three', async () => {
  for (const folder of ['src/', 'src/solvers/', 'src/shared/', 'src/optics/', 'src/wardrobe/', 'src/footwear/', 'src/hair/', 'src/accessories/', 'src/props/', 'src/population/', 'src/export/', 'src/crowd/', 'src/signs/']) {
    for (const name of await readdir(new URL(folder, root))) {
      if (!name.endsWith('.mjs')) continue;
      const text = await read(folder + name);
      assert.doesNotMatch(text, /\bimport\s*\(|\brequire\s*\(/, name);
      for (const [, id] of text.matchAll(/^(?:import|export)\b[^;]*?from '([^']+)'/gm)) {
        assert.match(id, /^(three|\.\.?\/(?!.*node\/)[\w./-]+\.mjs)$/, folder + name);
      }
    }
  }
  assert.doesNotMatch(await read('src/shared/scapulohumeral.mjs'), /^import/m);
});

test('the two layers stay separate', async () => {
  assert.doesNotMatch(await read('src/shared/object-fields.mjs'), /^import/m);
  for (const name of await readdir(new URL('src/solvers/', root))) {
    assert.doesNotMatch(await read('src/solvers/' + name), /from '\.\.\/(?!shared\/(?:aids|arm-clearance|body-envelope|cloth|cloth-shading|fingertips|hair-motion|hair-surface|hand-contact|hand-library|hand-model|hand-rest|handshape-angles|hanging|hanging-arms|helpers|hinge-fold|hung|lap-hands|limb-rig|nail-reach|object-fields|options|own-geometry|pocket-aside|pocket-cloth|pose-grid|pose-names|pregnancy|scapulohumeral|seat-contact|seated|seeded|shoulder-girdle|sign-shapes|sole-profile|speaking|spare-time|touch-places|trunk-load|upload|worn-surface)\.mjs')/, name);
  }
  for (const folder of ['src/', 'src/wardrobe/', 'src/footwear/', 'src/hair/', 'src/accessories/', 'src/props/', 'src/population/']) {
    for (const name of await readdir(new URL(folder, root))) {
      if (name.endsWith('.mjs')) assert.doesNotMatch(await read(folder + name), /from '\.\.?\/solvers/, name);
    }
  }
});
