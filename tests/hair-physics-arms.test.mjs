// Hair between the head and the arms as both go up beside it and down again.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createChainSolver, createHairPhysics } from 'parametric-human/solvers';
import { relaxed } from './support/worn.mjs';

// The most that a point moves in a step, and the share of the points whose
// step changes by more than 20 mm.
function watch(read) {
  let last = read(), before = null;
  return () => {
    const now = read(), step = now.map((v, i) => v - last[i]);
    let most = 0, kicked = 0;
    for (let i = 0; i < step.length; i += 3) {
      most = Math.max(most, Math.hypot(step[i], step[i + 1], step[i + 2]));
      if (before && Math.hypot(step[i] - before[i], step[i + 1] - before[i + 1], step[i + 2] - before[i + 2]) > .02) kicked++;
    }
    [last, before] = [now, step];
    return { most, kicked: 3 * kicked / step.length };
  };
}

test('hair between two colliders stays calm when they close up', () => {
  const points = Array.from({ length: 9 }, (_, j) => [.11, 1.7 - .03 * j, 0]);
  const skull = { name: 'skull', a: [0, 1.6, -.02], b: [0, 1.6, .06], radius: .09 }, arm = { a: [.4, 1.3, 0], b: [.4, 1.7, 0], radius: .05, leaves: { skull: .05 } };
  const solver = createChainSolver([{ points, radius: .02 }], { colliders: [skull, arm] });
  const calm = watch(() => [...solver.positions]);
  for (const [from, to] of [[.4, .08], [.08, .4]]) for (let i = 1; i <= 90; i++) {
    solver.capsules[6] = solver.capsules[9] = from + (to - from) * Math.min(1, i / 60);
    solver.step(1 / 60);
    const { most } = calm();
    assert.ok(most < .012, 'the chain jumps by ' + (1000 * most).toFixed(1) + ' mm at ' + solver.capsules[6].toFixed(3));
    const inside = Math.min(...Array.from({ length: 9 }, (_, j) => solver.capsules[6] - solver.positions[3 * j]));
    if (solver.capsules[6] > .22) assert.ok(inside > .049, 'the arm still pushes where there is room');
  }
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => /^(fe)?male_base\.glb$/.test(name)) : []) {
  let base;
  for (const [hair, top, yaw] of [['bob', 'basic_top', 0], ['long', 'basic_top', 0], ['long_curls', 'basic_top', 30], ['locs', 'basic_top', 30], ['long_straight', 'hoodie', 0]]) {
    test(file + ' ' + hair + ' stays calm while both arms go up over a ' + top, async () => {
      base ??= await loadHuman(join(folder, file));
      const pose = raise => ({ joints: { head: { yaw }, shoulder_l: { raise }, shoulder_r: { raise } } });
      const human = assembleHuman(base, { hair, wardrobe: [top], level: 'live', pose: pose(0) });
      const meshes = [...new Set(human.lod[0])].filter(mesh => mesh.userData.hair), physics = createHairPhysics(human), p = new Vector3();
      physics.settle();
      const calm = watch(() => {
        const out = [];
        human.root.updateMatrixWorld(true);
        for (const mesh of meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 41) out.push(...mesh.getVertexPosition(i, p).toArray());
        return out;
      });
      // Up in 1.2 seconds, a moment there, and down again.
      for (const up of [true, false]) for (let i = 1; i <= 90; i++) {
        const part = Math.min(1, i / 72), raise = 165 * (up ? part : 1 - part);
        human.setPose(pose(raise));
        physics.step(1 / 60);
        const { most, kicked } = calm();
        // A curl may slip off an arm and fall. Nothing is thrown.
        assert.ok(most < .03 && kicked < .002, (100 * kicked).toFixed(1) + ' % of the hair is kicked at ' + raise.toFixed(0) + ' degrees on the way ' +
          (up ? 'up' : 'down') + ', and some moves ' + (1000 * most).toFixed(1) + ' mm in a frame');
      }
      physics.dispose();
      human.dispose();
    });
  }
}

// Ringlets are cut a little deep over the shoulder and come up to their room there.
for (const file of folder ? (await readdir(folder)).filter(name => /^(fe)?male_base\.glb$/.test(name)) : []) {
  test(file + ' hair eases into motion without a jump in the first frame', async () => {
    const base = await loadHuman(join(folder, file));
    for (const hair of ['long', 'long_curls']) {
      const human = assembleHuman(base, { hair, wardrobe: ['basic_top'], level: 'live', pose: { joints: relaxed } });
      human.root.updateMatrixWorld(true);
      const cards = human.lod[0].find(mesh => mesh.geometry.userData.guide && mesh.material.name.endsWith('_cards'));
      const read = () => Array.from({ length: Math.ceil(cards.geometry.attributes.position.count / 5) }, (_, i) => cards.getVertexPosition(5 * i, new Vector3()));
      const physics = createHairPhysics(human), before = read();
      physics.step(1 / 60);
      const jump = read().reduce((most, p, i) => Math.max(most, p.distanceTo(before[i])), 0);
      assert.ok(jump < .005, hair + ' moves ' + (1000 * jump).toFixed(1) + ' mm in one frame');
      physics.dispose();
      human.dispose();
    }
  });
}
