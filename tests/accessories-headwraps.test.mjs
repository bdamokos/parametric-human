import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Raycaster, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, identities, poses, shortHeavy, tallSlim } from './support/catalog.mjs';
import { createRays } from '../src/crowd/rays.mjs';
import { gather } from '../src/crowd/soup.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { headwrapsCatalog, registerHeadwraps } from 'parametric-human/accessories/headwear';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';

registerHeadwraps();
enableWardrobeStyling();

const wardrobes = ['basic_top', 'long_sleeve', 'jacket'].map(top => [top, 'trousers']);
accessorySuite(['hijab', 'turban', 'kippah', 'kufi'].map(id => ({ id, wardrobes })), { inPoses: ['neutral', 'turn', 'seated'], catalog: headwrapsCatalog });
const wraps = meshes => meshes.filter(m => /^Accessory_(hijab|turban)_/.test(m.material.name));

test('the wraps gather long hair and use lighter cloth at crowd detail', () => {
  for (const id of ['hijab', 'turban']) {
    const counts = ['live', 'crowd'].map(level => {
      const piece = id === 'hijab' ? { id, trim: '#503920' } : { id };
      const human = assembleHuman(syntheticHuman(), { level, hair: 'long', accessories: [{ ...piece, color: '#936827' }] });
      const pieces = wraps(human.lod[0]);
      assert.equal(pieces[0].material.color.getHexString(), '936827');
      if (piece.trim) assert.ok(pieces.some(m => m.material.color.getHexString() === piece.trim.slice(1)));
      assert.equal(Boolean(pieces[0].material.map), level === 'live');
      assert.ok(human.lod.flat().every(m => !/^(Hair_|Human_scalp)/.test(m.material.name)), id + ' leaves loose hair');
      const count = pieces.reduce((n, m) => n + m.geometry.index.count / 3, 0);
      human.dispose();
      return count;
    });
    assert.ok(counts[0] <= 25000 && counts[0] > counts[1] && counts[1] > 0, id + ' triangles ' + counts);
  }
});

test('tucking shortens the scarf and a fuller turban has a higher crown', () => {
  const base = syntheticHuman();
  function bounds(piece) {
    const human = assembleHuman(base, { level: 'crowd', wardrobe: ['basic_top', 'trousers'], accessories: [piece] });
    human.root.updateMatrixWorld(true);
    const box = new Box3();
    for (const mesh of wraps(human.lod[0])) box.expandByObject(mesh, true);
    human.dispose();
    return box;
  }
  const draped = bounds('hijab'), tucked = bounds({ id: 'hijab', style: 'tucked' });
  assert.ok(draped.min.y < tucked.min.y && draped.max.x > tucked.max.x);
  const low = bounds({ id: 'turban', volume: 0 }), high = bounds({ id: 'turban', volume: 1 });
  assert.ok(high.max.y > low.max.y && high.max.x > low.max.x);
});

