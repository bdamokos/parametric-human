// Tights over toes that bend back, without the solver of bare feet.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';
import { eye } from './support/eye.mjs';

const folder = process.env.HUMAN_BASES, skip = folder ? false : 'set HUMAN_BASES to the adult bases';

// Fault: skin folds sharply where the toes begin, and the knit stood straight off it. In a squat on the toes and on one
// knee a line of bare skin ran across the foot there.
test('tights cover the roots of the toes of somebody who squats or kneels on them', { skip }, async () => {
  registerLegwear();
  const step = .001;
  for (const family of ['female', 'male']) {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', wardrobe: ['basic_top', 'opaque_tights'] });
    const [body, knit] = [/^Human_skin/, /^Garment_legwear_/].map(name => figure.lod[0].find(mesh => name.test(mesh.material.name)));
    const heights = new Map([body, knit].map(mesh => [mesh, mesh.geometry.attributes.position.array.filter((_, k) => k % 3 === 1)]));
    for (const [name, posture] of [['squat', { posture: 'deep_squat', heels: 'raised' }], ['one knee', { posture: 'one_knee', side: 'right' }]]) {
      const floor = createFloorPosture(figure, posture);
      floor.pose();
      figure.root.updateMatrixWorld(true);
      for (const from of [[0, 1, 1], [1, .5, .5], [-1, .5, .5]]) {
        const seen = [...eye([knit, body], from, { step, use: (mesh, i) => heights.get(mesh)[i] < .06 })].filter(([, { mesh, outer }]) => mesh === body && outer).length * step ** 2 * 1e6;
        assert.ok(seen <= 4, `${family}, ${name}: ${Math.round(seen)} mm2 of skin from ${from}`);
      }
      floor.dispose();
    }
    figure.dispose();
  }
});
