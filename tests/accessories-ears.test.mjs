import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, createLibrary } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { classics } from '../src/accessories/ears.mjs';
import { accessorySuite, identities, poses } from './support/catalog.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Posts and the wire of the hook pass through the lobe by design.
const pierced = { hoop_large: 'post', huggie: 'post', pearl_drop: 'hook', ear_climber: 'post' };
accessorySuite([
  ...Object.entries(pierced).map(([id, name]) => ({ id, touch: new RegExp('_' + name + '$') })),
  { id: 'ear_cuff' },
]);

const ids = [...Object.keys(pierced), 'ear_cuff'];
const pairs = ids.flatMap(id => ['ear_l', 'ear_r'].map(socket => ({ id, socket })));

// The volume inside a closed mesh is negative when its faces point inwards.
function volume({ geometry: { index, attributes: { position } } }) {
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  let sum = 0;
  for (let k = 0; k < index.count; k += 3) {
    [a, b, c].forEach((p, i) => p.fromBufferAttribute(position, index.getX(k + i)));
    sum += a.dot(b.cross(c)) / 6;
  }
  return sum;
}

test('earrings for the right ear mirror the left and stay within budget', () => {
  // The head of eight facets would balloon when it is rounded.
  const human = assembleHuman(syntheticHuman(), { level: { name: 'live', body: 'full' }, accessories: pairs });
  const meshes = human.lod[0].filter(m => m.material.name.startsWith('Accessory_'));
  for (const id of ids) {
    const own = meshes.filter(m => m.material.name.startsWith('Accessory_' + id + '_') && m.name.endsWith('_ear_l'));
    assert.ok(own.reduce((sum, m) => sum + m.geometry.index.count / 3, 0) < 25000, id);
    for (const left of own) {
      const right = meshes.find(m => m.name === left.name.replace(/_l$/, '_r'));
      assert.ok(volume(left) > 0 && volume(right) > 0, left.name + ' faces outwards on both sides');
    }
  }
  human.dispose();
});

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
for (const file of bases) test(file + ' earrings pass through the lobe', async () => {
  const base = await loadHuman(join(folder, file));
  for (const identity of identities) {
    const human = assembleHuman(base, { accessories: pairs, ...identity });
    human.root.updateMatrixWorld(true);
    const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin);
    for (const [id, name] of Object.entries(pierced)) for (const side of ['l', 'r']) {
      const wire = human.lod[0].find(m => m.name === ['Accessory', id, name, 'ear', side].join('_'));
      assert.ok(firstCrossing([skin], [wire]), wire.name + ' ' + JSON.stringify(identity));
    }
    human.dispose();
  }
});

for (const file of bases) test(file + ' studs sit on the lobe with only the post in the skin', async () => {
  const base = await loadHuman(join(folder, file)), library = createLibrary({ accessories: classics });
  for (const identity of identities) {
    const human = assembleHuman(base, { accessories: ['stud', { id: 'stud', socket: 'ear_r' }], ...identity }, { library });
    for (const pose of [poses.neutral, poses.turn]) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin);
      for (const mesh of human.lod[0].filter(m => m.material.name.startsWith('Accessory_stud_'))) {
        assert.equal(Boolean(firstCrossing([skin], [mesh])), mesh.material.name === 'Accessory_stud_setting', mesh.name + ' ' + JSON.stringify(identity));
      }
    }
    human.dispose();
  }
});
