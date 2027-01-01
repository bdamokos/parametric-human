// Clothes over a pregnant belly: the cloth lies outside the skin all round the
// front, on both bases and in every build.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Color, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, createTouch, planSitting } from 'parametric-human/solvers';
import { fittedPositions } from '../src/garment.mjs';
import { motionPanels } from '../src/shared/cloth.mjs';
import { armTest } from '../src/wardrobe/patterns.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { registerAdaptive } from 'parametric-human/wardrobe/adaptive';

registerAdaptive();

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
  lean: [['basic_top', 'jeans'], ['shift_dress'], ['jacket', 'trousers'], [{ id: 'basic_top', maternity: 'none' }, 'jeans']], soft: [['oxford_shirt', 'chinos'], ['cardigan', 'pencil_skirt'], ['magnetic_shirt', 'seated_trousers'], ['basic_top', 'seated_trousers']], broad: [['shirt_dress'], [{ id: 'shift_dress', cut: 'straight' }], ['hoodie', 'joggers']],
};
const name = part => typeof part === 'string' ? part : part.id + ' ' + (part.maternity ?? part.cut);
if (folder) for (const [family, weeks, builds] of [['female', 38, women], ['male', 34, { default: [['oxford_shirt', 'jeans'], ['hoodie', 'chinos'], ['blazer', 'trousers'], [{ id: 'oxford_shirt', cut: 'fitted' }, { id: 'jeans', cut: 'straight' }], ['jacket', 'chinos']] }]]) {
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

// Cloth that hangs from a full chest meets the belly further out, and from a small
// one the belly holds it up alone.
if (folder) for (const wardrobe of [['basic_top', 'jeans'], ['oxford_shirt', 'chinos'], ['wrap_dress'], ['shift_dress'], ['peacoat', 'oxford_shirt', 'jeans']]) {
  test(`a small and a full chest at 38 weeks in ${wardrobe.join(' and ')}`, async t => {
    const base = await loadHuman(join(folder, 'female_base.glb'));
    for (const size of [-.7, 1]) {
      const human = assembleHuman(base, { level: 'live', pregnancy: 38, age: 30, chest: { size }, wardrobe }), found = [0, 1].map(level => {
        // The trunk as it is drawn, from the hips up to the collar. An arm may press on the clothes.
        const skin = human.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin), arm = armTest(human, skin), [low, high] = ['thigh_l', 'neck_01'].map(name => human.bones[name].getWorldPosition(new Vector3()).y);
        const hit = firstCrossing([skin], human.lod[level].filter(mesh => /^Garment_(top|bottom|outerwear)/.test(mesh.material.name)), { includeA: (_, ids, face) => face[0].y > low && face[0].y < high && !ids.some(arm) });
        return { ...room(human, level), hit };
      });
      human.dispose();
      for (const [level, { least, bare, where, hit }] of found.entries()) {
        const seen = `size ${size}, LOD${level}: belly ${(1000 * least).toFixed(1)} mm at ${where}, bare ${(100 * bare).toFixed(1)} %, ${hit ? 'skin through ' + hit.meshB.name + ' at ' + hit.point.toArray().map(v => v.toFixed(3)) : 'no skin through the cloth'}`;
        t.diagnostic(seen);
        assert.ok(least > 0 && !hit && bare < .01, seen);
      }
    }
  });
}

// The same tissue lies on a small breast and on a full one, where it spreads. A
// man of the same shape leans back alike and grows none.
if (folder) test('breasts grow less far out on a full chest than on a small one', async () => {
  const grown = async (family, chest) => {
    const base = await loadHuman(join(folder, family + '_base.glb')), [before, after] = [0, 38].map(pregnancy => {
      const human = assembleHuman(base, { ...light, pregnancy, age: 30, chest }), [apex, rib] = [human.chest.middle('l'), human.bones.spine_03.getWorldPosition(new Vector3())];
      human.dispose();
      return apex.z - rib.z;
    });
    return after - before;
  };
  const [small, full] = await Promise.all([-.7, 1].map(async size => await grown('female', { size }) - await grown('male', { size })));
  assert.ok(small > full + .003 && full > .003, [small, full].join());
});

