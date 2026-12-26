import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { razorPatches } from '../src/body-hair/razor.mjs';
import { readShaving, shavingAreas } from '../src/body-hair/recipe.mjs';
import { askPatches, paintPatches } from '../src/skin/extra.mjs';
import { PARTS, skinLayers, skinSurface } from '../src/skin/layers.mjs';
import { frameAt } from '../src/skin/places.mjs';

const fair = { skinHex: '#f0c8b0' }, deep = { skinHex: '#5e3d2c' };
const marks = (given, areas = shavingAreas) => readShaving(Object.fromEntries(areas.map(area => [area, given])));
const patches = (shaving, figure = fair, more = {}) => razorPatches({ shaving, figure, seed: 5, ...more });
// Every half millimetre of a patch that carries paint.
function* points({ reach, paint }) {
  for (let x = -reach; x <= reach; x += .5) for (let y = -reach; y <= reach; y += .5) {
    const given = Math.hypot(x, y) <= reach && paint(x, y);
    if (given) yield given;
  }
}
const sum = (list, key, take = v => v) => list.reduce((total, patch) => {
  for (const given of points(patch)) total += take(given[key] ?? 0);
  return total;
}, 0);
const most = (list, key) => list.reduce((top, patch) => {
  for (const given of points(patch)) top = Math.max(top, given[key] ?? 0);
  return top;
}, 0);

test('every area gives patches that skin can carry, in finite amounts', () => {
  const list = patches(marks({ burn: 1, bumps: 1, nicks: 12 }));
  assert.equal(askPatches([{ id: 'razor', skin: () => list }], { meta: {} }).length, list.length);
  for (const patch of list) {
    assert.ok(patch.reach >= 3 && patch.reach <= 60, patch.at + ' ' + patch.reach);
    for (const given of points(patch)) for (const [key, value] of Object.entries(given)) {
      assert.ok(Number.isFinite(value), key);
      if (key === 'height') assert.ok(value > -.3 && value < 1.5, 'height ' + value);
    }
  }
});

test('marks lie in shaved areas alone, and only where they have a strength', () => {
  assert.deepEqual(patches(null), []);
  assert.deepEqual(patches(marks(0)), []);
  const places = area => new Set(patches(marks({ burn: 1, bumps: 1, nicks: 12 }, [area])).map(({ at }) => at)), taken = new Map();
  for (const area of shavingAreas) {
    const own = places(area);
    assert.ok(own.size, area);
    for (const at of own) {
      assert.ok(!taken.has(at), `${at} belongs to ${taken.get(at)} and ${area}`);
      taken.set(at, area);
    }
  }
  assert.equal(patches(marks({ nicks: 3 }, ['legs'])).length, 3);
});

test('many shaved areas share what a figure can hold, and each keeps every kind of mark', () => {
  const all = marks({ burn: 1, bumps: 1 }), list = patches(all), few = new Set(list.map(({ at }) => at));
  assert.ok(few.size <= 10, [...few].join());
  for (const area of shavingAreas) assert.ok(patches({ [area]: all[area] }).some(({ at }) => few.has(at)), area);
});

test('sore skin is red where it is fair and dark where it is dark', () => {
  for (const kind of ['burn', 'bumps']) {
    const [light, dark] = [fair, deep].map(figure => patches(marks({ [kind]: .8 }, ['legs']), figure)), positive = v => Math.max(0, v);
    assert.ok(sum(light, 'blood', positive) > 1.4 * sum(dark, 'blood', positive), kind);
    assert.ok(sum(dark, 'melanin', positive) > 1.4 * sum(light, 'melanin', positive), kind);
    assert.ok(sum(light, 'blood', positive) > 2 * sum(light, 'melanin', positive), kind);
  }
  assert.ok(sum(patches(marks({ bumps: .5 }, ['face']), deep, { coiled: true }), 'melanin') > sum(patches(marks({ bumps: .5 }, ['face']), deep), 'melanin'));
});

test('a cut bleeds, dries to a scab, turns pink and is gone', () => {
  const at = days => patches(marks({ nicks: 5, days }, ['legs'])), [fresh, dry, pink] = [at(0), at(3), at(9)];
  assert.ok(most(fresh, 'gloss') > .5 && most(dry, 'gloss') < .1);
  assert.ok(most(dry, 'melanin') > 1 && most(dry, 'height') > .1);
  assert.ok(most(pink, 'melanin') < .3 && most(pink, 'height') < .02 && most(pink, 'blood') > .05);
  assert.deepEqual(at(20), []);
  // The cuts of one shave are the same ones on every day.
  assert.deepEqual(fresh.map(({ at, shift }) => [at, shift]), dry.map(({ at, shift }) => [at, shift]));
});

