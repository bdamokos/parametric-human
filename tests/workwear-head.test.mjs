import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Raycaster, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { compress, coverFor } from '../src/hair/cover.mjs';
import { scalp } from '../src/hair/kit.mjs';
import { hairSuite, poses, tried } from './support/catalog.mjs';
import { crossingTest, firstCrossing } from './support/clearance.mjs';
import { cover } from './support/cover.mjs';
import { check } from './support/known.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { workOf } from './support/work.mjs';

registerWorkwear(library);

const helmets = [{ id: 'hard_hat', strap: true }, { id: 'bike_helmet' }], glasses = { id: 'safety_glasses' };
const pieces = [...helmets, glasses];
const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const named = (meshes, id, finish = '') => [...new Set(meshes)].filter(m => m.material.name.startsWith('Accessory_' + id + '_' + finish));
const triangles = meshes => meshes.reduce((sum, m) => sum + m.geometry.index.count / 3, 0);

// Hair pressed under a helmet must not be pushed into the ears or the brow.
hairSuite(['short', 'bob', 'long', 'ponytail'], { hats: helmets.map(({ id }) => id), inPoses: ['neutral', 'turn'] });

test('protective headgear attaches to the head, stays within budget and disposes', () => {
  for (const piece of pieces) {
    const { result: human, work } = workOf(() => assembleHuman(syntheticHuman(), { accessories: [piece], hair: 'bob', morphs: { height_delta: 1 } }));
    assert.ok(work < 100e6, `${piece.id} takes ${work / 1e6 | 0} million steps`);
    const meshes = named(human.lod.flat(), piece.id), owned = new Set(meshes.flatMap(m => [m.geometry, m.material, m.material.map, m.material.bumpMap].filter(Boolean)));
    assert.ok(triangles(meshes) < 25000, piece.id + ' uses ' + triangles(meshes) + ' triangles');
    for (const m of meshes) {
      assert.ok(m.parent === human.socket('head') && human.lod.every(level => level.includes(m)), m.name);
      for (const a of Object.values(m.geometry.attributes)) assert.ok(a.array.every(Number.isFinite), m.name);
    }
    let released = 0;
    for (const resource of owned) resource.addEventListener('dispose', () => released++);
    human.dispose();
    assert.equal(released, owned.size, piece.id);
  }
});

test('colours, the chin strap and the lens reach their own parts', () => {
  const shown = (piece, finish) => {
    const human = assembleHuman(syntheticHuman(), { accessories: [piece] }), found = named(human.lod[0], piece.id, finish)[0]?.material;
    human.dispose();
    return found;
  };
  assert.equal(shown({ id: 'hard_hat', color: '#f2b705' }, 'shell').color.getHexString(), 'f2b705');
  assert.equal(shown({ id: 'bike_helmet', color: '#d9dcdc', trim: '#c9502c' }, 'shell').color.getHexString(), 'd9dcdc');
  assert.equal(shown({ id: 'bike_helmet', color: '#d9dcdc', trim: '#c9502c' }, 'trim').color.getHexString(), 'c9502c');
  assert.equal(shown({ id: 'safety_glasses', color: '#3366aa' }, 'arms').color.getHexString(), '3366aa');
  assert.ok(shown({ id: 'hard_hat', strap: true }, 'webbing') && !shown('hard_hat', 'webbing') && !shown({ id: 'hard_hat' }, 'webbing'));
  const clear = shown(glasses, 'lens');
  assert.ok(clear.transparent && clear.opacity < .3 && clear.userData.finish === 'lens');
  assert.ok(!shown(glasses, 'tint') && shown({ ...glasses, lens: 'smoke' }, 'tint').opacity > shown({ ...glasses, lens: 'amber' }, 'tint').opacity);
  assert.throws(() => assembleHuman(syntheticHuman(), { accessories: [{ ...glasses, lens: 'mirror' }] }), RangeError);
});

// The scalp fit is only valid while the parts go on. Keep the one they used.
let fit;
library.accessories.register('workwear_fit', { sockets: ['head'], install: ({ figure }) => { fit = scalp(figure); } });

test('a helmet presses the hair above its rim and leaves the rest alone', () => {
  for (const { id } of helmets) {
    const human = assembleHuman(syntheticHuman(), { hair: 'long', accessories: [id, 'workwear_fit'] }), cover = coverFor(human.recipe);
    assert.equal(cover?.id, id);
    const low = fit.offset(new Vector3(.6, -.7, -.4), 30), high = fit.offset(new Vector3(.3, .8, -.2), 30);
    assert.ok(compress(low.clone(), fit, cover).equals(low), id);
    assert.ok(compress(high.clone(), fit, cover).distanceTo(high) > 20, id);
    human.dispose();
  }
});

if (bases.includes('female_base.glb')) {
  test('the arms of safety glasses stay under swept-back hair behind the ears', async () => {
    const base = await loadHuman(join(folder, 'female_base.glb'));
    const human = assembleHuman(base, { age: 68, hair: 'chignon', accessories: [glasses], level: 'live' });
    human.root.updateMatrixWorld(true);
    const arms = named(human.lod[0], glasses.id, 'arms'), hair = human.lod[0].filter(m => m.material.name.startsWith('Hair_'));
    const head = human.socket('head'), ray = new Raycaster();
    // In profile the temple should disappear into the hair once, without
    // a second strip of frame coming back into view over the pinna.
    for (const side of [-1, 1]) for (const z of [-.016, -.020, -.023]) {
      ray.set(head.localToWorld(new Vector3(side * .15, .048, z)), new Vector3(-side, 0, 0).transformDirection(head.matrixWorld));
      const [arm] = ray.intersectObjects(arms, false), [lock] = ray.intersectObjects(hair, false);
      assert.ok(arm && lock && lock.distance < arm.distance, 'visible temple on side ' + side + ' at ' + z);
    }
    human.dispose();
  });
}

