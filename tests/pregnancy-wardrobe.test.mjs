// Clothes over a pregnant belly: the cloth lies outside the skin all round the
// front, on both bases and in every build.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createTouch } from 'parametric-human/solvers';
import { fittedPositions } from '../src/garment.mjs';
import { armTest } from '../src/wardrobe/patterns.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { abs, atan2, ceil, hypot, max, min, PI } = Math, step = .012, turns = 72;

// Distance from an upright axis through the hips by angle and height, outermost layer.
function outline(points, index, z, low, rows, skip = () => false) {
  const out = new Float64Array(rows * turns);
  const at = i => [atan2(points[3 * i], points[3 * i + 2] - z) * turns / (2 * PI), (points[3 * i + 1] - low) / step, hypot(points[3 * i], points[3 * i + 2] - z)];
  for (let k = 0; k < index.length; k += 3) {
    if (skip(index[k]) || skip(index[k + 1]) || skip(index[k + 2])) continue;
    const a = at(index[k]), b = at(index[k + 1]), c = at(index[k + 2]);
    for (const v of [b, c]) if (abs(v[0] - a[0]) > turns / 2) v[0] += turns * Math.sign(a[0] - v[0]);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (abs(area) < 1e-9) continue;
    for (let j = max(0, ceil(min(a[1], b[1], c[1]))); j <= min(rows - 1, max(a[1], b[1], c[1])); j++) {
      for (let i = ceil(min(a[0], b[0], c[0])); i <= max(a[0], b[0], c[0]); i++) {
        const u = ((i - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (j - a[1])) / area, v = ((b[0] - a[0]) * (j - a[1]) - (i - a[0]) * (b[1] - a[1])) / area;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        const cell = j * turns + (i + turns) % turns;
        out[cell] = max(out[cell], a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]));
      }
    }
  }
  return out;
}

// The least room between skin and clothes over the front of the belly, in metres,
// and the share of it without any cloth.
export function room(human, level = 0) {
  const at = name => human.bones[name].getWorldPosition(human.bones[name].position.clone());
  const hip = at('thigh_l'), low = hip.y + .01, rows = ceil((at('spine_03').y - low) / step), skinName = contract.asset.materials.skin;
  const meshes = human.lod[level], body = meshes.find(mesh => mesh.material.name === skinName), arm = armTest(human, body);
  const skin = outline(fittedPositions(body), (body.geometry.userData.fullIndex ?? body.geometry.index).array, hip.z, low, rows, arm);
  const cloth = new Float64Array(rows * turns);
  for (const mesh of meshes) if (/^Garment_(top|bottom|outerwear)/.test(mesh.material.name)) {
    outline(fittedPositions(mesh), mesh.geometry.index.array, hip.z, low, rows, armTest(human, mesh)).forEach((r, i) => { cloth[i] = max(cloth[i], r); });
  }
  let least = Infinity, bare = 0, all = 0, where;
  for (let j = 0; j < rows; j++) for (let i = -13; i <= 13; i++) {
    const cell = j * turns + (i + turns) % turns;
    if (!skin[cell]) continue;
    all++;
    if (!cloth[cell]) bare++;
    else if (cloth[cell] - skin[cell] < least) { least = cloth[cell] - skin[cell]; where = [i * 5, low + j * step - hip.y]; }
  }
  return { least, bare: bare / all, where, cloth, low, rows, z: hip.z };
}

const light = { level: 'crowd' };
const folder = process.env.HUMAN_BASES, jeans = maternity => ({ id: 'jeans', maternity });
const women = {
  default: [['wrap_dress'], ['basic_top', jeans('over_bump')], ['basic_top', jeans('under_bump')], [{ id: 'blazer', maternity: 'open' }, 'a_line_skirt']],
  lean: [['basic_top', 'jeans'], ['shift_dress']], soft: [['oxford_shirt', 'chinos'], ['cardigan', 'pencil_skirt']], broad: [['shirt_dress'], ['hoodie', 'joggers']],
};
const name = part => typeof part === 'string' ? part : part.id + ' ' + part.maternity;
if (folder) for (const [family, weeks, builds] of [['female', 38, women], ['male', 34, { default: [['oxford_shirt', 'jeans'], ['hoodie', 'chinos'], ['blazer', 'trousers']] }]]) {
  let base;
  for (const [build, outfits] of Object.entries(builds)) for (const wardrobe of outfits) test(`${family} ${build} at ${weeks} weeks in ${wardrobe.map(name).join(' and ')}`, async t => {
    base ??= await loadHuman(join(folder, family + '_base.glb'));
    const human = assembleHuman(base, { ...light, pregnancy: weeks, age: 30, wardrobe, ...build !== 'default' && { build } }), found = [0, 1].map(level => room(human, level));
    human.dispose();
    for (const [level, { least, bare, where }] of found.entries()) {
      t.diagnostic(`LOD${level} ${(1000 * least).toFixed(1)} mm at ${where.map(v => v.toFixed(2))}, bare ${(100 * bare).toFixed(1)} %`);
    }
    for (const { least, bare } of found) assert.ok(least > 0 && bare < .01, found.map(({ least, bare, where }) => [least, bare, where].join(' ')).join(', '));
  });
}

