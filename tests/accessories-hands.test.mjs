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
    // A ring on every finger: they leave the skin and each other alone.
    for (const id of ids) {
      const sockets = library.accessories.get(id).sockets.filter(name => !name.includes('thumb')), checked = new Map(sockets.map(socket => [socket, 0]));
      const human = assembleHuman(base, { accessories: sockets.map(socket => ({ id, socket })), pose: { joints: { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 } } } });
      // In a pinch the other fingers curl beside the ring, so its sides count too.
      for (const side of ['left', 'right']) solveFingerGrasp(human.skeleton, side, 'pinch');
      human.root.updateMatrixWorld(true);
      for (const socket of sockets) {
        const pinched = ringDepth(human.skeleton, socket.endsWith('_l') ? 'left' : 'right', socket.split('_')[1], human.lod[0].filter(m => m.material.name.startsWith('Accessory_') && m.name.endsWith('_' + socket)));
        assert.ok(pinched.depth < .0005, `${id} on ${socket} presses ${pinched.depth} into the ${pinched.pair}`);
      }
      for (const grasp of ['relaxed', { type: 'cylinder', radius: .03 }]) {
        for (const side of ['left', 'right']) solveFingerGrasp(human.skeleton, side, grasp);
        human.root.updateMatrixWorld(true);
        const crosses = crossingTest(human.lod[0].filter(m => m.material.name === contract.asset.materials.skin));
        for (const socket of sockets) {
          const side = socket.endsWith('_l') ? 1 : -1, place = human.socket(socket);
          const onBack = (mesh, ids, face) => {
            const above = face.every(p => side * place.worldToLocal(corner.copy(p)).x < -.001);
            checked.set(socket, checked.get(socket) + above);
            return above;
          };
          const hit = crosses(human.lod[0].filter(m => m.material.name.startsWith('Accessory_') && m.name.endsWith('_' + socket)), onBack);
          assert.ok(!hit, [hit?.meshB.name, JSON.stringify(grasp), hit?.point.toArray().map(v => v.toFixed(4))].join(' '));
        }
      }
      for (const [socket, count] of checked) assert.ok(count > 200, id + ' has a top on the back of ' + socket);
      human.dispose();
    }
  });
}
