import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { catalog } from '../src/hair/long.mjs';
import { hairSuite, poses } from './support/catalog.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = catalog.map(entry => entry.id);
const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

hairSuite(ids);

// A lock without a guide, or bound past the end of one, would stay rigid or
// tear away once a motion solver moves the chains.
test('long hair hangs from a few guide chains that every free vertex follows', () => {
  const base = syntheticHuman();
  for (const id of ids) for (const quality of ['standard', 'low']) {
    const human = assembleHuman(base, { hair: id, quality });
    for (const level of [0, 1]) {
      const free = human.lod[level].filter(mesh => mesh.userData.hair);
      assert.ok(free.length, id + ' needs free lengths');
      for (const mesh of free) {
        const { guides, structure, style } = mesh.userData.hair, { index, along } = mesh.geometry.userData.guide;
        assert.equal(style, id);
        assert.equal(structure, id === 'long_waves' ? 'wavy' : 'straight');
        assert.ok(guides.length > 3 && guides.length <= 20, id + ' has ' + guides.length + ' guides');
        for (const chain of guides) {
          assert.ok(chain.length === 9 && chain.flat().every(Number.isFinite), id);
          assert.ok(chain[8][1] < chain[0][1], id + ' hangs down');
        }
        assert.equal(index.length, mesh.geometry.attributes.position.count);
        assert.ok(index.every(guide => guide >= 0 && guide < guides.length), mesh.name + ' is bound to a guide');
        assert.ok(along.every(t => t >= 0 && t <= 1), mesh.name);
      }
    }
    human.dispose();
  }
});

// Hair that hugs the skin would vanish under a T-shirt, which stands a
// centimetre or two off the back and more off the chest.
for (const file of bases) test(file + ' long hair lies over a plain top', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of ids) {
    const human = assembleHuman(base, { hair: id, quality: 'standard', wardrobe: ['basic_top'] });
    human.setPose(poses.neutral);
    human.root.updateMatrixWorld(true);
    const cloth = human.lod[0].filter(mesh => mesh.material.name.startsWith('Garment_'));
    const hair = human.lod[0].filter(mesh => mesh.material.name.startsWith('Hair_'));
    const hit = firstCrossing(cloth, hair);
    if (hit) assert.fail([id, hit.meshB.name, 'dips into the top at', hit.point.toArray().map(v => v.toFixed(4))].join(' '));
    human.dispose();
  }
});
