import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { fittedPositions } from '../src/garment.mjs';
import { supportHeights } from '../src/support-fit.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const skin = meshes => meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);

// A pitched forefoot must not change the template or the measurements
// seen by clothes fitted later, even while both figures are on screen.
test('only the dressed copy of the foot follows the pitch of the pump', () => {
  const source = syntheticHuman();
  const bare = assembleHuman(source, { level: 'crowd' });
  release(bare);
  const shared = bare.lod.map(meshes => skin(meshes).geometry);
  const original = shared.map(g => [g.attributes.position.array.slice(), g.attributes.normal.array.slice()]);
  const shod = assembleHuman(source, { level: 'crowd', wardrobe: ['evening_pump'] });
  release(shod);
  for (const [level, meshes] of shod.lod.entries()) {
    const body = skin(meshes), { position } = body.geometry.attributes;
    const [positions, normals] = original[level];
    assert.deepEqual(shared[level].attributes.position.array, positions);
    assert.deepEqual(shared[level].attributes.normal.array, normals);
    assert.deepEqual(fittedPositions(body), positions);
    let pitch = 0;
    for (const i of body.geometry.index.array) {
      const y = positions[3 * i + 1], change = y - position.getY(i);
      if (y > .15) assert.equal(change, 0);
      pitch = Math.max(pitch, change);
    }
    assert.ok(pitch > .02, 'flat exposed foot inside a raised heel');
  }
  shod.dispose();
  // The living bare figure has round lobes over the skin of the base, which a disposed one leaves as it was.
  for (const meshes of shod.lod) assert.equal(skin(meshes).geometry, source.scene.getObjectByName(skin(meshes).name).geometry);
});

// Test separated contacts in the posed figure. A wedge, a floating heel
// or a shoe resting on the very tip can all have the correct overall low.
function checkShoe(figure, shoe, points) {
  const { min, max } = new Box3().setFromPoints(points);
  const t = p => (p.z - min.z) / (max.z - min.z);
  const contacts = points.filter(p => p.y < .0005);
  const width = ps => new Box3().setFromPoints(ps).getSize(new Vector3()).x;
  const tip = width(contacts.filter(p => t(p) < .25));
  assert.ok(tip > .006 && tip < .019, 'missing or broad heel contact');
  assert.ok(width(contacts.filter(p => t(p) > .5)) > .055, 'unsupported ball of the foot');
  assert.ok(contacts.every(p => t(p) < .25 || t(p) > .45 && t(p) < .82), 'flat shank or missing toe spring');

  // Looking down on the instep, there must be skin above the insole
  // and a continuous vamp further forward, on both body LODs.
  const x = .5 * (min.x + max.x);
  const columns = [.38, .48, .56, .74, .83].map(s => [x, min.z + s * (max.z - min.z)]);
  const upper = supportHeights([shoe], columns, .18);
  for (const meshes of figure.lod) {
    const foot = supportHeights([skin(meshes)], columns, .18);
    for (const i of [0, 1, 2]) {
      assert.ok(Number.isFinite(upper[i]) && foot[i] > upper[i] + .02, 'covered or missing instep');
    }
    for (const i of [3, 4]) assert.ok(upper[i] > .014 && upper[i] > foot[i], 'open toe box');
  }
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' evening pumps support heel and forefoot and expose the instep', async () => {
    const figure = assembleHuman(await loadHuman(join(folder, file)), {
      wardrobe: ['evening_pump'], level: 'live', build: 'athletic', pose: { surfaceY: 0 },
    });
    release(figure);
    const shoe = figure.lod[0].find(mesh => mesh.material.name === 'Garment_feet');
    const points = Array.from({ length: shoe.geometry.attributes.position.count }, (_, i) =>
      shoe.getVertexPosition(i, new Vector3()).applyMatrix4(shoe.matrixWorld));
    for (const sign of [-1, 1]) checkShoe(figure, shoe, points.filter(p => sign * p.x > 0));
  });
}
