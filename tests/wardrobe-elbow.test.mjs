import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers/sit-to-stand';
import { worldPoint } from '../src/math.mjs';
import { motionPanels } from '../src/shared/cloth.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const standing = { shoulder_r: { abduct: 13 }, shoulder_l: { abduct: 13 } };
const reaching = { shoulder_r: { raise: 86, abduct: 14 }, elbow_r: { flex: 102 } };

// Find the sleeve itself, excluding separately sewn fastenings and shirt inserts.
function sleeve(figure) {
  const p = new Vector3();
  for (const { kind, mesh, data } of motionPanels(figure)) {
    if (kind !== 'sleeve' || !mesh.visible) continue;
    const { elbow } = data.find(d => d.side === 'r');
    const { position } = mesh.geometry.attributes;
    const patch = new Set();
    for (let i = 0; i < position.count; i++) {
      if (p.fromBufferAttribute(position, i).distanceTo(elbow) < .136) patch.add(i);
    }
    if (patch.size) return { mesh, patch };
  }
  assert.fail('missing right sleeve');
}

// Measure in the posed bend plane, independent of bone roll or the
// direction the character faces. A cuff translation cannot restore
// the profile at the point, or produce both ridges and valleys inside.
function settleBend({ bones }, { mesh, patch }, cloth) {
  const elbow = worldPoint(bones.lowerarm_r);
  const upper = elbow.clone().sub(worldPoint(bones.upperarm_r)).normalize();
  const lower = worldPoint(bones.hand_r).sub(elbow).normalize();
  const outside = upper.clone().sub(lower).normalize();
  const side = upper.clone().cross(lower).normalize();
  const point = i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(elbow);
  const fitted = Array.from(patch, i => [i, point(i)]);
  cloth.settle();
  let before = 0, tip = 0;
  const inner = [], biceps = [];
  for (const [i, p] of fitted) {
    const q = point(i);
    before = Math.max(before, p.dot(outside));
    tip = Math.max(tip, q.dot(outside));
    if (p.dot(outside) > -.005) continue;
    const change = Math.abs(q.dot(side)) - Math.abs(p.dot(side));
    if (p.length() < .072) inner.push(change);
    if (p.dot(upper) < -.068) biceps.push(change);
  }
  return { tip, gain: tip - before, inner, biceps };
}

test('the crook gathers and the upper sleeve buckles as the elbow bends', t => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt'] });
  t.after(() => figure.dispose());
  const cloth = createGarmentMotion(figure);
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const arm = sleeve(figure);
    const { position } = arm.mesh.geometry.attributes;
    const bend = flex => figure.setPose({ root: { yaw: .65 }, joints: { elbow_r: { flex } } });
    bend(0);
    const rest = position.array.slice();
    cloth.settle();
    assert.deepEqual(position.array, rest);
    bend(115);
    const drape = settleBend(figure, arm, cloth);
    assert.ok(drape.gain > .004, 'flattened point');
    for (const zone of ['inner', 'biceps']) {
      const relief = drape[zone];
      assert.ok(Math.max(...relief) > .003 && Math.min(...relief) < -.001, zone + ' did not fold');
    }
    const deep = position.array.slice();
    bend(80);
    cloth.step(1 / 60);
    const peak = deep.reduce((k, v, i) => arm.patch.has(Math.floor(i / 3)) &&
      Math.abs(v - rest[i]) > Math.abs(deep[k] - rest[k]) ? i : k, 0);
    const fraction = (position.array[peak] - rest[peak]) / (deep[peak] - rest[peak]);
    assert.ok(fraction > .1 && fraction < .9, 'fold did not ease in');
    bend(115);
    cloth.step(1 / 60);
    assert.deepEqual(position.array, deep);
    cloth.reset();
    assert.deepEqual(position.array, rest);
  }
});

const folder = process.env.HUMAN_BASES;
for (const family of ['male', 'female']) {
  const file = folder && join(folder, family + '_base.glb');
  if (!file || !existsSync(file)) continue;
  test(family + ' sleeve clearance during sitting, standing and reaching', async t => {
    const base = await loadHuman(file);
    for (const top of ['oxford_shirt', 'blazer', 'cable_sweater']) await t.test(top, t => {
      const wardrobe = top === 'blazer' ? [top, 'oxford_shirt'] : [top];
      const figure = assembleHuman(base, { quality: 'standard', wardrobe: [...wardrobe, 'trousers'] });
      t.after(() => figure.dispose());
      const cloth = createGarmentMotion(figure), { skeleton } = figure;
      const plan = planSitToStand({ skeleton, direction: 'sit', assistance: 'unassisted', seatHeight: .455 });
      const sleeveBone = skeleton.bones.map(b => /^(upperarm|lowerarm)_/.test(b.name));
      const onSleeve = (mesh, ids) => ids.some(i => sleeveBone[mesh.geometry.attributes.skinIndex.getX(i)]);
      for (const level of [0, 1]) {
        figure.setLOD(level);
        const arm = sleeve(figure), atElbow = (_, ids) => ids.some(i => arm.patch.has(i));
        const skin = figure.lod[level].filter(m => m.material.name === contract.asset.materials.skin);
        const panels = motionPanels(figure).filter(p => p.kind === 'sleeve' && p.mesh.visible).map(p => p.mesh);
        for (const frame of ['neutral', 'stand', 45, 46, 49, 'reach', 'deep']) {
          const label = 'LOD' + level + ' at ' + frame;
          const deep = { ...reaching, elbow_r: { flex: 130 } };
          const joints = { stand: standing, reach: reaching, deep }[frame] ?? {};
          figure.setPose({ joints });
          if (typeof frame === 'number') evaluateSitToStandPose(skeleton, plan, plan.duration * frame / 56);
          if (frame === 46 || frame === 'reach') {
            const { tip, gain } = settleBend(figure, arm, cloth);
            assert.ok(gain > .003 && tip < .075, 'elbow profile ' + label);
          } else cloth.settle();
          assert.ok(!firstCrossing(skin, panels, { includeB: onSleeve }), 'skin through sleeve ' + label);
          assert.ok(!firstCrossing([arm.mesh], [arm.mesh], { includeA: atElbow, includeB: atElbow }),
            'crook folded through itself ' + label);
        }
      }
    });
  });
}
