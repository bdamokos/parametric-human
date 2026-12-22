import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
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

const points = (meshes, name) => meshes.filter(mesh => name.test(mesh.material.name)).flatMap(mesh =>
  Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)));

// Locks that part in the air above the shoulder, or hang in front of the chest
// without touching it, look like stiff panels.
for (const file of bases) test(file + ' long hair falls onto the shoulders and lies on the chest', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of [...ids, 'long']) {
    const human = assembleHuman(base, { hair: id, quality: 'standard', wardrobe: ['basic_top'] });
    human.setPose(poses.neutral);
    human.root.updateMatrixWorld(true);
    const at = name => human.bones[name].getWorldPosition(new Vector3()), neck = at('neck_01'), shoulder = at('upperarm_l');
    const hair = points(human.lod[0], /^Hair_.*_cards$/), cell = .02, grid = new Map();
    const cellOf = p => p.toArray().map(x => Math.floor(x / cell));
    for (const p of points(human.lod[0], /^(Garment_|Human_skin)/)) {
      const key = cellOf(p).join();
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(p);
    }
    const resting = p => {
      const [x, y, z] = cellOf(p);
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) {
        if (grid.get([x + i, y + j, z + k].join())?.some(q => q.distanceTo(p) < .031)) return true;
      }
      return false;
    };
    const chest = hair.filter(p => p.z > neck.z && p.y < shoulder.y - .02 && p.y > shoulder.y - .14);
    const free = chest.filter(p => !resting(p)).length;
    assert.ok(free <= .05 * chest.length, id + ': ' + free + ' of ' + chest.length + ' points hang clear of the upper chest');
    for (const side of [-1, 1]) for (const height of [.06, .09]) {
      const round = hair.filter(p => Math.abs(p.y - neck.y - height) < .02 && side * (p.x - neck.x) > 0)
        .map(p => Math.atan2(side * (p.x - neck.x), p.z - neck.z)).filter(a => a > .6 && a < 2.6);
      const angles = [.6, ...round.sort((a, b) => a - b), 2.6];
      const split = Math.max(...angles.slice(1).map((a, i) => a - angles[i]));
      assert.ok(split < .12, id + ' splits ' + (height * 1000).toFixed(0) + ' mm above the shoulders: ' + split.toFixed(2) + ' rad');
    }
    human.dispose();
  }
});
