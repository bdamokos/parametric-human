// Clothes of two families, in a process that loads no others: each must bring
// what the rest of an outfit has to know about it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { coats } from '../src/wardrobe/coats.mjs';
import { shirts } from '../src/wardrobe/shirts.mjs';
import { coversTop, hasTop, selectPatterns } from '../src/wardrobe/patterns.mjs';

const wears = (...ids) => {
  const recipe = { wardrobe: ids }, own = { ...shirts, ...coats };
  selectPatterns(recipe, { get: id => own[id] });
  return [coversTop(recipe), hasTop(recipe)];
};

test('a coat covers a top without any other clothes loaded', () => {
  for (const id of Object.keys(coats)) assert.deepEqual(wears('oxford_shirt', id), [true, true], id);
  for (const id of Object.keys(shirts)) assert.deepEqual(wears(id), [false, true], id);
  assert.deepEqual(wears(), [false, false]);
});
