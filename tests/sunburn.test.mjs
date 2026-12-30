import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { ShaderLib, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { sweating } from 'parametric-human/sweat';
import { erythemaDose, phototypeOf, readSunburn, skinAfterSun, sunburn } from 'parametric-human/sunburn';
import { skinSurface } from '../src/skin/layers.mjs';
import { face, limb } from '../src/skin/places.mjs';
import { skinFields } from '../src/skin/fields.mjs';

test('sunburn rejects what it cannot draw', () => {
  assert.throws(() => sunburn({ clothing: ['toga'] }), /tee/);
  assert.throws(() => sunburn({ phototype: 7 }), RangeError);
  assert.throws(() => sunburn({ severity: 1 }), /Unknown severity/);
  assert.throws(() => readSunburn({ dose: -1 }), RangeError);
  assert.throws(() => readSunburn({ days: NaN }), TypeError);
  assert.throws(() => readSunburn([]), TypeError);
});

test('redness peaks after a day, and the tan comes when it fades', () => {
  const days = Array.from({ length: 141 }, (_, i) => i / 10), course = days.map(day => skinAfterSun(6, day, 3)), peak = name => days[course.findIndex(state => state[name] === Math.max(...course.map(other => other[name])))];
  assert.ok(peak('redness') > .4 && peak('redness') < 1.6, 'reddest on day ' + peak('redness'));
  assert.ok(peak('tan') >= 5 && peak('tan') <= 12, 'brownest on day ' + peak('tan'));
  assert.ok(course[0].redness === 0 && course.at(-1).redness < .02);
  // A worse burn is redder and stays longer.
  for (const day of [1, 3, 5]) assert.ok(skinAfterSun(12, day, 2).redness > skinAfterSun(5, day, 2).redness);
});

test('the same afternoon burns fair skin and leaves dark skin as it was', () => {
  const states = [1, 2, 3, 4, 5, 6].map(type => skinAfterSun(6, 1, type));
  states.slice(1).forEach((state, i) => assert.ok(state.redness <= states[i].redness && state.peeling <= states[i].peeling));
  assert.ok(states[0].redness > .6 && states[5].redness === 0 && states[5].peeling === 0);
  assert.equal(skinAfterSun(6, 8, 1).tan, 0);
  assert.ok(skinAfterSun(6, 8, 4).tan > skinAfterSun(6, 8, 2).tan);
  // Measured doses of the types: 21 and 141 mJ/cm2 at the ends.
  assert.ok(Math.abs(erythemaDose(1) - 2.1) < 1e-9 && Math.abs(erythemaDose(6) - 14.1) < 1e-9);
  const tones = [[.77, .56, .45], [.57, .28, .18], [.38, .15, .07], [.15, .06, .03]].map(phototypeOf);
  tones.slice(1).forEach((type, i) => assert.ok(type > tones[i], tones.join()));
});

test('sunburn stands on its own beside children', async () => {
  const folder = new URL('../src/sunburn/', import.meta.url);
  for (const name of await readdir(folder)) assert.doesNotMatch(await readFile(new URL(name, folder), 'utf8'), /children/, name);
});

const folder = process.env.HUMAN_BASES;
for (const variant of ['female', 'male']) test('sun, clothes and peeling on the ' + variant + ' base', { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const base = await loadHuman(join(folder, variant + '_base.glb')), make = plugins => assembleHuman(base, { level: 'preview', skinHex: '#eac4ac', wardrobe: [{ id: 'basic_top', sleeve: .4 }, 'trousers'] }, { plugins });
  const bodyOf = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), flakesOf = human => human.lod[0].filter(mesh => mesh.material.name === 'Skin_flakes');
  const program = ({ material }) => {
    const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { vertexShader, fragmentShader, uniforms: {} };
    material.onBeforeCompile(shader);
    return [material.customProgramCacheKey(), shader.vertexShader, shader.fragmentShader];
  };
  const plain = make([]), human = make([sunburn({ clothing: ['tee', 'trousers', 'watch', 'sunglasses'] })]), body = bodyOf(human);
  const same = () => {
    assert.deepEqual(program(body), program(bodyOf(plain)));
    assert.deepEqual(Object.keys(body.geometry.attributes).sort(), Object.keys(bodyOf(plain).geometry.attributes).sort());
    assert.deepEqual(human.lod.map(level => level.length), plain.lod.map(level => level.length));
    for (const [i, mesh] of human.lod[1].entries()) assert.deepEqual(mesh.geometry.attributes.color?.array, plain.lod[1][i].geometry.attributes.color?.array);
  };
  plain.setPose({ surfaceY: 0 });
  human.setPose({ surfaceY: 0 });
  same();

  human.setPose({ surfaceY: 0, sunburn: { dose: 9, days: 1 } });
  const { attributes, morphAttributes, morphTargetsRelative, userData } = body.geometry, { sun } = skinFields(body);
  // All of the skin, also what the clothes of today hide.
  const surface = skinSurface({ geometry: { attributes, morphAttributes, morphTargetsRelative, userData, index: userData.fullIndex }, morphTargetInfluences: body.morphTargetInfluences, bindMatrix: body.bindMatrix }, human.skeleton);
  const spots = { nose: () => face(surface)([0, .4]), cheek: () => face(surface)([.14, .43]), under_chin: () => face(surface)([0, .8]), eyelid: () => face(surface)([.112, .34]),
    nape: () => limb(surface, 'trunk', '')([4.4, 180]), chest: () => limb(surface, 'trunk', '')([3.3, 28]), shoulder: () => limb(surface, 'arm', 'l')([.3, 95]),
    forearm: () => limb(surface, 'arm', 'l')([1.5, 25]), wrist: () => limb(surface, 'arm', 'l')([1.885, 0]), shin: () => limb(surface, 'leg', 'l')([1.5, 0]) };
  const spot = name => {
    const at = spots[name](), { points } = surface;
    let least = Infinity, best;
    for (let i = 0; i < points.length / 3; i++) {
      const d = (points[3 * i] - at.x) ** 2 + (points[3 * i + 1] - at.y) ** 2 + (points[3 * i + 2] - at.z) ** 2;
      if (d < least) [least, best] = [d, i];
    }
    return best;
  };
  const red = name => sun.get(spot(name)), open = name => sun.get(spot(name), 2) > 1;
  assert.ok(red('nose') > red('cheek') && red('cheek') > 2 * red('under_chin'), ['nose', 'cheek', 'under_chin'].map(red).join());
  for (const name of ['nose', 'cheek', 'forearm', 'nape']) assert.ok(open(name), name);
  for (const name of ['chest', 'shoulder', 'shin', 'wrist', 'eyelid']) assert.ok(!open(name), name);
  assert.equal(flakesOf(human).length, 0);

  human.setPose({ surfaceY: 0, sunburn: { dose: 11, days: 6 } });
  const strips = flakesOf(human), at = strips.map(strip => strip.geometry.attributes.position.array.slice()), triangles = strips.reduce((sum, { geometry }) => sum + geometry.index.count / 3, 0);
  assert.ok(triangles > 1000, triangles + ' triangles');
  // Only the flakes of the head carry expressions.
  assert.deepEqual(strips.map(({ geometry }) => geometry.morphAttributes.position?.length > 0), [true, false]);
  // Fast on the skin in every pose, and never under the clothes of that day.
  const arms = { shoulder_l: { abduct: 80 }, elbow_l: { flex: 90 }, shoulder_r: { raise: 120 } }, morphs = { smile: 1, jaw_open: .6, expr_neck_strain: 1 }, p = new Vector3(), q = new Vector3();
  human.setPose({ surfaceY: 0, joints: arms, morphs, sunburn: { dose: 11, days: 6 } });
  assert.deepEqual(flakesOf(human).map(mesh => mesh.uuid), strips.map(mesh => mesh.uuid));
  const { position } = body.geometry.attributes, cells = new Map(), size = .012, id = v => v.toArray().map(x => Math.floor(x / size)).join();
  for (let i = 0; i < position.count; i++) {
    const key = id(body.getVertexPosition(i, p));
    cells.set(key, [...cells.get(key) ?? [], p.clone()]);
  }
  let far = 0, count = 0;
  for (const strip of strips) for (let i = 0; i < strip.geometry.attributes.position.count; i += 23) {
    strip.getVertexPosition(i, p);
    let least = Infinity;
    for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) for (const o of cells.get(id(q.set(x, y, z).multiplyScalar(size).add(p))) ?? []) least = Math.min(least, o.distanceTo(p));
    count++;
    if (least > .011) far++;
  }
  assert.ok(far < .01 * count, far + ' of ' + count + ' points of the flakes left the skin');

  human.setPose({ surfaceY: 0 });
  same();
  // The same day gives the same skin again.
  human.setPose({ surfaceY: 0, sunburn: { dose: 11, days: 6 } });
  assert.deepEqual(flakesOf(human).map(strip => strip.geometry.attributes.position.array), at);
  human.dispose();
  plain.dispose();
});

