// The navel on both real bases. Set HUMAN_BASES to their folder.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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
import { navelRates } from '../src/population/navels.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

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
    const bodies = [{}, { morphs: { weight: 1, body_fat_soft: 1 }, age: 80 }, { morphs: { weight: -1, muscle: 1 } }];
    const cases = [...ends.map(navel => [navel, {}]), ...bodies.flatMap(body => [{}, { aspect: 1, hood: 1, bar: 1, size: 1 }, { aspect: -1, hood: 1, depth: 1, height: -1 }, { button: 1, size: 1, height: 1 }].map(navel => [navel, body]))];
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
      assert.ok(share(.05) > .5 * share(.5) && share(.95) < 2 * share(.5), `${JSON.stringify(navel)}: from ${share(.05) / share(.5)} to ${share(.95) / share(.5)} of the usual scale`);
      human.dispose();
    }
  });
  await t.test('clothes over it leave the skin alone, and every figure has the same vertices', () => {
    const [bare, plain, dressed, flat] = [make({}), make(false), make({}, { wardrobe: ['long_sleeve', 'jeans'] }), make(false, { wardrobe: ['long_sleeve', 'jeans'] })];
    const at = human => around(human).mesh.geometry.attributes.position;
    assert.equal(at(bare).count, at(plain).count);
    assert.deepEqual(at(dressed).array, at(flat).array);
    assert.notDeepEqual(at(bare).array, at(plain).array);
    for (const human of [bare, plain, dressed, flat]) human.dispose();
  });
  await t.test('film gets the whole form as one closed surface, without the shade of the screen', () => {
    const human = make({}, { level: 'preview' }), figure = describeFigure(human), part = figure.meshes.find(m => m.name.startsWith('LOD0_body'));
    assert.ok(part, 'the body is exported');
    assert.ok(figure.bounds.flat().every(Number.isFinite), 'every corner of a face exists');
    const { position } = part, count = position.length / 3, near = new Set();
    assert.ok(count < 18000 && part.normal.length === position.length && part.uv[0].length === 2 * count, 'only the corners in use');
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

test('children have no navel to shape', { skip: !folder || !existsSync(join(folder, 'child_07.glb')) }, async () => {
  const { loadChild } = await import('parametric-human/node'), base = await loadChild(join(folder, 'child_07.glb'));
  for (const navel of [{}, { depth: 1 }, false]) assert.throws(() => assembleChild(base, { navel }), /navel/);
  const child = assembleChild(base);
  assert.equal(child.lod[0].some(mesh => mesh.geometry.userData.openColor || mesh.geometry.userData.filmIndex), false);
  child.dispose();
});
