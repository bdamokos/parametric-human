import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Color } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from '../src/population/appearance.mjs';
import { markRates, marksOf } from '../src/population/marks.mjs';
import { skinDefaults, skinTraits } from '../src/skin.mjs';
import { skinLayers, skinSurface } from '../src/skin/layers.mjs';
import { paintedSkin } from '../src/skin/film.mjs';
import { paintConditions, paintMarks, skinConditions, skinMarkIds } from '../src/skin/marks.mjs';
import { frameAt, middlePlaces, pairedPlaces } from '../src/skin/places.mjs';
import { pigments } from '../src/skin/tone.mjs';
import { veinLines } from '../src/skin/veins.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const named = 'healed_self_harm_scars';

test('marks reject what they cannot place or draw', () => {
  const mark = (fields, error) => assert.throws(() => skinTraits({ marks: [fields] }), error);
  mark({ id: 'tattoo' }, /not one of port_wine_stain/);
  mark({ id: 'keloid', at: 'nowhere' }, /not one of forehead/);
  mark({ id: 'keloid', at: 'jaw', side: 'l' }, /left, right/);
  mark({ id: 'keloid', at: 'chin', side: 'left' }, /middle/);
  mark({ id: 'keloid', wide: 3 }, /Unknown field/);
  mark({ id: 'keloid', size: 0 }, RangeError);
  mark({ id: 'keloid', shift: [1] }, RangeError);
  assert.throws(() => skinTraits({ marks: {} }), TypeError);
});

test('sampled people carry marks as often as the surveys say, and keep them', () => {
  const groups = [['female', 23, 1], ['male', 40, 3], ['female', 70, 5]], n = 4000;
  for (const [sex, age, tone] of groups) {
    const rates = markRates({ sex, age, tone }), found = Object.fromEntries(Object.keys(rates).map(name => [name, 0]));
    for (let i = 0; i < n; i++) {
      const skin = marksOf({ sex, age, tone }, Math.imul(i, 2654435761) >>> 0), ids = new Set((skin.marks ?? []).map(({ id }) => id));
      skinTraits(skin);
      for (const name in rates) if (skin[name] || ids.has(name) || (name === 'scar' && [...ids].some(id => id.endsWith('_scar')))) found[name]++;
    }
    for (const [name, share] of Object.entries(rates)) assert.ok(Math.abs(found[name] / n - share) < 4 * Math.sqrt(share * (1 - share) / n), `${name}: ${found[name] / n}, not ${share}`);
  }
  const person = { id: 'a', sex: 'male', age: 50 };
  assert.deepEqual(appearanceOf(person).skin, appearanceOf(person).skin);
});

test('only a recipe that names healed self-harm scars gets them, on an adult', () => {
  assert.ok(!skinConditions.includes(named) && !Object.hasOwn(skinDefaults, named));
  assert.deepEqual(skinDefaults.marks, []);
  assert.deepEqual(skinTraits().marks, []);
  for (const sex of ['female', 'male']) for (let age = 18; age < 90; age += 3) for (let id = 0; id < 60; id++) {
    assert.ok(!JSON.stringify(appearanceOf({ id, sex, age })).includes('self_harm'));
  }
  const skin = { marks: [{ id: named }] };
  assert.equal(skinTraits(skin).marks[0].id, named);
  const child = syntheticHuman();
  child.scene.userData.parametricHuman.stage = 'child';
  assert.throws(() => assembleHuman(child, { skin }, { registry: { variant() {}, get: () => ({ stage: 'child' }) } }), /adult/);
});

