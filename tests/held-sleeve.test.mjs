// A sleeve gives way under a hand that lies on it, and lies as before once the
// hand is gone.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife, planStanding } from 'parametric-human/solvers';
import { handSkin, patch, patchPoint, poseSkin } from '../src/shared/hand-contact.mjs';
import { heldSleeves } from '../src/shared/held-sleeve.mjs';

const bases = process.env.HUMAN_BASES;
for (const [file, seed, recipe] of [
  ['female', 20, { wardrobe: ['cardigan', 'jeans', 'court_sneaker'] }],
  ['male', 93, { wardrobe: ['blazer', 'oxford_shirt', 'trousers', 'derby'] }],
]) test(`${file}: folded hands lie on the sleeves of a ${recipe.wardrobe[0]}`, { skip: !bases && 'set HUMAN_BASES to a folder of generated bases' }, async t => {
  const human = assembleHuman(await loadHuman(join(bases, file + '_base.glb')), { level: 'live', ...recipe });
  t.after(() => human.dispose());
  const cloth = human.lod[0].filter(mesh => mesh.material.name.startsWith('Garment_')), shape = () => cloth.map(mesh => mesh.geometry.attributes.position.array.slice());
  const before = shape(), standing = planStanding(human, { seed, uses: ['crossed'] }), [side, other] = standing.ways[1].sides;
  human.setPose(createIdleLife({ seed, standing, way: 1 }).sample(3, { pose: { surfaceY: 0 } }).pose);
  human.root.updateMatrixWorld(true);
  const skin = handSkin(human.skeleton, side), hand = human.bones['hand_' + side[0]], place = name => hand.localToWorld(patchPoint(skin, patch(skin, name)).clone());
  poseSkin(skin, skin.model.measure());
  shape();
  const over = heldSleeves(human).outline(0, other, place('palm'));
  const gaps = ['palm', 'index.pad', 'middle.pad', 'ring.pad', 'pinky.pad'].map(name => { const p = over(place(name)); return [name, 1000 * (p.out - p.sleeve)]; });
  const text = gaps.map(([name, gap]) => `${name} ${gap.toFixed(1)}`).join(', ');
  // A pad 4 mm deep in a blazer still shows on top of it: the cloth gives way when it is drawn.
  assert.ok(gaps.every(([, gap]) => gap > -4.5), `the hand goes through the sleeve, mm: ${text}`);
  // Curled fingers over soft knitwear look at rest up to 6 mm off it, as long as the palm lies on.
  assert.ok(gaps.filter(([, gap]) => gap < 6.5).length > 3, `the hand hangs over the sleeve, mm: ${text}`);
  human.setPose({});
  human.root.updateMatrixWorld(true);
  assert.ok(shape().every((points, k) => points.every((x, i) => Math.abs(x - before[k][i]) < 1e-6)), 'the sleeve keeps the dent');
});
