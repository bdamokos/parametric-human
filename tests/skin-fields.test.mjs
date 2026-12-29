// The skin's attributes hold several fields each, so everyone else reads and writes them by field.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse } from 'acorn';
import { BufferAttribute, BufferGeometry } from 'three';
import { PATCHES, patternTiles } from '../src/skin/patterns.mjs';
import { ATTRIBUTES, blending, divideOf, looseSkin, numbersOf, sealSkin, skinFields } from '../src/skin/fields.mjs';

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

// Four vertices: a palm, the trunk, a cheek and the lips.
function skin() {
  const geometry = new BufferGeometry(), sizes = { place: 3, zone: 4, flow: 4, mark: 3, back: 4, fold: 4, hand: 4, lips: 1 };
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
  for (const [name, size] of Object.entries(sizes)) geometry.setAttribute(ATTRIBUTES[name], new BufferAttribute(new Float32Array(4 * size), size));
  const { place, pores, lines, oil, fuzz, blush, heat, thin, freckle, mole, palm, shade, spots, chart, creases, strain, handJoint, handPalm, handLines, lips } = skinFields(geometry);
  [[.6, .9, .1], [.1, 1.2, 0], [.06, 1.55, .1], [0, 1.56, .13]].forEach((at, i) => {
    place.set(i, ...at);
    strain.set(i, ...i < 2 ? [-1, -1] : [7 + i, 2416]);
    lips.set(i, [99, 99, 23.4375, -4.5][i]);
    chart.set(i, -8.5 + i, 27.25 - i, i - 1);
    creases.set(i, .3 * i, 2 - .5 * i);
    for (const [field, value] of [[pores, i / 3], [lines, 2.21 - i / 3], [oil, i / 3 - .93], [fuzz, i / 3], [blush, 1.19 - i / 3], [heat, .15 + i / 5], [thin, i / 4], [freckle, i / 5], [mole, i / 3], [palm, 1 - i / 3], [shade, 1.1 - i / 5], [spots, i / 6]]) field.set(i, value);
  });
  handJoint.set(0, 17.5);
  handPalm.set(0, .625);
  handLines.set(0, .75);
  return geometry;
}
const all = fields => Object.entries(fields).filter(([, field]) => field?.get).map(([name, field]) => [name, Array.from({ length: 4 * (field.size ?? 1) }, (_, k) => field.get(Math.floor(k / (field.size ?? 1)), k % (field.size ?? 1)))]);

test('sealed skin has the same fields in four attributes', () => {
  const geometry = skin(), before = Object.fromEntries(all(skinFields(geometry)));
  sealSkin(geometry);
  assert.deepEqual(Object.keys(geometry.attributes).sort(), ['position', ...['bits', 'place', 'back', 'site'].map(name => ATTRIBUTES[name])].sort());
  const fields = skinFields(geometry);
  // Bytes are off by half a step at most. Places, creases, rows, joints and distances stay as they were.
  const steps = { pores: 1 / 160, lines: 1 / 100, oil: 1 / 100, blush: 1 / 200, shade: 1 / 230, ...Object.fromEntries(['fuzz', 'heat', 'thin', 'freckle', 'mole', 'palm', 'spots'].map(name => [name, 1 / 255])) };
  for (const [name, values] of all(fields)) if (name !== 'sun') values.forEach((v, k) => assert.ok(Math.abs(v - before[name][k]) <= (steps[name] ?? 1e-5) * .501, name + ' ' + k + ': ' + v + ' for ' + before[name][k]));
  assert.deepEqual(Object.keys(before).filter(name => !fields[name]), ['handPlace'], 'which follows from the map');
  assert.deepEqual([...numbersOf(fields.place).array], before.place);
  const [low, high] = divideOf(geometry);
  assert.ok(low > .9 && low < high && high < 1.55);
  const loose = looseSkin(geometry), some = looseSkin(geometry, [3, 1]);
  const again = skinFields({ attributes: loose });
  for (const [name, values] of all(again)) assert.deepEqual(values, [...Float32Array.from(all(fields).find(([other]) => other === name)[1])], name);
  assert.deepEqual(Object.keys(before).filter(name => !again[name]), ['handPlace', 'handJoint', 'handPalm', 'handLines']);
  assert.equal(some[ATTRIBUTES.lips].getX(0), -4.5);
  assert.equal(some[ATTRIBUTES.fold].getW(1), -1);
});

test('what is written to sealed skin leaves its neighbours alone, and only that goes to the graphics card', () => {
  const geometry = skin();
  sealSkin(geometry);
  const { attributes } = geometry, [bits, place, back, site] = ['bits', 'place', 'back', 'site'].map(name => attributes[ATTRIBUTES[name]]), before = Object.fromEntries(all(skinFields(geometry)));
  const fields = skinFields(geometry), ranges = attribute => attribute.updateRanges.map(({ start, count }) => [start, count]);
  fields.oil.set(2, .5);
  fields.oil.set(1, -.5);
  fields.creases.set(3, 1, .25);
  fields.changed('oil', 'creases');
  assert.deepEqual([bits, place, back, site].map(ranges), [[[4, 8]], [[12, 4]], [[12, 4]], []]);
  assert.deepEqual([bits, place, back, site].map(({ version }) => version), [1, 1, 1, 0]);
  const after = Object.fromEntries(all(fields));
  for (const name in before) if (!['oil', 'creases'].includes(name)) assert.deepEqual(after[name], before[name], name);
  assert.deepEqual([1, 2].map(i => fields.oil.get(i)), [-.5, .5].map(x => Math.round(100 * (x + 1.28)) / 100 - 1.28));
  // A burn and its end. A hand cannot take the place of a row of strain.
  fields.add('sun', Float32Array.from({ length: 16 }, (_, k) => [.9, .08, -12.5, 1][k % 4]));
  assert.ok([.9, .08, -12.5, 1].every((v, c) => Math.abs(fields.sun.get(3, c) - v) < 2e-4));
  assert.deepEqual([bits, site].map(ranges), [[[0, 16]], [[0, 16]]]);
  fields.handJoint.set(3, 5);
  assert.equal(fields.strain.get(3), 10);
  fields.remove('sun');
  assert.deepEqual(Object.fromEntries(all(skinFields(geometry))), after);
  assert.ok(!looseSkin(geometry)[ATTRIBUTES.sun]);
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

// A pixel that lies across the end of a patch sees its other end, and none of the patch beside it.
test('each fine pattern of the skin goes on above and below itself', () => {
  const steps = patternTiles(true);
  let done;
  do done = steps.next(); while (!done.done);
  const { data, width, height } = done.value.image, row = j => Buffer.from(data.buffer, 4 * width * j, 4 * width), { all, ...patches } = PATCHES;
  assert.equal(height, all * width);
  for (const [name, from] of Object.entries(patches)) {
    for (let j = (from - .125) * width; j < (from + .125) * width; j++) assert.ok(row(j).equals(row(j + width)), name + ' ' + j);
  }
});
