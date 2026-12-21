import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { firstCrossing } from './support/clearance.mjs';

const vertex = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

// The last course before the facing turns inside has the longest drop
// in pattern space. Follow that edge around the finished, skinned leg.
function checkHem(mesh, leather, sign, widest) {
  const { uv, position } = mesh.geometry.attributes;
  let end = Infinity;
  for (let i = 0; i < uv.count; i++) end = Math.min(end, uv.getY(i));
  const rim = [];
  for (let i = 0; i < uv.count; i++) {
    if (uv.getY(i) !== end || sign * position.getX(i) <= 0) continue;
    rim.push(vertex(mesh, i));
  }
  const flat = rim.reduce((length, p, i) => length + .5 * p.distanceTo(rim.at(i - 1)), 0);
  // The shoe alone measures up to 225 mm from the counter over the laces.
  // Leave room for the cloth and its turned edge, but not for a flare.
  assert.ok(flat > .18 && flat < widest, 'formal hem laid flat measures ' + flat + ' m');

  // A cutout over the tongue can clear the shoe but leave two projecting
  // points. The hem drapes over the instep, so follow the leather itself:
  // the whole front edge has to lie on it, within the plies and the roll.
  const front = Math.max(...rim.map(p => p.z)), q = new Vector3();
  for (const p of rim) {
    if (p.z < front - .03) continue;
    const lift = Math.min(...leather.map(t => t.closestPointToPoint(p, q).distanceTo(p)));
    assert.ok(lift < .013, 'notch in hem of ' + lift + ' m');
  }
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
          const leather = feet.flatMap(mesh => {
            const { index } = mesh.geometry, at = i => vertex(mesh, index.getX(i));
            return Array.from({ length: index.count / 3 }, (_, i) => new Triangle(at(3 * i), at(3 * i + 1), at(3 * i + 2)));
          });
          for (const sign of [-1, 1]) checkHem(pants[0], leather, sign, family === 'male' ? .266 : .251);
          const hit = firstCrossing(feet, pants);
          assert.ok(!hit, wardrobe.join(' + ') + ' crossing at ' + hit?.point.toArray());
        }
      } finally { figure.dispose(); }
    }
  });
}
