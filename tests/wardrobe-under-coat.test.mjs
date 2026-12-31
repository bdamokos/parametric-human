// A tunic to the knee under coats that end above it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps, planSitting } from 'parametric-human/solvers';
import { registerCultural } from 'parametric-human/wardrobe/cultural';
import { eye } from './support/eye.mjs';
import { release } from './support/release.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

registerCultural();
const folder = process.env.HUMAN_BASES, step = .004;
const worn = (figure, slot, level = 0) => figure.lod[level].filter(({ material }) => material.name === 'Garment_' + slot);

// Fault: a closed coat hides the top, and with it went the skirt of the tunic, so that a tunic to the knee was gone.
test('the skirt of a tunic hangs out below a closed coat, and nothing of it is above the waist', () => {
  for (const coat of ['blazer', 'peacoat', 'bomber_jacket']) {
    const human = assembleHuman(syntheticHuman(), { wardrobe: ['kurta', 'shalwar', coat] });
    release(human);
    human.root.updateMatrixWorld(true);
    const at = bone => human.bones[bone].getWorldPosition(new Vector3()).y;
    for (const level of [0, 1]) {
      const box = new Box3();
      for (const mesh of worn(human, 'top', level)) box.expandByObject(mesh, true);
      assert.ok(box.min.y < at('thigh_l') - .22, `${coat}, level ${level}: ends at ${box.min.y}`);
      assert.ok(box.max.y < at('spine_02'), `${coat}, level ${level}: starts at ${box.max.y}`);
    }
  }
});

// Fault to catch: the skirt comes through the coat over it, above all over a raised thigh.
test('a coat lies over the skirt of the tunic', { skip: !folder }, async () => {
  const poses = {
    standing: figure => figure.setPose({}), seated: figure => figure.setPose(planSitting(figure, { seat: .45, seed: 3 }).pose),
    'arms up': figure => figure.setPose({ joints: { shoulder_l: { raise: 165 }, shoulder_r: { raise: 165 } } }),
    walking(figure) {
      figure.setPose({});
      const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 6 } });
      evaluateLocomotionPose(figure.skeleton, plan, plan.duration / 2);
      figure.root.updateMatrixWorld(true);
      figure.followJoints();
    },
  };
  for (const family of ['female', 'male']) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const coat of ['blazer', 'peacoat']) {
      const figure = assembleHuman(base, { level: 'live', wardrobe: ['kurta', 'shalwar', coat] });
      for (const [name, pose] of Object.entries(poses)) for (const level of [0, 1]) {
        figure.setLOD(level);
        pose(figure);
        figure.root.updateMatrixWorld(true);
        const over = worn(figure, 'outerwear', level), under = worn(figure, 'top', level);
        for (const from of [[0, .1, 1], [0, .1, -1], [1, .1, .2]]) {
          const outside = eye(over, from, { step });
          // The far side of an open vent is not in front of the cloth.
          const through = [...eye([...over, ...under], from, { step })].filter(([key, { mesh, near }]) => under.includes(mesh) && outside.get(key)?.outer && near < outside.get(key).near + .03).length * step ** 2 * 1e6;
          assert.ok(through <= 200, `${family}, ${coat}, ${name}, level ${level}: ${Math.round(through)} mm2 of the tunic from ${from}`);
        }
      }
      figure.dispose();
    }
  }
});