// Points of the strips with the vertex of the skin next to each, and how far it is.
function placed(body, strips) {
  const p = new Vector3(), q = new Vector3(), size = .012, id = v => v.toArray().map(x => Math.floor(x / size)).join(), cells = new Map(), out = [];
  for (let i = 0; i < body.geometry.attributes.position.count; i++) {
    const v = body.getVertexPosition(i, new Vector3()).clone(), key = id(v);
    cells.set(key, [...cells.get(key) ?? [], [i, v]]);
  }
  for (const strip of strips) for (let i = 0; i < strip.geometry.attributes.position.count; i += 3) {
    strip.getVertexPosition(i, p);
    let least = .005, best = -1;
    for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) for (const [k, o] of cells.get(id(q.set(x, y, z).multiplyScalar(size).add(p))) ?? []) if (o.distanceTo(p) < least) [least, best] = [o.distanceTo(p), k];
    if (best >= 0) out.push([strip, i, best, least]);
  }
  return out;
}
/** For the points over skin that the targets `names` move by more than 3 mm: how much further from it they are now, in order. */
function offSkin(body, seats, names) {
  const { morphTargetDictionary: at, morphTargetInfluences: by, geometry: { morphAttributes: { position } } } = body, p = new Vector3(), q = new Vector3();
  return seats.filter(([, , k]) => names.reduce((sum, name) => sum + by[at[name]] * q.fromBufferAttribute(position[at[name]], k).length(), 0) > .003)
    .map(([strip, i, k, was]) => Math.abs(strip.getVertexPosition(i, p).distanceTo(body.getVertexPosition(k, q)) - was)).sort((a, b) => a - b);
}

