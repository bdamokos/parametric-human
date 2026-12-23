import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { render } from '../scripts/make-contract.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('the published exports match the contract', async () => {
  const { exports } = JSON.parse(await read('contract.json'));
  for (const [path, names] of Object.entries(exports)) {
    const module = await import('parametric-human' + path.slice(1));
    assert.deepEqual(Object.keys(module).sort(), [...names].sort(), path);
  }
});

test('the generated contract module is current', async () => {
  assert.equal(await read('src/contract-data.mjs'), render(await read('contract.json')));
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
  for (const folder of ['src/', 'src/solvers/', 'src/shared/', 'src/optics/', 'src/wardrobe/', 'src/footwear/', 'src/hair/', 'src/accessories/', 'src/props/', 'src/population/', 'src/export/', 'src/crowd/']) {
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
    assert.doesNotMatch(await read('src/solvers/' + name), /from '\.\.\/(?!shared\/(?:scapulohumeral|shoulder-girdle|cloth|arm-clearance|body-envelope|fingertips|hand-model|hand-library|hand-contact|hand-rest|handshape-angles|hair-motion|hanging-arms|pose-names|seat-contact|object-fields|upload)\.mjs')/, name);
  }
  for (const folder of ['src/', 'src/wardrobe/', 'src/footwear/', 'src/hair/', 'src/accessories/', 'src/props/', 'src/population/']) {
    for (const name of await readdir(new URL(folder, root))) {
      if (name.endsWith('.mjs')) assert.doesNotMatch(await read(folder + name), /from '\.\.?\/solvers/, name);
    }
  }
});
