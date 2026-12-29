import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleChild } from 'parametric-human/children';
import { loadChild } from 'parametric-human/node';
import { firstCrossing } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES;
const looks = [
  ['beanie', 'textured_crop'], ['bucket_hat', 'bob'], ['baseball_cap', 'ponytail'],
  ['sun_hat', 'long_straight'], ['fedora', 'short_curls'], [{ id: 'baseball_cap', backward: true }, 'afro'],
];
const files = folder ? (await readdir(folder)).filter(f => /^child_\d\d(_(female|male))?\.glb$/.test(f)).sort() : [];
for (const [k, file] of files.entries()) test(file + ' fits a hat on the dressed head only', async () => {
  const base = await loadChild(join(folder, file));
  const [headwear, hair] = looks[k % looks.length];
  const child = assembleChild(base, { headwear, hair, outfit: 'hoodie', level: 'live' });
  child.root.updateMatrixWorld(true);
  for (const meshes of child.lod) {
    const hat = meshes.filter(m => m.material.name.startsWith('Accessory_'));
    assert.ok(hat.length && hat.every(m => m.parent === child.socket('head')));
    assert.ok(meshes.some(m => m.material.name === 'Garment_top'));
    const hit = firstCrossing(hat, meshes.filter(m => /^(Human_skin|Hair_)/.test(m.material.name)));
    if (hit) assert.fail(hit.meshA.name + ' crosses ' + hit.meshB.name);
  }
  child.dispose();
  assert.throws(() => assembleChild(base, { headwear: 'watch' }), /headwear/);
  assert.throws(() => assembleChild(base, { headwear: { color: '#335577' } }), /Expected headwear as an ID/);
  assert.throws(() => assembleChild(base, { accessories: ['watch'] }), /accessories/);
});
