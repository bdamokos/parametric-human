import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';
import { visitLowest } from '../src/shared/lowest.mjs';

// Skipping clusters must never miss the vertex that touches the floor, after
// morphs, tilted roots, hidden skin and clothes that rewrite their vertices.
function check(h, label) {
  const p = new Vector3();
  let visited = 0, total = 0;
  for (const mesh of h.lod[0]) {
    if (mesh.userData.contact === false) continue;
    const height = i => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y;
    const used = new Set(mesh.geometry.index.array);
    let low = Infinity, found = Infinity;
    for (const i of used) low = Math.min(low, height(i));
    visitLowest(mesh, () => found, i => {
      assert.ok(used.has(i));
      found = Math.min(found, height(i));
      visited++;
    });
    total += used.size;
    assert.equal(found, low, label + ' ' + mesh.name);
  }
  return visited / total;
}

const poses = [
  { surfaceY: 0 },
  { surfaceY: 0, root: { pitch: 70, yaw: 1 }, morphs: { smile: 1, jaw_open: .6 }, joints: { shoulder_l: { raise: 170 } } },
  { surfaceY: .4, seat: true, joints: { hip_l: { raise: 95 }, hip_r: { raise: 80, abduct: 25 }, knee_l: { flex: 100 }, knee_r: { flex: 70 } } },
];

test('the lowest vertex is exact on a synthetic figure', () => {
  const h = assembleHuman(syntheticHuman(), { morphs: { weight: .7 }, wardrobe: ['basic_shorts'] });
  for (const [i, pose] of poses.entries()) {
    h.setPose(pose);
    check(h, 'pose ' + i);
  }
  // Once a solver has moved cloth, it may restore it without a new version.
  const cloth = h.lod[0].find(mesh => mesh.material.name.startsWith('Garment_')), { position } = cloth.geometry.attributes;
  h.setPose({ surfaceY: 0 });
  const vertex = cloth.geometry.index.getX(0), rest = position.getY(vertex);
  position.setY(vertex, -.3);
  position.needsUpdate = true;
  check(h, 'moved cloth');
  position.setY(vertex, rest);
  check(h, 'restored cloth');
  h.dispose();
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' finds the lowest vertex while skinning a small part of the figure', async () => {
    const h = assembleHuman(await loadHuman(join(folder, file)), {
      build: 'muscular', wardrobe: ['hoodie', 'maxi_skirt', 'court_sneaker'] });
    for (const [i, pose] of poses.entries()) {
      h.setPose(pose);
      const share = check(h, 'pose ' + i);
      assert.ok(share < .25, 'visited ' + share);
    }
    h.dispose();
  });
}
