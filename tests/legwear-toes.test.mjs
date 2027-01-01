// Tights on feet that bend, without the solver of bare feet.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { createFootwear } from 'parametric-human/wardrobe/footwear';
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
    const low = Array.from({ length: body.geometry.attributes.position.count }, (_, i) => body.geometry.attributes.position.getY(i) < .05);
    // In a squat 7 or 8 mm² are left at the inner side of each big toe of the woman, which only shows from there.
    // On one knee the toes bend back so far that a few spots of a square millimetre are left.
    for (const [name, posture, most] of [['squat', { posture: 'deep_squat', heels: 'raised' }, 10], ['one knee', { posture: 'one_knee', side: 'right' }, 30]]) {
      const floor = createFloorPosture(figure, posture);
      floor.pose();
      figure.root.updateMatrixWorld(true);
      for (const from of [[0, 1, 1], [1, .5, .5], [-1, .5, .5]]) {
        const seen = [...eye([knit, body], from, { step, use: (mesh, i) => mesh === knit || low[i] })].filter(([, { mesh, outer }]) => mesh === body && outer).length * step ** 2 * 1e6;
        assert.ok(seen <= most, `${family}, ${name}: ${Math.round(seen)} mm2 of skin from ${from}`);
      }
      floor.dispose();
    }
    figure.dispose();
  }
});

// Fault: a knee that bent far for the first time put the fit of open shoes onto the tights twice and took it off once.
// From then on the tights lay up to 16 mm beside the feet, with bare skin at the toes and the shin.
test('tights in open shoes lie on the feet as before after a knee has bent far', { skip }, async () => {
  registerLegwear();
  const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { level: 'live', wardrobe: ['basic_top', 'basic_shorts', 'opaque_tights'], pose: { surfaceY: 0 } });
  const { array } = figure.lod[0].find(mesh => mesh.material.name.startsWith('Garment_legwear_')).geometry.attributes.position, controller = createFootwear(figure);
  for (const side of ['left', 'right']) controller.wear(controller.makeShoe('sandal', side));
  controller.update();
  const before = array.slice();
  figure.setPose({ surfaceY: 0, joints: { hip_l: { raise: 60 }, knee_l: { flex: 95 } } });
  controller.update();
  figure.setPose({ surfaceY: 0 });
  controller.update();
  let most = 0;
  for (let i = 0; i < array.length; i++) most = Math.max(most, Math.abs(array[i] - before[i]));
  assert.ok(most < 1e-6, `the tights lie ${(1e3 * most).toFixed(1)} mm beside where they were`);
  controller.dispose();
  figure.dispose();
});
