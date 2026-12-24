import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Group, Mesh, Vector3 } from 'three';
import { assembleHuman, hangs } from 'parametric-human';
import { loadChild, loadHuman } from 'parametric-human/node';
import { assembleChild } from 'parametric-human/children';
import { createHangingMotion, settleHanging } from 'parametric-human/solvers';

const folder = process.env.HUMAN_BASES, files = folder ? await readdir(folder) : [];
const adults = files.filter(file => file.endsWith('_base.glb')), child = files.find(file => file.startsWith('child_'));
const down = new Vector3(0, -1, 0), degrees = 180 / Math.PI;
const wear = ids => ids.flatMap(id => [id, { id, socket: 'ear_r' }]);
const find = (human, name) => human.lod[0].find(mesh => mesh.name === 'Accessory_' + name);
const hung = mesh => new Vector3(0, -1, 0).transformDirection(mesh.matrixWorld).angleTo(down) * degrees;
const still = mesh => [...mesh.position, ...mesh.quaternion];
const attitudes = { upright: {}, supine: { pitch: -90 }, prone: { pitch: 90 }, side: { pitch: -90, roll: 90 } };

for (const file of adults) {
  test(file + ' earrings come to rest after every pose', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { accessories: wear(['pearl_drop']) });
    const pearls = ['l', 'r'].map(side => find(human, 'pearl_drop_pearl_ear_' + side));
    for (const [name, root] of Object.entries(attitudes)) for (const head of [{}, { pitch: 40 }, { pitch: -40 }, { tilt: 40 }, { tilt: -40 }]) {
      human.setPose({ root, joints: { head } });
      human.root.updateMatrixWorld(true);
      // Lying down, a pearl may rest on the neck or the cheek instead.
      if (name === 'upright') for (const pearl of pearls) assert.ok(hung(pearl) < 1, name + ' ' + JSON.stringify(head) + ' ' + hung(pearl));
    }
    human.setPose({});
    for (const pearl of pearls) assert.deepEqual(still(pearl), [0, 0, 0, 0, 0, 0, 1], 'upright it is as it was built');
    // Whoever lays the scene down asks for the new rest.
    const bed = new Group();
    bed.add(human.root);
    bed.rotation.x = -.4;
    settleHanging(human);
    for (const pearl of pearls) assert.ok(hung(pearl) < 1);
    human.dispose();
  });

  test(file + ' hoops swing after a turn of the head', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { accessories: wear(['hoop_large']) });
    const hoop = find(human, 'hoop_large_hoop_ear_l'), motion = createHangingMotion(human);
    const pose = t => human.setPose({ joints: { head: { pitch: 18 * Math.min(1, Math.max(0, t) / .2) } } });
    const run = () => { motion.seek(.3, pose); return still(hoop); };
    const first = run();
    assert.ok(hung(hoop) > 1, 'it still swings');
    assert.deepEqual(run(), first, 'the same time looks the same');
    motion.dispose();
    assert.ok(hung(hoop) < 1, 'and rests when the motion ends: ' + hung(hoop));
    human.dispose();
  });
}

if (child) test('children are refused', async () => {
  const human = assembleChild(await loadChild(join(folder, child)), {}, { level: 'crowd' });
  assert.throws(() => createHangingMotion(human), { name: 'RangeError', message: /adult/ });
  assert.throws(() => hangs(human, { socket: 'head', meshes: [new Mesh()], length: .01 }), { name: 'RangeError', message: /adult/ });
  human.dispose();
});
