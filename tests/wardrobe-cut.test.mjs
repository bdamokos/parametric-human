import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { fittedPositions } from '../src/garment.mjs';
import { waist } from '../src/wardrobe/patterns.mjs';

const folder = process.env.HUMAN_BASES;

test('every piece but shoes takes a cut, and only a known one', () => {
  for (const id of library.wardrobe.ids()) {
    const { slots, options } = library.wardrobe.get(id);
    assert.equal(options.includes('cut'), !slots.includes('feet'), id);
  }
});

// Half the width of the clothes in a slot at a height above the belt, without the sleeves.
function halfWidth(figure, slot, from, to) {
  const mesh = figure.lod[0].filter(m => m.material.name === 'Garment_' + slot).sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count)[0];
  const { skinIndex, skinWeight } = mesh.geometry.attributes, points = fittedPositions(mesh), belt = waist(figure);
  let most = 0;
  for (let i = 0; i < points.length / 3; i++) {
    const h = points[3 * i + 1] - belt;
    if (h < from || h > to) continue;
    const arm = [0, 1, 2, 3].reduce((sum, k) => sum + (/arm|hand/.test(mesh.skeleton.bones[skinIndex.getComponent(i, k)].name) && skinWeight.getComponent(i, k)), 0);
    if (arm < .3) most = Math.max(most, Math.abs(points[3 * i]));
  }
  return most;
}

for (const sex of folder ? ['female', 'male'] : []) test(sex + ' base wears both cuts of every kind of piece', async () => {
  const base = await loadHuman(join(folder, sex + '_base.glb'));
  const dress = (id, cut) => assembleHuman(base, { level: 'live', wardrobe: [{ id, ...cut && { cut } }] });
  const measure = (id, cut, slot, ...band) => {
    const figure = dress(id, cut), width = halfWidth(figure, slot, ...band);
    figure.dispose();
    return width;
  };
  // The narrowest part of the trunk, and the knee or the hem below the belt.
  for (const [id, slot, ...band] of [['camp_shirt', 'top', .07, .12], ['pique_polo', 'top', .07, .12], ['cable_sweater', 'top', .07, .12], ['denim_jacket', 'outerwear', .07, .12], ['blazer', 'outerwear', .07, .12],
    ['shift_dress', 'top', .04, .12], ['jeans', 'bottom', -.52, -.46], ['trousers', 'bottom', -.52, -.46], ['pencil_skirt', 'bottom', -.60, -.50]]) {
    const [fitted, straight] = ['fitted', 'straight'].map(cut => measure(id, cut, slot, ...band));
    assert.ok(straight - fitted > .003, `${id}: straight ${straight.toFixed(4)} and fitted ${fitted.toFixed(4)}`);
  }
  assert.throws(() => dress('jeans', 'slim'), /fitted.*straight/);
});
