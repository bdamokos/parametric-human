// Hands that have aged and worked: worn joints, calluses, and nails that are
// bitten or broken.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { handDetails } from '../src/hands/wear.mjs';
import { formOn } from '../src/hands/nail-forms.mjs';
import { readNails } from '../src/hands/nail-look.mjs';
import { skinMark } from '../src/skin/marks.mjs';

// Catches a misspelt joint that passes without a word, and marks that the skin refuses.
test('hand details check their options and hand the skin valid marks', () => {
  for (const [bad, says] of [[{ arthritis: 2 }, /arthritis from 0 to 1/], [{ arthritis: { index_x: 1 } }, /Unknown digit index_x/], [{ arthritis: { thumb: { dip: 1 } } }, /base or ip/], [{ arthritis: { index: { dip: 3 } } }, /index\.dip/],
    [{ calluses: { heel: 1 } }, /palm, fingers, pen/], [{ calluses: '1' }, /calluses/], [{ writes: 'both' }, /left or right/], [{ callus: 1 }, /Unknown option callus/]]) assert.throws(() => handDetails(bad), says);
  const given = { skin: { marks: [{ id: 'raised_mole' }] } }, marks = options => handDetails(options).recipe(given).skin.marks;
  assert.equal(handDetails({}).recipe(given), given);
  const all = marks({ arthritis: 1, calluses: 1, seed: 3 });
  all.forEach(skinMark);
  assert.equal(all[0].id, 'raised_mole');
  assert.deepEqual(all, marks({ arthritis: 1, calluses: 1, seed: 3 }));
  assert.notDeepEqual(all, marks({ arthritis: 1, calluses: 1, seed: 4 }));
  // A digit of one side goes before both, in any order.
  for (const arthritis of [{ index_l: { dip: .2 }, index: { dip: 1 } }, { index: { dip: 1 }, index_l: { dip: .2 } }]) {
    const [left, right] = ['left', 'right'].map(side => marks({ arthritis }).find(mark => mark.side === side).strength);
    assert.ok(left < right);
  }
  assert.deepEqual(marks({ calluses: { pen: 1 }, writes: 'left' }).slice(1).map(({ at, side }) => [at, side]), [['middle_finger_pen_rest', 'left']]);
});

// Catches an edge that grows longer when it breaks, runs into the cuticle, or is the same on two nails.
test('bitten and broken edges stay on the nail and differ from nail to nail', () => {
  const seat = { unit: .001, bed: { digit: 'index', half: 5.5, base: 11, edge: 25, tip: 26.5, centre: 0, height: (u, v) => 6 - 1.4 * u * u - 2.6 * v } };
  const us = Array.from({ length: 201 }, (_, i) => i / 100 - 1), edge = (nails, seed) => { const form = formOn(seat, readNails(nails).each.index_l, seed); return us.map(form.rim); };
  const plain = edge({}, 1), mean = list => list.reduce((sum, x) => sum + x, 0) / list.length;
  for (const nails of [{ bitten: 1 }, { broken: 1 }, { bitten: .5, broken: 1 }]) {
    const seen = new Set();
    for (let seed = 1; seed < 40; seed++) {
      const rim = edge(nails, seed);
      rim.forEach((y, i) => assert.ok(y <= plain[i] + 1e-9 && y > seat.bed.base + 3.2, `${JSON.stringify(nails)} ${seed}: ${y}`));
      seen.add(rim.map(y => y.toFixed(2)).join());
    }
    assert.equal(seen.size, 39);
  }
  assert.ok(mean(edge({ bitten: .3 }, 5)) > mean(edge({ bitten: 1 }, 5)) + 1);
});

