import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman, contract, createPoseBridge, definePlugin } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { syntheticHuman } from './support/synthetic.mjs';

// A misspelt name would otherwise leave a figure that ignores it.
test('a misspelt field of a recipe or option is refused with the right names', () => {
  const base = syntheticHuman(), light = { level: 'crowd' };
  for (const [recipe, options, message] of [
    [{ lvel: 'live' }, {}, 'Unknown lvel in the recipe. Use ' + contract.recipe.join(', ')],
    [{ nails: { colour: '#aa2233' } }, {}, 'Unknown option nails.colour. Expected length, shape, built, color, tip, gloss, metal, pictures, chips, grown, worn, bitten, broken or seed'],
    [light, { fitSupport: true }, 'Unknown fitSupport in the options. Use ' + contract.options.join(', ')],
  ]) assert.throws(() => assembleHuman(base, recipe, options), { name: 'RangeError', message });

  // A plugin may keep fields of its own in the recipe, and takes them out.
  const freckled = definePlugin({ id: 'test/shade', recipe: ({ shade, ...rest }) => ({ ...rest, skinHex: shade }) });
  const human = assembleHuman(base, { ...light, shade: '#c68a68' }, { plugins: [freckled], fitSupports: true, floorY: 0 });
  assert.equal(human.recipe.skinHex, '#c68a68');
  assert.throws(() => createPoseBridge(human, { heigthScale: 1.1 }), /^RangeError: Unknown heigthScale in the options\. Use heightScale,/);
});

// A child has no body under the clothes and one outfit, so most of what an adult takes does nothing.
test('a child refuses what only adults have', () => {
  const base = { userData: { [contract.asset.userDataKey]: { kind: 'child' } } };
  for (const name of ['wardrobe', 'accessories', 'morphs', 'build', 'age', 'heightScale', 'outfits']) {
    assert.throws(() => assembleChild(base, { [name]: 1 }), new RegExp('^RangeError: Unknown ' + name + ' in the recipe of a child\\. Use outfit, colors, .*stature'));
  }
  assert.throws(() => assembleChild(base, {}, { plugins: [] }), /Unknown plugins in the options of a child\. Use fitSupports, floorY, seatBox$/);
});