test('a burn goes with a chest that gives way and with sweat, whichever comes first', { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  // No top: under one, no skin that the chest moves is left to see.
  const base = await loadHuman(join(folder, 'female_base.glb')), recipe = { level: 'preview', skinHex: '#eac4ac', chest: { size: 1 }, wardrobe: ['trousers'] };
  const human = assembleHuman(base, recipe, { plugins: [sunburn({ clothing: ['tank', 'shorts'] }), sweating()] }), body = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const flakes = () => human.lod[0].filter(mesh => mesh.material.name === 'Skin_flakes'), points = () => flakes().map(({ geometry }) => geometry.attributes.position.array.slice());
  const program = () => {
    const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { vertexShader, fragmentShader, uniforms: {} };
    body.material.onBeforeCompile(shader);
    return [body.material.customProgramCacheKey(), shader.fragmentShader];
  };
  const lean = { spine: { lean: 40 } }, burn = days => ({ dose: 24, days });
  human.setPose({ sunburn: burn(7) });
  const upright = points();
  const seats = placed(body, flakes());
  // The strips stay on the skin when the chest hangs forward, and come back with it.
  human.setPose({ sunburn: burn(7), joints: lean });
  const off = offSkin(body, seats, ['chest_forward']);
  assert.ok(off.length > 20, off.length + ' flakes lie where the chest hangs forward');
  assert.ok(off.at(-1) < .002, 'flakes come ' + (1000 * off.at(-1)).toFixed(1) + ' mm off the skin');
  human.setPose({ sunburn: burn(7) });
  points().forEach((now, s) => now.forEach((v, i) => assert.ok(Math.abs(v - upright[s][i]) < 1e-6)));

  // Another day, or none, leaves the shapes of the chest and the sweat that came meanwhile.
  const wet = { level: .6 };
  human.setPose({ sunburn: burn(7), sweat: wet, joints: lean });
  for (const pose of [{ sunburn: burn(9), sweat: wet, joints: lean }, { sweat: wet, joints: lean }, { sunburn: burn(1), sweat: wet }, { sweat: wet }]) {
    human.setPose(pose);
    const [key, fragment] = program();
    assert.ok(key.includes('+sweat') && fragment.includes('sweatRough'), key);
    assert.ok(key.includes('+sunburn') === !!pose.sunburn && fragment.includes('vSkinSun') === !!pose.sunburn, key);
    for (const mesh of human.lod.flat()) if (mesh.material.name === 'Human_skin') assert.equal(mesh.geometry.morphAttributes.position.length, Object.keys(mesh.morphTargetDictionary).length);
  }
  human.dispose();
});

test('flakes stay on the skin of a sitter', { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), human = assembleHuman(base, { level: 'preview', skinHex: '#eac4ac', glutes: { fullness: .5 } }, { plugins: [sunburn({ clothing: ['tee'] })] });
  const body = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), burn = { dose: 24, days: 7 };
  human.setPose({ sunburn: burn });
  const seats = placed(body, human.lod[0].filter(mesh => mesh.material.name === 'Skin_flakes'));
  human.setPose({ sunburn: burn, joints: Object.fromEntries(['l', 'r'].flatMap(side => [['hip_' + side, { raise: 90 }], ['knee_' + side, { flex: 90 }]])) });
  const off = offSkin(body, seats, ['seat_l', 'seat_r']), at = share => off[Math.floor(share * off.length)];
  assert.ok(off.length > 200, off.length + ' flakes lie where the seat is pressed');
  assert.ok(at(.5) < .001 && at(.9) < .003, `half of the flakes are ${(1000 * at(.5)).toFixed(1)} mm off the skin and a tenth ${(1000 * at(.9)).toFixed(1)} mm`);
  human.dispose();
});
