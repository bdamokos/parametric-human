import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { variety } from 'parametric-human/accessories/variety';
import { firstCrossing } from './support/clearance.mjs';

for (const [id, piece] of Object.entries(variety)) library.accessories.register(id, piece);
for (const [family, cut] of [['male', 'straight'], ['female', 'fitted']]) {
  test('reading lenses, bow and claw clip clear the ' + cut + ' outfit', { skip: !process.env.HUMAN_BASES }, async () => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
    for (const level of ['crowd', 'live', 'preview']) {
      const human = assembleHuman(base, { level, wardrobe: [{ id: 'oxford_shirt', buttoned: true, cut }, 'pleated_trousers', 'derby'],
        accessories: Object.keys(variety), hair: { id: level === 'preview' ? 'low_ponytail' : 'ponytail' } });
      try {
        human.setPose({ surfaceY: 0 });
        human.root.updateMatrixWorld(true);
        const meshes = human.lod[0], pieces = meshes.filter(m => m.name.startsWith('Accessory_'));
        for (const id of Object.keys(variety)) assert.ok(pieces.some(m => m.name.startsWith('Accessory_' + id)));
        const eye = human.socket('head').worldToLocal(human.bones.eye_l.getWorldPosition(new Vector3()));
        const glass = pieces.find(m => m.name.startsWith('Accessory_half_moon_lenses'));
        glass.geometry.computeBoundingBox();
        assert.ok(glass.geometry.boundingBox.max.y < eye.y, 'look over the lenses');
        const hit = firstCrossing(meshes.filter(m => /^(Human_skin|Garment_top)$/.test(m.material.name)), pieces);
        if (hit) assert.fail([family, level, hit.meshA.name, hit.meshB.name, hit.point.toArray()].join(' '));
      } finally {
        human.dispose();
      }
    }
  });
}
