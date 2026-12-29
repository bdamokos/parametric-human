import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, identities, poses, shortHeavy, tallSlim } from './support/catalog.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { headwrapsCatalog, registerHeadwraps } from 'parametric-human/accessories/headwear';

registerHeadwraps();

const wardrobes = ['basic_top', 'long_sleeve', 'jacket'].map(top => [top, 'trousers']);
accessorySuite(['hijab', 'turban', 'kippah', 'kufi'].map(id => ({ id, wardrobes })), { inPoses: ['neutral', 'turn', 'seated'], catalog: headwrapsCatalog });
const wraps = meshes => meshes.filter(m => /^Accessory_(hijab|turban)_/.test(m.material.name));

test('the wraps gather long hair and use lighter cloth at crowd detail', () => {
  for (const id of ['hijab', 'turban']) {
    const counts = ['live', 'crowd'].map(level => {
      const piece = id === 'hijab' ? { id, trim: '#503920' } : { id };
      const human = assembleHuman(syntheticHuman(), { level, hair: 'long', accessories: [{ ...piece, color: '#936827' }] });
      const pieces = wraps(human.lod[0]);
      assert.equal(pieces[0].material.color.getHexString(), '936827');
      if (piece.trim) assert.ok(pieces.some(m => m.material.color.getHexString() === piece.trim.slice(1)));
      assert.equal(Boolean(pieces[0].material.map), level === 'live');
      assert.ok(human.lod.flat().every(m => !/^(Hair_|Human_scalp)/.test(m.material.name)), id + ' leaves loose hair');
      const count = pieces.reduce((n, m) => n + m.geometry.index.count / 3, 0);
      human.dispose();
      return count;
    });
    assert.ok(counts[0] <= 25000 && counts[0] > counts[1] && counts[1] > 0, id + ' triangles ' + counts);
  }
});

test('tucking shortens the scarf and a fuller turban has a higher crown', () => {
  const base = syntheticHuman();
  function bounds(piece) {
    const human = assembleHuman(base, { level: 'crowd', wardrobe: ['basic_top', 'trousers'], accessories: [piece] });
    human.root.updateMatrixWorld(true);
    const box = new Box3();
    for (const mesh of wraps(human.lod[0])) box.expandByObject(mesh, true);
    human.dispose();
    return box;
  }
  const draped = bounds('hijab'), tucked = bounds({ id: 'hijab', style: 'tucked' });
  assert.ok(draped.min.y < tucked.min.y && draped.max.x > tucked.max.x);
  const low = bounds({ id: 'turban', volume: 0 }), high = bounds({ id: 'turban', volume: 1 });
  assert.ok(high.max.y > low.max.y && high.max.x > low.max.x);
});

// From the front of the posed head, nothing should come between the cloth
// opening and the brow, eyes, mouth or point of the chin.
function face(human, cloth) {
  const head = human.socket('head'), eye = head.worldToLocal(human.bones.eye_l.getWorldPosition(new Vector3()));
  const forward = new Vector3(0, 0, 1).transformDirection(head.matrixWorld);
  const ray = new Raycaster();
  for (const [name, x, y] of [['brow', 1, .019], ['eye', 1, 0], ['mouth', .45, -.063], ['chin', 0, -.093]]) {
    for (const side of [-1, 1]) {
      const target = new Vector3(side * x * eye.x, eye.y + y, .04).applyMatrix4(head.matrixWorld);
      ray.set(target.clone().addScaledVector(forward, .24), forward.clone().negate());
      ray.far = .24;
      const hit = ray.intersectObjects(cloth, false)[0];
      if (hit) assert.fail(hit.object.name + ' covers the ' + name);
    }
  }
}

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const nod = { joints: { ...poses.neutral.joints, head: { pitch: 20 } } };
for (const file of bases) test(file + ' the face stays open and the wraps clear the collar and glasses', async () => {
  const base = await loadHuman(join(folder, file));
  const faults = [];
  for (const [piece, top, identity, hair] of [
    [{ id: 'hijab' }, 'hoodie', identities[0], 'short'],
    [{ id: 'hijab' }, 'hoodie', identities[1], 'long'],
    [{ id: 'hijab', style: 'tucked' }, 'long_sleeve', identities[2], 'braid'],
    [{ id: 'hijab' }, 'jacket', shortHeavy, 'bun'],
    [{ id: 'hijab', style: 'tucked' }, 'jacket', identities[2], 'short'],
    [{ id: 'turban', volume: 0 }, 'jacket', identities[0], 'short'],
    [{ id: 'turban', volume: 1 }, 'basic_top', identities[2], 'ponytail'],
    [{ id: 'turban' }, 'long_sleeve', tallSlim, 'afro'],
  ]) {
    const accessories = [piece, 'glasses', 'hearing_aid'];
    if (top === 'hoodie' && hair === 'long') accessories.push('pendant');
    const facialHair = piece.id === 'turban' && file === 'male_base.glb' ? 'full_beard' : null;
    const human = assembleHuman(base, { ...identity, wardrobe: [top, 'trousers'], hair, facialHair, accessories });
    if (facialHair) assert.ok(human.lod[0].some(m => m.material.name === 'Facial_hair'));
    for (const meshes of human.lod) {
      const locks = meshes.filter(m => m.material.name.startsWith('Hair_'));
      if (piece.id === 'turban' && hair === 'short') {
        const bounds = new Box3();
        for (const mesh of locks) bounds.expandByObject(mesh, true);
        assert.ok(bounds.min.y < new Box3().setFromObject(wraps(meshes)[0], true).min.y, 'short hair below the rim');
      } else assert.equal(locks.length, 0, 'hair gathered under ' + piece.id);
    }
    for (const [pose, entry] of Object.entries({ neutral: poses.neutral, turn: poses.turn, nod })) {
      human.setPose(entry);
      human.root.updateMatrixWorld(true);
      for (const [level, meshes] of human.lod.entries()) {
        human.setLOD(level);
        const cloth = wraps(meshes);
        face(human, cloth);
        const locks = meshes.filter(m => m.material.name.startsWith('Hair_'));
        const hit = firstCrossing(meshes.filter(m => /^(Human_skin|Garment_|Hair_|Facial_hair|Accessory_(glasses|hearing_aid|pendant)_)/.test(m.material.name)), cloth)
          ?? (locks.length && firstCrossing(meshes.filter(m => m.material.name === 'Human_skin'), locks));
        if (hit) {
          const at = human.socket('head').worldToLocal(hit.point).multiplyScalar(1000).toArray().map(Math.round);
          faults.push([hit.meshB.name, 'crosses', hit.meshA.material.name, top, 'LOD' + level, pose, at].join(' '));
        }
      }
    }
    human.dispose();
  }
  assert.equal(faults.length, 0, faults.join('\n'));
});
