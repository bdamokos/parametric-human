// The skin's attributes hold several fields each, so everyone else reads and writes them by field.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse } from 'acorn';
import { BufferAttribute, BufferGeometry } from 'three';
import { ATTRIBUTES, blending, skinFields } from '../src/skin/fields.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), names = Object.values(ATTRIBUTES), word = new RegExp('\\b(' + names.join('|') + ')\\b');

// Names of attributes in code: `.skinPlace`, `{ skinPlace }` and any text. A function may be called the same.
function named(node, found = []) {
  if (Array.isArray(node)) node.forEach(item => named(item, found));
  else if (typeof node?.type === 'string') {
    const text = node.type === 'MemberExpression' && !node.computed ? node.property.name : node.type === 'Property' && !node.computed ? node.key.name
      : node.type === 'Literal' && typeof node.value === 'string' ? node.value : node.type === 'TemplateElement' ? node.value.raw : '';
    if (word.test(text)) found.push(word.exec(text)[0]);
    for (const key in node) if (typeof node[key] === 'object') named(node[key], found);
  }
  return found;
}

// The core divides the skin of every figure in detail.mjs, also where nobody loads what the skin carries.
test('only the skin knows its attributes by name', () => {
  assert.deepEqual(named(parse('const { skinPlace } = g; g.skinSun; g["skinFold"]; `vec4 ${x} = handSkin.xy;`', { ecmaVersion: 'latest' })).sort(), ['handSkin', 'skinFold', 'skinPlace', 'skinSun']);
  const found = globSync('src/**/*.mjs', { cwd: root }).map(path => path.replaceAll('\\', '/')).filter(path => !['src/skin.mjs', 'src/detail.mjs'].includes(path) && !path.startsWith('src/skin/')).flatMap(path => {
    const source = readFileSync(root + path, 'utf8');
    return word.test(source) ? named(parse(source, { ecmaVersion: 'latest', sourceType: 'module' })).map(name => path + ': ' + name) : [];
  });
  assert.deepEqual(found, [], 'use skinFields, or ATTRIBUTES in the text of a shader');
});

test('fields that share an attribute stay apart, and what was written goes to the graphics card', () => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(6), 3));
  geometry.setAttribute(ATTRIBUTES.zone, new BufferAttribute(new Float32Array(8), 4));
  geometry.setAttribute(ATTRIBUTES.flow, new BufferAttribute(new Float32Array(8), 4));
  assert.equal(skinFields(geometry).handPalm, undefined);
  const { oil, fuzz, handPlace, handJoint, handPalm, handLines, changed } = skinFields({ geometry }).add('hand');
  oil.set(1, .25);
  fuzz.set(1, .5);
  handPlace.set(1, .125, .75);
  handJoint.set(1, 7);
  handPalm.set(1, .5);
  handLines.set(1, .75);
  handPalm.set(1, .25);
  assert.deepEqual([oil.get(0), oil.get(1), fuzz.get(1), handPlace.get(1, 0), handPlace.get(1, 1), handJoint.get(1), handPalm.get(1), handLines.get(1)], [0, .25, .5, .125, .75, 7, .25, .75]);
  changed('oil', 'fuzz', 'handLines', 'shade');
  assert.deepEqual(['zone', 'flow', 'hand'].map(name => geometry.attributes[ATTRIBUTES[name]].version), [1, 0, 1]);
});

test('skin between vertices gets the mean of each share, not of the numbers that hold them', () => {
  const zones = new BufferAttribute(Uint32Array.of(0x01ff0040, 0, 0, 0xff000000, 0x03000080, 0, 0, 0xff000000), 4), { size, mix, pack } = blending(ATTRIBUTES.zones, zones);
  const half = pack(Float32Array.from({ length: size }, (_, c) => mix([0, 1], [.5, .5], c)));
  assert.deepEqual([...half.array], [0x02800060, 0, 0, 0xff000000]);
  assert.equal(half.itemSize, 4);
  const hand = blending(ATTRIBUTES.hand, new BufferAttribute(Float32Array.of(.1, .2, 3, 64.5, .3, .4, 9, 2.5), 4)), fold = blending(ATTRIBUTES.fold, new BufferAttribute(Float32Array.of(0, 1, 5, 6, 1, 0, 7, 8), 4));
  assert.equal(hand.mix([1, 0], [.5, .5], 2), 9, 'a joint is one or the other');
  assert.deepEqual([0, 1, 2, 3].map(c => fold.mix([0, 1], [.5, .5], c)), [.5, .5, -1, -1]);
});
