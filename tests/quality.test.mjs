import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferAttribute, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

const skin = (h, level = 0) => h.lod[level].find(m => m.material.name === 'Human_skin');
const shown = h => [...new Set(h.lod.flat())].filter(m => m.visible);

// A camera switching between a nearby face and a crowd must not change
// the shared asset, or pay for hidden surface detail on the crowd draw.
test('levels and pinned steps select the rendered surfaces', () => {
  const base = syntheticHuman();
  const light = assembleHuman(base, { level: 'crowd', wardrobe: ['basic_top'], hair: 'short' });
  assert.ok(skin(light, 1).visible && !skin(light).visible);
  assert.ok(shown(light).every(m => !m.material.map && !m.material.normalMap));
  const mixed = assembleHuman(base, { level: { name: 'crowd', body: 'full', cloth: 'woven' }, wardrobe: ['basic_top'] });
  const top = shown(mixed).find(m => m.material.name === 'Garment_top');
  assert.ok(skin(mixed).visible && top.material.bumpMap && top.geometry.attributes.uv);
  assert.ok(!skin(light).visible && !skin(mixed).material.map);
  light.dispose();
  mixed.dispose();
});

test('clothes and their order leave the rounded head alone', () => {
  const base = syntheticHuman(), wardrobe = ['long_sleeve', 'jacket'];
  const [bare, ...dressed] = [[], wardrobe, wardrobe.toReversed()].map(worn => assembleHuman(base, { level: 'live', wardrobe: worn }));
  const whole = human => (skin(human).geometry.userData.fullPosition ?? skin(human).geometry.attributes.position).array;
  // Compared by hand: assert needs gigabytes to print how long arrays differ.
  for (const human of dressed) assert.ok(whole(human).length === whole(bare).length && whole(human).every((v, i) => v === whole(bare)[i]));
  for (const human of [bare, ...dressed]) human.dispose();
});

test('what a body says about its skin reaches the vertices added to round it', () => {
  const base = syntheticHuman();
  base.scene.traverse(({ geometry }) => geometry?.setAttribute('skinTone', new BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(1), 1)));
  const human = assembleHuman(base, { level: 'live' }), { attributes: { skinTone, position }, userData } = skin(human).geometry;
  assert.ok(position.count > userData.sourceVertexCount && skinTone.count === position.count && skinTone.array.every(v => v === 1));
  human.dispose();
});

// With copies for everyone, five people in a room cost 400 MB more.
test('figures of a base share their morph targets and the picture of a cloth that both wear', () => {
  const base = syntheticHuman(), [first, second] = ['buzz', 'bob'].map(hair => assembleHuman(base, { level: 'live', hair, wardrobe: ['jeans'] }));
  const [a, b] = [first, second].map(h => ({ targets: Object.values(skin(h).geometry.morphAttributes).flat(), cloth: h.lod[0].find(m => /^Garment/.test(m.material.name)).material.map }));
  assert.ok(a.targets.length > 0 && a.targets[0].count > skin(first).geometry.userData.sourceVertexCount);
  assert.ok(a.targets.every((target, i) => target === b.targets[i]));
  // Each has a texture to dispose of; the pixels behind it are one.
  assert.ok(a.cloth !== b.cloth && a.cloth.source === b.cloth.source);
  first.dispose();
  second.dispose();
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' preserves skinned landmarks, maps and blend weights through subdivision', async () => {
    const source = await loadHuman(join(folder, file));
    // Only a divided skin has the vertices for a navel.
    const navel = false, pose = { joints: { shoulder_l: { raise: 160 } }, morphs: { smile: .75, blink_l: .5 } };
    const light = assembleHuman(source, { level: 'crowd', navel });
    const h = assembleHuman(source, { level: { name: 'live', body: 'full' }, pose, navel });
    const fine = assembleHuman(source, { level: 'preview', pose, navel });
    const { resolution, quality } = h.meta.appearance;
    const plain = skin(h), detailed = skin(fine);
    const { position, skinWeight, uv } = detailed.geometry.attributes;
    assert.ok(detailed.geometry.index.count >= 4 * plain.geometry.index.count);
    assert.ok(position.count > plain.geometry.attributes.position.count);
    assert.ok(shown(light).every(m => !m.material.map));
    assert.deepEqual(shown(light).map(m => m.material.name).sort(), ['Human_eyes', 'Human_mouth', 'Human_skin']);
    if (quality !== 'low') {
      assert.ok(detailed.material.isMeshPhysicalMaterial && !plain.material.isMeshPhysicalMaterial);
      assert.ok(uv.count === position.count && uv.array.every(Number.isFinite));
      for (const key of ['map', 'roughnessMap', 'normalMap']) {
        const texture = plain.material[key];
        assert.equal(detailed.material[key], texture);
        assert.equal(texture.image.width, resolution);
        assert.equal(texture.image.height, resolution);
      }
    } else assert.ok(!detailed.material.map && !uv);
    const p = new Vector3(), q = new Vector3();
    // The flesh of a hand gives by the points that are drawn, so its folds take
    // their shape from the level. All other skin stays where it was.
    const { skinIndex } = plain.geometry.attributes, onHand = Uint8Array.from({ length: skinIndex.count }, (_, i) =>
      +[0, 1, 2, 3].some(k => plain.geometry.attributes.skinWeight.getComponent(i, k) && /^(hand|thumb|index|middle|ring|pinky)_/.test(plain.skeleton.bones[skinIndex.getComponent(i, k)].name)));
    const same = (i, mesh) => assert.ok(mesh.getVertexPosition(i, p).distanceTo(plain.getVertexPosition(i, q)) < (onHand[i] ? .0025 : 1e-6));
    for (let i = 0; i < position.count; i++) {
      let sum = 0;
      for (let j = 0; j < 4; j++) sum += skinWeight.getComponent(i, j);
      assert.ok(Math.abs(sum - 1) < 1e-5);
      detailed.getVertexPosition(i, p);
      assert.ok(Number.isFinite(p.lengthSq()));
      if (i < plain.geometry.attributes.position.count) {
        same(i, detailed);
      }
    }
    // A rounded head changes no pose, not even where the free arm comes to rest.
    const round = assembleHuman(source, { level: 'live', pose, navel }), rounded = skin(round);
    assert.ok(rounded.geometry.index.count > plain.geometry.index.count && rounded.geometry.index.count < detailed.geometry.index.count);
    for (let i = 0; i < plain.geometry.attributes.position.count; i++) {
      same(i, rounded);
    }
    for (const human of [round, fine, light]) human.dispose();
    assert.ok(plain.visible && plain.geometry.index.count);
    h.dispose();
  });
}
