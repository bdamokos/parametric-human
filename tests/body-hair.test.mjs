import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { ShaderLib, Vector3 } from 'three';
import { assembleHuman, contract, definePlugin } from 'parametric-human';
import { growHair, hairAreas, shavingAreas } from 'parametric-human/body-hair';
import { describeFigure } from 'parametric-human/export';
import { loadHuman } from 'parametric-human/node';
import { coverAt } from '../src/body-hair/areas.mjs';
import { afterRazor } from '../src/body-hair/grow.mjs';
import { hairMaterial, keptAt } from '../src/body-hair/material.mjs';
import { readBodyHair, readShaving } from '../src/body-hair/recipe.mjs';
import { curve, random } from '../src/body-hair/scatter.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const skinOf = human => human.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
const layersOf = human => skinOf(human).children.filter(mesh => mesh.material?.name === 'Body_hair');
const tuft = grow => definePlugin({ id: 'tuft', install: context => growHair(context, { grow }) });
// How far each root is from its place on the skin as it is drawn, in millimetres.
function rootsOff(human, hairs, skin = skinOf(human)) {
  const corner = new Vector3(), place = new Vector3(), at = new Vector3(), root = new Vector3(), { bones, boneInverses } = skin.skeleton, out = [];
  human.root.updateMatrixWorld(true);
  for (let i = 0; i < hairs.count; i += 11) {
    place.set(0, 0, 0);
    root.set(0, 0, 0);
    for (let k = 0; k < 3; k++) place.addScaledVector(skin.getVertexPosition(hairs.corners[3 * i + k], corner), hairs.share[3 * i + k]);
    for (let j = 0; j < 4; j++) {
      const bone = hairs.joints[4 * i + j];
      root.addScaledVector(at.fromArray(hairs.root, 3 * i).applyMatrix4(skin.bindMatrix).applyMatrix4(boneInverses[bone]).applyMatrix4(bones[bone].matrixWorld), hairs.weights[4 * i + j]);
    }
    out.push(1000 * root.applyMatrix4(skin.bindMatrixInverse).distanceTo(place));
  }
  return Math.max(...out);
}
const anywhere = () => ({ density: 5, length: 10, width: .06, flow: new Vector3(0, -1, 0) });

