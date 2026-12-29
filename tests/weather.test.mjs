import assert from 'node:assert/strict';
import test from 'node:test';
import { ShaderLib, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createUmbrella } from 'parametric-human/props/umbrella';
import { createGarmentMotion, createHairPhysics } from 'parametric-human/solvers';
import { createWeather, createWetLook } from 'parametric-human/solvers/weather';
import { sweating } from 'parametric-human/sweat';
import { motionPanels } from '../src/shared/cloth.mjs';
import { compile } from './support/shader-budget.mjs';
import { doubled, doubledNames } from './support/shader-names.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

test('gusts repeat, vary as much as asked and travel with the wind', () => {
  const options = { velocity: [3, 0, -4], turbulence: .25, seed: 9 }, [a, b] = [createWeather(options), createWeather(options)];
  let sum = 0, square = 0;
  const count = 40000, along = new Vector3(3, 0, -4).normalize();
  for (let i = 0; i < count; i++) {
    a.step(1 / 30);
    const u = a.at(.2, 1.4, .1).dot(along);
    sum += u;
    square += u * u;
  }
  const mean = sum / count, varies = Math.sqrt(square / count - mean * mean);
  assert.ok(Math.abs(mean - 5) < .15, 'mean ' + mean);
  assert.ok(Math.abs(varies - 1.25) < .25, 'standard deviation ' + varies);
  b.seek(count / 30);
  assert.ok(a.at(1, 1, 1).distanceTo(b.at(1, 1, 1)) < 1e-4, 'the same moment, however it is reached');
  const gust = b.at(0, 1.4, 0);
  b.step(.5);
  assert.ok(gust.distanceTo(b.at(1.5, 1.4, -2)) < 1e-6, 'a gust is half a second further downwind');
});

test('rain soaks clothes within minutes, and they dry within hours', () => {
  const weather = createWeather({ rain: 6 }), once = createWeather({ rain: 6 });
  for (let i = 0; i < 600; i++) weather.step(1);
  once.step(600);
  assert.ok(weather.wetness > .8 && weather.wetness < 1);
  assert.ok(Math.abs(weather.wetness - once.wetness) < 1e-9, 'whatever the frame rate');
  weather.rain = 0;
  weather.step(2 * 3600);
  assert.ok(weather.wetness < .1);
  for (const wrong of [{ turbulence: 2 }, { rain: -1 }, { wetness: 1.5 }, { velocity: [NaN, 0, 0] }, { gusts: 1 }]) assert.throws(() => createWeather(wrong), RangeError);
});

// Where every part that hangs goes in a side wind, in metres across.
function blown(across, options = {}) {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'a_line_skirt', 'peacoat'], hair: 'long_layers', accessories: ['knit_scarf'], level: 'live' });
  human.setPose({});
  human.root.updateMatrixWorld(true);
  const weather = across === null ? undefined : createWeather({ velocity: [across, 0, 0], turbulence: 0, ...options }), clothes = createGarmentMotion(human, { weather }), hair = createHairPhysics(human, { weather });
  clothes.settle();
  hair.settle();
  const panels = Object.fromEntries(['skirt', 'tails', 'scarf'].map(kind => {
    const { mesh } = motionPanels(human).find(p => p.kind === kind && p.mesh.visible && human.lod[0].includes(p.mesh)), { position } = mesh.geometry.attributes;
    return [kind, position.array.slice()];
  }));
  const { positions } = hair.solver, lock = positions.slice();
  human.dispose();
  return { ...panels, hair: lock };
}
const reach = (a, b) => a.reduce((most, x, i) => i % 3 ? most : Math.abs(x - b[i]) > Math.abs(most) ? x - b[i] : most, 0);

test('one breeze moves hair, scarf, coat and skirt the same way, and less when they are wet', () => {
  const calm = blown(null), [left, right, wet] = [blown(7), blown(-7), blown(7, { wetness: 1 })];
  for (const part of ['hair', 'scarf', 'tails', 'skirt']) {
    const [l, r, w] = [left, right, wet].map(state => reach(state[part], calm[part]));
    assert.ok(l > .015 && r < -.015, `${part} goes ${l} and ${r}`);
    assert.ok(w > 0 && w < l, `${part} goes ${w} when wet and ${l} dry`);
  }
  const still = blown(0);
  for (const part of ['scarf', 'tails', 'skirt']) assert.deepEqual(still[part], calm[part], part + ' hangs as in a room');
});

