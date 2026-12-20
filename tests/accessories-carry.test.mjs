// Bags that are fitted to the posed clothes again after every pose.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, identities, poses } from './support/catalog.mjs';
import { crossingTest } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// The sleeves of a wide jacket or a soft build already rest on the trunk, so
// the straps that pass under an arm may touch them. The test below holds the
// straps to the trunk instead. The padded straps of the pack also meet the
// deltoid of an arm that is raised overhead.
const still = ['neutral', 'turn', 'seated'];
accessorySuite([
  { id: 'crossbody_bag', touch: /_strap$/ },
  { id: 'messenger_bag', touch: /_strap$/ },
  { id: 'document_bag', touch: /_strap$/ },
  { id: 'backpack', touch: /_strap$/, inPoses: still },
]);

const bags = ['crossbody_bag', 'messenger_bag', 'document_bag', 'backpack'];
const bagMeshes = human => human.lod[0].filter(m => m.material.name.startsWith('Accessory_'));
const positions = human => bagMeshes(human).map(m => m.geometry.attributes.position.array.slice());

test('bags follow the side option and refuse an unknown side', () => {
  const base = syntheticHuman(), centre = side => {
    const human = assembleHuman(base, { accessories: [{ id: 'crossbody_bag', side }] });
    const mesh = bagMeshes(human).find(m => m.material.name.endsWith('_metal'));
    mesh.geometry.computeBoundingBox();
    const { x } = mesh.geometry.boundingBox.getCenter(new Vector3());
    human.dispose();
    return x;
  };
  assert.ok(centre('l') > .01 && centre('r') < -.01);
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'crossbody_bag', side: 'front' }] }), /side/);
});

test('a bag depends on the pose alone, not on the poses before it', () => {
  for (const id of bags) {
    const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'trousers'], accessories: [id], pose: poses.seated });
    const first = positions(human);
    human.setPose(poses.turn);
    assert.ok(positions(human).some((array, i) => array.some((v, k) => Math.abs(v - first[i][k]) > .002)), id + ' is fitted again');
    human.setPose(poses.seated);
    positions(human).forEach((array, i) => assert.deepEqual(array, first[i], id));
    human.dispose();
  }
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
for (const file of files) test(file + ' bag straps stay outside the trunk', async () => {
  const base = await loadHuman(join(folder, file));
  for (const identity of identities.slice(0, process.env.HUMAN_SWEEP ? 6 : 3)) for (const wardrobe of [[], ['long_sleeve', 'trousers'], ['jacket', 'trousers']]) {
    const human = assembleHuman(base, { wardrobe, accessories: bags, ...identity });
    const arms = human.skeleton.bones.map(bone => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(bone.name));
    const onTrunk = ({ geometry: { attributes: { skinIndex, skinWeight } } }, ids) => ids.every(i =>
      [0, 1, 2, 3].reduce((sum, j) => sum + (arms[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) < .5);
    for (const name of ['neutral', 'turn', 'raised', 'seated']) {
      human.setPose(poses[name]);
      human.root.updateMatrixWorld(true);
      for (const level of [0, 1]) {
        human.setLOD(level);
        const crosses = crossingTest(human.lod[level].filter(m => /^(Human_skin$|Garment_)/.test(m.material.name)), onTrunk);
        for (const mesh of bagMeshes(human).filter(m => m.material.name.endsWith('_strap'))) {
          if (name === 'raised' && mesh.material.name.includes('backpack')) continue;
          const hit = crosses([mesh]);
          if (hit) assert.fail([mesh.name, 'crosses', hit.meshA.material.name, 'at', hit.point.toArray().map(v => v.toFixed(3)), 'LOD' + level, name, wardrobe, JSON.stringify(identity)].join(' '));
        }
      }
    }
    human.dispose();
  }
});
