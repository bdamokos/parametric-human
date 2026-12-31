import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, fittedPositions } from 'parametric-human';
import { checkFormat } from '../src/contract.mjs';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

test('named identity fits once, accepts explicit overrides and survives reassembly', () => {
  const base = syntheticHuman();
  const recipe = { build: 'muscular', stature: 'tall', heightScale: .98,
    morphs: { weight: -.42, height_delta: 1, muscle: 0 } };
  const h = assembleHuman(base, recipe);
  const target = contract.presets.stature.tall * recipe.heightScale;
  assert.ok(Math.abs(h.state.height - target) < 1e-6);
  assert.equal(h.recipe.morphs.muscle, 0);
  assert.ok(h.recipe.morphs.muscle_lower > 0);
  assert.notEqual(h.recipe.morphs, recipe.morphs);
  const copy = assembleHuman(base, h.recipe);
  assert.deepEqual(fittedPositions(copy.lod[0][0]), fittedPositions(h.lod[0][0]));
  assert.equal(copy.state.height, h.state.height);
  h.dispose();
  copy.dispose();
  for (const kind of Object.keys(contract.presets)) {
    for (const value of ['constructor', 'missing', 0]) {
      assert.throws(() => assembleHuman(base, { [kind]: value }), RangeError);
    }
  }
});

test('assembling an unsupported schema fails before attaching parts', () => {
  const invalid = syntheticHuman();
  invalid.scene.userData.parametricHuman.schema = -1;
  assert.throws(() => assembleHuman(invalid, { hair: 'short' }), /format -1/);
});

// Catches a refusal that leaves the reader without a way out, or sends somebody with a newer base to build an older one.
test('a base of another format is refused with what to do about it', () => {
  const { schema } = contract, said = meta => { try { checkFormat(meta); } catch (error) { return error.message; } };
  assert.equal(said({ schema }), undefined);
  assert.match(said({ schema: schema - 1 }), /Build the base again\. .*moving-to-0\.4/);
  assert.match(said({ schema: schema - 1, packed: {} }), /Build the base again and pack it again\./);
  assert.match(said({ schema: schema + 1 }), /Update parametric-human\.$/);
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' presets move the fitted surface and keep shoulder centres together', async () => {
    const base = await loadHuman(join(folder, file));
    const at = b => b.getWorldPosition(new Vector3());
    for (const [kind, choices] of Object.entries(contract.presets)) {
      const variants = [];
      for (const id of Object.keys(choices)) {
        const h = assembleHuman(base, { [kind]: id, pose: { surfaceY: 0, joints: { shoulder_l: { raise: 160 } } } });
        for (const s of ['l', 'r']) {
          assert.ok(at(h.bones['upperarm_' + s]).distanceTo(at(h.bones['upperarm_half_' + s])) < 1e-6);
        }
        const body = h.lod[0].find(m => m.material.name === contract.asset.materials.skin);
        if (kind === 'stature') {
          // Compare the crown to the floor without a hand above the head.
          h.setPose({ surfaceY: 0 });
          let top = -Infinity;
          const p = new Vector3();
          for (let i = 0; i < body.geometry.attributes.position.count; i++) {
            top = Math.max(top, body.getVertexPosition(i, p).applyMatrix4(body.matrixWorld).y);
          }
          assert.ok(Math.abs(top - choices[id]) < .012, id + ' reached ' + top);
        } else {
          const points = fittedPositions(body);
          for (const other of variants) assert.ok(points.some((v, i) => Math.abs(v - other[i]) > .0005), id);
          variants.push(points);
        }
        h.dispose();
      }
    }
  });
}
