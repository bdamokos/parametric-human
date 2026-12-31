// Long hair lies over the coat, vest or apron of a worker, not under it.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, createLibrary, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers/hair-physics';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { isWorkwear } from '../src/shared/worn.mjs';
import { crossings } from './support/clearance.mjs';
import { relaxed } from './support/worn.mjs';

registerWorkwear(library);
const looks = {
  'a lab coat': { wardrobe: ['basic_top', 'jeans', 'lab_coat'] },
  'a safety vest': { wardrobe: ['basic_top', 'jeans'], accessories: ['hi_vis_vest'] },
  'an apron and a lanyard': { wardrobe: ['basic_top', 'jeans'], accessories: ['bib_apron', 'id_lanyard'] },
};

// Fails when the hair is styled before an accessory that it falls over, or when a scarf
// goes on before the vest that it covers.
test('Accessories beneath the hair go on before it, all others after it', () => {
  const install = () => {}, parts = createLibrary({
    hair: { loose: { install } },
    accessories: { bag: { sockets: ['waist'], install }, scarf: { sockets: ['neck'], beneathHair: 2, install }, vest: { sockets: ['chest'], beneathHair: true, install } },
  });
  const order = parts.resolve({ hair: 'loose', accessories: ['bag', 'scarf', 'vest'] }).map(({ id }) => id.split('@')[0]);
  assert.deepEqual(order, ['accessories/vest', 'accessories/scarf', 'hair/loose', 'accessories/bag']);
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => /^(fe)?male_base\.glb$/.test(name)) : []) {
  let base;
  for (const [look, outfit] of Object.entries(looks)) test(file + ' long hair lies over ' + look, async () => {
    base ??= await loadHuman(join(folder, file));
    const human = assembleHuman(base, { ...outfit, hair: 'long_layers', level: 'live', pose: { joints: relaxed } });
    const meshes = [...new Set(human.lod[0])], worn = meshes.filter(isWorkwear), strands = meshes.filter(mesh => mesh.userData.hair);
    assert.ok(worn.length && strands.length);
    // Fails when the hair takes the shirt for the outermost layer: the collar
    // then comes out through it in thousands of places.
    const check = (label, most) => {
      human.root.updateMatrixWorld(true);
      const found = crossings(worn, strands);
      assert.ok(found.length <= most, label + ': hair crosses the clothes in ' + found.length + ' places');
    };
    const heads = { ahead: {}, turned: { yaw: 40 }, bowed: { pitch: 25 } };
    // A few hairs of a style that does not move may graze a broad shoulder.
    for (const [label, head] of Object.entries(heads)) {
      human.setPose({ joints: { ...relaxed, head } });
      check(label, 100);
    }
    const physics = createHairPhysics(human);
    for (const [label, head] of Object.entries(heads)) {
      human.setPose({ joints: { ...relaxed, head } });
      physics.settle();
      check('moving, ' + label, 0);
    }
    physics.dispose();
    human.dispose();
  });

  // Fails when single points are pushed out of the folds of a hood without their
  // neighbours: the lock then ends in a flap, a hand's width long.
  test(file + ' long hair lies over a hood without flaps', async () => {
    base ??= await loadHuman(join(folder, file));
    const human = assembleHuman(base, { wardrobe: ['hoodie', 'jeans'], hair: 'long_layers', level: 'live' });
    const { index, attributes: { position } } = human.lod[0].find(mesh => mesh.userData.hair && /_cards$/.test(mesh.material.name)).geometry, a = new Vector3(), b = new Vector3();
    let longest = 0;
    for (let k = 0; k < index.count; k++) longest = Math.max(longest, a.fromBufferAttribute(position, index.getX(k)).distanceTo(b.fromBufferAttribute(position, index.getX(k % 3 === 2 ? k - 2 : k + 1))));
    assert.ok(longest < .06, 'a face of the hair is ' + Math.round(1000 * longest) + ' mm long');
    human.dispose();
  });

  // Fails when the hair is cut before the scarf or the straps go on: they come out
  // through it in patches, with ragged ends.
  for (const [worn, name] of [['knit_scarf', /knit_scarf/], ['backpack', /strap/]]) test(file + ' long hair that does not move lies over a ' + worn, async () => {
    base ??= await loadHuman(join(folder, file));
    const human = assembleHuman(base, { wardrobe: ['basic_top', 'jeans'], accessories: [worn], hair: file.startsWith('f') ? 'long_straight' : 'long', level: 'live', pose: { joints: relaxed } });
    const meshes = [...new Set(human.lod[0])], under = meshes.filter(mesh => name.test(mesh.material.name));
    assert.ok(under.length);
    human.root.updateMatrixWorld(true);
    const found = crossings(under, meshes.filter(mesh => mesh.userData.hair)).length;
    assert.ok(found <= 100, 'hair crosses it in ' + found + ' places');
    human.dispose();
  });

  // Fails when locks fall into the pocket between the neck and a standing collar.
  // They stay in there, and the coat shows through a slot a finger wide.
  test(file + ' straight hair closes over the collar of a lab coat', async () => {
    base ??= await loadHuman(join(folder, file));
    const human = assembleHuman(base, { ...looks['a lab coat'], hair: 'long_straight', level: 'live', pose: { joints: relaxed } });
    human.root.updateMatrixWorld(true);
    // Layers of hair in columns 4 mm wide, from 6 to 16 cm under the root of the neck.
    const neck = human.bones.neck_01.getWorldPosition(new Vector3()), columns = 40, rows = 10, layers = new Float64Array(columns * rows);
    const cards = human.lod[0].find(mesh => mesh.userData.hair && /_cards$/.test(mesh.material.name)), { index, attributes: { position, uv } } = cards.geometry;
    const points = Array.from({ length: position.count }, (_, i) => cards.getVertexPosition(i, new Vector3()).applyMatrix4(cards.matrixWorld).sub(neck));
    for (let k = 0; k < index.count; k += 3) {
      const corners = [0, 1, 2].map(j => index.getX(k + j)), [a, b, c] = corners.map(i => points[i]);
      // The sparse half of the texture holds single hairs, which cover nothing.
      if (a.z + b.z + c.z > 0 || corners.reduce((sum, i) => sum + uv.getX(i), 0) / 3 >= .5) continue;
      const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2, steps = 6;
      for (let i = 0; i < steps; i++) for (let j = 0; j < steps - i; j++) {
        const s = (i + .33) / steps, t = (j + .33) / steps;
        const x = Math.floor((a.x + s * (b.x - a.x) + t * (c.x - a.x)) / .004 + columns / 2), y = Math.floor(-(a.y + s * (b.y - a.y) + t * (c.y - a.y) + .06) / .01);
        if (x >= 0 && x < columns && y >= 0 && y < rows) layers[y * columns + x] += area / 21 / 4e-5;
      }
    }
    const cover = Array.from({ length: columns }, (_, x) => Array.from({ length: rows }, (_, y) => Math.min(3, layers[y * columns + x])).reduce((a, b) => a + b) / rows);
    const thin = cover.indexOf(Math.min(...cover));
    assert.ok(cover[thin] > 1, 'only ' + cover[thin].toFixed(2) + ' layers of hair ' + 4 * (thin - columns / 2) + ' mm beside the spine');
    // Such a lock runs round the neck or climbs out as a hook when the head bows.
    const physics = createHairPhysics(human);
    human.setPose({ joints: { ...relaxed, head: { pitch: 30 } } });
    physics.settle();
    human.root.updateMatrixWorld(true);
    human.bones.neck_01.getWorldPosition(neck);
    points.forEach((p, i) => cards.getVertexPosition(i, p).applyMatrix4(cards.matrixWorld).sub(neck));
    let level = 0;
    for (let k = 0; k < index.count; k += 3) {
      const [i, j, l] = [0, 1, 2].map(n => index.getX(k + n)), [a, b, c] = [i, j, l].map(n => points[n]);
      if (a.z + b.z + c.z > -.06 || a.y + b.y + c.y > .3) continue;
      // The direction in which the texture runs from the root to the tip.
      const [u1, u2] = [j, l].map(n => uv.getX(n) - uv.getX(i)), along = new Vector3().subVectors(c, a).multiplyScalar(u1).addScaledVector(new Vector3().subVectors(b, a), -u2);
      if (along.multiplyScalar(Math.sign(u1 * (uv.getY(l) - uv.getY(i)) - u2 * (uv.getY(j) - uv.getY(i)))).normalize().y > -.2) level++;
    }
    assert.ok(level < 20, level + ' faces of the hair behind the neck run level or upwards');
    physics.dispose();
    human.dispose();
  });
}
