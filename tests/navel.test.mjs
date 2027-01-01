// The navel on both real bases. Set HUMAN_BASES to their folder.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, contract } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { describeFigure } from 'parametric-human/export';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from 'parametric-human/population/bodies';
import { samplePeople } from 'parametric-human/population';
import { fittedPositions } from '../src/garment.mjs';
import { navelShape, readNavel } from '../src/navel.mjs';
import { navelOf, navelRates } from '../src/population/navels.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { skinFields } from '../src/skin/fields.mjs';

const { ranges } = contract.navel, folder = process.env.HUMAN_BASES, wardrobe = ['basic_shorts'];

test('a navel takes known traits within their ranges, or false', () => {
  const base = syntheticHuman(), make = navel => () => assembleHuman(base, { navel }).dispose();
  assert.throws(make({ piercing: 1 }), /Unknown navel trait piercing/);
  assert.throws(make({ button: -.1 }), /navel.button from 0 to 1/);
  assert.throws(make({ hood: 1.1 }), /navel.hood from -1 to 1/);
  assert.throws(make([1]), /object of traits/);
  make({})();
  make(false)();
  assert.equal(readNavel(false), null);
});

test('weight makes a navel deeper, wider and lower, and slack skin brings the fold down', () => {
  const plain = readNavel(), slim = navelShape(plain), heavy = navelShape(plain, { fat: 1 }), old = navelShape(plain, { slack: 1 });
  assert.ok(heavy.depth > slim.depth + 3 && heavy.shift < slim.shift && heavy.a > slim.a);
  assert.ok(old.hood > slim.hood && old.shift < slim.shift && old.a / old.b > slim.a / slim.b);
});

test('sampled navels follow the surveys', () => {
  for (const sex of ['female', 'male']) {
    const all = samplePeople({ count: 600, sex, seed: 4 }).map(person => ({ person, navel: appearanceOf(person).navel }));
    for (const { navel } of all) assert.ok(readNavel(navel));
    const out = all.filter(({ navel }) => navel.button >= .5).length / all.length;
    assert.ok(out > .08 && out < .16, `${sex}: ${out} stand out`);
    const across = list => list.filter(({ navel }) => navel.aspect < -.25 && navel.button < .5).length / list.length;
    const bmi = ({ person }) => person.dimensions.bmi, [light, heavy] = [all.filter(a => bmi(a) < 24), all.filter(a => bmi(a) > 30)];
    assert.ok(across(heavy) > across(light), `${sex}: ${across(light)} of the light and ${across(heavy)} of the heavy lie across`);
    const rates = Object.values(navelRates({ sex, age: 80, bmi: 45 }));
    assert.ok(Math.abs(rates.reduce((a, b) => a + b) - 1) < 1e-9 && rates.every(r => r > 0));
  }
  const [person] = samplePeople({ count: 1, seed: 9 });
  assert.deepEqual(appearanceOf(person).navel, appearanceOf(person).navel);
});

test('most raised navels stay close to the skin, and large round navels have more hood', () => {
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  for (const sex of ['female', 'male']) {
    const all = Array.from({ length: 10_000 }, (_, hash) => navelOf({ sex, age: 40, bmi: 24 }, hash));
    const raised = all.map(({ button }) => button).filter(button => button >= .5);
    const full = raised.filter(button => button > .85).length / all.length;
    const average = mean(raised);
    assert.ok(average >= .55 && average <= .62, sex + ': mean raised button ' + average);
    assert.ok(full >= .02 && full <= .03, sex + ': ' + full + ' stand fully out');
    assert.ok(raised.filter(button => button <= .65).length > .65 * raised.length, sex + ': most raised navels stay close to the skin');

    const round = all.filter(({ aspect, button }) => Math.abs(aspect) <= .25 && button < .5);
    const averageHood = group => mean(group.map(({ hood }) => hood));
    const large = averageHood(round.filter(({ size }) => size >= .6));
    const typical = averageHood(round.filter(({ size }) => Math.abs(size) <= .15));
    assert.ok(large > typical + .08, sex + ': mean hood ' + large + ' for large and ' + typical + ' for typical round navels');
  }
});

const skinOf = human => human.lod[0].find(m => m.material.name === contract.asset.materials.skin);

// The vertex of the base in the middle of the navel. The picture of the skin does not move with it.
const middles = new WeakMap();
function middleOf(base, make) {
  if (!middles.has(base)) {
    const plain = make(false), { geometry: { attributes: { uv }, userData } } = skinOf(plain);
    let best = 1, at = 0;
    for (let i = 0; i < userData.sourceVertexCount; i++) {
      const d = Math.hypot(uv.getX(i) - .3805, uv.getY(i) - .4363);
      if (d < best) [best, at] = [d, i];
    }
    middles.set(base, at);
    plain.dispose();
  }
  return middles.get(base);
}

