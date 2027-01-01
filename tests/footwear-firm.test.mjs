// Boots with firm soles.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { drapes } from '../src/shared/cloth.mjs';

const folder = process.env.HUMAN_BASES, skip = folder ? false : 'set HUMAN_BASES to the adult bases', DEG = Math.PI / 180;
registerWorkwear(library);

// Faults: a boot bent at the ball as far as a running shoe, where people measured 16 to 22 degrees against 28. And a solver
// that turned the toes by another amount than the sole was measured with would push the boot through the floor.
for (const family of ['female', 'male']) test(`${family}: the toes bend less in boots than in soft shoes, and the soles stay on the floor`, { skip }, async t => {
  const base = await loadHuman(join(folder, family + '_base.glb'));
  for (const [id, least, most] of [['runner', 27, 32], ['hiking_boot', 15, 23], ['work_boot', 15, 23]]) {
    const figure = assembleHuman(base, { family, wardrobe: [id], pose: { surfaceY: 0 } }), { skeleton } = figure;
    t.after(() => figure.dispose());
    const shoe = figure.lod[0].find(({ material }) => material.name === 'Garment_feet'), { position } = shoe.geometry.attributes, p = new Vector3();
    const soles = { left: [], right: [] };
    for (let i = 0; i < position.count; i++) if (position.getY(i) < .03) soles[position.getX(i) > 0 ? 'left' : 'right'].push(i);
    for (const speed of [1.4, 3.2]) {
      const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, speed }), { land } = plan.steps[4], length = plan.steps[6].land - land;
      let bend = 0;
      for (let k = 0; k <= 40; k++) {
        const { feet } = evaluateLocomotionPose(skeleton, plan, land + length * k / 40);
        figure.root.updateMatrixWorld(true);
        drapes.get(skeleton).lay();
        for (const side of ['left', 'right']) if (feet[side].planted) {
          bend = Math.max(bend, feet[side].toeBend / DEG);
          const low = Math.min(...soles[side].map(i => shoe.getVertexPosition(i, p).applyMatrix4(shoe.matrixWorld).y));
          assert.ok(low > -5e-4 && low < .003, `${id} at ${speed} m/s: the lowest point of the ${side} sole at ${(1e3 * low).toFixed(1)} mm`);
        }
      }
      if (speed < 2) assert.ok(bend > least && bend < most, `${id}: the toes bend by ${bend.toFixed(1)} degrees`);
    }
  }
});
