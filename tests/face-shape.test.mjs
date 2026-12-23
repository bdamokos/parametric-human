import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from 'parametric-human/population/bodies';
import { samplePeople } from 'parametric-human/population';
import { articulate } from 'parametric-human/solvers';
import { fields } from '../src/face-shape.mjs';
import { crossingTest } from './support/clearance.mjs';
import { frontView } from './support/front.mjs';
import { band, body, depth, named, seen, surface, through } from './support/mouth.mjs';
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
    const plain = assembleHuman(base, {}), zero = assembleHuman(base, { face: { lips: 0 } });
    assert.deepEqual(zero.lod.flat().map(m => m.morphTargetDictionary), plain.lod.flat().map(m => m.morphTargetDictionary));
    const even = Object.fromEntries(traits.map((name, i) => [name, sides.includes(name) ? 0 : i % 2 ? .8 : -.8]));
    const human = assembleHuman(base, { face: even }), mesh = body(human), old = body(plain), p = new Vector3(), q = new Vector3();
    const moved = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => {
      old.getVertexPosition(i, p);
      return [p.clone(), mesh.getVertexPosition(i, q).sub(p).clone()];
    });
    const left = moved.filter(([at, by]) => at.x > .002 && by.length() > .0005);
    assert.ok(left.length > 200);
    for (const [at, by] of left.filter((_, i) => i % 9 === 0)) {
      // The nearest one, as the two walls of a nostril lie close together.
      const away = ([o]) => Math.hypot(o.x + at.x, o.y - at.y, o.z - at.z), twin = moved.reduce((best, pair) => away(pair) < away(best) ? pair : best);
      if (away(twin) < 2e-4) assert.ok(Math.hypot(twin[1].x + by.x, twin[1].y - by.y, twin[1].z - by.z) < 2e-4);
    }
    // Only the head changes, by no more than ordinary faces differ.
    for (const [at, by] of moved) assert.ok(by.length() < (at.y > human.nativeHeight - .3 ? .016 : 1e-6), at.toArray() + ' moves ' + by.length());
    // The rows of teeth go along with the corners of the mouth.
    const teeth = [plain, human].map(h => named(h, 'LOD0_teeth')), aside = teeth.map(m => Array.from({ length: m.geometry.attributes.position.count }, (_, i) => m.getVertexPosition(i, p).x));
    assert.ok(Math.max(...aside[0].map((x, i) => Math.abs(x - aside[1][i]))) > .001, 'the teeth stay behind');
    [plain, zero, human].forEach(h => h.dispose());
  });

  test(file + ' closes its lips and lids and carries glasses on every face', () => {
    faces.forEach((recipe, i) => {
      const [first, ...others] = glasses.map((_, k) => glasses[(i + k) % 4]), human = assembleHuman(base, { ...recipe, accessories: [first] });
      carries(human, first, recipe);
      lips(human, recipe);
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

// Lips meet for P, B and M, stay off the teeth and hide what lies behind them.
function lips(human, { face }) {
  const label = JSON.stringify(face);
  for (const [k, pose] of [articulate({ PP: 1 }), {}, articulate({ PP: 1 }, { expr_smile_duchenne: .7, jaw_open: .15 }), { morphs: { expr_lip_press: 1 } }].entries()) {
    human.setPose(pose);
    for (const level of k ? [0] : [0, 1]) assert.deepEqual(seen(human, level), ['skin'], JSON.stringify([level, pose]) + label);
  }
  for (const pose of [{}, articulate({ FF: 1 }), articulate({ I: 1 }), { morphs: { smile: 1 } }]) {
    human.setPose(pose);
    const deep = depth(band(human, -20, 12), surface(named(human, 'LOD0_teeth')));
    assert.ok(deep < .5, deep + ' mm into the teeth in ' + JSON.stringify(pose) + label);
    assert.ok(through(human) < .05, 'gums or lining show in ' + JSON.stringify(pose) + label);
  }
}

// A blink covers the eyeball, also under raised brows and in a smile.
function lids(human, { face }) {
  for (const level of [0, 1]) for (const stack of [{}, { expr_brow_raise: 1, expr_upper_lid_raise: 1 }, { expr_smile_duchenne: 1 }]) {
    human.setLOD(level);
    human.setPose({ morphs: { ...stack, blink: 1 } });
    for (const side of ['l', 'r']) {
      const { eyeball, backs } = frontView(human, level, side), label = JSON.stringify([level, side, stack, face]);
      assert.ok(eyeball <= (level ? 1 : .5), eyeball.toFixed(1) + ' mm2 of eyeball at ' + label);
      assert.ok(backs <= 3, backs.toFixed(1) + ' mm2 of lid backs at ' + label);
    }
  }
}

// Glasses rest on the nose without cutting the face, each lens before its eye.
function carries(human, id, { face }) {
  const label = id + ' ' + JSON.stringify(face);
  human.root.updateMatrixWorld(true);
  const worn = (finish = '') => human.lod[0].filter(m => m.material.name.startsWith('Accessory_' + id + '_' + finish)), skin = human.lod[0].filter(m => m.material.name === 'Human_skin');
  const hit = crossingTest(skin)(worn());
  if (hit) assert.fail(hit.meshB.name + ' cuts the face, ' + label);
  const lens = new Box3(), p = new Vector3(), socket = human.socket('head'), { position } = worn('lenses')[0].geometry.attributes, eye = socket.worldToLocal(human.bones.eye_l.getWorldPosition(new Vector3()));
  for (let i = 0; i < position.count; i++) if (position.getX(i) > 0) lens.expandByPoint(p.fromBufferAttribute(position, i));
  assert.ok(lens.containsPoint(p.copy(eye).setZ((lens.min.z + lens.max.z) / 2)), 'the pupil is behind its lens, ' + label);
  assert.ok(lens.min.z - eye.z > .012 && lens.min.z - eye.z < .034, 'lens at ' + (lens.min.z - eye.z) + ', ' + label);
  // Moved 1.5 mm towards the face, they touch the nose.
  const pads = worn('pads').length ? worn('pads') : worn('frame');
  for (const m of pads) {
    m.position.z -= .0015;
    m.updateMatrixWorld(true);
  }
  assert.ok(crossingTest(skin)(pads), 'floats, ' + label);
}
