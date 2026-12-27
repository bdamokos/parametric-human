// Skin with everything on it at once still fits a graphics card that offers no more
// than WebGL 2 promises: sixteen vertex attributes, fifteen vectors from the vertex
// shader to the fragment shader and sixteen texture units in each of them. All of it
// is taken, under one lamp with a shadow. A new layer has to share what is there.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { eyeConditions } from 'parametric-human/eyes/conditions';
import { handDetails } from 'parametric-human/hands/wear';
import { makeup } from 'parametric-human/makeup';
import { loadHuman } from 'parametric-human/node';
import { cold } from 'parametric-human/physiology';
import { sunburn } from 'parametric-human/sunburn';
import { sweating } from 'parametric-human/sweat';
import { crying } from 'parametric-human/tears';
import { budgetOf } from './support/shader-budget.mjs';

const folder = process.env.HUMAN_BASES;
for (const level of ['live', 'preview']) test('the fullest skin fits every graphics card at ' + level, { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {
    level, age: 45, wardrobe: ['basic_top', 'basic_shorts'], accessories: ['nostril_stud'], bodyHair: { legs: .8 },
    skin: { veins: .5, spider_veins: .5, cellulite: .5, marks: [{ id: 'surgical_scar' }], tattoos: [{ art: 'armband', at: 'upper_arm', side: 'left' }] },
  }, { plugins: [handDetails({ calluses: 1 }), eyeConditions({ ptosis: { eye: 'l' }, bloodshot: .8, circles: .8 }), crying(), sweating(), sunburn(), cold(), makeup({ foundation: true, lipGloss: true, eyeliner: true })] });
  human.setPose({ sweat: { level: .7 }, sunburn: { dose: 24, days: 7 }, cold: .8, tears: { level: 1, time: 2 }, blood: { heat: .4, regions: { chest: .5 } } });
  const { material } = human.lod[0].find(({ material }) => material.name === 'Human_skin'), { attributes, vectors, textures } = budgetOf(material);
  for (const name of ['skinZones', 'skinSun', 'handSkin']) assert.ok(attributes.includes(name), name);
  for (const name of ['vSkinMoist', 'vSkinSun', 'vSkinBumps', 'vMouth', 'vMapUv']) assert.ok(vectors.flat().includes(name), name);
  assert.ok(attributes.length <= 16, attributes.join());
  assert.ok(vectors.length <= 15, vectors.map(names => names.join('+')).join());
  assert.ok(textures.fragment.length <= 16, textures.fragment.join());
  assert.ok(textures.vertex.length <= 16, textures.vertex.join());
  // A second lamp with a shadow takes one vector more than WebGL 2 promises, which most cards have. It must not become more.
  const two = budgetOf(material, { lamps: 2 });
  assert.ok(two.vectors.length <= 16, two.vectors.map(names => names.join('+')).join());
  assert.ok(two.textures.fragment.length <= 16, two.textures.fragment.join());
  human.dispose();
});
