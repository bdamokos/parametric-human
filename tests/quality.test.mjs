import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

const skin = (h, level = 0) => h.lod[level].find(m => m.material.name === 'Human_skin');
const shown = h => h.lod.flat().filter(m => m.visible);

// A camera switching between a nearby face and a crowd must not change
// the shared asset, or pay for hidden surface detail on the crowd draw.
test('tier defaults and explicit overrides select the rendered surfaces', () => {
  const base = syntheticHuman();
  const low = assembleHuman(base, { quality: 'low', wardrobe: ['basic_top'], hair: 'short' });
  assert.ok(skin(low, 1).visible && !skin(low).visible);
  assert.ok(shown(low).every(m => !m.material.map && !m.material.normalMap));
  const hybrid = assembleHuman(base, { quality: 'low', detail: { lod: 0, cloth: 'woven' }, wardrobe: ['basic_top'] });
  const top = shown(hybrid).find(m => m.material.name === 'Garment_top');
  assert.ok(skin(hybrid).visible && top.material.bumpMap && top.geometry.attributes.uv);
  assert.ok(!skin(low).visible && !skin(hybrid).material.map);
  low.dispose();
  hybrid.dispose();
  for (const recipe of [{ quality: 'pro' }, { detail: { lod: 2 } }, { detail: { textures: 'false' } },
    { detail: { nonexistent: true } }, { detail: { hair: 'waves' } }]) {
    assert.throws(() => assembleHuman(base, recipe), RangeError);
  }
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' preserves skinned landmarks, maps and blend weights through subdivision', async () => {
    const source = await loadHuman(join(folder, file));
    const pose = { joints: { shoulder_l: { raise: 160 } }, morphs: { smile: .75, blink_l: .5 } };
    const low = assembleHuman(source, { quality: 'low' });
    const h = assembleHuman(source, { quality: 'standard', pose });
    const fine = assembleHuman(source, { quality: 'studio', pose });
    const { resolution, quality } = h.meta.appearance;
    const standard = skin(h), detailed = skin(fine);
    const { position, skinWeight, uv } = detailed.geometry.attributes;
    // `standard` divides the fingertips only.
    const { sourceIndex = standard.geometry.index, sourceVertexCount = standard.geometry.attributes.position.count } = standard.geometry.userData;
    assert.equal(detailed.geometry.index.count, 4 * sourceIndex.count);
    assert.ok(position.count > standard.geometry.attributes.position.count);
    assert.ok(shown(low).every(m => !m.material.map));
    assert.equal(shown(low).length, 2);
    if (quality !== 'low') {
      assert.ok(detailed.material.isMeshPhysicalMaterial && !standard.material.isMeshPhysicalMaterial);
      assert.ok(uv.count === position.count && uv.array.every(Number.isFinite));
      for (const key of ['map', 'roughnessMap', 'normalMap']) {
        const texture = standard.material[key];
        assert.equal(detailed.material[key], texture);
        assert.equal(texture.image.width, resolution);
        assert.equal(texture.image.height, resolution);
      }
      const iris = h.lod[0].find(m => m.material.name === 'Human_eyes');
      const tint = iris.geometry.attributes.color;
      assert.ok(Array.from({ length: tint.count }, (_, i) => tint.getX(i)).some(v => v < .01), 'white pupil');
    } else assert.ok(!detailed.material.map && !uv);
    const p = new Vector3(), q = new Vector3();
    for (let i = 0; i < position.count; i++) {
      let sum = 0;
      for (let j = 0; j < 4; j++) sum += skinWeight.getComponent(i, j);
      assert.ok(Math.abs(sum - 1) < 1e-5);
      detailed.getVertexPosition(i, p);
      assert.ok(Number.isFinite(p.lengthSq()));
      if (i < sourceVertexCount) {
        assert.ok(p.distanceTo(standard.getVertexPosition(i, q)) < 1e-6);
      }
    }
    fine.dispose();
    low.dispose();
    assert.ok(standard.visible && standard.geometry.index.count);
    h.dispose();
  });
}
