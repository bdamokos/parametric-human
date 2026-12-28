import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';
import { enableFootwearResponse } from 'parametric-human/wardrobe/footwear';

enableFootwearResponse();

test('a misspelled break cannot silently change the cut', () => {
  const wardrobe = [{ id: 'pleated_trousers', break: 'full' }, 'derby'];
  assert.throws(() => assembleHuman(syntheticHuman(), { wardrobe }), /break/);
});

const vertex = (mesh, i, p) => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);

// The deepest course in the UV draft is the fold under the facing.
// Measure the length gathered in the *finished* front grain above the
// facing. A fold takes it up whether it turns out or in.
function measure(mesh, shoe, sign) {
  const { position, uv } = mesh.geometry.attributes;
  let end = Infinity;
  for (let i = 0; i < uv.count; i++) end = Math.min(end, uv.getY(i));
  const edge = [], grain = [];
  for (let i = 0; i < uv.count; i++) {
    if (sign * position.getX(i) <= 0) continue;
    const h = (uv.getY(i) - end) * .064;
    if (!h) edge.push(vertex(mesh, i, new Vector3()));
    if (h > .02 && h < .11 && Math.abs(uv.getX(i) - .5 * .151 / .064) < .0001) {
      const p = vertex(mesh, i, new Vector3());
      if (position.getZ(i) > .02) grain.push({ h, p });
    }
  }
  grain.sort((a, b) => a.h - b.h);
  const length = grain.slice(1).reduce((sum, { p }, i) => sum + p.distanceTo(grain[i].p), 0);
  const slack = length - grain[0].p.distanceTo(grain.at(-1).p);
  if (!shoe) return { slack };
  let gap = Infinity;
  const p = new Vector3();
  for (let i = 0; i < shoe.geometry.attributes.position.count; i++) {
    if (sign * shoe.geometry.attributes.position.getX(i) <= 0) continue;
    vertex(shoe, i, p);
    for (const q of edge) gap = Math.min(gap, p.distanceToSquared(q));
  }
  return { slack, gap: Math.sqrt(gap) };
}

// The lowest UV course is the turned edge. Measure along the shin so
// that lifting or pitching the whole foot cannot masquerade as a break.
function bootOverlap(figure, bottom, shoe, side) {
  const ankle = figure.bones['foot_' + side].getWorldPosition(new Vector3());
  const up = figure.bones['calf_' + side].getWorldPosition(new Vector3()).sub(ankle).normalize();
  const sign = side === 'l' ? 1 : -1, p = new Vector3();
  const height = (mesh, i) => vertex(mesh, i, p).sub(ankle).dot(up);
  const { position, uv } = bottom.geometry.attributes;
  const leather = shoe.geometry.attributes.position;
  let top = -Infinity, end = Infinity;
  for (let i = 0; i < leather.count; i++) {
    if (sign * leather.getX(i) > 0) top = Math.max(top, height(shoe, i));
  }
  for (let i = 0; i < uv.count; i++) end = Math.min(end, uv.getY(i));
  const hem = [];
  for (let i = 0; i < uv.count; i++) {
    if (uv.getY(i) === end && sign * position.getX(i) > 0) hem.push(height(bottom, i));
  }
  // Even the highest part of the hem should cover several centimetres
  // of leather below the pull tab, including on the advancing foot.
  assert.ok(hem.length && top - Math.max(...hem) > .035, 'exposed Chelsea collar on ' + side);
  return hem.reduce((sum, h) => sum + h, 0) / hem.length;
}

