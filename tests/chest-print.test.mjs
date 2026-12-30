// What shows of the chest through a thin top, for adults alone.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleBaby } from 'parametric-human/babies';
import { assembleChild } from 'parametric-human/children';
import { loadBaby, loadChild, loadHuman } from 'parametric-human/node';
import { cold } from 'parametric-human/physiology';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, files = folder ? await readdir(folder) : [], NAME = 'chest_print';
const raised = figure => figure.lod.flat().filter(mesh => NAME in (mesh.morphTargetDictionary ?? {}));
const shown = figure => Math.max(0, ...raised(figure).map(mesh => mesh.morphTargetInfluences[mesh.morphTargetDictionary[NAME]]));
const topOf = figure => figure.lod[0].filter(mesh => mesh.material.name === 'Garment_top');

test('chest.print takes 0 to 1, and no age under 18', () => {
  const base = syntheticHuman(), make = recipe => () => assembleHuman(base, recipe).dispose();
  for (const print of [-.1, 1.1]) assert.throws(make({ chest: { print } }), /chest\.print from 0 to 1/);
  assert.throws(make({ chest: { print: '1' } }), TypeError);
  for (const age of [16, 17, 17.99]) for (const print of [0, .5, 1]) assert.throws(make({ age, chest: { print } }), /chest\.print is for adult figures/);
});

for (const file of files.filter(name => /^child_.*\.glb$/.test(name))) test(file + ' has no print and refuses one', async () => {
  const base = await loadChild(join(folder, file)), { age, nativeHeight } = Object.values(base.scene.userData).find(meta => meta?.kind === 'child'), tall = age > 13.5 && { stature: nativeHeight };
  for (const print of [0, .5]) assert.throws(() => assembleChild(base, { ...tall, chest: { print } }), /chest/);
  assert.throws(() => assembleHuman(base, { chest: { print: .5 } }), TypeError);
  const child = assembleChild(base, { ...tall });
  child.setPose({});
  assert.equal(child.chest, undefined);
  assert.deepEqual(raised(child), []);
  child.dispose();
});

if (files.includes('baby.glb')) test('baby.glb has no print and refuses one', async () => {
  const base = await loadBaby(join(folder, 'baby.glb'));
  assert.throws(() => assembleBaby(base, { chest: { print: .5 } }), /the recipe of a baby/);
  const baby = assembleBaby(base);
  assert.deepEqual(raised(baby), []);
  baby.dispose();
});

for (const file of files.filter(name => name.endsWith('_base.glb'))) {
  const base = await loadHuman(join(folder, file)), make = (recipe, plugins = []) => assembleHuman(base, { level: 'live', ...recipe }, { plugins });
  const top = ['basic_top', 'jeans'];

  test(file + ' cloth rises a little over both sides of the chest, and follows its shape', () => {
    for (const chest of [{}, { size: .5, droop: .4 }, { spacing: .8 }]) for (const id of ['basic_top', 'breton', 'henley']) {
      const figure = make({ chest: { ...chest, print: 1 }, wardrobe: [id, 'jeans'] }), meshes = raised(figure), p = new Vector3();
      assert.equal(meshes.length, 1, id);
      const [mesh] = meshes, { array } = mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary[NAME]], tops = { l: [0], r: [0] };
      for (let i = 0; i < array.length / 3; i++) {
        const high = Math.hypot(array[3 * i], array[3 * i + 1], array[3 * i + 2]), side = mesh.geometry.attributes.position.getX(i) > 0 ? 'l' : 'r';
        if (high > tops[side][0]) tops[side] = [high, i];
      }
      for (const side of ['l', 'r']) {
        const [high, i] = tops[side], apex = figure.chest.middle(side);
        assert.ok(high > .001 && high < .0035, `${id} rises ${high} m`);
        p.fromBufferAttribute(mesh.geometry.attributes.position, i);
        assert.ok(Math.hypot(p.x - apex.x, p.y - apex.y) < .012, `${id} rises ${Math.hypot(p.x - apex.x, p.y - apex.y)} m beside the chest`);
      }
      figure.dispose();
    }
  });

  test(file + ' shows nothing without being asked, through thick or lined clothes or on a side without a nipple', () => {
    const plain = make({ wardrobe: top }), zero = make({ chest: { print: 0 }, wardrobe: top });
    assert.deepEqual(raised(plain), []);
    assert.deepEqual(topOf(zero).map(mesh => mesh.geometry.attributes.position.array), topOf(plain).map(mesh => mesh.geometry.attributes.position.array));
    plain.dispose();
    zero.dispose();
    const none = [{ wardrobe: ['cable_sweater', 'jeans'] }, { wardrobe: ['oxford_shirt', 'jeans'] }, { wardrobe: [...top, 'puffer_jacket'] }, { wardrobe: top, chest: { mastectomy: 'both' } },
      ...['everyday', 'sports', 'binder'].map(underlayer => ({ wardrobe: top, underlayer }))];
    for (const { chest, ...recipe } of none) {
      const figure = make({ ...recipe, chest: { ...chest, print: 1 } });
      assert.equal(shown(figure), 0, JSON.stringify(recipe));
      figure.dispose();
    }
  });

  test(file + ' shows more in the cold, and the same again whatever came before', () => {
    const figure = make({ chest: { print: .3 }, wardrobe: top }, [cold()]), read = pose => {
      figure.setPose(pose);
      const [mesh] = raised(figure), p = new Vector3();
      return { by: shown(figure), points: Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, p).toArray()).flat() };
    };
    const warm = read({}), chilled = read({ cold: 1 });
    assert.ok(Math.abs(warm.by - .3) < 1e-9 && chilled.by > .6 && chilled.by < 1);
    read({ root: { pitch: 40 }, joints: { shoulder_l: { raise: 90 } }, cold: .5 });
    const again = read({});
    assert.equal(again.by, warm.by);
    assert.ok(again.points.every((v, i) => Math.abs(v - warm.points[i]) < 1e-6));
    figure.dispose();
    const unasked = make({ wardrobe: top }, [cold()]);
    unasked.setPose({ cold: 1 });
    assert.deepEqual(raised(unasked), []);
    unasked.dispose();
  });
}