// With neat layers on one side only it is another style, known by another name.
test('a Patiala turban has as many layers on the left as on the right', () => {
  const human = assembleHuman(syntheticHuman(), { accessories: [{ id: 'turban', style: 'patiala' }] }), ray = new Raycaster();
  human.root.updateMatrixWorld(true);
  const cloth = wraps(human.lod[0]), box = new Box3();
  // Each turn of the cloth is a piece of its own.
  const turns = new Map(cloth.map(mesh => {
    box.expandByObject(mesh, true);
    const { index: { array: index }, attributes: { position: { count } } } = mesh.geometry;
    const up = Array.from({ length: count }, (_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    for (let f = 0; f < index.length; f += 3) { up[root(index[f + 1])] = root(index[f]); up[root(index[f + 2])] = root(index[f]); }
    return [mesh, face => root(face.a)];
  }));
  const middle = box.getCenter(new Vector3()).setY(box.min.y + .05), out = new Vector3();
  const layers = azimuth => {
    const seen = new Set();
    for (let up = -20; up <= 80; up++) {
      out.setFromSphericalCoords(1, (90 - up) * Math.PI / 180, azimuth * Math.PI / 180);
      ray.set(middle.clone().addScaledVector(out, .5), out.clone().negate());
      const hit = ray.intersectObjects(cloth, false)[0];
      // Below the brow the ray goes on to the inside of the far side.
      if (hit?.distance < .5) seen.add(hit.object.uuid + turns.get(hit.object)(hit.face));
    }
    return seen.size;
  };
  for (const azimuth of [30, 60]) {
    const left = layers(azimuth), right = layers(-azimuth);
    assert.ok(Math.abs(left - right) <= 1 && Math.min(left, right) >= 6, `${azimuth} degrees from the front: ${left} left, ${right} right`);
  }
  human.dispose();
});

// From the front of the posed head, nothing should come between the cloth
// opening and the brow, eyes, mouth or point of the chin.
function face(human, cloth) {
  const head = human.socket('head'), eye = head.worldToLocal(human.bones.eye_l.getWorldPosition(new Vector3()));
  const forward = new Vector3(0, 0, 1).transformDirection(head.matrixWorld);
  const ray = new Raycaster();
  for (const [name, x, y] of [['brow', 1, .019], ['eye', 1, 0], ['mouth', .45, -.063], ['chin', 0, -.093]]) {
    for (const side of [-1, 1]) {
      const target = new Vector3(side * x * eye.x, eye.y + y, .04).applyMatrix4(head.matrixWorld);
      ray.set(target.clone().addScaledVector(forward, .24), forward.clone().negate());
      ray.far = .24;
      const hit = ray.intersectObjects(cloth, false)[0];
      if (hit) assert.fail(hit.object.name + ' covers the ' + name);
    }
  }
}

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
// Sikhs keep their hair uncut and wind the cloth over the ears. Above them it sits like a hat.
for (const file of bases) test(file + ' a Sikh turban goes over the tops of the ears', async () => {
  const base = await loadHuman(join(folder, file));
  for (const style of ['dumalla', 'patiala']) {
    const human = assembleHuman(base, { hair: 'long', accessories: [{ id: 'turban', style }] }), ray = new Raycaster(), p = new Vector3(), inside = new Vector3();
    human.root.updateMatrixWorld(true);
    const skin = human.lod[0].find(m => m.material.name === 'Human_skin'), eye = human.bones.eye_l.getWorldPosition(new Vector3()), points = [];
    for (let i = 0; i < skin.geometry.attributes.position.count; i++) if (Math.abs(skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).y - eye.y) < .05) points.push(p.clone());
    for (const side of [-1, 1]) {
      // The ears stand out furthest at the height of the eyes.
      const reach = Math.max(...points.map(q => side * q.x)), top = points.filter(q => side * q.x > reach - .006).reduce((a, b) => b.y > a.y ? b : a);
      ray.set(inside.copy(top).setX(top.x + side * .1), new Vector3(-side, 0, 0));
      const [hit] = ray.intersectObjects([skin, ...wraps(human.lod[0])], false);
      assert.ok(hit && hit.object !== skin, `${style}: a bare ear on side ${side}`);
    }
    human.dispose();
  }
});

const nod = { joints: { ...poses.neutral.joints, head: { pitch: 20 } } };
for (const file of bases) test(file + ' the face stays open and the wraps clear the collar and glasses', async () => {
  const base = await loadHuman(join(folder, file));
  const faults = [];
  for (const [piece, top, identity, hair] of [
    [{ id: 'hijab' }, 'hoodie', identities[0], 'short'],
    [{ id: 'hijab' }, 'hoodie', identities[1], 'long'],
    [{ id: 'hijab', style: 'tucked' }, 'long_sleeve', identities[2], 'braid'],
    [{ id: 'hijab' }, 'jacket', shortHeavy, 'bun'],
    [{ id: 'hijab', style: 'tucked' }, 'jacket', identities[2], 'short'],
    [{ id: 'turban', volume: 0 }, 'jacket', identities[0], 'short'],
    [{ id: 'turban', volume: 1 }, 'basic_top', identities[2], 'ponytail'],
    [{ id: 'turban' }, 'long_sleeve', tallSlim, 'afro'],
    [{ id: 'turban', style: 'dumalla' }, 'jacket', identities[0], 'long'],
    [{ id: 'turban', style: 'patiala' }, 'long_sleeve', identities[1], 'short'],
    [{ id: 'turban', style: 'safa' }, 'jacket', identities[2], 'bun'],
  ]) {
    const accessories = [piece, 'glasses', 'hearing_aid'];
    if (top === 'hoodie' && hair === 'long') accessories.push('pendant');
    const facialHair = piece.id === 'turban' && file === 'male_base.glb' ? 'full_beard' : null;
    const human = assembleHuman(base, { ...identity, wardrobe: [top, 'trousers'], hair, facialHair, accessories });
    if (facialHair) assert.ok(human.lod[0].some(m => m.material.name === 'Facial_hair'));
    for (const meshes of human.lod) {
      const locks = meshes.filter(m => m.material.name.startsWith('Hair_'));
      if (piece.id === 'turban' && hair === 'short') {
        const bounds = new Box3();
        for (const mesh of locks) bounds.expandByObject(mesh, true);
        assert.ok(bounds.min.y < new Box3().setFromObject(wraps(meshes)[0], true).min.y, 'short hair below the rim');
      } else assert.equal(locks.length, 0, 'hair gathered under ' + piece.id);
    }
    for (const [pose, entry] of Object.entries({ neutral: poses.neutral, turn: poses.turn, nod })) {
      human.setPose(entry);
      human.root.updateMatrixWorld(true);
      for (const [level, meshes] of human.lod.entries()) {
        human.setLOD(level);
        const cloth = wraps(meshes);
        face(human, cloth);
        const locks = meshes.filter(m => m.material.name.startsWith('Hair_'));
        const hit = firstCrossing(meshes.filter(m => /^(Human_skin|Garment_|Hair_|Facial_hair|Accessory_(glasses|hearing_aid|pendant)_)/.test(m.material.name)), cloth)
          ?? (locks.length && firstCrossing(meshes.filter(m => m.material.name === 'Human_skin'), locks));
        if (hit) {
          const at = human.socket('head').worldToLocal(hit.point).multiplyScalar(1000).toArray().map(Math.round);
          faults.push([hit.meshB.name, 'crosses', hit.meshA.material.name, top, 'LOD' + level, pose, at].join(' '));
        }
      }
    }
    human.dispose();
  }
  assert.equal(faults.length, 0, faults.join('\n'));
});

// Someone who walks in the cold hunches, which lifts the hem beside the open
// neck of a coat.
for (const file of bases.filter(file => file.startsWith('female'))) test(file + ' the hijab leaves no bare shoulder beside an open coat in the cold', async () => {
  const human = assembleHuman(await loadHuman(join(folder, file)), {
    age: 33, hair: 'short', accessories: ['hijab'], wardrobe: ['breton', { id: 'peacoat', open: true }, 'trousers'],
  });
  const plan = planFootsteps({ skeleton: human.skeleton, startPos: { x: 0, y: 0, z: -2.2 }, targetPos: { x: 0, y: 0, z: 2.2 }, seed: 11, mood: 'cold' });
  evaluateLocomotionPose(human.skeleton, plan, plan.duration / 2);
  createHelperDriver(human)();
  human.root.updateMatrixWorld(true);
  const meshes = human.lod[0].filter(m => /^(Human_skin|Garment_|Accessory_)/.test(m.material.name));
  const { part, parts, ...soup } = gather(human, meshes), { cast } = createRays(soup), bare = [];
  const neck = human.bones.neck_01.getWorldPosition(new Vector3());
  // From a little above the shoulder on either side.
  for (const side of [-1, 1]) for (let y = -.08; y <= .06; y += .01) for (let z = -.1; z <= .12; z += .01) {
    const hit = cast(neck.x + side * .5, neck.y + y + .07, neck.z + z, -side * .99, -.14, 0, 1);
    if (hit && parts[part[hit.triangle]].name === 'Human_skin') bare.push([side, y.toFixed(2), z.toFixed(2)].join(' '));
  }
  human.dispose();
  assert.equal(bare.length, 0, bare.join('\n'));
});
