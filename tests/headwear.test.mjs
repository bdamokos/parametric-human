import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual as alike } from 'node:util';
import { Box3, Vector3 } from 'three';
import { assembleHuman, hairStrands, library } from 'parametric-human';
import { headwear, headwearCatalog, headwearFabrics } from 'parametric-human/accessories/headwear';
import { describeFigure } from 'parametric-human/export';
import { loadHuman } from 'parametric-human/node';
import { freeze } from '../scripts/studio/freeze.mjs';
import { coverFor } from '../src/hair/cover.mjs';
import { scalp } from '../src/hair/kit.mjs';
import { poses } from './support/catalog.mjs';
import { crossingTest } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const cap = 'baseball_cap', reverse = { id: cap, backward: true };
const meshes = (figure, name, lod = 0) => figure.lod[lod].filter(m => m.material.name.startsWith(name));
const bounds = mesh => new Box3().setFromBufferAttribute(mesh.geometry.attributes.position);

test('the public hat patterns use the registered parts and carry their fabric into export', () => {
  for (const { id } of headwearCatalog) assert.equal(library.accessories.get(id).install, headwear[id].install);
  const base = syntheticHuman();
  for (const [k, id] of [cap, 'beanie', 'bucket_hat', 'fedora', 'sun_hat'].entries()) {
    const fabric = headwearFabrics[k], trim = '#314760';
    const human = assembleHuman(base, { accessories: [{ id, fabric, trim, color: '#b57e41' }] });
    const [main, ...detail] = meshes(human, 'Accessory_' + id + '_');
    assert.equal(main.material.map.name, fabric);
    assert.ok(detail.some(m => m.material.color.getHexString() === trim.slice(1)), id);
    // A row collapsing to a point still has separate UVs for its sectors.
    // Exporting both halves of those quads would leave zero-area triangles.
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    for (const { geometry, name } of [main, ...detail]) {
      const { index, attributes: { position, uv } } = geometry;
      if (uv) assert.ok(uv.count === position.count && uv.array.every(Number.isFinite), name);
      for (let i = 0; i < index.count; i += 3) {
        a.fromBufferAttribute(position, index.getX(i));
        b.fromBufferAttribute(position, index.getX(i + 1)).sub(a);
        c.fromBufferAttribute(position, index.getX(i + 2)).sub(a);
        assert.ok(b.cross(c).lengthSq() > 0, name + ' triangle ' + i / 3);
      }
    }
    const exported = describeFigure(human, { film: false });
    const saved = exported.meshes.find(m => m.name === main.name);
    const { surface } = exported.materials[saved.material];
    assert.ok(alike(saved.uv[0], main.geometry.attributes.uv.array), id);
    assert.ok(alike(exported.textures[surface.base_color.texture].data, main.material.map.image.data), id);
    human.dispose();
  }
  for (const hat of [{ ...reverse, backward: 'false' }, { id: 'beanie', slouch: 2 }, { id: 'fedora', fabric: 'unknown' }]) {
    assert.throws(() => assembleHuman(base, { accessories: [hat] }), /backward|slouch|fabric/);
  }
});

test('wearing a hat leaves no cover, extra buffers or textures on the next bare groom', () => {
  const base = syntheticHuman();
  const bare = assembleHuman(base, { hair: 'ponytail' });
  assembleHuman(base, { hair: 'ponytail', accessories: [cap] }).dispose();
  const again = assembleHuman(base, { hair: 'ponytail', accessories: [] });
  assert.equal(coverFor(again.recipe), null);
  const buffers = figure => figure.lod.flat().filter(m => m.userData.groom).map(m => {
    assert.ok(!('cover' in m.userData.groom));
    const { index, attributes } = m.geometry;
    return [m.name, index.array, Object.entries(attributes).map(([name, a]) => [name, a.array]),
      Object.keys(m.material).filter(key => m.material[key]?.isTexture), m.material.customProgramCacheKey()];
  });
  assert.ok(alike(buffers(again), buffers(bare)));
  bare.dispose();
  again.dispose();
});

test('slouch changes the crown and leaves the folded cuff seated', () => {
  const base = syntheticHuman();
  const knit = slouch => {
    const human = assembleHuman(base, { accessories: [{ id: 'beanie', slouch }] });
    const [crown, label] = meshes(human, 'Accessory_beanie_');
    const result = [bounds(crown), bounds(label)];
    human.dispose();
    return result;
  };
  const [fitted, low] = knit(0), [loose, high] = knit(1);
  assert.ok(loose.max.y > fitted.max.y + .004);
  assert.ok(high.equals(low));
});

