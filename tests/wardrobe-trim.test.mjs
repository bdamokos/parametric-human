import assert from 'node:assert/strict';
import test from 'node:test';
import { Color } from 'three';
import { assembleHuman } from 'parametric-human';
import { trimColor } from '../src/shared/trim.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Fault: a pale shirt given only its `color` kept the cuffs, neckband and hem
// of the design, dyed for another cloth.
test('clothes of one given colour have a trim of that colour', () => {
  const dye = new Color(), hsl = {};
  for (const id of ['long_sleeve', 'jacket', 'varsity_sweatshirt', 'breton', 'track_shorts', 'shift_dress']) {
    const figure = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: [{ id, color: '#8a8a8a' }] });
    let stitches = 0, tinted = 0;
    for (const { material, geometry: { attributes: { color } } } of figure.lod.flat()) {
      if (!material.name.startsWith('Garment') || !color) continue;
      for (let i = 0; i < color.count; i++, stitches++) tinted += dye.fromBufferAttribute(color, i).getHSL(hsl).s > .25;
    }
    assert.ok(stitches > 500, id);
    // Buttons, a zip and a badge keep colours of their own.
    assert.ok(tinted < .1 * stitches, `${id}: ${tinted} of ${stitches} stitches in another colour`);
    figure.dispose();
  }
});

test('a trim is a darker or lighter tone as in the design, and the one that is asked for', () => {
  const sum = color => color.r + color.g + color.b, pale = new Color('#e9e4da'), deep = new Color('#24324f');
  const dark = { color: '#90402e', trim: '#382932' }, light = { color: '#662d38', trim: '#e1d7c2' };
  assert.ok(sum(trimColor(pale, { color: pale }, dark)) < .9 * sum(pale));
  assert.ok(sum(trimColor(deep, { color: deep }, light)) > 1.1 * sum(deep));
  assert.ok(sum(trimColor(pale, { color: pale }, light)) < .9 * sum(pale));
  assert.equal(trimColor(pale, {}, dark).getHexString(), '382932');
  assert.equal(trimColor(pale, { color: pale, trim: '#ff0000' }, dark).getHexString(), 'ff0000');
});