const folder = process.env.HUMAN_BASES;
const skins = human => human.lod.map(level => level.find(mesh => mesh.material.name === 'Human_skin'));
const points = mesh => mesh.geometry.attributes.position.array.slice();
// Millimetres that the skin of each digit was moved at most. Next to a web two digits share it.
const moved = (human, mesh, from) => {
  const { skinIndex, skinWeight, position } = mesh.geometry.attributes, most = {};
  for (let i = 0; i < position.count; i++) for (let k = 0; k < 4; k++) if (skinWeight.getComponent(i, k) > .5) {
    const parts = human.skeleton.bones[skinIndex.getComponent(i, k)].name.split('_'), digit = parts[0], side = parts.length > 2 && parts.at(-1), way = Math.hypot(...[0, 1, 2].map(j => position.array[3 * i + j] - from[3 * i + j]));
    if (side) most[digit + '_' + side] = Math.max(most[digit + '_' + side] ?? 0, 1e3 * way);
  }
  return most;
};
for (const file of folder ? (await readdir(folder)).filter(name => /^(fe)?male_base\.glb$/.test(name)) : []) {
  // Catches nodes that change the wrong finger, the shared base or only one level.
  test(file + ' nodes grow on the joints that are named, at every level, and leave the base alone', async () => {
    const base = await loadHuman(join(folder, file)), options = { arthritis: { index_l: 1 }, seed: 2 };
    for (const level of ['preview', 'live', 'crowd']) {
      const plain = assembleHuman(base, { level, wardrobe: [] }), before = skins(plain).map(points);
      plain.dispose();
      const human = assembleHuman(base, { level, wardrobe: [] }, { plugins: [handDetails(options)] });
      skins(human).forEach((mesh, lod) => {
        const { index_l: own, ...others } = moved(human, mesh, before[lod]);
        assert.ok(own > 2 && own < 10, `${level} LOD${lod}: ${own} mm`);
        // The folds beside every nail lie down a little.
        assert.deepEqual(Object.entries(others).filter(([, way]) => way > .9), [], level + ' LOD' + lod);
      });
      human.setLOD(1);
      human.setPose({ joints: { elbow_l: { flex: 60 } } });
      human.dispose();
      const again = assembleHuman(base, { level, wardrobe: [] });
      skins(again).forEach((mesh, lod) => assert.deepEqual(points(mesh), before[lod]));
      again.dispose();
    }
  });

  // Catches a plate that stays behind when the end of its finger leans.
  test(file + ' nails lie on the skin of a leaning finger', async () => {
    const base = await loadHuman(join(folder, file)), gap = plugins => {
      const human = assembleHuman(base, { wardrobe: [] }, { plugins }), skin = points(skins(human)[0]), { position, skinIndex } = human.lod[0].find(({ name }) => name === 'LOD0_nails').geometry.attributes, p = new Vector3(), bone = human.skeleton.bones.findIndex(({ name }) => name === 'index_03_l');
      let sum = 0, count = 0;
      for (let i = 0; i < position.count; i += 5) if (skinIndex.getX(i) === bone) {
        p.fromBufferAttribute(position, i);
        let near = 1;
        for (let k = 0; k < skin.length; k += 3) near = Math.min(near, (skin[k] - p.x) ** 2 + (skin[k + 1] - p.y) ** 2 + (skin[k + 2] - p.z) ** 2);
        sum += Math.sqrt(near);
        count++;
      }
      human.dispose();
      return 1e3 * sum / count;
    };
    assert.ok(Math.abs(gap([handDetails({ arthritis: { index_l: { dip: 1 } }, seed: 2 })]) - gap([])) < .15);
  });

  // Catches a hand that is shaped too late for what is worn on it, and options at zero that cost something.
  test(file + ' neutral options change nothing, and the order of plugins is checked', async () => {
    const base = await loadHuman(join(folder, file)), look = plugins => {
      const human = assembleHuman(base, { wardrobe: [] }, { plugins }), [mesh] = skins(human), seen = [mesh.material.customProgramCacheKey(), points(mesh)];
      human.dispose();
      return seen;
    };
    assert.deepEqual(look([handDetails({ arthritis: 0, calluses: 0 })]), look([]));
    assert.throws(() => look([{ ...handDetails({}), id: 'hair/other' }, handDetails({ arthritis: 1 })]), /before plugins for hair/);
  });
}
test('hand details are for adults', () => {
  assert.throws(() => handDetails({ arthritis: 1 }).install({ figure: { meta: { stage: 'child' } } }), /adult/);
});