test('each kind of garment knows its own ways to be worn', () => {
  const base = syntheticHuman(), wear = (id, maternity, pregnancy = 0) => assembleHuman(base, { ...light, pregnancy, wardrobe: [{ id, maternity }] }).dispose();
  for (const [id, good, bad] of [['jeans', 'under_bump', 'open'], ['trousers', 'over_bump', 'ruched'], ['pencil_skirt', 'over_bump', 'empire'], ['basic_top', 'ruched', 'over_bump'],
    ['oxford_shirt', 'relaxed', 'open'], ['blazer', 'open', 'under_bump'], ['jacket', 'relaxed', 'ruched'], ['wrap_dress', 'empire', 'wide']]) {
    for (const value of [undefined, 'auto', 'none', good]) wear(id, value);
    assert.throws(() => wear(id, bad), { name: 'RangeError', message: /Expected maternity 'auto'/ });
  }
});

test('without a pregnancy the option changes nothing', () => {
  const base = syntheticHuman();
  const shapes = parts => {
    const human = assembleHuman(base, { ...light, wardrobe: parts }), out = human.lod.flat().filter(mesh => /^Garment/.test(mesh.material.name)).map(({ geometry }) => Buffer.from(geometry.attributes.position.array.slice().buffer));
    human.dispose();
    return out;
  };
  const plain = shapes(['oxford_shirt', 'jeans']), worn = shapes([{ id: 'oxford_shirt', maternity: 'empire' }, { id: 'jeans', maternity: 'under_bump' }]);
  assert.ok(plain.length && plain.length === worn.length && plain.every((bytes, i) => bytes.equals(worn[i])));
});

if (folder) test('a hand finds the belly at 38 weeks', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), human = assembleHuman(base, { ...light, pregnancy: 38, age: 30 });
  assert.ok(createTouch(human).plan({ place: 'belly' }));
  human.dispose();
});

if (folder) test('a bag strap lies outside of the belly', { todo: 'the strap of a crossbody bag cuts 13 mm into a shirt at 34 weeks' }, async t => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  // Against the same strap without a pregnancy: it is laid into the cloth a little.
  const strapped = pregnancy => {
    const carrying = assembleHuman(base, { ...light, pregnancy, age: 30, wardrobe: ['oxford_shirt', 'chinos'], accessories: ['crossbody_bag'] });
    const { cloth, low, rows, z } = room(carrying), straps = [];
    carrying.root.updateMatrixWorld(true);
    carrying.root.traverse(mesh => { if (mesh.isMesh && /strap/.test(mesh.name + mesh.material.name)) straps.push(mesh); });
    let least = Infinity, points = 0, where;
    const p = new Vector3();
    for (const mesh of straps) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      const a = Math.round(atan2(p.x, p.z - z) * turns / (2 * PI)), j = Math.round((p.y - low) / step);
      if (abs(a) > 13 || j < 0 || j >= rows) continue;
      points++;
        const gap = hypot(p.x, p.z - z) - cloth[j * turns + (a + turns) % turns];
      if (gap < least) [least, where] = [gap, [5 * a, p.y - low]];
    }
    carrying.dispose();
    return { least, points, where };
  };
  const [before, after] = [0, 34].map(strapped);
  t.diagnostic(`strap ${[before, after].map(({ least, where }) => (1000 * least).toFixed(1) + ' at ' + where)} mm from the shirt at 0 and 34 weeks`);
  assert.ok(after.points > 20 && after.least > before.least - .003, `${after.least} m, ${before.least} before`);
});