test('soreness goes within four days and bumps stay for weeks', () => {
  const blood = (kind, days) => sum(patches(marks({ [kind]: .8, days }, ['underarms'])), 'blood');
  assert.ok(blood('burn', 2) < .7 * blood('burn', 0));
  assert.equal(blood('burn', 4), 0);
  assert.equal(blood('bumps', 7), blood('bumps', 0));
});

test('the same seed gives the same skin, and another one does not', () => {
  const key = seed => JSON.stringify(razorPatches({ shaving: marks({ burn: .5, bumps: .5, nicks: 2 }, ['underarms']), figure: fair, seed }).map(({ at, shift, paint }) => [at, shift, paint(1, 2), paint(-4, 3)]));
  assert.equal(key(1), key(1));
  assert.notEqual(key(1), key(2));
});

const folder = process.env.HUMAN_BASES;
for (const sex of folder ? ['female', 'male'] : []) test('razor marks on the real ' + sex + ' base', async t => {
  const human = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live' }), mesh = human.lod[0].find(m => m.material.name === 'Human_skin'), surface = skinSurface(mesh, mesh.skeleton);
  const joint = name => surface.joints.get(name);
  await t.test('the throat, the armpit and the tendon of the heel are where their names say', () => {
    const throat = frameAt(surface, 'throat'), chin = frameAt(surface, 'chin');
    assert.ok(Math.abs(throat.point.x) < .005 && throat.n.z > .5);
    assert.ok(throat.point.y < chin.point.y - .02 && throat.point.z < chin.point.z - .03);
    for (const side of ['l', 'r']) {
      const pit = frameAt(surface, 'underarm_' + side).point, shoulder = joint('upperarm_' + side), heel = frameAt(surface, 'heel_tendon_' + side), ankle = joint('foot_' + side);
      assert.ok(pit.y < shoulder.y - .05 && pit.y > shoulder.y - .14 && Math.abs(pit.x - shoulder.x) < .05, 'armpit');
      assert.ok(heel.n.z < -.6 && heel.point.z < ankle.z && heel.point.y > ankle.y && heel.point.y < ankle.y + .08, 'heel');
    }
  });
  await t.test('no patch reaches the pelvis, and all of them fit the shader', () => {
    const items = paintPatches(surface, patches(marks({ burn: 1, bumps: 1, nicks: 12 })), human), hip = joint('thigh_l').y;
    for (const { spots: [[x, y, , reach]] } of items) assert.ok(y - reach > joint('pelvis').y || y + reach < hip - .08, [x, y, reach].join());
    assert.ok(skinLayers(surface, items, 1).windows.length <= PARTS);
  });
  await t.test('a shave of the face, the legs and the armpits keeps its pictures fine', () => {
    const list = patches(marks({ burn: .8, bumps: .8, nicks: 2 }, ['face', 'legs', 'underarms'])), { windows } = skinLayers(surface, paintPatches(surface, list, human), 1);
    // With a picture of its own the shin has texels of about .45 mm, at 512 to a picture. From 1.2 mm on, joined with other places, its bumps blur into one stain.
    const { points, uv, index } = surface, { point } = frameAt(surface, 'shin_l'), gap = (a, b) => Math.hypot(...[0, 1, 2].map(k => points[3 * a + k] - points[3 * b + k]));
    let seen = 0;
    for (let f = 0; f < index.count; f += 3) {
      const [a, b] = [index.getX(f), index.getX(f + 1)], u = uv.getX(a), v = uv.getY(a);
      if (Math.hypot(points[3 * a] - point.x, points[3 * a + 1] - point.y, points[3 * a + 2] - point.z) > .025) continue;
      const size = Math.min(...windows.filter(w => u >= w.u && u <= w.u + w.size && v >= w.v && v <= w.v + w.size).map(w => w.size)), scale = 1000 * gap(a, b) / Math.hypot(uv.getX(b) - u, uv.getY(b) - v);
      assert.ok(size * scale / 512 < 1, size * scale / 512 + ' mm');
      seen++;
    }
    assert.ok(seen > 2, seen + ' triangles');
  });
  human.dispose();
});