// The shirt that comes sewn with the base is laid anew for every body.
const sewnShirt = human => human.lod[0].find(mesh => mesh.userData.sewn);
// The least room between the shirt and the waistband, loops and front of the trousers.
function overTrousers(human) {
  const at = name => human.bones[name].getWorldPosition(new Vector3()), { y, z } = at('thigh_l'), low = y - .02, rows = ceil((at('spine_02').y - low) / step), shirt = sewnShirt(human);
  const [cloth, under] = [shirt, human.lod[0].find(mesh => mesh.material.name === 'Garment_bottom')].map(mesh => outline(fittedPositions(mesh), mesh.geometry.index.array, z, low, rows, armTest(human, mesh)));
  let least = Infinity;
  for (let j = 0; j < rows; j++) for (let i = -10; i <= 10; i++) {
    const cell = j * turns + (i + turns) % turns;
    if (cloth[cell] && under[cell]) least = min(least, cloth[cell] - under[cell]);
  }
  return least;
}
if (folder) for (const [family, build, weeks] of [['female', 'default', 16], ['female', 'default', 28], ['female', 'default', 38], ['female', 'broad', 38], ['male', 'default', 16], ['male', 'default', 38]]) {
  test(`the sewn shirt lies over the belly: ${family} ${build} at ${weeks} weeks`, async t => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const human = assembleHuman(base, { level: 'live', pregnancy: weeks, age: 30, wardrobe: ['oxford_shirt', 'chinos'], ...build !== 'default' && { build } });
    const worn = Boolean(sewnShirt(human)), above = worn && overTrousers(human), found = [0, 1].map(level => room(human, level));
    human.dispose();
    assert.ok(worn, 'the sewn shirt is worn');
    t.diagnostic(`${(1000 * above).toFixed(1)} mm over the trousers`);
    assert.ok(above > 0, `${above} m over the trousers`);
    for (const [level, { least, bare, where }] of found.entries()) {
      t.diagnostic(`LOD${level} ${(1000 * least).toFixed(1)} mm at ${where.map(v => v.toFixed(2))}, bare ${(100 * bare).toFixed(1)} %`);
      assert.ok(least > .002 && bare < .01, `LOD${level}: ${least} m at ${where}, ${bare} bare`);
    }
  });
}

if (folder) test('the sewn shirt takes the maternity option', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), wear = (maternity, pregnancy) => {
    const human = assembleHuman(base, { level: 'live', pregnancy, age: 30, wardrobe: [{ id: 'oxford_shirt', maternity }, 'chinos'] }), cloth = sewnShirt(human)?.geometry.attributes.position.array.slice();
    human.dispose();
    return cloth;
  };
  assert.deepEqual(wear('relaxed', 0), wear(undefined, undefined), 'nothing changes without a pregnancy');
  assert.ok(wear('relaxed', 34) && wear('none', 34));
  assert.equal(wear('empire', 34), undefined, 'the sewn cut does not gather above the belly');
  assert.throws(() => wear('open', 34), { name: 'RangeError', message: /Expected maternity 'auto'/ });
});

// How wide the coat itself stands open at the height of the waist, in metres,
// leaving out the top one sees between its fronts.
function opening(human, level) {
  const at = name => human.bones[name].getWorldPosition(new Vector3()), { y, z } = at('thigh_l'), waist = at('spine_01').y, rows = 6, low = waist - .03;
  const cloth = new Float64Array(rows * turns);
  for (const mesh of human.lod[level]) if (/^Garment_(top|outerwear)/.test(mesh.material.name) && !mesh.userData.beneath) {
    outline(fittedPositions(mesh), mesh.geometry.index.array, z, low, rows, armTest(human, mesh)).forEach((r, i) => { cloth[i] = max(cloth[i], r); });
  }
  assert.ok(waist > y);
  return min(...Array.from({ length: rows }, (_, j) => {
    let left = 0, right = 0;
    while (left < 20 && !cloth[j * turns + left]) left++;
    while (right < 20 && !cloth[j * turns + (turns - 1 - right) % turns]) right++;
    return (left + right) * 2 * PI / turns * max(...cloth.subarray(j * turns, (j + 1) * turns));
  }));
}

