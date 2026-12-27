import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { earShape } from 'parametric-human/ears';
import { eyeConditions } from 'parametric-human/eyes/conditions';
import { babyHairs } from 'parametric-human/hair/hairline';
import { handDetails } from 'parametric-human/hands/wear';
import { braces } from 'parametric-human/mouth/braces';
import { dentition } from 'parametric-human/mouth/dentition';
import { loadHuman } from 'parametric-human/node';
import { crying } from 'parametric-human/tears';

const bases = process.env.HUMAN_BASES ?? 'build';
const all = () => ({
  teeth: dentition({ shade: 'A3', crowding: .6, seed: 4, missing: [24], retainer: 'lower' }), braces: braces({ ties: ['#2f7fd0'] }),
  eyes: eyeConditions({ heterochromia: { eye: 'l', irisHex: '#6f93b5' }, strabismus: { eye: 'l', yaw: 8 }, ptosis: { eye: 'r', amount: .4 }, bloodshot: .5, circles: .7 }),
  tears: crying(), ears: earShape({ prominence: .6, stretched: { l: 12, plug: 'tunnel' } }), hands: handDetails({ arthritis: .6, calluses: { palm: 1 } }), hairs: babyHairs(),
});

// The parts share the skin, the mouth and the eyes, and each was made alone.
for (const family of ['female', 'male']) test(family + ': one person can have all of the portrait details, in any order', async t => {
  const base = await loadHuman(bases + '/' + family + '_base.glb').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!base) return t.skip('needs the bases');
  const recipe = { age: 72, hair: { id: 'ponytail', color: '#6d4630' }, nails: { bitten: { index_l: 1 } } }, entry = { morphs: { expr_smile_duchenne: .6, jaw_open: .15 }, tears: { level: 1, time: 2.4 } };
  const shapes = [], { teeth, braces: metal, ...rest } = all();
  // Braces go on the teeth that are there, so those come first.
  for (const plugins of [Object.values(all()), [...Object.values(rest).reverse(), teeth, metal]]) {
    const h = assembleHuman(base, recipe, { plugins });
    h.setPose(entry);
    h.root.updateMatrixWorld(true);
    let points = 0;
    for (const mesh of new Set(h.lod.flat())) for (const [name, { array }] of Object.entries(mesh.geometry.attributes)) {
      assert.ok(array.every(Number.isFinite), mesh.name + ' ' + name);
      // Where the fine hairs land is up to chance, and that starts from the skin as each plugin finds it.
      if (name === 'position' && !/baby/.test(mesh.name)) points += array.length;
      if (mesh.isMesh) assert.ok(Object.keys(mesh.geometry.attributes).length <= 16, mesh.name + ' has too many attributes');
    }
    shapes.push([points, h.lod.flat().map(mesh => mesh.name).sort()]);
    h.dispose();
  }
  assert.deepEqual(shapes[1], shapes[0]);
  // The base is as it was.
  const plain = assembleHuman(base, { hair: { id: 'short' } });
  assert.ok(!plain.lod.flat().some(mesh => /brace|retainer|lobe|baby/i.test(mesh.name)));
  plain.dispose();
});