for (const file of bases) {
  test(file + ' the temples clear the ear and both helmet straps on narrow faces across ages', async () => {
    const base = await loadHuman(join(folder, file));
    for (const age of [25, 55, 68, 85]) for (const helmet of helmets) {
      const human = assembleHuman(base, { age, morphs: { face_narrow: 1 }, accessories: [helmet, glasses] });
      human.root.updateMatrixWorld(true);
      const arms = named(human.lod[0], glasses.id, 'arms'), label = helmet.id + ' at ' + age;
      assert.ok(!firstCrossing(arms, named(human.lod[0], helmet.id)), label + ' through the glasses');
      for (const [level, meshes] of human.lod.entries()) {
        human.setLOD(level);
        assert.ok(!firstCrossing(arms, meshes.filter(m => m.material.name === 'Human_skin')), label + ' through the ear at level ' + level);
      }
      human.dispose();
    }
  });

  // The glasses go on together with each helmet, so they must fit each other too.
  test(file + ' helmets and glasses clear the skin and each other in every pose', async t => {
    const base = await loadHuman(join(folder, file));
    for (const helmet of helmets) for (const identity of tried) {
      const human = assembleHuman(base, { wardrobe: ['basic_top', 'basic_shorts'], accessories: [helmet, glasses], ...identity }), who = helmet.id + ' ' + JSON.stringify(identity);
      for (const name of ['neutral', 'turn', 'gaze', 'seated']) {
        human.setPose(poses[name]);
        human.root.updateMatrixWorld(true);
        for (const level of [0, 1]) {
          human.setLOD(level);
          const crosses = crossingTest(human.lod[level].filter(m => m.isSkinnedMesh && !/^(Accessory|Hair)_/.test(m.material.name)));
          for (const mesh of [...named(human.lod[level], helmet.id), ...named(human.lod[level], glasses.id)]) {
            const hit = crosses([mesh]);
            await check(t, !hit, hit && [mesh.name, 'crosses', hit.meshA.material.name, 'at', human.socket('head').worldToLocal(hit.point.clone()).toArray().map(v => (1000 * v).toFixed(1)), 'LOD' + level, name, who].join(' '));
          }
        }
      }
      const hit = firstCrossing(named(human.lod[0], helmet.id), named(human.lod[0], glasses.id));
      await check(t, !hit, hit && [hit.meshA.name, 'crosses', hit.meshB.name, who].join(' '));
      human.dispose();
    }
  });

  // From the crown down to the brow and the ears, the shell encloses the head
  // with room for its cradle, and rests neither on the eyes nor on the ears.
  test(file + ' shells enclose the pressed hair and sit above the brow', async () => {
    const base = await loadHuman(join(folder, file)), p = new Vector3();
    for (const { id, hair, identity } of cover({ id: helmets.map(h => h.id), hair: ['short', 'bob', 'long', 'ponytail'], identity: tried })) {
      const human = assembleHuman(base, { hair, accessories: [id, 'workwear_fit'], ...identity }), rules = coverFor(human.recipe), label = [id, hair, JSON.stringify(identity)].join(' ');
      const shell = named(human.lod[0], id, 'shell')[0].geometry, trim = named(human.lod[0], id, 'trim')[0]?.geometry, box = new Box3();
      const faces = [];
      for (const { attributes: { position }, index } of [shell, trim].filter(Boolean)) {
        const at = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).multiplyScalar(1000));
        for (const q of at) box.expandByPoint(q);
        for (let k = 0; k < index.count; k += 3) faces.push([0, 1, 2].map(n => at[index.getX(k + n)]));
      }
      const eye = human.bones.eye_l.getWorldPosition(new Vector3());
      human.root.updateMatrixWorld(true);
      assert.ok(box.min.y > human.socket('head').worldToLocal(eye).y * 1000 - 15, label + ' covers the eyes or the ears');
      // The shell by direction from the middle of the head: its furthest point.
      const steps = 60, reach = new Map(), cell = q => Math.round(Math.atan2(q.x, q.z) / Math.PI * steps) + ' ' + Math.round(Math.asin(q.y / q.length()) / Math.PI * steps);
      for (const face of faces) for (const [u, w] of [[0, 0], [1, 0], [0, 1], [.33, .33], [.5, .5], [.5, 0], [0, .5]]) {
        p.copy(face[0]).multiplyScalar(1 - u - w).addScaledVector(face[1], u).addScaledVector(face[2], w).sub(fit.centre);
        reach.set(cell(p), Math.max(reach.get(cell(p)) ?? 0, p.length()));
      }
      let over = 0;
      for (const mesh of human.lod.flat().filter(m => m.material.name.startsWith('Hair_'))) {
        const { array } = mesh.geometry.attributes.position;
        for (let k = 0; k < array.length; k += 3) {
          p.fromArray(array, k);
          if (mesh.isSkinnedMesh) p.sub(fit.origin);
          p.multiplyScalar(1000).sub(fit.centre);
          const u = p.clone().divide(fit.radii).normalize(), far = reach.get(cell(p));
          if (!far || u.y - rules.rim(Math.atan2(u.x, u.z)) < 2.2 * rules.blend) continue;
          over = Math.max(over, p.length() - far);
        }
      }
      assert.ok(over <= 0, `${label} lets hair ${over.toFixed(1)} mm through`);
      human.dispose();
    }
  });
}