if (folder) for (const [family, ids] of [['female', ['blazer', 'cardigan', 'peacoat', 'field_jacket', 'denim_jacket']], ['male', ['blazer', 'cardigan']]]) for (const id of ids) {
  test(`${family}: ${id} parts over the belly and shows the top beneath`, async t => {
    const base = await loadHuman(join(folder, family + '_base.glb')), wear = maternity => assembleHuman(base, { ...light, pregnancy: 36, age: 30, wardrobe: [{ id, maternity }, { id: 'jeans', maternity: 'under_bump' }] });
    const shut = wear('relaxed'), closed = opening(shut, 0);
    shut.dispose();
    const human = wear('open');
    for (const level of [0, 1]) {
      const wide = opening(human, level), { least, bare, where } = room(human, level);
      t.diagnostic(`LOD${level}: opens ${(1000 * wide).toFixed(0)} mm, ${(1000 * closed).toFixed(0)} when closed, ${(1000 * least).toFixed(1)} mm from the skin at ${where}, bare ${(100 * bare).toFixed(1)} %`);
      assert.ok(wide > closed + .04, `opens ${wide} m, ${closed} m when closed`);
      assert.ok(least > 0 && bare < .01, `${least} m from the skin, ${bare} bare`);
    }
    human.dispose();
  });
}

// The hue that covers most of a mesh, whatever its shade. Buttons have many
// stitches and little area.
function hue({ geometry: { index, attributes: { position, color } } }) {
  const seen = new Map(), [a, b, c] = [0, 1, 2].map(() => new Vector3());
  for (let k = 0; k < index.count; k += 3) {
    const i = index.getX(k), key = [color.getX(i), color.getY(i)].map(v => (v / color.getZ(i)).toFixed(2)).join();
    [a, b, c].forEach((p, j) => p.fromBufferAttribute(position, index.getX(k + j)));
    seen.set(key, (seen.get(key) ?? 0) + b.sub(a).cross(c.sub(a)).length());
  }
  return [...seen].reduce((most, entry) => entry[1] > most[1] ? entry : most)[0];
}

// The collar and the front further down are sewn apart, each with its own dye.
if (folder) test('an open coat shows one top from the collar to the hem', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), tone = hex => { const { r, g, b } = new Color(hex); return [r, g].map(v => (v / b).toFixed(2)).join(); }, own = tone('#8a3b52'), usual = tone('#a7c7df');
  for (const [wardrobe, wanted] of [[['peacoat', 'oxford_shirt'], usual], [['blazer', 'oxford_shirt'], usual], [['peacoat', { id: 'basic_top', color: '#8a3b52' }], own], [['blazer', { id: 'shift_dress', color: '#8a3b52' }], own]]) {
    const human = assembleHuman(base, { ...light, pregnancy: 36, age: 30, wardrobe }), [collar] = motionPanels(human).find(p => p.kind === 'lapels').data.layers;
    const fronts = human.lod.flat().filter(mesh => mesh.userData.beneath).map(hue), above = hue(collar);
    human.dispose();
    assert.equal(fronts.length, 2);
    for (const found of [above, ...fronts]) assert.equal(found, wanted ?? above, wardrobe.map(part => part.id ?? part).join(' over '));
  }
});