const folder = process.env.HUMAN_BASES;
if (folder) test('veins and marks on a real base', async t => {
  const base = await loadHuman(join(folder, 'male_base.glb')), human = assembleHuman(base, { level: 'live' });
  const mesh = human.lod[0].find(m => m.material.name === 'Human_skin'), surface = skinSurface(mesh, mesh.skeleton);
  await t.test('every place lies on the skin, on the side that its name says', () => {
    for (const name of [...middlePlaces, ...pairedPlaces.flatMap(name => [name + '_l', name + '_r'])]) {
      const { point, n, x, y } = frameAt(surface, name);
      if (/_l$/.test(name)) assert.ok(point.x > .01, name);
      if (/_r$/.test(name)) assert.ok(point.x < -.01, name);
      assert.ok(Math.abs(n.dot(x)) + Math.abs(n.dot(y)) + Math.abs(x.dot(y)) < 1e-6, name);
      let near = Infinity;
      for (let i = 0; i < surface.points.length; i += 3) near = Math.min(near, Math.hypot(surface.points[i] - point.x, surface.points[i + 1] - point.y, surface.points[i + 2] - point.z));
      assert.ok(near < .02, name + ' ' + near);
    }
  });
  await t.test('veins belong to the person, and the left side has its own', () => {
    const lines = seed => veinLines(surface, { amount: 1, seed }), key = list => list.map(({ points }) => points[0].toArray().map(x => x.toFixed(4)).join()).join(' ');
    const one = lines(1), hands = way => one.flatMap(({ points }) => points.filter(p => way * p.x > .3).map(p => way * p.x));
    assert.equal(key(one), key(lines(1)));
    assert.notEqual(key(one), key(lines(2)));
    assert.notDeepEqual(hands(1).slice(0, 30), hands(-1).slice(0, 30));
    assert.ok(veinLines(surface, { amount: .15, seed: 1 }).length < one.length / 2);
    for (const { points } of one) for (let i = 1; i < points.length; i++) assert.ok(points[i].distanceTo(points[i - 1]) < .025);
  });
  await t.test('everything at once fits the shader and stays in range', () => {
    const skin = { melanin: 2.8, blood: .2 }, items = [...paintMarks(surface, skinTraits({ marks: skinMarkIds.map(id => ({ id })) }).marks, { seed: 3, skin }), ...paintConditions(surface, Object.fromEntries(skinConditions.map(name => [name, 1])), { seed: 3, skin })];
    const { windows, scan } = skinLayers(surface, items);
    assert.ok(windows.length <= 12);
    const low = Array(6).fill(Infinity), high = Array(6).fill(-Infinity);
    for (const window of windows) scan(window, 128, (_, out) => out.forEach((x, k) => {
      low[k] = Math.min(low[k], x);
      high[k] = Math.max(high[k], x);
    }));
    assert.ok(low.concat(high).every(Number.isFinite));
    assert.ok(low[0] > -3 && low[3] > -.002 && high[3] < .006, low + ' / ' + high);
  });
  await t.test('plain skin pays nothing, and a scar keeps the brow away', () => {
    const key = figure => figure.lod[0].find(m => m.material.name === 'Human_skin').material.customProgramCacheKey(), scar = assembleHuman(base, { level: 'live', skin: { marks: [{ id: 'wide_scar', at: 'brow', side: 'left', size: 25 }] } });
    // Shaders that differ need keys that differ, or one figure draws with the program of another.
    assert.match(key(human), /\bskin(:|$)/);
    assert.notEqual(key(scar), key(human));
    assert.equal(human.skin.bald, null);
    const count = figure => figure.lod[0].find(m => m.material.name === 'Human_brow_fibres').geometry.index.count;
    assert.ok(count(scar) < .97 * count(human) && count(scar) > .5 * count(human));
    scar.dispose();
  });
  await t.test('a painted map lightens dark skin evenly, also where triangles meet', () => {
    const { uniforms } = human.skin, tone = pigments(new Color('#3a2219').toArray()), { point } = frameAt(surface, 'cheek_l');
    const pale = { spots: [[...point.toArray(), .03]], paint: (p, n, out) => { out[0] -= 1; } }, map = layers => paintedSkin(mesh, uniforms, layers, tone, { width: 1024 });
    const layers = skinLayers(surface, [pale]), bare = map(null), lit = map(layers), linear = v => new Color().setStyle(`rgb(${v},${v},${v})`).r, wanted = Math.exp(tone.filter[1]);
    let seen = 0, off = 0;
    layers.scan({ u: 0, v: 0, size: 1 }, 1024, (at, [melanin]) => {
      const [before, after] = [bare, lit].map(({ image, userData }) => linear(image.data[4 * at + 1]) * userData.factor[1]);
      if (!melanin || before < .02) return;
      seen++;
      if (Math.abs(after / before / wanted - 1) > .06) off++;
    });
    assert.ok(seen > 500 && off < .01 * seen, `${off} of ${seen} texels are off`);
  });
  human.dispose();
});
