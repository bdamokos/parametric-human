import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { solveFingerGrasp } from 'parametric-human/solvers';
import { hands, heroes, looks, studies, studyRecipe, views } from '../scripts/studio/wardrobe-worn.mjs';
import { crossingTest } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

test('collar comparison holds the camera, fit and pose fixed without changing the blazer outfit', () => {
  const [unfastened, fastened] = ['open', 'closed'].map(id => studies.find(study => study.id === id));
  for (const key of ['look', 'family', 'at', 'az', 'span']) assert.deepEqual(unfastened[key], fastened[key]);
  const original = structuredClone(heroes);
  const open = studyRecipe('open'), closed = studyRecipe('closed');
  const shirt = open.wardrobe.find(p => p.id === 'oxford_shirt');
  assert.equal(shirt.buttoned, false);
  shirt.buttoned = true;
  assert.deepEqual(open, closed);
  assert.deepEqual(heroes, original);
  for (const { id } of studies) library.resolve(studyRecipe(id));
});

test('the Oxford rejects ambiguous fastenings even when its front is an insert', () => {
  const shirt = { id: 'oxford_shirt', buttoned: 'false' };
  for (const wardrobe of [[shirt], [shirt, 'blazer']]) {
    assert.throws(() => assembleHuman(syntheticHuman(), { wardrobe }), /oxford_shirt\.buttoned/);
  }
});

test('the product and worn sheets pair each wardrobe ID with two complete outfits', () => {
  assert.deepEqual(looks.map(item => item.id).sort(), library.wardrobe.ids().sort());
  for (const { id, recipes } of looks) for (const family of views) {
    const recipe = recipes[family];
    library.resolve(recipe);
    const ids = recipe.wardrobe.map(p => p.id ?? p);
    const slots = ids.flatMap(part => library.wardrobe.get(part).slots);
    assert.ok(ids.includes(id), id + ' is missing from its own outfit');
    assert.ok(slots.includes('top') || slots.includes('outerwear'), id);
    assert.ok(slots.includes('bottom') && slots.includes('feet'), id);
  }
});

// A base can clear all three reference poses but still have a turned
// shoe catch a trouser cuff or a strand pass through a standing collar.
function checkLook(figure) {
  figure.setLOD(0);
  for (const [hand, grasp] of Object.entries(hands)) solveFingerGrasp(figure.skeleton, hand, grasp);
  figure.refinePaused();
  figure.root.updateMatrixWorld(true);
  const meshes = [];
  figure.root.traverseVisible(mesh => { if (mesh.isMesh) meshes.push(mesh); });
  const select = re => meshes.filter(m => re.test(m.material.name));
  const tops = crossingTest(select(/^Garment_(top|outerwear)$/));
  const lower = select(/^Garment_bottom$/);
  const feet = crossingTest(select(/^Garment_feet$/));
  const skin = crossingTest(meshes.filter(m => m.material.name === contract.asset.materials.skin));
  // Skip the shared waist seam and its folded waistband.
  const belt = figure.bones.spine_01.getWorldPosition(new Vector3()).y;
  const awayFromBelt = (mesh, indices, face) => face.some(p => p.y < belt - .045 * figure.root.scale.y);
  for (const hit of [skin(select(/^Garment_/)), feet(lower), tops(select(/^Hair_/)), tops(lower, awayFromBelt)]) {
    if (!hit) continue;
    const { meshA, meshB, point } = hit;
    assert.fail([meshA.material.name, meshB.material.name, 'intersect at', ...point.toArray()].join(' '));
  }
}

const folder = process.env.HUMAN_BASES;
const pattern = process.env.WARDROBE_LOOKS;
if (folder && pattern) {
  const filter = new RegExp(pattern);
  for (const family of views) {
    test(family + ' studio outfit clearance', async t => {
      const base = await loadHuman(join(folder, family + '_base.glb'));
      const macros = studies.filter(item => item.family === family && ['front', 'closed'].includes(item.id))
        .map(({ id }) => ({ id, recipes: { [family]: studyRecipe(id) } }));
      for (const { id, recipes } of [...heroes, ...looks, ...macros]) {
        if (!recipes[family] || !filter.test(id)) continue;
        await t.test(id, () => {
          const figure = assembleHuman(base, recipes[family]);
          try { checkLook(figure); }
          finally { figure.dispose(); }
        });
      }
    });
  }
}
