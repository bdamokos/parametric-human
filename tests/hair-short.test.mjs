import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { catalog } from '../src/hair/short.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { hairSuite } from './support/catalog.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = catalog.map(entry => entry.id);
const folder = process.env.HUMAN_BASES;
const hair = meshes => meshes.filter(m => m.material.name.startsWith('Hair_'));
function vertices(mesh) {
  const points = [];
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    points.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  }
  return points;
}

hairSuite(ids);

// A clipper cut that fell back to a loose envelope of the head would still
// clear the skin. Measure the stubble against the scalp itself.
for (const family of folder ? ['female', 'male'] : []) {
  test(family + ' buzz cut lies within millimetres of the scalp', async () => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { hair: 'buzz' });
    human.root.updateMatrixWorld(true);
    const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin);
    const brow = human.bones.eye_l.getWorldPosition(new Vector3()).y + .02, points = vertices(skin), { array } = skin.geometry.index;
    const scalp = [];
    for (let k = 0; k < array.length; k += 3) {
      const corners = [points[array[k]], points[array[k + 1]], points[array[k + 2]]];
      if (corners.some(p => p.y > brow - .02)) scalp.push(new Triangle(...corners));
    }
    const stubble = hair(human.lod[0]).filter(m => m.material.map).flatMap(vertices).filter((p, i) => p.y > brow && i % 5 === 0);
    assert.ok(stubble.length > 2000, 'stubble covers the crown');
    const closest = new Vector3();
    let highest = 0;
    for (const p of stubble) highest = Math.max(highest, Math.min(...scalp.map(face => face.closestPointToPoint(p, closest).distanceTo(p))));
    assert.ok(highest < .007, 'stubble stands ' + highest.toFixed(4) + ' m off the scalp');
    human.dispose();
  });
}

test('only the pixie fringe hangs free, on a few guide chains', () => {
  const base = syntheticHuman();
  for (const id of ids) {
    const human = assembleHuman(base, { hair: id });
    const free = hair(human.lod[0]).filter(m => m.isSkinnedMesh);
    assert.equal(free.length > 0, id === 'pixie', id);
    for (const mesh of free) {
      const { guides } = mesh.userData.hair, { index } = mesh.geometry.userData.guide;
      assert.ok(guides.length > 0 && guides.length <= 12, id + ' guides');
      assert.ok(index.every(guide => guide < guides.length) && index.some(guide => guide >= 0), id + ' follows its guides');
    }
    human.dispose();
  }
});

// The hairline is fitted to the ears it finds. Lying on an ear would not
// cross it, so check the distance to the rim of each ear instead.
for (const family of folder ? ['female', 'male'] : []) {
  // The denser studio coat reaches between the standard samples. A missed
  // sector at the pole or a short fit at the nape lets the scalp through.
  test(family + ' studio clipper roots clear the whole fitted scalp', async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const id of ['short', ...ids]) {
      const human = assembleHuman(base, { hair: id, quality: 'studio' });
      const skin = human.lod[0].filter(m => m.material.name === contract.asset.materials.skin);
      const hit = firstCrossing(skin, hair(human.lod[0]));
      if (hit) assert.fail(id + ' crosses the scalp at ' + hit.point.toArray());
      human.dispose();
    }
  });

  test(family + ' short cuts go round the ears on every build', async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const identity of [{}, { build: 'soft', morphs: { face_soft: 1 } }, { build: 'muscular', morphs: { face_narrow: 1 } }]) for (const id of ['short', ...ids]) {
      const human = assembleHuman(base, { hair: id, ...identity });
      human.root.updateMatrixWorld(true);
      const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin);
      const neck = human.bones.head.getWorldPosition(new Vector3());
      const head = vertices(skin).filter(p => p.y > neck.y);
      const widest = Math.max(...head.map(p => Math.abs(p.x - neck.x)));
      const rims = head.filter(p => Math.abs(p.x - neck.x) > widest - .004);
      assert.ok(rims.some(p => p.x > neck.x) && rims.some(p => p.x < neck.x), 'both ears stand out');
      let nearest = Infinity;
      for (const p of hair(human.lod[0]).flatMap(vertices)) for (const rim of rims) nearest = Math.min(nearest, p.distanceTo(rim));
      assert.ok(nearest > .002, id + ' comes within ' + nearest.toFixed(4) + ' m of an ear ' + JSON.stringify(identity));
      human.dispose();
    }
  });
}
