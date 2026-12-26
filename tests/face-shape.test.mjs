import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from 'parametric-human/population/bodies';
import { samplePeople } from 'parametric-human/population';
import { fields, SKULLS } from '../src/face-shape.mjs';
import { carries, lids, lips } from './support/face.mjs';
import { body, named } from './support/mouth.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { traits } = contract.face, sides = ['nose_side', 'chin_side', 'mouth_tilt', 'brow_tilt'];

test('a face takes known traits from -1 to 1', () => {
  const base = syntheticHuman(), make = face => () => assembleHuman(base, { face }).dispose();
  assert.throws(make({ ear_shape: .5 }), /Unknown face trait ear_shape/);
  assert.throws(make({ jaw_width: 1.2 }), /from -1 to 1/);
  assert.throws(make({ jaw_width: '1' }), /jaw_width/);
  assert.throws(make([1]), /object of traits/);
  assert.throws(make({ jaw_width: 1 }), /no face to shape/);
  make({ jaw_width: 0 })();
});

// The smallest step in a field turns the normals beside it, which shows as a
// ring or a row of dots on shiny skin.
test('no trait ends in a step', () => {
  const rim = [[-15.5, -1.5], [-8, 2.3], [0, 3.5], [7, 2.8], [12, .9]], at = (y, z) => [0, y / 1000, z / 1000];
  const eye = new Vector3(.0318, 1.6355, .1304), marks = {
    tip: at(1594, 169), base: at(1582, 152), root: at(1634, 149), upper: at(1572, 162), lower: at(1557, 159), parting: at(1563, 156), chin: at(1518, 136),
    lids: { upper: rim, lower: rim.map(([a, b]) => [a, -b]) }, ear: { lobe: [.077, 1.603, .045], skull: .0735, corner: .0255 },
  };
  const skin = (x, y) => [x, y, 153 - 120 * (x / 78) ** 2 - 60 * ((y - 1600) / 110) ** 2];
  const apart = (p, q) => Math.hypot(...p.map((v, i) => v - q[i])), sides = ['ear', 'flare', 'nostril', 'wing', 'cheek', 'front', 'jaw', 'cant', 'brow', 'fold'];
  const along = Array.from({ length: 23 }, (_, i) => 3.4 * i), lines = [...along.map(i => t => skin(i, 1505 + 190 * t)), ...along.map(i => t => skin(76 * (2 * t - 1), 1508 + 2.4 * i))];
  for (const [name, value, uneven] of [...contract.face.traits.flatMap(name => [[name, -1], [name, 1]]), ...sides.map(name => [name, 0, { [name]: 1 }])]) {
    const { move } = fields({ [name]: value }, uneven, marks, eye), out = new Vector3(), field = ([x, y, z]) => move(x / 1000, y / 1000, z / 1000, out).multiplyScalar(1000).toArray();
    for (const line of lines) for (let k = 0, last = field(line(0)); k < 130; k++) {
      let [low, high] = [k / 130, (k + 1) / 130], [from, to] = [last, last = field(line(high))];
      // Halve the way towards the larger change: a slope vanishes, a step stays.
      for (let n = 0; n < 12 && apart(from, to) > .002; n++) {
        const middle = (low + high) / 2, half = field(line(middle));
        if (apart(from, half) > apart(half, to)) [high, to] = [middle, half]; else [low, from] = [middle, half];
      }
      assert.ok(apart(from, to) < .002, `${name} ${value} jumps by ${apart(from, to).toFixed(3)} mm at ${line(high).map(Math.round)}`);
    }
  }
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  const base = await loadHuman(join(folder, file)), sex = file.split('_')[0];
  // A person, and the two sets of ends that press hardest on teeth and gums.
  // HUMAN_SWEEP=1 takes eight people and four sets of ends.
  const sweep = !!process.env.HUMAN_SWEEP, ends = k => ({ face: Object.fromEntries(traits.map((name, i) => [name, (i * (2 * k + 3) + (k >> 1)) % (k + 2) % 2 ? 1 : -1])), asymmetry: { seed: k, face: 1.6, smile: k % 2 ? 1 : -1 } });
  const people = samplePeople({ count: 8, sex, seed: 11 }).map(person => appearanceOf(person)).map(({ face, morphs, asymmetry }) => ({ face, morphs, asymmetry }));
  const faces = sweep ? [...people, ...[0, 1, 2, 3].map(ends)] : [people[2], ends(1), ends(3)];
  const glasses = ['aviator', 'cat_eye', 'bold_acetate', 'round_wire'];

  test(file + ' keeps its face without traits, and both halves alike with them', () => {
    // Another face makes another person, with other folds in the navel, unless the seed stays.
    const skin = { seed: 7 }, plain = assembleHuman(base, { skin }), zero = assembleHuman(base, { skin, face: { lips: 0 } });
    assert.deepEqual(zero.lod.flat().map(m => m.morphTargetDictionary), plain.lod.flat().map(m => m.morphTargetDictionary));
    const even = Object.fromEntries(traits.map((name, i) => [name, sides.includes(name) ? 0 : i % 2 ? .8 : -.8]));
    const human = assembleHuman(base, { skin, face: even }), mesh = body(human), old = body(plain), p = new Vector3(), q = new Vector3();
    const moved = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => {
      old.getVertexPosition(i, p);
      return [p.clone(), mesh.getVertexPosition(i, q).sub(p).clone()];
    });
    const left = moved.filter(([at, by]) => at.x > .002 && by.length() > .0005);
    assert.ok(left.length > 200);
    for (const [at, by] of left.filter((_, i) => i % 9 === 0)) {
      // One of those around its place, as two walls of a nostril and two lips lie close together.
      const place = new Vector3(-at.x, at.y, at.z), near = d => moved.filter(([o]) => o.distanceTo(place) < d);
      if (near(2e-4).length) assert.ok(near(4e-4).some(([, o]) => Math.hypot(o.x + by.x, o.y - by.y, o.z - by.z) < 2e-4), 'the halves differ at ' + at.toArray());
    }
    // Only the head changes, by no more than ordinary faces differ, and behind the ears by no more than heads differ in length.
    for (const [at, by] of moved) assert.ok(by.length() < (at.y < human.nativeHeight - .3 ? 1e-6 : at.z > 0 ? .016 : SKULLS.skull_length), at.toArray() + ' moves ' + by.length());
    // The rows of teeth go along with the corners of the mouth.
    const teeth = [plain, human].map(h => named(h, 'LOD0_teeth')), aside = teeth.map(m => Array.from({ length: m.geometry.attributes.position.count }, (_, i) => m.getVertexPosition(i, p).x));
    assert.ok(Math.max(...aside[0].map((x, i) => Math.abs(x - aside[1][i]))) > .001, 'the teeth stay behind');
    [plain, zero, human].forEach(h => h.dispose());
  });

  test(file + ' closes its lips and lids and carries glasses on every face', () => {
    faces.forEach((recipe, i) => {
      const [first, ...others] = glasses.map((_, k) => glasses[(i + k) % 4]), human = assembleHuman(base, { ...recipe, accessories: [first] });
      carries(human, first, recipe);
      // With every trait at an end, less than a sixth of a pixel in a portrait 760 pixels high.
      lips(human, recipe, { sliver: people.includes(recipe) ? 0 : .05 });
      lids(human, recipe);
      human.dispose();
      for (const id of sweep ? others : []) {
        const other = assembleHuman(base, { ...recipe, accessories: [id] });
        carries(other, id, recipe);
        other.dispose();
      }
    });
  });
}
