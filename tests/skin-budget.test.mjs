// Skin with everything on it at once fits a graphics card that offers no more than
// WebGL 2 promises: sixteen vertex attributes, fifteen vectors from the vertex shader to
// the fragment shader and sixteen texture units in each of them. It leaves room for the
// layers to come and for a second lamp with a shadow, which takes one vector and one unit.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { assembleBaby } from 'parametric-human/babies';
import { assembleChild } from 'parametric-human/children';
import { eyeConditions } from 'parametric-human/eyes/conditions';
import { handDetails } from 'parametric-human/hands/wear';
import { makeup } from 'parametric-human/makeup';
import { loadBaby, loadChild, loadHuman } from 'parametric-human/node';
import { cold } from 'parametric-human/physiology';
import { sunburn } from 'parametric-human/sunburn';
import { sweating } from 'parametric-human/sweat';
import { createWeather, createWetLook } from 'parametric-human/solvers/weather';
import { crying } from 'parametric-human/tears';
import { divideOf, isSealed, skinFields } from '../src/skin/fields.mjs';
import { budgetOf, compile } from './support/shader-budget.mjs';
import { doubledNames } from './support/shader-names.mjs';

const folder = process.env.HUMAN_BASES;
for (const level of ['live', 'preview']) test('the fullest skin fits every graphics card at ' + level, { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {
    level, age: 45, wardrobe: ['basic_top', 'basic_shorts'], accessories: ['nostril_stud'], bodyHair: { legs: .8 },
    skin: { veins: .5, spider_veins: .5, cellulite: .5, marks: [{ id: 'surgical_scar' }], tattoos: [{ art: 'armband', at: 'upper_arm', side: 'left' }] },
  }, { plugins: [handDetails({ calluses: 1 }), eyeConditions({ ptosis: { eye: 'l' }, bloodshot: .8, circles: .8 }), crying(), sweating(), sunburn(), cold(), makeup({ foundation: true, lipGloss: true, eyeliner: true })] });
  human.setPose({ sweat: { level: .7 }, sunburn: { dose: 24, days: 7 }, cold: .8, tears: { level: 1, time: 2 }, blood: { heat: .4, regions: { chest: .5 } } });
  const body = human.lod[0].find(({ material }) => material.name === 'Human_skin'), { material } = body, { attributes, vectors, textures } = budgetOf(material);
  // Every layer is there: what each brings to the shader, and the veins and marks of the skin itself.
  const { uniforms } = compile(material);
  for (const name of ['skinOwn', 'handRelief', 'skinFace', 'sunState', 'skinCold', 'skinDrops', 'tearNose', 'toMouth', 'heavyFrom', 'skinFlush']) assert.ok(uniforms[name], name);
  // The shader asks for no attribute that the skin does not carry, and it carries none that nobody reads.
  assert.deepEqual(attributes.toSorted(), Object.keys(body.geometry.attributes).filter(name => !/^uv./.test(name)).sort());
  for (const name of ['vSkinSite', 'vSkinMoist', 'vSkinSun', 'vMapU', 'vMapV']) assert.ok(vectors.flat().includes(name), name);
  assert.ok(attributes.length <= 11, attributes.join());
  assert.ok(vectors.length <= 13, vectors.map(names => names.join('+')).join());
  assert.ok(textures.fragment.length <= 12, textures.fragment.join());
  assert.ok(textures.vertex.length <= 3, textures.vertex.join());
  const two = budgetOf(material, { lamps: 2 });
  assert.equal(two.attributes.length, attributes.length);
  assert.ok(two.vectors.length <= 14, two.vectors.map(names => names.join('+')).join());
  assert.ok(two.textures.fragment.length <= 13, two.textures.fragment.join());
  // Rain comes on top of it all, on the skin, the hair and the clothes.
  const rain = createWetLook(human, createWeather({ rain: 4, wetness: .7 }));
  rain.update();
  const wet = budgetOf(material);
  assert.ok(compile(material).uniforms.wetAmount && wet.vectors.length <= 14 && wet.attributes.length === attributes.length && wet.textures.fragment.length === textures.fragment.length, wet.vectors.map(names => names.join('+')).join());
  for (const material of new Set(human.lod.flat().flatMap(mesh => mesh.material))) if (material.isMeshStandardMaterial) assert.deepEqual(doubledNames(material), [], material.name);
  rain.dispose();
  human.dispose();
});

// Hands and mouth share one vector of the shader, told apart by their height on the resting body.
for (const [name, load, assemble] of [
  ['female_base', loadHuman, assembleHuman], ['male_base', loadHuman, assembleHuman],
  ...['02', '04', '07', '10', '13', '15_female', '15_male', '17_female', '17_male'].map(age => ['child_' + age, loadChild, assembleChild]), ['baby', loadBaby, assembleBaby],
]) test('no triangle of ' + name + ' reaches from the hands to the head', { skip: !folder ? 'Set HUMAN_BASES' : !existsSync(join(folder, name + '.glb')) && 'No ' + name }, async () => {
  const figure = assemble(await load(join(folder, name + '.glb')), { level: 'live' });
  const bodies = figure.lod.flat().filter(({ geometry, material }) => material.name === 'Human_skin' && isSealed(geometry));
  assert.ok(bodies.length);
  for (const { geometry } of bodies) {
    const [low, high] = divideOf(geometry), { place, handJoint, strain, lips } = skinFields(geometry), { array } = geometry.index;
    for (let f = 0; f < array.length; f += 3) {
      const heights = [0, 1, 2].map(k => place.get(array[f + k], 1));
      assert.ok(Math.min(...heights) > low || Math.max(...heights) < high, name + ' at ' + heights);
    }
    for (let i = 0; i < place.count; i++) {
      if (handJoint.get(i)) assert.ok(place.get(i, 1) < low);
      if (lips.get(i) < 99 || strain.get(i) >= 0) assert.ok(place.get(i, 1) > high);
    }
  }
  figure.dispose();
});
