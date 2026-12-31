// Long hair lies over the coat, vest or apron of a worker, not under it.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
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

// Fails when the hair is styled before an accessory that it falls over.
test('Accessories beneath the hair go on before it, all others after it', () => {
  const install = () => {}, parts = createLibrary({
    hair: { loose: { install } },
    accessories: { bag: { sockets: ['waist'], install }, vest: { sockets: ['chest'], beneathHair: true, install } },
  });
  const order = parts.resolve({ hair: 'loose', accessories: ['bag', 'vest'] }).map(({ id }) => id.split('@')[0]);
  assert.deepEqual(order, ['accessories/vest', 'hair/loose', 'accessories/bag']);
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
}
