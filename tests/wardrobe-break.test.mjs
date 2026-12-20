import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { firstCrossing } from './support/clearance.mjs';

// The last course before the facing turns inside has the longest drop
// in pattern space. Follow that edge around the finished, skinned leg.
function checkHem(mesh, sign) {
  const { uv, position } = mesh.geometry.attributes;
  let end = Infinity;
  for (let i = 0; i < uv.count; i++) end = Math.min(end, uv.getY(i));
  const rim = [];
  for (let i = 0; i < uv.count; i++) {
    if (uv.getY(i) !== end || sign * position.getX(i) <= 0) continue;
    rim.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  }
  const flat = rim.reduce((length, p, i) => length + .5 * p.distanceTo(rim.at(i - 1)), 0);
  assert.ok(flat > .18 && flat < .21, 'formal hem laid flat measures ' + flat + ' m');

  // A cutout over the tongue can clear the shoe but leave two projecting
  // points. Measure the slant in the plane of this leg, including its
  // lateral lean, so an angled shin doesn't count as a notch.
  const front = rim.reduce((a, b) => a.z > b.z ? a : b);
  const back = rim.reduce((a, b) => a.z < b.z ? a : b);
  const left = rim.reduce((a, b) => a.x > b.x ? a : b);
  const right = rim.reduce((a, b) => a.x < b.x ? a : b);
  const normal = front.clone().sub(back).cross(left.clone().sub(right)).normalize();
  const deviation = Math.max(...rim.map(p => Math.abs(p.dot(normal) - back.dot(normal))));
  // Allow the 7 mm drop over the quarters and the rolled edge.
  assert.ok(deviation < .009, 'notch in hem of ' + deviation + ' m');
}

const folder = process.env.HUMAN_BASES;
for (const family of ['male', 'female']) {
  const file = folder && join(folder, family + '_base.glb');
  if (!file || !existsSync(file)) continue;
  test(family + ' formal hems taper to a continuous slant and clear the laces', async () => {
    const base = await loadHuman(file);
    for (const wardrobe of [['pleated_trousers', 'derby'], ['dinner_trousers', 'oxford_shoes']]) {
      const figure = assembleHuman(base, { build: 'lean', wardrobe });
      try {
        for (const [level, meshes] of figure.lod.entries()) {
          figure.setLOD(level);
          const pants = meshes.filter(m => m.material.name === 'Garment_bottom');
          const feet = meshes.filter(m => m.material.name === 'Garment_feet');
          for (const sign of [-1, 1]) checkHem(pants[0], sign);
          const hit = firstCrossing(feet, pants);
          assert.ok(!hit, wardrobe.join(' + ') + ' crossing at ' + hit?.point.toArray());
        }
      } finally { figure.dispose(); }
    }
  });
}