// A curl interpolated from the card surface can stand out beyond the card.
// Measure the exported curves against the analytic scalp in the posed head.
let fit;
library.accessories.register('strand_fit', { sockets: ['head'], install: ({ figure }) => { fit = scalp(figure); } });
test('individual offline curls stay tucked when the head turns', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'short_curls', accessories: ['bucket_hat', 'strand_fit'], pose: poses.turn });
  const { points } = hairStrands(human, { limit: 5000 });
  const local = human.socket('head').matrixWorld.clone().invert(), p = new Vector3(), d = new Vector3();
  let tested = 0, highest = 0;
  for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i).applyMatrix4(local).multiplyScalar(1000);
    d.copy(p).sub(fit.centre).divide(fit.radii).normalize();
    if (d.y < .3) continue;
    tested++;
    highest = Math.max(highest, p.distanceTo(fit.centre) - fit.offset(d, 0).distanceTo(fit.centre));
  }
  assert.ok(tested > 100 && highest < 5, tested + ' points, highest ' + highest + ' mm');
  human.dispose();
});

// Without a saved groom the studio combs the scalp cards a second time,
// raising new flyaways through an otherwise clear crown.
test('the studio frame carries fitted scalp fibres even without a moving tail', async t => {
  const out = await mkdtemp(join(tmpdir(), 'hat-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  const human = assembleHuman(syntheticHuman(), { level: 'live', hair: 'short_curls', accessories: ['bucket_hat'] });
  t.after(() => human.dispose());
  freeze(out, 'curls', human, {});
  const frame = JSON.parse(await readFile(join(out, 'curls.json'), 'utf8'));
  const { strands } = frame.meshes.find(m => m.material === 'Hair_short_curls_cards');
  assert.ok(strands?.strands > 0 && strands.points > strands.strands);
  // Packed x, y, z and radius per point, RGB and a count per strand.
  assert.equal((await stat(join(out, strands.file))).size, 16 * (strands.points + strands.strands));
});

// Stray cards and coarse triangles can pass through the folded edge even
// when their ends are inside the crown or below the brim. Test the faces of
// both meshes, including the underside of the bill and the inside band.
const folder = process.env.HUMAN_BASES;
const looks = [
  [cap, 'ponytail'], [reverse, 'ponytail'], [reverse, 'short'], [cap, 'bob'],
  ['beanie', 'afro'], ['beanie', 'long'], ['bucket_hat', 'curly_bob'],
  ['bucket_hat', 'afro'], ['fedora', 'bob'], ['fedora', 'long'], ['sun_hat', 'short_curls'],
  // The frames lift some of these curls back into the lining after posing.
  [reverse, 'long', 0], [reverse, 'afro', 0], [cap, 'curly_bob', 0], ['fedora', 'afro', 0],
  ['sun_hat', 'afro'], ['bucket_hat', 'ponytail'], ['beanie', 'curly_bob'],
];
for (const file of folder ? (await readdir(folder)).filter(f => f.endsWith('_base.glb')) : []) {
  test(file + ' hats clear both hair meshes, the brow, ears and spectacles', async () => {
    const base = await loadHuman(join(folder, file)), collisions = [];
    for (const [k, [hat, hair, wide = k % 2 ? -.65 : .7]] of looks.entries()) {
      const id = hat.id ?? hat;
      const human = assembleHuman(base, { level: 'live', hair, accessories: [hat, 'glasses'],
        face: { skull_width: wide, skull_length: -wide }, wardrobe: ['basic_top'], pose: poses.turn });
      human.root.updateMatrixWorld(true);
      const shell = meshes(human, 'Accessory_' + id + '_'), crossing = crossingTest(shell);
      const glasses = meshes(human, 'Accessory_glasses_');
      assert.ok(shell.length && glasses.length);
      for (const lod of [0, 1]) {
        const locks = meshes(human, 'Hair_', lod), skin = meshes(human, 'Human_skin', lod);
        assert.ok(locks.length && skin.length);
        const hit = crossing([...skin, ...locks, ...glasses]);
        if (hit) {
          const local = human.socket('head').worldToLocal(hit.point.clone()).multiplyScalar(1000);
          collisions.push({ hat, hair, wide, lod, part: hit.meshA.name, other: hit.meshB.name, mm: local.toArray().map(Math.round) });
        }
      }
      if (id === cap) {
        const bill = bounds(meshes(human, 'Accessory_baseball_cap_bill')[0]);
        const strap = bounds(meshes(human, 'Accessory_baseball_cap_strap')[0]);
        assert.ok(hat.backward ? bill.min.z < -.13 && strap.min.z > 0 : bill.max.z > .13 && strap.max.z < 0);
        if (hair === 'ponytail') {
          const tail = meshes(human, 'Hair_').find(m => m.isSkinnedMesh);
          const root = new Vector3(...tail.userData.hair.guides[0][0]);
          const height = root.y - tail.userData.groom.centre.y;
          // The forward tail emerges through the arch above the strap.
          // Under the reversed bill the same hair hangs from the nape.
          assert.ok(hat.backward ? height < -.02 : height > 0);
          const socket = human.socket('head').matrixWorld.clone().invert();
          const tie = root.applyMatrix4(human.bones.head.matrixWorld.clone().multiply(
            human.skeleton.boneInverses[human.skeleton.bones.indexOf(human.bones.head)])).applyMatrix4(socket);
          if (!hat.backward) assert.ok(tie.y > strap.max.y && Math.abs(tie.x) < .01);
        }
      }
      human.dispose();
    }
    assert.deepEqual(collisions, []);
  });
}
