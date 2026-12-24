import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, evaluateLocomotionPose, groundStairs, planFootsteps } from 'parametric-human/solvers';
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

// On the way down stairs the rear shin leans 60 degrees over a flat shoe and
// the toes bend. Without a shape solved there the toecap came 2 cm out of the
// cloth. Beyond 45 degrees a pointed foot pushed the collar of a boot into it.
const files = Object.fromEntries(['male', 'female'].map(family => [family, folder && join(folder, family + '_base.glb')]));
test('the hem lies on the shoe down stairs and over a pointed foot', { skip: !existsSync(files.male ?? '') || !existsSync(files.female ?? '') }, async () => {
  const slot = (figure, name) => figure.lod[0].filter(m => m.material.name === name);
  const check = (figure, where) => {
    figure.root.updateMatrixWorld(true);
    const hit = firstCrossing(slot(figure, 'Garment_feet'), slot(figure, 'Garment_bottom'));
    assert.ok(!hit, where + ': the shoe comes through the hem at ' + hit?.point.toArray().map(v => v.toFixed(3)));
  };
  const walker = assembleHuman(await loadHuman(files.male), { build: 'athletic', wardrobe: ['chinos', 'derby'] });
  const plan = planFootsteps({ skeleton: walker.skeleton, targetPos: { x: 0, z: 4 }, seed: 2, ground: groundStairs({ rise: -.17, run: .29, count: 5, start: 1 }), walker: { age: 80, weaker: { side: 'left', strength: .4 } } });
  const motion = createGarmentMotion(walker);
  for (const time of [2.5, 2.6, 4.2, 6]) {
    for (let k = 3; k >= 0; k--) { evaluateLocomotionPose(walker.skeleton, plan, time - k / 30); walker.root.updateMatrixWorld(true); motion.step(1 / 30); }
    check(walker, 'stairs at ' + time + ' s');
  }
  walker.dispose();
  const pointed = assembleHuman(await loadHuman(files.female), { build: 'athletic', wardrobe: ['chinos', 'hiking_boot'] });
  for (const flex of [40, 48]) { pointed.setPose({ joints: { hip_l: { raise: 42 }, knee_l: { flex: 70 }, ankle_l: { flex }, ankle_r: { flex } } }); check(pointed, 'foot at ' + flex + ' degrees'); }
  pointed.dispose();
});
