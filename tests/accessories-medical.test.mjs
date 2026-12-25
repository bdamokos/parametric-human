import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, castHold, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, identities, poses } from './support/catalog.mjs';
import { crossingTest } from './support/clearance.mjs';
import { check } from './support/known.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const parts = (human, level, id) => human.lod[level].filter(m => m.material.name.startsWith('Accessory_' + id + '_'));
const bend = { joints: { shoulder_l: { raise: 40, abduct: 20 }, elbow_l: { flex: 120 }, shoulder_r: { raise: 40, abduct: 20 }, elbow_r: { flex: 120 }, wrist_l: { flex: 50, twist: 40 }, wrist_r: { flex: -40, twist: -60 } } };

// The cotton is pressed on the skin at the thumb and lies in the tape. The poses
// that hold an arm beside the body are tried below, where it hangs by itself.
accessorySuite([{ id: 'cast', touch: /_cotton$/, wardrobes: [[], ['basic_top', 'trousers'], ['long_sleeve', 'trousers'], ['oxford_shirt', 'trousers'], ['cable_sweater', 'trousers'], ['jacket', 'trousers']] }], { inPoses: ['raised', 'seated'] });

test('medical accessories name the option that is wrong', () => {
  for (const [part, error] of [
    [{ id: 'glucose_sensor', model: 'square' }, RangeError], [{ id: 'glucose_sensor', patch: 'yes' }, TypeError],
    [{ id: 'cast', material: 'wood' }, RangeError], [{ id: 'cast', length: 'long' }, RangeError], [{ id: 'cast', thumb: true }, RangeError],
  ]) assert.throws(() => assembleHuman(syntheticHuman(), { accessories: [part] }), error);
  assert.throws(() => castHold({ side: 'left' }), RangeError);
  assert.deepEqual(Object.keys(castHold({ side: 'r' }).armOffset), ['right']);
});

test('a glucose sensor sits on its arm at both levels of detail and is released', () => {
  for (const socket of ['shoulder_l', 'shoulder_r']) for (const options of [{ model: 'disc' }, { model: 'capsule', patch: true }]) {
    const human = assembleHuman(syntheticHuman(), { accessories: [{ id: 'glucose_sensor', socket, ...options }] }), side = socket.endsWith('l') ? 1 : -1;
    const owned = new Set(), p = new Vector3();
    for (const level of [0, 1]) {
      const meshes = parts(human, level, 'glucose_sensor');
      assert.equal(meshes.length, 3);
      for (const mesh of meshes) {
        for (const a of Object.values(mesh.geometry.attributes)) assert.ok(a.array.every(Number.isFinite), mesh.name);
        assert.ok(mesh.geometry.index.count > 0 && mesh.getVertexPosition(0, p).x * side > 0, mesh.name);
        for (const thing of [mesh.geometry, mesh.material, mesh.material.map, mesh.material.normalMap]) if (thing) owned.add(thing);
      }
    }
    let released = 0;
    for (const thing of owned) thing.addEventListener('dispose', () => released++);
    human.dispose();
    assert.equal(released, owned.size);
  }
});

for (const file of bases) {
  test(file + ' glucose sensor clears the skin and stays out of the sleeves', async t => {
    const base = await loadHuman(join(folder, file)), top = sleeve => ({ id: 'basic_top', sleeve });
    const outfits = [[], [top(.4)], ['basic_top'], ['long_sleeve'], ['oxford_shirt'], ['jacket']];
    for (const [i, outfit] of outfits.entries()) {
      const accessories = ['l', 'r'].map((s, k) => ({ id: 'glucose_sensor', socket: 'shoulder_' + s, model: ['disc', 'capsule'][(i + k) % 2], patch: k === 0 }));
      const human = assembleHuman(base, { wardrobe: outfit.length ? [...outfit, 'trousers'] : [], accessories, ...identities[i % 3] });
      assert.equal(parts(human, 0, 'glucose_sensor').length, i < 2 ? 6 : 0, 'drawn only where a sleeve leaves it free');
      for (const [name, pose] of i < 2 ? [...Object.entries(poses), ['bend', bend]] : []) {
        human.setPose(pose);
        human.root.updateMatrixWorld(true);
        for (const level of [0, 1]) {
          human.setLOD(level);
          const bare = crossingTest(human.lod[level].filter(m => m.material.name === contract.asset.materials.skin)), cloth = crossingTest(human.lod[level].filter(m => m.material.name.startsWith('Garment_')));
          for (const mesh of parts(human, level, 'glucose_sensor')) {
            // The foot of the housing goes into the skin, and its shade lies on it.
            const hit = (/_(housing|shade)$/.test(mesh.material.name) ? null : bare([mesh])) ?? cloth([mesh]);
            await check(t, !hit, hit && [mesh.name, 'crosses', hit.meshA.material.name, 'at', hit.point.toArray().map(v => v.toFixed(4)), 'LOD' + level, name, JSON.stringify([outfit, identities[i % 3]])].join(' '));
          }
        }
      }
      human.dispose();
    }
  });

  test(file + ' cast on a hanging arm keeps off the clothes', async t => {
    const base = await loadHuman(join(folder, file));
    for (const [i, outfit] of [['oxford_shirt', 'trousers'], ['long_sleeve', 'trousers'], ['basic_top', 'trousers']].entries()) {
      const identity = identities[(i + 1) % 3], human = assembleHuman(base, { wardrobe: outfit, accessories: ['cast', { id: 'cast', socket: 'wrist_r', material: 'plaster' }], ...identity });
      for (const pose of [{}, { joints: { head: { yaw: 30 } } }]) {
        human.setPose(pose);
        human.root.updateMatrixWorld(true);
        for (const level of [0, 1]) {
          human.setLOD(level);
          const hit = crossingTest(human.lod[level].filter(m => m.material.name === contract.asset.materials.skin || m.material.name.startsWith('Garment_')))(parts(human, level, 'cast').filter(m => !m.material.name.endsWith('_cotton')));
          await check(t, !hit, hit && [hit.meshB.name, 'crosses', hit.meshA.material.name, 'at', hit.point.toArray().map(v => v.toFixed(4)), 'LOD' + level, JSON.stringify([pose, outfit, identity])].join(' '));
        }
      }
      human.dispose();
    }
  });

  test(file + ' cast holds the wrist and leaves the fingers and the turn of the forearm free', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { accessories: [{ id: 'cast', socket: 'wrist_l' }] }), { hand_l: hand, hand_r: other, index_02_l: finger } = human.bones;
    const held = pose => { human.setPose(pose); return [hand.quaternion.clone(), other.quaternion.clone(), finger.quaternion.clone()]; };
    const both = wrist => ({ joints: { wrist_l: wrist, wrist_r: wrist } }), degrees = (a, b) => a.angleTo(b) * 180 / Math.PI;
    const rest = held(both({})), flexed = held(both({ flex: 60 })), turned = held(both({ twist: 40 })), fist = held({ fingers: { left: { index: { mcp: 60, pip: 70, dip: 30 } } } });
    assert.ok(degrees(rest[0], flexed[0]) < 4, 'the wrist gives way by ' + degrees(rest[0], flexed[0]));
    assert.ok(degrees(rest[1], flexed[1]) > 40, 'the other one still bends');
    assert.ok(degrees(rest[0], turned[0]) > 30, 'the forearm still turns');
    assert.ok(degrees(rest[2], fist[2]) > 30, 'the fingers still bend');
    human.dispose();
  });
}
