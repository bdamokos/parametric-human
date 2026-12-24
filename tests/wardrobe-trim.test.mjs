import assert from 'node:assert/strict';
import test from 'node:test';
import { Color, Triangle } from 'three';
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

// Fault: the dark neckband of a jumper ran out into fringes, as long as the
// triangles of the cloth beside it.
test('the dye of a band ends at its seam', () => {
  const dye = new Color(), face = new Triangle(), trim = new Color('#101010'), main = '#ff2020';
  for (const id of ['long_sleeve', 'jacket', 'trousers', 'varsity_sweatshirt']) {
    const figure = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: [{ id, color: main, trim: '#101010' }] });
    let seams = 0, widest = 0;
    for (const { material, geometry: { index, attributes: { color, position } } } of figure.lod.flat()) {
      if (!material.name.startsWith('Garment') || !color) continue;
      for (let k = 0; k < index.count; k += 3) {
        const ids = [0, 1, 2].map(c => index.getX(k + c)), dark = ids.map(i => dye.fromBufferAttribute(color, i).r <= trim.r + 1e-4), count = dark.filter(Boolean).length;
        if (!count || count === 3) continue;
        // How far the one corner of its own colour lies from the side opposite.
        const alone = dark.indexOf(count === 1), [a, b, c] = [0, 1, 2].map(j => ids[(alone + j) % 3]);
        face.setFromAttributeAndIndices(position, a, b, c);
        widest = Math.max(widest, 2 * face.getArea() / face.b.distanceTo(face.c));
        seams++;
      }
    }
    assert.ok(seams > 20, id);
    assert.ok(widest < .0045, `${id}: its dye runs ${(1000 * widest).toFixed(1)} mm into the cloth`);
    figure.dispose();
  }
});
