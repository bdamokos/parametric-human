// Assemblers made of single features, and what they say when one is missing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAssembler, createLibrary, defineFeature, definePlugin } from '../src/core/index.mjs';
import * as adult from '../src/features/adult.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { adultFeatures, ...features } = adult;
// A feature with everything it needs.
const withNeeds = (feature, found = new Set()) => {
  for (const id of feature.needs) withNeeds(adultFeatures.find(other => other.id === id), found);
  return [...found.add(feature)];
};
const put = (list, recipe, options) => createAssembler({ features: list }).assemble(syntheticHuman(), recipe, options);
const y = (figure, name) => figure.bones[name].getWorldPosition(figure.bones[name].position.clone()).y;

test('a figure without any feature stands, moves and is clothed', () => {
  const figure = put([]);
  const [low, high] = [0, 60].map(raise => {
    figure.setPose({ joints: { hip_l: { raise }, knee_l: { flex: raise } }, morphs: { smile: .5 }, gaze: [.3, 1.5, 1] });
    figure.updateOptics(figure.entry);
    figure.root.updateMatrixWorld(true);
    return y(figure, 'calf_l');
  });
  assert.ok(high > low + .1);
  assert.deepEqual([figure.features.size, figure.years, figure.pregnancy, figure.swelling, figure.hairLoss, figure.chest], [0, null, 0, null, null, undefined]);
  figure.dispose();
});

// What a figure has that shows the feature took part. The synthetic body has no face, breasts or toes, and whoever shapes them says so.
const signs = {
  ageing: [{ age: 70, ageing: { lines: .5 } }, /no face to shape/],
  bodyFat: [{ bodyFat: { belly_fold: .5 } }],
  bodyHair: [{ bodyHair: { legs: .5 } }, figure => figure.plugins.has('body-hair')],
  chest: [{ chest: { size: .5 }, underlayer: 'sports' }, /no chest to shape/],
  face: [{ face: { nose_width: .4 }, asymmetry: { smile: 1 } }, /no face to shape/],
  feet: [{ feet: { arch: .4 }, toenails: {} }, /Cannot find five toes/],
  hairLoss: [{ hairLoss: 'chemotherapy', hair: 'none' }, figure => figure.hairLoss.id === 'chemotherapy' && figure.recipe.hair.id === 'shaved'],
  mouth: [{ speaking: { jaw: 1.3 } }],
  nails: [{ nails: { length: 1 } }],
  navel: [{ navel: { depth: .5 } }],
  optics: [{ irisHex: '#336699', pupilSize: .5, brows: { density: 1.2 } }, figure => figure.state.pupilSize === .5],
  pregnancy: [{ pregnancy: 30 }, figure => figure.pregnancy === 30],
  proportions: [{ proportions: { thigh: 1.05 } }, figure => figure.nativeHeight > put([]).nativeHeight + .01],
  skin: [{ skin: { freckles: .5 } }],
  swelling: [{ swelling: { hands: .5 } }, figure => figure.swelling.hands === .5],
};
for (const [name, [recipe, sign = () => true]] of Object.entries(signs)) test('the feature ' + name + ' works with what it needs and is asked for by name', () => {
  const feature = features[name], library = createLibrary({ hair: { shaved: { options: ['length'], install() {} } } }), all = { ...recipe };
  const assemble = () => createAssembler({ features: withNeeds(feature), library }).assemble(syntheticHuman(), all);
  if (sign instanceof RegExp) assert.throws(assemble, sign);
  else {
    const figure = assemble();
    assert.ok(sign(figure));
    figure.dispose();
  }
  for (const [field, value] of Object.entries(recipe)) if (field !== 'age' && field !== 'hair') {
    assert.throws(() => put([], { [field]: value }), { name: 'RangeError', message: new RegExp('^recipe\\.' + field + '.* needs parametric-human/features/' + feature.id + '$') });
  }
});

