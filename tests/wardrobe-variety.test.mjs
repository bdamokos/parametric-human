import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { walking } from 'parametric-human/export/formats';
import { planSitting } from 'parametric-human/solvers';
import { wardrobeVariety } from 'parametric-human/wardrobe/variety';
import { crossingTest } from './support/clearance.mjs';

for (const [id, piece] of Object.entries(wardrobeVariety)) {
  assert.ok(!library.wardrobe.has(id), 'register optional garments on demand');
  library.wardrobe.register(id, piece);
}

for (const [family, cut] of [['male', 'straight'], ['female', 'fitted']]) {
  for (const [id, part] of Object.entries(wardrobeVariety)) {
    test(id + ' on the ' + cut + ' build', { skip: !process.env.HUMAN_BASES }, async () => {
      const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
      const outfits = ['crowd', 'live', 'preview'].map(level => [level, 'pleated_trousers']);
      outfits.push(['live', 'jeans']);
      for (const [level, bottom] of outfits) {
        const wardrobe = [{ id, cut }, bottom, 'derby'];
        if (id === 'belted_coat') wardrobe.push('long_sleeve');
        const h = assembleHuman(base, { level, wardrobe, glutes: { fullness: .25, fold: .25 } });
        try {
          function check(pose, lod = 0) {
            h.setLOD(lod);
            h.root.updateMatrixWorld(true);
            const meshes = h.lod[lod], skin = meshes.filter(m => m.material.name === 'Human_skin');
            if (id === 'belted_coat') {
              assert.ok(!meshes.some(m => m.visible && m.material.name === 'Garment_top'), 'closed coat hides the shirt');
            }
            const cloth = meshes.filter(m => m.material.name === 'Garment_' + part.slots[0]);
            assert.ok(skin.length && cloth.length >= 3, 'skin, shell, hem and details');
            const crosses = crossingTest(skin);
            for (const mesh of cloth) {
              assert.ok(mesh.visible && mesh.geometry.index.count);
              const hit = crosses([mesh]);
              if (hit) assert.fail([bottom, level, lod, pose, cloth.indexOf(mesh), 'skin exposed at', hit.point.toArray()].join(' '));
            }
          }
          h.setPose({ surfaceY: 0 });
          for (const lod of h.lod.keys()) check('standing', lod);
          h.setLOD(0);
          const walk = walking(h), cloth = createGarmentMotion(h);
          walk.begin();
          for (const phase of [.05, .55]) {
            walk.pose(phase * walk.duration);
            cloth.settle();
            check('walking ' + phase);
          }
          cloth.dispose();
          const pleated = bottom === 'pleated_trousers';
          const seat = pleated ? { seat: .42, legs: 'forward', seed: 4 } : { seat: .41, legs: 'even', seed: 12 };
          const { pose } = planSitting(h, { ...seat, hands: 'thighs' });
          if (pleated) pose.handRest = {
            left: { along: .64, turn: 18, inward: .004 }, right: { along: .63, turn: 15, inward: .002 },
          };
          h.setPose(pose);
          check('seated');
        } finally {
          h.dispose();
        }
      }
    });
  }
}