test('the wet look adds no attributes or textures, and goes without a trace', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt', 'jeans', 'shoes'], hair: 'long_layers', accessories: ['knit_scarf'], level: 'live' }), umbrella = createUmbrella();
  const hair = createHairPhysics(human), meshes = [...human.lod.flat()], materials = [...new Set([...meshes.flatMap(m => m.material), umbrella.userData.materials.canopy])];
  const compile = material => {
    const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { vertexShader, fragmentShader, uniforms: {}, defines: {} };
    material.onBeforeCompile(shader, null);
    return shader;
  };
  const count = ({ vertexShader, fragmentShader }) => [/^\s*attribute /gm, /uniform (?:\w+ )?sampler\w+ /g].map(what => ((vertexShader + fragmentShader).match(what) ?? []).length);
  const before = materials.filter(m => m.isMeshStandardMaterial).map(material => ({ material, key: material.customProgramCacheKey(), shader: compile(material), own: Object.hasOwn(material, 'onBeforeCompile') }));
  const weather = createWeather({ velocity: [0, 0, -4], rain: 4, wetness: .7 }), look = createWetLook(human, weather, { umbrella });
  look.update();
  const kinds = new Set();
  for (const { material, key, shader } of before) {
    const now = compile(material);
    assert.deepEqual(count(now), count(shader), material.name);
    if (material.customProgramCacheKey() === key) continue;
    kinds.add(material.customProgramCacheKey().split(' ').at(-1));
    assert.ok(now.fragmentShader.includes('wetHere') && now.vertexShader.includes('vWetPlace = position'), material.name);
    if (material.userData.hair) assert.match(now.fragmentShader, /float hairWidth;\s+uniform float hairWidthDry,[^]*hairWidth = hairWidthDry/, 'a width that the water may change');
    if (material.userData.hair) assert.ok(now.vertexShader.includes('hairMiddle, .7 * wetAmount') && now.vertexShader.includes('.016 * wetAmount'), 'wet hair clumps');
    assert.equal(now.uniforms.wetAmount.value, .7);
  }
  assert.deepEqual([...kinds].sort(), ['cloth', 'hair', 'sheds', 'skin']);
  look.dispose();
  for (const { material, key, shader, own } of before) {
    assert.equal(material.customProgramCacheKey(), key);
    assert.equal(Object.hasOwn(material, 'onBeforeCompile'), own);
    assert.equal(compile(material).fragmentShader, shader.fragmentShader);
  }
  hair.dispose();
  human.dispose();
  umbrella.userData.dispose();
});