test('a recipe for body hair and shaving says what is wrong with it', () => {
  assert.equal(readBodyHair(undefined, 'male'), null);
  for (const [given, reason] of [[1.2, /amount from 0 to 1/], [{ legs: -1 }, /legs/], [{ tail: 1 }, /Unknown field of bodyHair tail/], [{ color: 'brown' }, /#rrggbb/], ['some', /object/]]) assert.throws(() => readBodyHair(given, 'female'), reason);
  for (const [given, reason] of [[{ head: 1 }, /Unknown area of shaving head/], [{ legs: -1 }, /days/], [{ legs: { burn: 2 } }, /burn/], [{ legs: { density: 1 } }, /density/], [4, /object/]]) assert.throws(() => readShaving(given), reason);
  const some = readBodyHair(.5, 'male'), more = readBodyHair({ amount: .5, back: 1 }, 'male');
  assert.equal(more.back, 1);
  for (const area of hairAreas) if (area !== 'back') assert.equal(some[area], more[area]);
  assert.ok(shavingAreas.includes('face') && !hairAreas.includes('face'));
});

test('hair spreads from the places where it comes first', () => {
  let last = 0;
  for (let amount = 0; amount <= 1; amount += .05) {
    const first = coverAt(.95, amount), late = coverAt(.4, amount);
    assert.ok(first >= late && first >= last);
    last = first;
  }
  assert.equal(coverAt(.95, 0), 0);
  assert.equal(coverAt(0, 1, 1), 0);
});

test('shaved hair grows back by the day, and skipped spots keep longer hair', () => {
  const mean = (days, missed) => {
    const next = random(3);
    let sum = 0;
    for (let i = 0; i < 400; i++) sum += afterRazor({ days, missed }, 'legs', 20, .8, next, .1).length / 400;
    return sum;
  };
  assert.ok(mean(0, 0) < .2 && mean(3, 0) > mean(0, 0) && mean(14, 0) > 2 * mean(3, 0));
  assert.ok(mean(1, .6) > 2 * mean(1, 0));
});

test('fewer hairs are drawn from further off, the fine ones first', () => {
  assert.equal(keptAt(.0002), 4);
  let last = 4;
  for (let pixel = 1e-4; pixel < .02; pixel *= 1.1) {
    const kept = keptAt(pixel);
    assert.ok(kept <= last + 1e-9 && last - kept < .6 && kept >= .2);
    last = kept;
  }
});

test('without body hair a figure has no layer, and a hook gets one of its own', () => {
  const base = syntheticHuman(), plain = assembleHuman(base, { level: 'preview' }), seen = new Set();
  assert.equal(layersOf(plain).length, 0);
  assert.ok(!plain.plugins.has('body-hair'));
  const human = assembleHuman(base, { level: 'preview' }, { plugins: [tuft(spot => {
    seen.add(spot.limb.kind);
    return spot.limb.kind === 'leg' && spot.side > 0 ? anywhere() : null;
  })] }), [layer] = layersOf(human), { hairs } = human.plugins.get('tuft');
  assert.ok(hairs.count > 50 && seen.has('arm') && seen.has('leg'));
  for (let i = 0; i < hairs.count; i++) assert.ok(hairs.root[3 * i] > 0);
  assert.equal(layer.material.map, null);
  assert.equal(layer.skeleton, human.skeleton);
  let freed = 0;
  for (const thing of [layer.geometry, layer.material]) thing.addEventListener('dispose', () => freed++);
  human.dispose();
  assert.equal(freed, 2);
  plain.dispose();
  assert.throws(() => assembleHuman(base, {}, { plugins: [definePlugin({ id: 'odd', install: context => growHair(context, { grow: 3 }) })] }), /grow as a function/);
});

test('a curl keeps its root and never outgrows its hair', () => {
  const at = [0, 0, 0], before = [0, 0, 0];
  for (const curl of [0, .4, 1]) for (const lift of [0, .5, 1]) {
    assert.deepEqual(curve(0, .02, lift, .3, curl, .4, at).map(Math.abs), [0, 0, 0]);
    let length = 0;
    for (let s = .02; s <= 1.0001; s += .02) {
      before.splice(0, 3, ...at);
      curve(s, .02, lift, .3, curl, .4, at);
      length += Math.hypot(...at.map((x, i) => x - before[i]));
      assert.ok(at[1] > -.0005);
    }
    assert.ok(length < .034, curl + ' ' + lift + ' ' + length);
  }
});

const folder = process.env.HUMAN_BASES, files = folder ? (await readdir(folder)).filter(name => /^(female|male)_base\.glb$/.test(name)) : [];
for (const file of files) test('hair on the body of ' + file, async () => {
  const base = await loadHuman(join(folder, file)), family = file.split('_')[0], recipe = { level: 'preview', bodyHair: Object.fromEntries([...hairAreas, 'down'].map(area => [area, 1])) };
  const human = assembleHuman(base, recipe), skin = skinOf(human), layers = layersOf(human), { hairs } = human.plugins.get('body-hair');
  assert.equal(layers.length, 1);
  const { geometry, material } = layers[0], joint = name => human.skeleton.bones.findIndex(bone => bone.name === name), at = name => new Vector3().setFromMatrixPosition(human.skeleton.boneInverses[joint(name)].clone().invert());
  assert.ok(hairs.count > 60000 && hairs.count <= 110000);
  assert.ok(!Object.values(material).some(value => value?.isTexture));
  const bytes = Object.values(geometry.attributes).reduce((sum, { array }) => sum + array.byteLength, 0);
  assert.ok(bytes < 4.2e6, bytes + ' bytes');

  // The pelvis is bare at any amount: the trunk below the waist, and the top of the inner thigh.
  const hip = at('thigh_l'), knee = at('calf_l'), waist = hip.y + .195 * (at('upperarm_l').y - hip.y), bare = hip.clone().lerp(knee, .36), names = human.skeleton.bones.map(bone => bone.name);
  const trunk = names.map(name => /^(pelvis|spine|butt|glute)/.test(name));
  const { position, uv, skinIndex, skinWeight } = skin.geometry.attributes;
  let nails = 0, palms = 0;
  const back = at('index_01_l').sub(at('pinky_01_l')).cross(at('middle_01_l').sub(at('hand_l'))).normalize();
  for (let i = 0; i < hairs.count; i++) {
    const [x, y, z] = hairs.root.subarray(3 * i, 3 * i + 3);
    let core = 0;
    for (let j = 0; j < 4; j++) if (trunk[hairs.joints[4 * i + j]]) core += hairs.weights[4 * i + j];
    if (core > .5) assert.ok(y > waist, 'hair on the trunk at ' + [x, y, z]);
    if (Math.abs(x) < .6 * hip.x && y < waist) assert.ok(y < bare.y, 'hair between the legs at ' + [x, y, z]);
    // No hair leaves its triangle.
    if (i % 97) continue;
    const share = hairs.share.subarray(3 * i, 3 * i + 3);
    assert.ok(share.every(v => v >= 0) && Math.abs(share[0] + share[1] + share[2] - 1) < 1e-5);
  }
  const finger = names.map(name => /^(index|middle|ring|pinky)_0\d_l$/.test(name)), n = new Vector3(), end = names.map(name => /_03_l$/.test(name));
  for (let i = 0; i < hairs.count; i++) {
    let on = 0, last = 0;
    for (let j = 0; j < 4; j++) {
      if (finger[hairs.joints[4 * i + j]]) on += hairs.weights[4 * i + j];
      if (end[hairs.joints[4 * i + j]]) last += hairs.weights[4 * i + j];
    }
    if (on > .9 && n.fromArray(hairs.normal, 3 * i).dot(back) < 0) palms++;
    if (last > .95) nails++;
  }
  assert.equal(palms, 0);
  assert.equal(nails, 0);

  // An exporter gets the same hairs as curves.
  const { meshes } = describeFigure(human, { include: mesh => mesh === skin }), sets = meshes[0].strands;
  assert.ok(sets.reduce((sum, { counts }) => sum + counts.length, 0) >= hairs.count);
  // Their roots stay on the skin in a pose, and none is drawn out: one that
  // bows is a little longer than it grew. A hair has
  // four joints, so that a few in the armpit, where more of them meet, lie further off.
  human.setPose({ joints: { shoulder_l: { raise: 80 }, elbow_l: { flex: 60 }, knee_r: { flex: 50 } } });
  human.root.updateMatrixWorld(true);
  const posed = describeFigure(human, { include: mesh => mesh === skin }).meshes[0].strands.slice(-2), corner = new Vector3(), root = new Vector3(), tip = new Vector3();
  const off = [];
  let hair = 0, over = 0;
  for (const { counts, points } of posed) for (let i = 0, start = 0; i < counts.length; start += counts[i++], hair++) {
    if (hair % 53) continue;
    root.set(0, 0, 0);
    for (let k = 0; k < 3; k++) root.addScaledVector(skin.getVertexPosition(hairs.corners[3 * hair + k], corner).applyMatrix4(skin.matrixWorld), hairs.share[3 * hair + k]);
    off.push(root.distanceTo(corner.fromArray(points, 3 * start)));
    over = Math.max(over, corner.distanceTo(tip.fromArray(points, 3 * (start + counts[i] - 1))) - 1.3 * hairs.length[hair]);
  }
  assert.equal(hair, hairs.count);
  off.sort((a, b) => a - b);
  assert.ok(off[Math.floor(.98 * off.length)] < .001 && off.at(-1) < .015, 'roots off the skin: ' + off.slice(-5));
  assert.ok(over < .0005, 'a hair ' + over + ' too long');
  human.dispose();

  // A chest that gives way to its weight, or swings, takes its hair along.
  const heavy = assembleHuman(base, { level: 'preview', chest: { size: .8, droop: .3 }, bodyHair: { chest: 1, down: 0 } }), chestHair = heavy.plugins.get('body-hair').hairs, upright = chestHair.root.slice();
  heavy.setPose({ root: { pitch: -90 } });
  assert.ok(chestHair.root.some((v, i) => Math.abs(v - upright[i]) > .015), 'the chest has not moved');
  assert.ok(rootsOff(heavy, chestHair) < 1.5, 'lying down: ' + rootsOff(heavy, chestHair));
  heavy.chest.settle({ motion: { load: { x: .6, y: -1.4, z: .5 } } });
  assert.ok(rootsOff(heavy, chestHair) < 1.5, 'in a swing: ' + rootsOff(heavy, chestHair));
  heavy.setPose({});
  assert.ok(chestHair.root.every((v, i) => Math.abs(v - upright[i]) < 1e-4));
  heavy.dispose();

  // Without hair the skin keeps its own colours, and gets them back afterwards.
  const shaven = assembleHuman(base, { level: 'preview', shaving: { face: { days: 1 }, legs: 3 } }), { stubble } = shaven.plugins.get('body-hair');
  assert.ok(stubble.count > 2000);
  const longest = stubble.length.reduce((a, b) => Math.max(a, b), 0);
  assert.ok(longest < .001, 'stubble of a day is ' + longest);
  assert.ok(shaven.plugins.get('body-hair').hairs.count > 1000, family + ' legs');
  shaven.dispose();
});

// Both are lit by the same function, which reads what each shader declares.
test('the shaders of hair on the head and on the body declare all they use', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long' }), head = human.lod[0].filter(mesh => mesh.name.includes('hair')).map(mesh => mesh.material);
  assert.ok(head.length);
  for (const material of [hairMaterial('#33221a'), ...head]) {
    const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { uniforms: {}, vertexShader, fragmentShader };
    material.onBeforeCompile(shader, {});
    let source = shader.fragmentShader.replace(/\/\/.*/g, ''), before;
    const used = new Set(source.match(/\bhair[A-Z]\w*/g)), declared = new Set();
    // Without what stands in brackets, commas part the names of a declaration.
    do source = (before = source).replace(/\([^()]*\)/g, ''); while (source !== before);
    for (const [, names] of source.matchAll(/\b(?:bool|int|float|vec[234]|mat[34]|sampler2D)\s+([^;{]+)/g)) for (const name of names.split(',')) declared.add(name.trim().split(/\W/)[0]);
    assert.ok(used.has('hairLobe'), material.name);
    assert.deepEqual([...used].filter(name => !declared.has(name)), [], material.name);
  }
  human.dispose();
});