const folder = process.env.HUMAN_BASES;
for (const family of ['male', 'female']) {
  const path = folder && join(folder, family + '_base.glb');
  if (!path || !existsSync(path)) continue;
  test(family + ' cuffs rest on the fitted shoe, stack and clear it in a stride', async () => {
    const base = await loadHuman(path);
    for (const shoe of ['derby', 'penny_loafer', 'court_sneaker', 'chelsea_boot']) {
      const folds = [];
      for (const cut of ['none', 'half', 'single']) {
        const pants = { id: 'pleated_trousers', break: cut };
        const wardrobe = cut === 'half' ? [shoe, pants] : [pants, shoe];
        const figure = assembleHuman(base, { wardrobe });
        try {
          const motion = createGarmentMotion(figure);
          const where = family + ' ' + shoe + ' ' + cut;
          const feet = figure.lod[0].find(m => m.material.name === 'Garment_feet');
          const bottom = level => figure.lod[level].find(m => m.material.name === 'Garment_bottom');
          const clear = level => {
            const hit = firstCrossing([feet], [bottom(level)]);
            assert.ok(!hit, where + ' LOD' + level + ' at ' + hit?.point.toArray());
          };
          clear(0);
          for (const sign of [-1, 1]) {
            const { gap, slack } = measure(bottom(0), feet, sign);
            assert.ok(gap < .008, where + ' hovering ' + gap + ' m');
            if (sign > 0) folds.push(slack);
          }
          motion.settle();
          if (shoe === 'derby' && cut === 'single') {
            // With a vertical shin, only the pull from the bent knee
            // takes up slack. It should release gradually on landing.
            const slack = () => measure(bottom(0), null, 1).slack;
            const standing = slack();
            figure.setPose({ joints: { hip_l: { raise: 45 }, knee_l: { flex: 45 } } });
            motion.settle();
            const lifted = slack();
            assert.ok(standing - lifted > .006, 'fold stayed rigid under tension');
            figure.setPose({});
            motion.step(1 / 60);
            const landing = slack();
            assert.ok(lifted < landing && landing < standing, 'fold snapped back on landing');
            motion.settle();
            assert.equal(slack(), standing, 'settled fold drifted');
          }
          figure.setLOD(1);
          figure.setPose({ root: { yaw: .65 }, joints: {
            hip_l: { raise: 27 }, knee_l: { flex: 31 }, ankle_l: { flex: -24 },
            hip_r: { raise: -12 }, knee_r: { flex: 47 }, ankle_r: { flex: 28 },
          } });
          motion.step(1 / 60);
          clear(1);
        } finally { figure.dispose(); }
      }
      const [straight, half, single] = folds;
      // The female Chelsea boot has three distinct breaks with a 4 mm step to single.
      const minFullBreak = family === 'female' && shoe === 'chelsea_boot' ? .004 : .0045;
      assert.ok(half > straight + .0025 && single > half + minFullBreak, shoe + ' front folds ' + folds);
    }
  });

  test(family + ' plain hems cover the Chelsea shaft and break progressively on the vamp', async () => {
    const base = await loadHuman(path);
    for (const id of ['pleated_trousers', 'chinos', 'jeans', 'dinner_trousers', 'wide_leg_trousers']) {
      const previous = new Map();
      for (const cut of ['none', 'half', 'single']) {
        const figure = assembleHuman(base, { wardrobe: [{ id, break: cut }, 'chelsea_boot'] });
        try {
          const motion = createGarmentMotion(figure), helpers = createHelperDriver(figure);
          const { skeleton } = figure;
          const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, speed: 1.35 });
          const start = plan.steps[4].land, cycle = plan.steps[6].land - start;
          for (const [level, meshes] of figure.lod.entries()) {
            figure.setLOD(level);
            const shoe = meshes.find(m => m.material.name === 'Garment_feet');
            const cuffs = meshes.filter(m => m.material.name === 'Garment_bottom');
            for (const phase of [null, 0, .125]) {
              figure.setPose({ surfaceY: 0 });
              if (phase !== null) {
                evaluateLocomotionPose(skeleton, plan, start + phase * cycle);
                helpers();
              }
              if (phase) motion.step(phase * cycle);
              else motion.settle();
              const where = id + ' ' + cut + ' LOD' + level + ' at ' + (phase ?? 'rest');
              const hit = firstCrossing(cuffs, [shoe]);
              assert.ok(!hit, where + ' crossed the boot at ' + hit?.point.toArray());
              for (const side of ['l', 'r']) {
                const h = bootOverlap(figure, cuffs[0], shoe, side);
                // A flexed foot can take up more of the extra length in a fold.
                const key = level + side + phase;
                const drop = phase === null ? .0015 : .0005;
                assert.ok(h < (previous.get(key) ?? Infinity) - drop, where + ' failed to lengthen ' + side);
                previous.set(key, h);
              }
            }
          }
        } finally { figure.dispose(); }
      }
    }
  });

  test(family + ' a walking foot drives the break without ankle controls', async () => {
    const figure = assembleHuman(await loadHuman(path), { wardrobe: ['pleated_trousers', 'derby'] });
    release(figure);
    const motion = createGarmentMotion(figure), helpers = createHelperDriver(figure);
    const { skeleton } = figure;
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, speed: 1.35 });
    const start = plan.steps[4].land, cycle = plan.steps[6].land - start;
    const feet = figure.lod[0].filter(m => m.material.name === 'Garment_feet');
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      const cuffs = meshes.filter(m => m.material.name === 'Garment_bottom');
      assert.ok(feet.length && cuffs.length);
      for (let i = 0; i <= 3; i++) {
        figure.setPose({ surfaceY: 0 });
        evaluateLocomotionPose(skeleton, plan, start + cycle * i / 8);
        helpers();
        if (i) motion.step(cycle / 8);
        else motion.settle();
        assert.ok(!firstCrossing(feet, cuffs), 'vamp through cuff at phase ' + i / 8);
      }
    }
  });

  test(family + ' wide cuffs clear the swinging bow on hiking boots after toe-off', async () => {
    const base = await loadHuman(path);
    const figure = assembleHuman(base, { wardrobe: ['cargo_pants', 'hiking_boot'] });
    release(figure);
    const motion = createGarmentMotion(figure);
    motion.settle();
    for (const flex of [0, -8, -16, -25, -32, 32, 23]) {
      figure.setPose({ joints: {
        ankle_l: { flex }, ankle_r: { flex: -flex },
        knee_l: { flex: 15 + flex * .3 }, knee_r: { flex: 18 },
        hip_l: { raise: 13 }, hip_r: { raise: -5 },
      } });
      motion.step(1 / 60);
      if (flex <= 0) continue;
      const select = slot => figure.lod[0].filter(m => m.material.name === 'Garment_' + slot);
      const hit = firstCrossing(select('bottom'), select('feet'));
      assert.ok(!hit, 'swinging lace crossed hem at ' + hit?.point.toArray());
    }
  });
}