test('drops of rain are clear water over the colour of the skin, and run along an arm that hangs', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt', 'jeans', 'shoes'], hair: 'long_layers', level: 'live' });
  const { material } = human.lod.flat().find(mesh => mesh.material.name === 'Human_skin'), coat = material.clearcoat = 0, { onBeforeCompile } = material;
  // Where a layer of the skin such as sweat has its say.
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', found => found + '\nmaterial.clearcoat = sweatCoat;');
  };
  const look = createWetLook(human, createWeather({ rain: 4, wetness: .7 }));
  human.root.updateMatrixWorld(true);
  look.update();
  const { fragmentShader, uniforms } = compile(material), branch = /#if ! defined\( USE_CLEARCOAT \)[^#]*#endif/g;
  // Skin tilted and smoothed like a drop has no gleam and shows as a brown stain, so only the layer of water does that.
  assert.doesNotMatch(fragmentShader.replace(branch, ''), /[^\w]normal = [^;]*wetTop/);
  assert.doesNotMatch(fragmentShader.replace(branch, ''), /roughnessFactor = [^;]*wetOn/);
  assert.ok(material.clearcoat > 0, 'without a clear coat three.js would leave the drops out');
  // Seen from the side, dark wet skin mirrors little, or a pale line would follow the jaw.
  const [, veil] = /material\.specularF90 = (min\([^;]+);/.exec(fragmentShader), mix = (a, b, t) => a + (b - a) * t, smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const side = (tone, wetFilm) => Function('min', 'mix', 'material', 'wetPale', 'wetFilm', 'wetBare', 'return ' + veil)(Math.min, mix, { specularF90: 1 }, smoothstep(.05, .4, tone), wetFilm, 1);
  assert.ok(side(.03, 0) === 1 && side(.03, 1) < .2 && side(.5, 1) > .5, [side(.03, 0), side(.03, 1), side(.5, 1)].join());
  assert.match(fragmentShader, /normal = normalize\( mix\( normal, nonPerturbedNormal, [\d.]+ \* wetLevel \) \)/, 'veins break the gleam of dark skin into patches');
  // Sweat sets the same coat, and the drops of rain lie on top of it.
  const sweat = fragmentShader.indexOf('material.clearcoat = sweatCoat'), rain = fragmentShader.indexOf('material.clearcoat = mix( material.clearcoat, 1.0, wetOn )');
  assert.ok(sweat > 0 && rain > sweat && fragmentShader.search(/#include <lights_fragment_begin>|vec3 geometryPosition/) > rain, 'sweat, rain, then the lights');
  // At rest the arms stand out from the body with bent elbows, and the water follows either half.
  const { wetArm, wetFore, wetShoulder, wetElbow, wetHangs } = uniforms, at = name => human.bones[name].getWorldPosition(new Vector3());
  for (const { value } of [wetArm, wetFore]) assert.ok(Math.abs(value.length() - 1) < 1e-6 && value.y < 0, value.toArray().join());
  const elbow = wetElbow.value.clone().sub(wetShoulder.value);
  assert.ok(Math.abs(elbow.length() - at('lowerarm_l').distanceTo(at('upperarm_l'))) < 1e-3 && elbow.normalize().dot(wetArm.value) > .9999);
  const down = (from, to) => at(from).sub(at(to)).normalize().y;
  [['upperarm_', 'lowerarm_'], ['lowerarm_', 'hand_']].flatMap(([from, to]) => ['l', 'r'].map(side => down(from + side, to + side)))
    .forEach((hangs, i) => assert.ok(Math.abs(hangs - wetHangs.value.getComponent(i)) < 1e-6));
  look.dispose();
  assert.equal(material.clearcoat, coat);
  human.dispose();
});

test('whoever sweats in the rain keeps the clothes on', () => {
  assert.deepEqual(doubled('uniform float a, b; float f(float a) { float c = a; { float c; } return c; } float f(vec2 a); float f(vec2 a) { for (int i = 0; i < 2; i++) b; for (int i = 0; i < 2; i++) b; return a.x; }'), []);
  assert.deepEqual(doubled('varying vec3 a; float f(vec3 p) { float c = 1.0, d[2]; vec2 c; return c.x; } const float a = 1.0; float f(vec3 q) { return q.x; }'), ['c', 'a', 'f(vec3)']);
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt', 'jeans', 'shoes'], hair: 'long_layers', accessories: ['knit_scarf'], level: 'live' }, { plugins: [sweating()] });
  human.setPose({ sweat: { level: .8 } });
  const look = createWetLook(human, createWeather({ rain: 4, wetness: .7 }));
  look.update();
  const both = [...new Set(human.lod.flat().flatMap(mesh => mesh.material))].filter(material => material.isMeshStandardMaterial && compile(material).fragmentShader.includes('wetHere')), shirt = both.find(({ name }) => name === 'Garment_top');
  assert.ok(compile(shirt).vertexShader.includes('wetArrival'), 'the sweat is in the shirt too');
  for (const material of both) assert.deepEqual(doubledNames(material), [], material.name);
  look.dispose();
  human.dispose();
});

// A shirt that sweat reached after the rain got darker than one that it reached before.
test('it makes no difference to the clothes whether the rain or the sweat came first', () => {
  const lines = order => {
    const human = assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt', 'jeans'], level: 'live' }, { plugins: [sweating()] });
    const come = { rain: () => createWetLook(human, createWeather({ rain: 4, wetness: .7 })).update(), sweat: () => human.setPose({ sweat: { level: .8 } }) };
    for (const name of order) come[name]();
    const { vertexShader, fragmentShader } = compile(human.lod[0].find(({ material }) => material.name === 'Garment_top').material);
    human.dispose();
    return [vertexShader, fragmentShader].map(text => text.split('\n').map(line => line.trim()).filter(Boolean).sort());
  };
  assert.deepEqual(lines(['rain', 'sweat']), lines(['sweat', 'rain']));
});
