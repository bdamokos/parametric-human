// Every worn mesh says what it is, and whatever goes on over the clothes lies on workwear too.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, BufferGeometry, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { CARRIED, WORKWEAR, WRAP, closedBy, isCloth, isDressed, isSkin, isWorkwear, settles, wear, wornAs } from '../src/shared/worn.mjs';
import { crossings } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { relaxed } from './support/worn.mjs';

registerWorkwear(library);
const named = name => new Mesh(new BufferGeometry(), new MeshStandardMaterial({ name }));

// Fails when a garment of somebody's own, which only has a name, is no longer taken for one.
test('A garment is known by the name of its material', () => {
  const [skin, shirt, coat, tights, shoe, ring] = ['Human_skin', 'Garment_top', 'Garment_outerwear_lining', 'Garment_legwear_knit', 'Garment_feet', 'Accessory_ring_gold'].map(named);
  assert.ok(isSkin(skin) && isDressed(skin) && !settles(skin) && !isCloth(skin));
  for (const mesh of [shirt, coat, tights]) assert.ok(isCloth(mesh) && isDressed(mesh) && settles(mesh) && !isWorkwear(mesh), mesh.material.name);
  assert.ok(isDressed(shoe) && !isCloth(shoe));
  assert.ok(!isDressed(ring) && !isSkin(ring) && !isWorkwear(ring));
  assert.deepEqual([skin, tights, shirt, coat].map(mesh => wornAs(mesh).layer).toSorted(), [skin, tights, shirt, coat].map(mesh => wornAs(mesh).layer));
});

// Fails when a crowd or a page that copies a figure loses what its workwear is.
test('A copy of a mesh is worn as the mesh was', () => {
  const apron = wear(named('Accessory_apron_cloth'), { layer: WORKWEAR, slot: 'apron', closes: 'apron' });
  assert.ok(isWorkwear(apron.clone()));
  assert.equal(closedBy({ lod: [[apron.clone()]] }), 'apron');
});

// Fails when a maker of meshes forgets to say what they are: hair, straps and hands then go through them.
test('Workwear, scarves and bags say which layer they are', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['basic_top', 'jeans', 'lab_coat'], accessories: ['hi_vis_vest', 'knit_scarf', 'backpack'] });
  const layerOf = part => { const list = human.lod.flat().filter(mesh => mesh.material.name?.startsWith('Accessory_' + part + '_')); assert.ok(list.length, part); return [...new Set(list.map(mesh => wornAs(mesh).layer))]; };
  assert.deepEqual(layerOf('lab_coat'), [WORKWEAR]);
  assert.deepEqual(layerOf('hi_vis_vest'), [WORKWEAR]);
  assert.deepEqual(layerOf('knit_scarf'), [WRAP]);
  assert.deepEqual(layerOf('backpack'), [CARRIED]);
  assert.equal(closedBy(human), 'lab_coat');
  human.dispose();
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => /^(fe)?male_base\.glb$/.test(name)) : []) {
  // Fails when a part is fitted to the shirt alone: the lapels of the coat then come out
  // through the ends of the scarf, and a brooch disappears beneath the coat.
  test(file + ' a scarf and a brooch lie on a lab coat', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['oxford_shirt', 'trousers', 'lab_coat'], accessories: ['knit_scarf', 'brooch'], pose: { joints: relaxed } });
    human.root.updateMatrixWorld(true);
    const coat = human.lod[0].filter(isWorkwear), part = id => human.lod[0].filter(mesh => mesh.material.name?.startsWith('Accessory_' + id));
    assert.equal(crossings(coat, part('knit_scarf_')).length, 0);
    const boxes = part('brooch_').map(mesh => new Box3().setFromObject(mesh, true)), brooch = boxes.reduce((all, box) => all.union(box)), p = new Vector3();
    let near = 0;
    for (const mesh of coat) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (p.x < brooch.min.x || p.x > brooch.max.x || p.y < brooch.min.y || p.y > brooch.max.y || p.z < brooch.min.z - .05) continue;
      near++;
      assert.ok(p.z < brooch.max.z, 'The brooch is beneath the coat');
    }
    assert.ok(near, 'expected the coat beneath the brooch');
    human.dispose();
  });

  // Fails when the short front of a vest hangs on down through a lap. The shirt then lay
  // over the hem, and the vest came out again beneath it.
  test(file + ' the hem of a vest rests on the clothes over a lap', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['oxford_shirt', 'trousers'], accessories: ['hi_vis_vest'] });
    const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value }), joints = { ...both('hip', { raise: 88, abduct: 7 }), ...both('knee', { flex: 88 }), ...both('shoulder', { abduct: 14, raise: 18 }), ...both('elbow', { flex: 45 }) };
    const of = name => human.lod[0].filter(mesh => name.test(mesh.material.name)), through = pose => {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      return crossings(of(/^Garment_(top|bottom)/), of(/^Accessory_hi_vis_vest_(shell|binding)/)).length;
    };
    const standing = through({ joints: relaxed });
    for (const lean of [0, 25]) {
      const count = through({ seat: true, surfaceY: .45, joints: { ...joints, spine: { lean } } });
      assert.ok(count < 2 * standing, `leaning ${lean}°, ${count} edges go through the clothes, and ${standing} standing`);
    }
    human.dispose();
  });
}
