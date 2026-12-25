// Veins of the legs and swollen limbs: what a recipe may ask for, that nothing
// is paid without it, and that the skin keeps what people have.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, fittedPositions } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { legVeins, legVeinsFor } from '../src/physiology/vascular.mjs';
import { readSwelling } from '../src/physiology/swelling.mjs';
import { finish } from '../src/shared/pose-grid.mjs';
import { PARTS, skinLayers, skinSurface } from '../src/skin/layers.mjs';
import { skinTraits } from '../src/skin.mjs';

const { abs, hypot, max, min } = Math;

test('wrong amounts are refused by name', () => {
  assert.throws(() => skinTraits({ varicose: 2 }), /skin\.varicose from 0 to 1/);
  assert.throws(() => skinTraits({ spider_veins: 'many' }), TypeError);
  assert.throws(() => readSwelling({ feet: 1.2 }), /swelling\.feet from 0 to 1/);
  assert.throws(() => readSwelling({ knees: 1 }), /knees, not one of feet, hands/);
  assert.throws(() => readSwelling([]), TypeError);
  assert.equal(readSwelling({}), null);
  assert.equal(readSwelling({ feet: 0 }), null);
  assert.throws(() => legVeinsFor({ age: 40 }), /sex/);
  assert.throws(() => legVeinsFor({ age: 40, sex: 'male', pregnant: true }), /pregnant/);
});

test('typical veins grow with the years, and with what the surveys name', () => {
  for (const sex of ['female', 'male']) for (let age = 0, last = { varicose: 0, spider_veins: 0 }; age <= 110; age += 5) {
    const now = legVeinsFor({ age, sex });
    for (const name in now) assert.ok(now[name] >= last[name] && now[name] <= 1, sex + ' ' + age + ' ' + name);
    last = now;
  }
  const at = more => legVeinsFor({ age: 45, sex: 'female', ...more }), plain = at();
  assert.ok(at({ pregnant: true }).varicose > plain.varicose && at({ bmi: 34 }).varicose > plain.varicose && at({ standing: true }).varicose > plain.varicose);
  assert.ok(legVeinsFor({ age: 45, sex: 'male' }).varicose > plain.varicose && legVeinsFor({ age: 45, sex: 'male' }).spider_veins < plain.spider_veins);
});

const folder = process.env.HUMAN_BASES, skinOf = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name === 'Human_skin');
for (const file of folder ? (await readdir(folder)).filter(name => /_base\.glb$/.test(name)) : []) test(file, async t => {
  const base = await loadHuman(join(folder, file)), make = recipe => assembleHuman(base, { level: 'live', ...recipe }), plain = make({});
  const mesh = skinOf(plain), surface = skinSurface(mesh, mesh.skeleton), skin = { melanin: 1 };
  const veins = (varicose, spider_veins, seed = 5) => finish(legVeins(surface, { varicose, spider_veins }, { seed, skin }));

  await t.test('without them nothing changes', () => {
    const none = make({ skin: { varicose: 0, spider_veins: 0 }, swelling: { feet: 0, hands: 0 } }), other = skinOf(none);
    assert.equal(other.material.customProgramCacheKey(), mesh.material.customProgramCacheKey());
    assert.deepEqual(other.morphTargetDictionary, mesh.morphTargetDictionary);
    assert.deepEqual(fittedPositions(other), fittedPositions(mesh));
    assert.equal(veins(0, 0).length, 0);
    none.dispose();
  });

  await t.test('veins keep to the legs, their height and the steepness that a picture holds', () => {
    for (const [varicose, spider] of [[.3, 0], [0, .6], [1, 1]]) {
      const items = veins(varicose, spider), layers = skinLayers(surface, items, 1);
      assert.ok(items.length && layers.windows.length <= PARTS);
      const low = Array(6).fill(Infinity), high = Array(6).fill(-Infinity);
      for (const window of layers.windows) layers.scan(window, 192, (_, out) => out.forEach((v, k) => {
        low[k] = min(low[k], v);
        high[k] = max(high[k], v);
      }));
      assert.ok([...low, ...high].every(Number.isFinite) && low.every(v => v >= 0));
      assert.ok(high[3] < .003 && (!varicose || high[3] > .0003), 'height ' + high[3]);
      for (const { spots } of items) for (const [x, y] of spots) assert.ok(abs(x) > .02 && y < 1.05 && y > 0);
    }
  });

  await t.test('a leg gets worse and does not change, and one is worse than the other', () => {
    const start = item => item.spots[0].slice(0, 3).map(v => v.toFixed(3)).join(), few = veins(.3, 0), many = veins(1, 0);
    assert.ok(few.length < .7 * many.length);
    assert.notEqual(start(few[0]), start(veins(.3, 0, 6)[0]));
    const sides = [1, -1].map(way => veins(.5, 0).filter(({ spots }) => way * spots[0][0] > 0).length);
    assert.notEqual(...sides);
  });

  await t.test('swelling adds to the skin, leaves the soles and keeps the fingers apart', () => {
    const swollen = make({ swelling: { feet: 1, hands: 1 } });
    for (const level of [0, 1]) {
      const [a, b] = [plain, swollen].map(figure => fittedPositions(skinOf(figure, level))), { joints } = surface;
      let sole = [Infinity, Infinity], most = 0;
      for (let i = 0; i < a.length; i += 3) {
        sole = [min(sole[0], a[i + 1]), min(sole[1], b[i + 1])];
        const moved = hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]);
        most = max(most, moved);
        if (a[i + 1] < .004) assert.ok(moved < .0012, 'the sole moved by ' + moved);
        if (a[i + 1] > joints.get('calf_l').y && abs(a[i]) < .35) assert.equal(moved, 0);
      }
      assert.ok(abs(sole[0] - sole[1]) < 1e-6);
      assert.ok(most > .008 && most < .014, 'most ' + most);
      // The skin of two neighbours comes closer and never meets.
      const { skinIndex, skinWeight } = skinOf(plain, level).geometry.attributes, { bones } = mesh.skeleton, names = ['index', 'middle', 'ring', 'pinky'].map(name => new RegExp(`^${name}_0[23]_l$`));
      const fingers = names.map(name => Array.from({ length: skinIndex.count }, (_, i) => i).filter(i => [0, 1, 2, 3].some(k => skinWeight.getComponent(i, k) > .8 && name.test(bones[skinIndex.getComponent(i, k)].name))));
      for (let f = 0; f < 3; f++) {
        const gap = points => {
          let least = Infinity;
          for (const i of fingers[f]) for (const j of fingers[f + 1]) least = min(least, hypot(points[3 * i] - points[3 * j], points[3 * i + 1] - points[3 * j + 1], points[3 * i + 2] - points[3 * j + 2]));
          return least;
        };
        assert.ok(gap(b) > .4 * gap(a), 'fingers ' + f + ' of level ' + level + ': ' + [gap(a), gap(b)]);
      }
    }
    swollen.dispose();
  });
  plain.dispose();
});

const child = folder && (await readdir(folder)).find(name => /^child_\d+\.glb$/.test(name));
if (child) test('a child can have swollen hands, and lets go of everything after', async () => {
  const base = await loadChild(join(folder, child)), [plain, swollen] = [{}, { swelling: { feet: 1, hands: 1 } }].map(recipe => assembleChild(base, { level: 'live', ...recipe }));
  const [a, b] = [plain, swollen].map(figure => fittedPositions(skinOf(figure))), most = a.reduce((far, v, i) => max(far, abs(v - b[i])), 0);
  assert.ok(most > .002 && most < .008, 'most ' + most);
  plain.dispose();
  swollen.dispose();
});
