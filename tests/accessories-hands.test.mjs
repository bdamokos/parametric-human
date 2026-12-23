import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { solveFingerGrasp } from 'parametric-human/solvers';
import { parts } from '../src/accessories/hands.mjs';
import { accessorySuite } from './support/catalog.mjs';
import { crossingTest } from './support/clearance.mjs';
import { ringDepth } from './support/digits.mjs';

// Rings do not touch clothes, so one bare outfit is enough.
const ids = Object.keys(parts);
for (const id of ids) accessorySuite([{ id, wardrobes: [[]] }]);

// Curled fingers press on the sides of any band. A setting stands above the
// joint, on the back of the finger, where nothing may touch it.
const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' settings clear the neighbouring fingers of a curled hand', async () => {
    const base = await loadHuman(join(folder, file)), corner = new Vector3();
    for (const id of ids) for (const socket of library.accessories.get(id).sockets.filter(name => !name.includes('thumb'))) {
      const human = assembleHuman(base, { accessories: [{ id, socket }], pose: { joints: { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 } } } });
      const side = socket.endsWith('_l') ? 1 : -1, place = human.socket(socket);
      let checked = 0;
      // In a pinch the other fingers curl beside the ring, so its sides count too.
      const meshes = human.lod[0].filter(m => m.material.name.startsWith('Accessory_'));
      solveFingerGrasp(human.skeleton, side > 0 ? 'left' : 'right', 'pinch');
      human.root.updateMatrixWorld(true);
      const pinched = ringDepth(human.skeleton, side > 0 ? 'left' : 'right', socket.split('_')[1], meshes);
      assert.ok(pinched.depth < .0005, `${id} on ${socket} presses ${pinched.depth} into the ${pinched.pair}`);
      const onBack = (mesh, ids, face) => {
        const above = face.every(p => side * place.worldToLocal(corner.copy(p)).x < -.001);
        checked += above;
        return above;
      };
      for (const grasp of ['relaxed', { type: 'cylinder', radius: .03 }]) {
        solveFingerGrasp(human.skeleton, side > 0 ? 'left' : 'right', grasp);
        human.root.updateMatrixWorld(true);
        const crosses = crossingTest(human.lod[0].filter(m => m.material.name === contract.asset.materials.skin));
        const hit = crosses(human.lod[0].filter(m => m.material.name.startsWith('Accessory_')), onBack);
        assert.ok(!hit, [hit?.meshB.name, JSON.stringify(grasp), hit?.point.toArray().map(v => v.toFixed(4))].join(' '));
      }
      assert.ok(checked > 200, id + ' has a top on the back of ' + socket);
      human.dispose();
    }
  });
}
