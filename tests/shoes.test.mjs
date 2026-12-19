import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { firstCrossing } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' keeps the two shoes independent and the ankle openings clear during flexion', async () => {
    const figure = assembleHuman(await loadHuman(join(folder, file)), { wardrobe: ['shoes'] });
    const pair = figure.lod[0].find(mesh => mesh.material.name === 'Garment_feet');
    const before = Array.from({ length: pair.geometry.attributes.position.count }, (_, i) =>
      pair.getVertexPosition(i, new Vector3()).applyMatrix4(pair.matrixWorld));
    const point = new Vector3();
    // A row index spilling into the other shoe can leave the whole
    // pair looking correct in a neutral stance or a symmetric bend.
    for (const [ankle, flex] of [['ankle_l', 25], ['ankle_r', -20]]) {
      figure.setPose({ joints: { [ankle]: { flex } } });
      const movingLeft = ankle === 'ankle_l';
      let furthest = 0;
      before.forEach((start, i) => {
        pair.getVertexPosition(i, point).applyMatrix4(pair.matrixWorld);
        const travel = point.distanceTo(start);
        if ((start.x > 0) === movingLeft) furthest = Math.max(furthest, travel);
        else assert.ok(travel < 1e-6, 'the other shoe moved');
      });
      assert.ok(furthest > .03, 'the toe stayed behind');
      for (const level of [0, 1]) {
        figure.setLOD(level);
        const skin = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
        const hit = firstCrossing([skin], [pair]);
        if (hit) assert.fail(ankle + ' LOD' + level + ' touches the collar at ' + hit.point.toArray());
      }
    }
    figure.dispose();
  });
}
