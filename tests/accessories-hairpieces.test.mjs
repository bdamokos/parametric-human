import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, identities, poses } from './support/catalog.mjs';
import { eachFace, firstCrossing } from './support/clearance.mjs';
import { cover } from './support/cover.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = ['headband', 'barrette', 'snap_clips', 'hair_pins', 'bandana'];
const wardrobes = [['jacket', 'trousers']];
for (const hair of [undefined, 'bob', 'bun']) accessorySuite(ids.map(id => ({ id, hair, wardrobes })), { note: hair && ' with ' + hair });
// The other variant of each part, on the other side of the head.
accessorySuite([
  { id: 'headband', options: { material: 'acetate' } }, { id: 'barrette', options: { side: 'r', material: 'metal' } },
  { id: 'snap_clips', options: { side: 'r' } }, { id: 'hair_pins', options: { side: 'r', set: 'pearl' } },
  { id: 'bandana', options: { knot: 'nape' } },
].map(entry => ({ ...entry, wardrobes })), { note: ' in the other variant' });

const named = (human, level, pattern) => human.lod[level].filter(mesh => pattern.test(mesh.material.name));
const solid = /^Hair_(?!.*_cards$)/;

test('a clip presses the hair below it and leaves the rest alone', () => {
  const wear = accessories => assembleHuman(syntheticHuman(), { hair: 'bob', accessories });
  const plain = wear([]), clipped = wear(['barrette']);
  let moved = 0, kept = 0;
  for (const level of [0, 1]) named(plain, level, /^Hair_/).forEach((mesh, m) => {
    const a = mesh.geometry.attributes.position, b = named(clipped, level, /^Hair_/)[m].geometry.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const before = new Vector3().fromBufferAttribute(a, i), after = new Vector3().fromBufferAttribute(b, i);
      if (before.distanceTo(after) < 1e-6) kept++;
      else {
        moved++;
        assert.ok(before.x > 0, 'only the side with the clip');
      }
    }
  });
  assert.ok(moved > 100 && kept > moved, moved + ' moved, ' + kept + ' kept');
  plain.dispose();
  clipped.dispose();
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' hairpieces rest on the pressed hair and close to the head', async () => {
    const base = await loadHuman(join(folder, file));
    const figures = cover({ hair: [null, 'short', 'bun', 'bob', 'long', 'ponytail'], id: ids, identity: identities.slice(0, 2) }, { pairs: [['hair', 'id'], ['id', 'identity']] });
    for (const { hair, id, identity } of figures) {
      const human = assembleHuman(base, { hair, accessories: [id], ...identity });
      human.setPose(poses.neutral);
      human.root.updateMatrixWorld(true);
      const label = [id, hair, JSON.stringify(identity)].join(' ');
      // Loose hair falls over the back of the bandana and the tips of the
      // headband by design.
      const covered = ['bandana', 'headband'].includes(id) && ['bob', 'long', 'ponytail'].includes(hair);
      const pieces = named(human, 0, /^Accessory_/);
      for (const level of covered ? [] : [0, 1]) {
        human.setLOD(level);
        const hit = firstCrossing(named(human, level, solid), pieces);
        if (hit) assert.fail([label, hit.meshB.name, 'cuts the hair at LOD' + level, hit.point.toArray().map(x => x.toFixed(4))].join(' '));
      }
      human.setLOD(0);
      // Nothing floats: the nearest skin is a few millimetres away, or the
      // thickness of the pressed hair.
      const skin = [], reach = new Box3();
      for (const mesh of pieces) reach.expandByObject(mesh, true);
      reach.expandByScalar(.03);
      eachFace(named(human, 0, new RegExp('^' + contract.asset.materials.skin + '$'))[0], ([p]) => { if (reach.containsPoint(p)) skin.push(p); });
      for (const mesh of pieces) {
        // Sewn along the free corners of the bandana, which stand clear.
        if (mesh.material.name.endsWith('_stitching')) continue;
        let nearest = Infinity;
        const p = new Vector3(), { position } = mesh.geometry.attributes;
        for (let i = 0; i < position.count; i += 7) {
          p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
          for (const q of skin) nearest = Math.min(nearest, p.distanceToSquared(q));
        }
        const gap = Math.sqrt(nearest) * 1000, most = /rivets|plate|pearls/.test(mesh.material.name) ? 9 : 5;
        assert.ok(gap < most + (hair ? 12 : 0), label + ' ' + mesh.name + ' floats ' + gap.toFixed(1) + ' mm off the skin');
      }
      human.dispose();
    }
  });
}
