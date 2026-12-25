import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHangingMotion } from 'parametric-human/solvers';
import { hangingOf } from '../src/shared/hung.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, adults = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const down = new Vector3(0, -1, 0), top = ['basic_top', 'trousers'];
const leaning = { joints: { spine: { lean: 45 } } }, attitudes = { forward: leaning, supine: { root: { pitch: -90 } }, side: { root: { pitch: -90, roll: 90 } } };
const worn = (human, id) => human.lod[0].filter(mesh => mesh.name.startsWith('Accessory_' + id));
const objects = human => { let n = 0; human.root.traverse(() => n++); return n; };

test('a figure on which nothing hangs has no solver, and an upright necklace sleeps', () => {
  const bare = assembleHuman(syntheticHuman(), { wardrobe: top, accessories: ['choker', 'watch'] }), count = objects(bare);
  bare.setPose(leaning);
  assert.equal(hangingOf(bare), undefined);
  assert.equal(objects(bare), count);
  bare.dispose();
  const human = assembleHuman(syntheticHuman(), { wardrobe: top, accessories: ['pendant'] }), all = objects(human), meshes = worn(human, 'pendant');
  const geometry = meshes.map(mesh => mesh.geometry);
  human.setPose({ joints: { spine: { lean: 10 } } });
  assert.equal(objects(human), all);
  assert.ok(meshes.every(mesh => mesh.skeleton === human.skeleton));
  human.setPose(leaning);
  assert.ok(meshes.every(mesh => mesh.skeleton !== human.skeleton));
  human.setPose({});
  assert.equal(objects(human), all, 'it gives its joints back');
  assert.ok(meshes.every((mesh, i) => mesh.skeleton === human.skeleton && mesh.geometry === geometry[i]));
  human.dispose();
});

test('only two bags take a charm, and it is a tag or a ball', () => {
  assert.throws(() => assembleHuman(syntheticHuman(), { accessories: [{ id: 'crossbody_bag', charm: 'bell' }] }), /charm/);
  assert.throws(() => assembleHuman(syntheticHuman(), { accessories: [{ id: 'backpack', charm: 'tag' }] }), /charm/);
});

// How far the deepest vertex of the meshes is under the skin and clothes, in mm.
function depth(human, meshes) {
  const cell = .012, cells = new Map(), near = human.socket('chest').getWorldPosition(new Vector3()), p = new Vector3(), q = new Vector3();
  const at = v => Math.floor(v / cell);
  for (const body of human.lod[0].filter(mesh => mesh.visible && /^(Human_skin|Garment_)/.test(mesh.material.name))) {
    const points = Array.from({ length: body.geometry.attributes.position.count }, (_, i) => body.getVertexPosition(i, new Vector3()).applyMatrix4(body.matrixWorld)), index = body.geometry.index.array;
    for (let k = 0; k < index.length; k += 3) {
      const face = new Triangle(points[index[k]], points[index[k + 1]], points[index[k + 2]]);
      if (face.a.distanceTo(near) > .35) continue;
      const entry = { face, normal: face.getNormal(new Vector3()) }, ends = [Math.min, Math.max].map((most, s) => ['x', 'y', 'z'].map(axis => at(most(face.a[axis], face.b[axis], face.c[axis]) + (s ? .01 : -.01))));
      for (let x = ends[0][0]; x <= ends[1][0]; x++) for (let y = ends[0][1]; y <= ends[1][1]; y++) for (let z = ends[0][2]; z <= ends[1][2]; z++) {
        const key = x + ',' + y + ',' + z;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(entry);
      }
    }
  }
  let deepest = 0;
  for (const mesh of meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 17) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    let least = .01, side = 0;
    for (const { face, normal } of cells.get([p.x, p.y, p.z].map(at).join()) ?? []) {
      face.closestPointToPoint(p, q);
      const d = q.distanceTo(p), out = q.sub(p).negate().dot(normal);
      if (d > least + 1e-7 || (d > least - 1e-7 && Math.abs(out) <= Math.abs(side))) continue;
      least = Math.min(least, d);
      side = out;
    }
    if (side < 0) deepest = Math.max(deepest, 1000 * least);
  }
  return deepest;
}

for (const file of adults) test(file + ' necklaces hang by gravity when the trunk leans', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of ['pendant', 'layered_chains']) {
    const human = assembleHuman(base, { wardrobe: top, accessories: [id] }), meshes = worn(human, id), rest = human.socket('chest');
    const { solver } = hangingOf(human);
    for (const [name, pose] of Object.entries(attitudes)) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      const deep = depth(human, meshes);
      assert.ok(deep < .5, [id, name, deep.toFixed(2), 'mm under the surface'].join(' '));
      for (const { stretch } of solver.save().bodies.filter(body => body.x)) assert.ok(stretch < .02, [id, name, 'longer by', stretch].join(' '));
    }
    human.setPose(leaning);
    // Clear of the chest and below the throat it is plumb.
    const drop = solver.save().bodies.find(body => body.d);
    assert.ok(new Vector3().fromArray(drop.d).angleTo(down) < .02, id + ' hangs at ' + drop.d);
    assert.ok(rest.worldToLocal(new Vector3().fromArray(drop.place)).z > .06, id + ' hangs in front of the chest');
    const motion = createHangingMotion(human);
    let most = 0;
    for (let i = 0; i < 90; i++) {
      human.setPose({ joints: { spine: { lean: 20 * Math.sin(i / 12) }, head: { yaw: 25 * Math.sin(i / 9) } } });
      motion.update(1 / 30);
      for (const { stretch } of solver.save().bodies.filter(body => body.x)) most = Math.max(most, stretch);
    }
    assert.ok(most < .02, id + ' in motion is longer by ' + most);
    human.dispose();
  }
});

for (const file of adults) test(file + ' a chain on the glasses stays on the temples of a turned head', async () => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { wardrobe: top, accessories: ['round_wire', 'glasses_chain'] });
  const [mesh] = worn(human, 'glasses_chain_links'), last = mesh.geometry.attributes.position.count - 1, ends = () => [0, last].map(i => human.socket('head').worldToLocal(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)));
  const before = ends();
  for (const pose of [{ joints: { head: { yaw: 50 } } }, ...Object.values(attitudes)]) {
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    assert.notEqual(mesh.skeleton, human.skeleton);
    ends().forEach((p, k) => assert.ok(p.distanceTo(before[k]) < .004, 'end ' + k + ' is off by ' + p.distanceTo(before[k])));
    const deep = depth(human, [mesh]);
    assert.ok(deep < .5, JSON.stringify(pose) + ' ' + deep.toFixed(2) + ' mm under the surface');
  }
  human.dispose();
});
