import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { hairSuite, poses } from './support/catalog.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { cover } from './support/cover.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const free = { low_ponytail: ['tail', 1], pigtails: ['tail', 2], twin_braids: ['braid', 2], side_braid: ['braid', 1] };
const rigid = ['chignon'];
const hair = meshes => meshes.filter(m => m.material.name.startsWith('Hair_'));

hairSuite([...Object.keys(free), ...rigid]);

// A strand, tie or stray hair without a guide would stay behind when the
// tail swings, and a root that leans on the spine would leave its tie when
// the head turns.
test('tails and plaits follow one guide chain each and stay on their tie', () => {
  const base = syntheticHuman();
  for (const [id, [structure, chains]] of Object.entries(free)) for (const quality of ['standard', 'low']) {
    const human = assembleHuman(base, { hair: id, quality });
    const back = human.skeleton.bones.indexOf(human.bones.spine_03);
    for (const level of [0, 1]) {
      const lengths = hair(human.lod[level]).filter(m => m.isSkinnedMesh);
      assert.ok(lengths.length, id + ' has free lengths at LOD' + level);
      for (const mesh of lengths) {
        const { guides } = mesh.userData.hair, { index, along } = mesh.geometry.userData.guide;
        const { skinIndex, skinWeight } = mesh.geometry.attributes;
        assert.equal(mesh.userData.hair.structure, structure);
        assert.equal(guides.length, chains, mesh.name + ' guide chains');
        assert.equal(index.length, skinIndex.count);
        for (const chain of guides) assert.ok(chain[0][1] > chain.at(-1)[1] + .05, mesh.name + ' hangs down from its tie');
        const used = new Set();
        for (let i = 0; i < index.length; i++) {
          assert.ok(index[i] >= 0 && index[i] < chains && along[i] >= 0 && along[i] <= 1, mesh.name + ' vertex ' + i + ' has no guide');
          used.add(index[i]);
          const spine = [0, 1, 2, 3].reduce((sum, j) => sum + (skinIndex.getComponent(i, j) === back ? skinWeight.getComponent(i, j) : 0), 0);
          if (along[i] < .01) assert.ok(spine < .02, mesh.name + ' leaves its tie');
        }
        assert.equal(used.size, chains, mesh.name + ' uses every chain');
      }
    }
    human.dispose();
  }
  for (const id of rigid) {
    const human = assembleHuman(base, { hair: id });
    assert.ok(hair(human.lod.flat()).every(m => !m.isSkinnedMesh), id + ' stays rigid on the crown');
    human.dispose();
  }
});

// Tails and plaits drape a few millimetres off the skin so that a top fits
// under them. One that lay on the skin would cut through the cloth.
const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' tails and plaits lie over ordinary tops', async () => {
    const base = await loadHuman(join(folder, file));
    const figures = cover({ id: Object.keys(free), wardrobe: [['basic_top'], ['jacket']], identity: [{}, { build: 'broad' }] }, { pairs: [['id', 'wardrobe'], ['id', 'identity']] });
    for (const { id, wardrobe, identity } of figures) {
      const human = assembleHuman(base, { hair: id, wardrobe, quality: 'standard', ...identity });
      human.setPose(poses.neutral);
      for (const [level, meshes] of human.lod.entries()) {
        human.setLOD(level);
        const cloth = meshes.filter(m => m.isSkinnedMesh && !m.material.name.startsWith('Hair_') && !m.material.name.startsWith('Human_'));
        assert.ok(cloth.length, 'a top is worn');
        const hit = firstCrossing(cloth, hair(meshes).filter(m => m.isSkinnedMesh));
        if (hit) assert.fail([id, hit.meshB.name, 'crosses', hit.meshA.material.name, wardrobe, JSON.stringify(identity)].join(' '));
      }
      human.dispose();
    }
  });
}
