import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { hairSuite } from './support/catalog.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const compact = ['afro', 'short_curls', 'twist_out'], hanging = ['curly_bob', 'long_curls', 'locs'];
hairSuite(compact);
hairSuite(hanging);

const meshes = (human, level) => human.lod[level].filter(m => m.material.name.startsWith('Hair_'));

// A motion solver moves every vertex of the free lengths with a guide chain.
// A lock without one would stay behind when the rest swings.
test('hanging curls and locs follow a few shared guide chains', () => {
  const base = syntheticHuman();
  for (const id of hanging) {
    const human = assembleHuman(base, { hair: id });
    for (const level of [0, 1]) {
      const lengths = meshes(human, level).filter(m => m.isSkinnedMesh);
      assert.equal(lengths.length, 2, id + ' has a backing and cards on the skeleton');
      for (const mesh of lengths) {
        const { guides, structure } = mesh.userData.hair, { index, along } = mesh.geometry.userData.guide;
        assert.ok(['curly', 'coily'].includes(structure), id);
        assert.ok(guides.length > 3 && guides.length <= 16, id + ' has ' + guides.length + ' guides');
        assert.ok(guides.every(chain => chain.every(p => p.every(Number.isFinite))), id);
        assert.equal(index.length, mesh.geometry.attributes.position.count);
        assert.ok(index.every(k => k >= 0 && k < guides.length), id + ' leaves vertices without a guide');
        assert.ok(along.every(t => t >= 0 && t <= 1), id);
      }
    }
    human.dispose();
  }
});

// Curls only read as curls when the fibres themselves are curled: the centre
// of the fibres in a lane has to wander from row to row of the atlas.
test('curl cards carry coiled fibres and stay within the standard budgets', () => {
  const base = syntheticHuman();
  for (const id of [...compact, ...hanging]) {
    const human = assembleHuman(base, { hair: id });
    const count = level => meshes(human, level).reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
    assert.ok(count(0) < 110000 && count(1) < 15000, id + ' uses ' + count(0) + ' and ' + count(1) + ' triangles');
    const { data, width, height } = meshes(human, 0).find(m => m.material.map).material.map.image;
    const centre = row => {
      let sum = 0, weight = 0;
      for (let x = 3 * width / 4; x < width; x++) {
        sum += x * data[4 * (row * width + x) + 3];
        weight += data[4 * (row * width + x) + 3];
      }
      return sum / weight;
    };
    const rows = Array.from({ length: 64 }, (_, i) => centre(Math.floor(height * (.3 + .4 * i / 64))));
    assert.ok(Math.max(...rows) - Math.min(...rows) > .02 * width, id + ' has straight fibres in its loosest lane');
    human.dispose();
  }
});