test('every recipe field of a feature is known to an assembler without it', () => {
  const at = path => path.split('.').reduceRight((value, name) => ({ [name]: value }), .5);
  for (const { id, fields } of adultFeatures) for (const field of fields) assert.throws(() => put([], at(field)), new RegExp('needs parametric-human/features/' + id));
  // Nothing is asked for by these.
  for (const recipe of [{ pregnancy: 0 }, { navel: false }, { hairLoss: null }]) put([], recipe).dispose();
});

test('the base of an adult takes no other age, whatever the features', () => {
  for (const list of [[], [features.chest]]) {
    for (const age of [12, 17.9, -3, 96]) assert.throws(() => put(list, { age }), { name: 'RangeError', message: 'Expected age from 18 to 95' });
    for (const age of ['x', '40', null, NaN]) assert.throws(() => put(list, { age }), { name: 'TypeError', message: 'Expected a finite age' });
    for (const age of [18, 40, 95]) {
      const figure = put(list, { age });
      assert.equal(figure.years, null);
      figure.dispose();
    }
  }
});

test('a feature can leave something to release from its first step on', () => {
  const released = [], keep = (name, own) => own(() => released.push(name));
  const mine = defineFeature({ id: 'mine', read(recipe, { own }) { keep('read', own); }, plugins(recipe, { own }) { keep('plugins', own); return []; } });
  const figure = put([mine]);
  assert.deepEqual(released, []);
  figure.dispose();
  assert.deepEqual(released.sort(), ['plugins', 'read']);
});

test('features that do not fit together are refused at once', () => {
  assert.throws(() => createAssembler({ features: [features.optics] }), /The feature optics needs parametric-human\/features\/skin/);
  assert.throws(() => createAssembler({ features: [features.skin, features.skin] }), /Duplicate feature skin/);
  assert.throws(() => createAssembler({ features: [features.navel, defineFeature({ id: 'other', fields: ['navel'] })] }), /belongs to navel and other/);
  assert.throws(() => createAssembler({ features: [{ id: 'plain' }] }), TypeError);
  assert.throws(() => createAssembler({ feature: [] }), /Unknown feature in the options of an assembler/);
  assert.throws(() => defineFeature({ id: 'x', shapes() {} }), /Unknown feature field shapes/);
  assert.throws(() => defineFeature({ id: 'x', applies: true }), /applies must be a function/);
  assert.equal(defineFeature({ id: 'x' }).applies({ adult: false }), false);
  assert.equal(defineFeature({ id: 'x' }).applies({ adult: true }), true);
});

test('the order of a list of features does not matter', () => {
  const order = [], log = name => defineFeature({ id: name, * surface() { order.push(name); } });
  put([log('own'), log('nails'), log('skin')]).dispose();
  assert.deepEqual(order, ['skin', 'nails', 'own']);
});

test('a plugin that needs a feature says so', () => {
  const plugins = [definePlugin({ id: 'drops', needs: ['skin'] })];
  assert.throws(() => put([], {}, { plugins }), /Plugin drops needs parametric-human\/features\/skin/);
  put([features.skin], {}, { plugins }).dispose();
  assert.throws(() => put([], {}, { plugins: [definePlugin({ id: 'patches', skin: () => [] })] }), /Plugin patches needs parametric-human\/features\/skin/);
  assert.throws(() => definePlugin({ id: 'a', needs: 'skin' }), TypeError);
});

test('an assembler with more keeps the first as it was', async () => {
  const seen = [], note = id => definePlugin({ id, install: () => void seen.push(id) });
  const plain = createAssembler({ plugins: [note('first')] }), more = plain.with({ features: [features.skin], plugins: [note('second')] });
  assert.deepEqual([[...plain.features], [...more.features]], [[], ['skin']]);
  (await more.prepare(syntheticHuman(), {}, { plugins: [note('third')] })).dispose();
  assert.deepEqual(seen, ['first', 'second', 'third']);
  const mine = defineFeature({ id: 'skin', * surface() { seen.push('mine'); } });
  more.with({ features: [mine] }).assemble(syntheticHuman()).dispose();
  assert.ok(seen.includes('mine'));
});