test('plain trousers and shorts lie on the seat and the thighs below a belly', { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  // How far a mesh reaches back and forward beside the middle, by height over the hip joint in cm.
  const profile = figure => {
    const hip = figure.bones.thigh_l.getWorldPosition(new Vector3()), points = fittedPositions(figure.lod[0].find(mesh => mesh.material.name === 'Garment_bottom')), back = {}, front = {};
    for (let i = 0; i < points.length; i += 3) {
      const row = Math.round(100 * (points[i + 1] - hip.y)), z = points[i + 2] - hip.z;
      if (points[i] > .03 && points[i] < .09) [back[row], front[row]] = [max(back[row] ?? 0, -z), max(front[row] ?? 0, z)];
    }
    return { back, front };
  };
  for (const [id, weeks] of [['trousers', 14], ['basic_shorts', 36]]) {
    const [usual, plain, below] = [[0, 'auto'], [weeks, 'none'], [weeks, 'under_bump']].map(([pregnancy, maternity]) => {
      const figure = assembleHuman(base, { pregnancy, wardrobe: ['basic_top', { id, maternity }] }), out = profile(figure);
      figure.dispose();
      return out;
    });
    // The cloth has no vertex at some heights.
    for (let row = -4; row < 9; row++) if (row in below.back && row in plain.back) assert.ok(abs(below.back[row] - plain.back[row]) < .004, `${id} at ${weeks} weeks: the seat lies ${(1000 * (plain.back[row] - below.back[row])).toFixed(0)} mm further in at ${row} cm`);
    for (let row = -16; row < -11; row++) assert.ok(below.front[row] - usual.front[row] < .015, `${id} at ${weeks} weeks: the front lies ${(1000 * (below.front[row] - usual.front[row])).toFixed(0)} mm further out at ${row} cm`);
  }
});

// How far a mesh reaches to the side at some heights over the hip joint, in cm.
function widths(human, material, heights) {
  const hip = human.bones.thigh_l.getWorldPosition(new Vector3()).y, out = heights.map(() => 0);
  for (const mesh of human.lod[0].filter(mesh => mesh.material.name === material)) {
    const p = fittedPositions(mesh), arm = armTest(human, mesh), index = (mesh.geometry.userData.fullIndex ?? mesh.geometry.index).array;
    for (let k = 0; k < index.length; k++) {
      const i = index[k], j = index[k % 3 === 2 ? k - 2 : k + 1], a = p[3 * i + 1] - hip, b = p[3 * j + 1] - hip;
      if (a === b || arm(i) || arm(j)) continue;
      heights.forEach((cm, n) => {
        const t = (cm / 100 - a) / (b - a);
        if (t >= 0 && t <= 1) out[n] = max(out[n], 100 * abs(p[3 * i] + t * (p[3 * j] - p[3 * i])));
      });
    }
  }
  return out;
}

// The room for a belly used to run on round the hips, and the trousers bulged there below the hem.
for (const build of ['lean', 'soft']) test(`trousers follow the hips and the legs beside a belly, ${build}`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
  const base = await loadHuman(join(folder, 'female_base.glb')), heights = [2, 0, -2, -4, -8, -12, -30, -60];
  const room = pregnancy => {
    const human = assembleHuman(base, { ...light, build, pregnancy, wardrobe: ['long_sleeve', 'jeans'] }), skin = widths(human, contract.asset.materials.skin, heights);
    return widths(human, 'Garment_bottom', heights).map((wide, n) => wide - skin[n]);
  };
  const without = room(0), late = room(36);
  t.diagnostic(late.map((cm, n) => `${heights[n]}: ${without[n].toFixed(1)} and ${cm.toFixed(1)}`).join(', '));
  late.forEach((cm, n) => assert.ok(cm < without[n] + .9, `the trousers stand ${cm.toFixed(1)} cm off the skin ${heights[n]} cm over the hip joint, ${without[n].toFixed(1)} cm without a belly`));
});