// The faces within `reach` metres of the navel: points, and faces turned against their normals.
function look(human, at, reach = .034) {
  const mesh = skinOf(human), { index, attributes: { uv, normal } } = mesh.geometry, points = fittedPositions(mesh);
  const c = points.slice(3 * at, 3 * at + 3), near = new Set(), p = i => [0, 1, 2].map(k => 1000 * (points[3 * i + k] - c[k])), picture = [];
  for (let i = 0; i < uv.count; i++) if (Math.hypot(points[3 * i] - c[0], points[3 * i + 1] - c[1]) < reach && Math.abs(points[3 * i + 2] - c[2]) < .04) near.add(i);
  let turned = 0, area = 0, longest = 0;
  for (let f = 0; f < index.count; f += 3) {
    const t = [0, 1, 2].map(k => index.getX(f + k));
    if (!t.every(i => near.has(i))) continue;
    const [a, b, d] = t.map(p), u = b.map((v, k) => v - a[k]), v = d.map((w, k) => w - a[k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], size = Math.hypot(...n) / 2;
    area += size;
    const far = Math.hypot(...[0, 1].map(k => t.reduce((sum, i) => sum + p(i)[k], 0) / 3));
    if (far > 16 && far < 32) {
      const [x, y] = [1, 2].map(k => [uv.getX(t[k]) - uv.getX(t[0]), uv.getY(t[k]) - uv.getY(t[0])]);
      picture.push(Math.abs(x[0] * y[1] - x[1] * y[0]) / size);
    }
    // Further out the base has long faces of its own.
    if (t.every(i => Math.hypot(...p(i).slice(0, 2)) < 21)) longest = Math.max(longest, Math.hypot(...u));
    if (t.reduce((sum, i) => sum + n[0] * normal.getX(i) + n[1] * normal.getY(i) + n[2] * normal.getZ(i), 0) < 0) turned += size;
  }
  return { mesh, points, near, p, picture: picture.sort((a, b) => a - b), turned: turned / area, longest, depth: Math.max(...[...near].map(i => p(i)[2])) - Math.min(...[...near].map(i => p(i)[2])) };
}

for (const sex of folder ? ['female', 'male'] : []) test(`navels of every kind on the ${sex} base`, async t => {
  const base = await loadHuman(join(folder, sex + '_base.glb')), make = (navel, more) => assembleHuman(base, { family: sex, wardrobe, navel, ...more }), middle = middleOf(base, make), around = human => look(human, middle);
  await t.test('holds at the ends of every trait and on every build', () => {
    const ends = Object.entries(ranges).flatMap(([name, range]) => range.filter(Boolean).map(v => ({ [name]: v })));
    const bodies = [{}, { morphs: { weight: 1, body_fat_soft: 1 }, age: 80 }, { morphs: { weight: -1, muscle: 1 } }], carrying = weeks => ({ pregnancy: weeks, age: 30 }), slit = { aspect: -1, hood: 1, depth: 1, height: -1 };
    const cases = [...ends.map(navel => [navel, {}]), ...bodies.flatMap(body => [{}, { aspect: 1, hood: 1, bar: 1, size: 1 }, slit, { button: 1, size: 1, height: 1 }].map(navel => [navel, body])),
      ...[{}, { aspect: 1, hood: 1, bar: 1, size: 1 }, { button: 1, size: 1, height: 1 }].map(navel => [navel, carrying(38)]),
      [slit, carrying(20)], [slit, carrying(30)]];
    for (const [navel, more] of cases) {
      const human = make(navel, more), { mesh, turned, longest, depth, near } = around(human), name = JSON.stringify([navel, more]);
      for (const i of near) for (const a of ['position', 'normal', 'color']) for (const k of [0, 1, 2]) assert.ok(Number.isFinite(mesh.geometry.attributes[a].getComponent(i, k)), name);
      assert.ok(turned < .02, `${name}: ${(100 * turned).toFixed(1)} % of the skin is inside out`);
      assert.ok(longest < 11, `${name}: a face is ${longest.toFixed(1)} mm long`);
      assert.ok(depth > 3, `${name}: only ${depth.toFixed(1)} mm deep`);
      human.dispose();
    }
  });
  await t.test('a fold hangs over the opening', () => {
    const human = make({ aspect: .8, hood: 1 }), { mesh, near } = around(human), { normal } = mesh.geometry.attributes;
    assert.ok([...near].filter(i => normal.getZ(i) < -.2).length > 10, 'skin that faces back');
    human.dispose();
  });
  await t.test('the picture of the skin is not stretched round it', () => {
    for (const navel of [{ size: 1 }, { aspect: -.8, size: .6, hood: .8 }, { button: 1 }]) {
      const human = make(navel), { picture } = around(human), share = f => picture[Math.floor(f * picture.length)];
      assert.ok(share(.05) > .4 * share(.5) && share(.95) < 2 * share(.5), `${JSON.stringify(navel)}: from ${share(.05) / share(.5)} to ${share(.95) / share(.5)} of the usual scale`);
      human.dispose();
    }
  });
  await t.test('the cup keeps its pigment, clothes leave the skin alone and every figure has the same vertices', () => {
    const dark = { level: 'preview', skinHex: '#4f3222', age: 66 }, covered = { wardrobe: ['long_sleeve', 'jeans'] };
    const [bare, plain, dressed, flat] = [make({}, dark), make(false, dark), make({}, covered), make(false, covered)];
    const at = human => skinOf(human).geometry.attributes.position;
    assert.equal(at(bare).count, at(plain).count);
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    assert.ok(same(at(dressed).array, at(flat).array));
    assert.ok(!same(at(bare).array, at(plain).array));
    // Light is blocked at the floor, but the pigment itself stays close to
    // the surrounding skin. The outer roll still catches reflections.
    const before = skinOf(plain).geometry.attributes, { attributes } = skinOf(bare).geometry;
    assert.deepEqual(Object.keys(attributes).sort(), Object.keys(before).sort());
    const { color } = attributes, [now, was] = [bare, plain].map(human => skinFields(skinOf(human)));
    let deep = 0, rim = 0;
    for (let i = 0; i < color.count; i++) {
      assert.equal(now.spots.get(i), was.spots.get(i), 'sun spots stay in place');
      const weight = now.chart.get(i, 2);
      if (now.shade.get(i) > .5 && was.shade.get(i) < .1) {
        deep++;
        for (let k = 0; k < 3; k++) assert.ok(color.getComponent(i, k) >= .8 * before.color.getComponent(i, k), 'no shadow in the pigment');
        assert.ok(weight > 0 && now.chart.get(i, 1) > 4, 'the wall has its own coordinates');
      }
      if (now.chart.get(i, 1) > 4 && weight > 0 && weight < .5) {
        rim++;
        assert.ok(now.shade.get(i) < .1, 'light reaches the outer roll');
      }
    }
    assert.ok(deep > 0 && rim > 0);
    for (const human of [bare, plain, dressed, flat]) human.dispose();
  });
  await t.test('film gets the whole form as one closed surface, without the shade of the screen', () => {
    const human = make({}, { level: 'preview' }), figure = describeFigure(human), part = figure.meshes.find(m => m.name.startsWith('LOD0_body'));
    assert.ok(part, 'the body is exported');
    assert.ok(figure.bounds.flat().every(Number.isFinite), 'every corner of a face exists');
    const { position } = part, count = position.length / 3, near = new Set();
    assert.ok(new Set([...part.index, ...part.covered ?? []]).size === count && part.normal.length === position.length && part.uv[0].length === 2 * count, 'only the corners in use');
    for (let i = 0; i < count; i++) if (Math.hypot(...[0, 1, 2].map(k => position[3 * i + k] - position[3 * middle + k])) < .03) near.add(i);
    const edges = new Map();
    for (let f = 0; f < part.index.length; f += 3) for (let k = 0; k < 3; k++) {
      const a = part.index[f + k], b = part.index[f + (k + 1) % 3];
      if (near.has(a) && near.has(b)) edges.set(a + ' ' + b, 1);
    }
    for (const key of edges.keys()) assert.ok(edges.has(key.split(' ').reverse().join(' ')), 'an open edge at ' + key);
    assert.ok(edges.size > 3000);
    human.dispose();
  });
});

const childFiles = folder && existsSync(folder) ? readdirSync(folder).filter(file => /^child_.*\.glb$/.test(file)).sort() : [];
test('children have no navel to shape', { skip: childFiles.length === 0 }, async t => {
  const { loadChild } = await import('parametric-human/node');
  let defaultBase;
  for (const file of childFiles) await t.test(file, async () => {
    const base = await loadChild(join(folder, file));
    for (const navel of [{}, { depth: 1 }, false]) assert.throws(() => assembleChild(base, { navel }), /navel/);
    if (file === 'child_07.glb') defaultBase = base;
  });
  if (defaultBase) {
    const child = assembleChild(defaultBase);
    assert.equal(child.lod[0].some(mesh => mesh.geometry.userData.filmIndex), false);
    child.dispose();
  }
});