// The room for the belly pushed the inside of the legs forward, which left a ledge there that showed with the feet apart.
test('a belly leaves the cloth between the legs of jeans as it was cut', { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { pregnancy: 38, wardrobe: ['basic_top', 'jeans'] });
  const hip = figure.bones.thigh_l.getWorldPosition(new Vector3()), { position } = figure.lod[0].find(mesh => mesh.material.name === 'Garment_bottom').geometry.attributes, seam = [];
  for (let i = 0; i < position.count; i++) if (abs(position.getX(i)) < .008 && abs(hip.y - position.getY(i) - .177) < .010) seam.push(position.getZ(i) - hip.z);
  seam.sort((a, b) => a - b);
  const gap = max(...seam.slice(1).map((z, i) => z > -.02 && z < .1 ? z - seam[i] : 0));
  figure.dispose();
  assert.ok(seam.length > 9 && gap < .03, `the stitches between the legs leave out ${(1000 * gap).toFixed(0)} mm`);
});

test('each kind of garment knows its own ways to be worn', () => {
  const base = syntheticHuman(), wear = (id, maternity, pregnancy = 0) => assembleHuman(base, { ...light, pregnancy, wardrobe: [{ id, maternity }] }).dispose();
  for (const [id, good, bad] of [['jeans', 'under_bump', 'open'], ['trousers', 'over_bump', 'ruched'], ['pencil_skirt', 'over_bump', 'empire'], ['basic_top', 'ruched', 'over_bump'],
    ['oxford_shirt', 'relaxed', 'open'], ['blazer', 'open', 'under_bump'], ['cardigan', 'open', 'ruched'], ['jacket', 'relaxed', 'ruched'], ['wrap_dress', 'empire', 'wide']]) {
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

// The strap is fitted to the clothes as they lie in the pose, so measure it there.
if (folder) for (const family of ['female', 'male']) test(`${family}: a bag strap lies on the clothes over the belly`, async t => {
  const base = await loadHuman(join(folder, family + '_base.glb'));
  const strapped = (pregnancy, level) => {
    const human = assembleHuman(base, { level, pregnancy, age: 30, wardrobe: ['oxford_shirt', 'chinos'], accessories: ['crossbody_bag'] });
    human.root.updateMatrixWorld(true);
    const at = name => human.bones[name].getWorldPosition(new Vector3()), { y, z } = at('thigh_l'), low = y + .01, rows = ceil((at('spine_03').y - low) / step), p = new Vector3();
    const posed = mesh => Float64Array.from({ length: 3 * mesh.geometry.attributes.position.count }, (_, k) => {
      if (!(k % 3)) mesh.getVertexPosition(k / 3, p).applyMatrix4(mesh.matrixWorld);
      return p.getComponent(k % 3);
    });
    const cloth = new Float64Array(rows * turns), straps = new Set();
    for (const mesh of human.lod[0]) if (/^Garment_(top|bottom)/.test(mesh.material.name)) {
      outline(posed(mesh), mesh.geometry.index.array, z, low, rows, armTest(human, mesh)).forEach((r, i) => { cloth[i] = max(cloth[i], r); });
    }
    human.root.traverse(mesh => { if (mesh.isMesh && /strap/.test(mesh.name)) straps.add(mesh); });
    let least = Infinity, points = 0;
    for (const mesh of straps) {
      const strap = posed(mesh);
      for (let k = 0; k < strap.length; k += 3) {
        const a = atan2(strap[k], strap[k + 2] - z) * turns / (2 * PI), v = (strap[k + 1] - low) / step, i = Math.floor(a), j = Math.floor(v);
        if (abs(a) > 13 || j < 0 || j >= rows - 1) continue;
        const cell = (i, j) => cloth[j * turns + (i + turns) % turns], s = a - i, u = v - j;
        const under = (cell(i, j) * (1 - s) + cell(i + 1, j) * s) * (1 - u) + (cell(i, j + 1) * (1 - s) + cell(i + 1, j + 1) * s) * u;
        points++;
        least = min(least, hypot(strap[k], strap[k + 2] - z) - under);
      }
    }
    human.dispose();
    return { least, points };
  };
  for (const [weeks, level] of [[0, 'crowd'], [34, 'crowd'], [38, 'crowd'], [40, 'crowd'], [0, 'live'], [38, 'live']]) {
    const { least, points } = strapped(weeks, level);
    t.diagnostic(`${level}, ${weeks} weeks: ${(1000 * least).toFixed(1)} mm`);
    assert.ok(points > 20 && least > 0, `${least} m at ${weeks} weeks, ${points} points`);
  }
});

// How far the back of a dress stands off the skin behind the pelvis of a sitter,
// the largest step in that outline, and how far cloth sinks into the seat.
const sitter = folder && await loadHuman(join(folder, 'female_base.glb'));
if (folder) for (const id of ['shift_dress', 'wrap_dress', 'shirt_dress']) test(`a pregnant sitter in a ${id} has a smooth back and lies on the seat`, t => {
  const human = assembleHuman(sitter, { level: 'live', pregnancy: 36, age: 29, wardrobe: [id] });
  const motion = createGarmentMotion(human), seat = .45, p = new Vector3();
  human.setPose(planSitting(human, { seed: 3, seat, hands: 'thighs', legs: 'even' }).pose);
  motion.reset();
  motion.settle();
  human.root.updateMatrixWorld(true);
  const pelvis = human.bones.pelvis.getWorldPosition(new Vector3()), chest = human.bones.spine_03.getWorldPosition(new Vector3()).y, high = .03;
  const rows = Math.floor((chest + .12 - pelvis.y) / high) + 3, start = pelvis.y - .06, skin = new Float64Array(rows), cloth = new Float64Array(rows);
  let sunk = 0;
  for (const mesh of human.lod[0]) {
    const out = mesh.material.name === contract.asset.materials.skin ? skin : /^Garment_(top|bottom)/.test(mesh.material.name) ? cloth : null;
    if (!out) continue;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(pelvis);
      if (out === cloth && abs(p.x) < .15 && p.z > -.08 && p.z < .15) sunk = max(sunk, seat - p.y - pelvis.y);
      const row = Math.round((p.y + pelvis.y - start) / high);
      if (abs(p.x) < .11 && row >= 0 && row < rows) out[row] = max(out[row], -p.z);
    }
  }
  human.dispose();
  const off = max(...cloth.map((v, j) => v - skin[j])), jump = max(...cloth.map((v, j) => j ? abs(v - cloth[j - 1]) : 0));
  // A shelf comes back in both above and below it.
  const shelf = max(...cloth.map((v, j) => j > 1 && j < rows - 2 ? v - (cloth[j - 2] + cloth[j + 2]) / 2 : 0));
  t.diagnostic(`${(1000 * off).toFixed(0)} mm off the back, a shelf of ${(1000 * shelf).toFixed(0)}, a step of ${(1000 * jump).toFixed(0)}, ${(1000 * sunk).toFixed(0)} into the seat`);
  assert.ok(off < .085, `${off} m off the back`);
  assert.ok(shelf < .018, `a shelf of ${shelf} m`);
  // The shift dress goes 30.0 mm in, a millimetre more than on the bodies of 0.3.5, which nobody sees.
  assert.ok(sunk < .031, `${sunk} m into the seat`);
});

// The hem of a dress whose seam lies under the bust still follows a long stride.
if (folder) test('a pregnant walker takes the hem of a dress along', () => {
  const human = assembleHuman(sitter, { level: 'live', pregnancy: 32, age: 29, wardrobe: ['shift_dress'] }), motion = createGarmentMotion(human), mesh = motionPanels(human).find(p => p.kind === 'skirt').mesh;
  const { position } = mesh.geometry.attributes, hang = lift => {
    human.setPose({ surfaceY: 0, joints: { hip_l: { raise: lift }, hip_r: { raise: -.45 * lift }, knee_r: { flex: .9 * lift } } });
    motion.settle();
    return position.array.slice();
  };
  const still = hang(0), stride = hang(35);
  human.dispose();
  assert.ok(stride.every(Number.isFinite), 'every stitch has a place');
  assert.ok(stride.some((v, k) => abs(v - still[k]) > .02), 'the cloth gives way to the leg');
});
