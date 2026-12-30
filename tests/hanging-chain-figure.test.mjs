import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHangingMotion } from 'parametric-human/solvers';
import { hangingOf } from '../src/shared/hanging.mjs';
import { depth } from './support/depth.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, adults = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const down = new Vector3(0, -1, 0), top = ['basic_top', 'trousers'];
const leaning = { joints: { spine: { lean: 45 } } }, attitudes = { halfway: { joints: { spine: { lean: 22 } } }, forward: leaning, supine: { root: { pitch: -90 } }, side: { root: { pitch: -90, roll: 90 } } };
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

for (const file of adults) test(file + ' necklaces hang by gravity when the trunk leans', async () => {
  const base = await loadHuman(join(folder, file));
  for (const wardrobe of [top, ['trousers']]) for (const id of ['pendant', 'layered_chains']) {
    const human = assembleHuman(base, { wardrobe, accessories: [id] }), meshes = worn(human, id), rest = human.socket('chest');
    const { solver } = hangingOf(human);
    for (const [name, pose] of Object.entries(attitudes)) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      const { deep } = depth(human, meshes);
      assert.ok(deep < .5, [id, name, deep.toFixed(2), 'mm under the surface'].join(' '));
      for (const { stretch } of solver.save().bodies.filter(body => body.x)) assert.ok(stretch < .02, [id, name, 'longer by', stretch].join(' '));
    }
    // On the side, the pendant has gone to the lowest point of its chain.
    const at = new Vector3(), low = solver.save().bodies.findLast(body => body.x), [[u]] = low.beads, height = k => at.fromArray(low.x, 3 * k).y;
    const heights = Array.from({ length: low.x.length / 3 }, (_, k) => height(k));
    assert.ok(height(Math.round(u)) < Math.min(...heights) + .004, id + ' stops ' + (height(Math.round(u)) - Math.min(...heights)) + ' above the lowest link');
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

for (const file of adults) test(file + ' necklaces lie on the fullest chest and do not sink into it', async () => {
  const base = await loadHuman(join(folder, file));
  for (const wardrobe of [top, ['trousers']]) for (const id of ['locket', 'layered_chains']) {
    const human = assembleHuman(base, { wardrobe, accessories: [id], chest: { size: 1 } }), meshes = worn(human, id);
    for (const pose of [{}, { joints: { spine: { lean: 30 } } }, attitudes.supine]) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      const { deep } = depth(human, meshes);
      assert.ok(deep < .5, [wardrobe[0], id, JSON.stringify(pose), deep.toFixed(2), 'mm under the surface'].join(' '));
    }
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
    const { deep } = depth(human, [mesh]);
    assert.ok(deep < .5, JSON.stringify(pose) + ' ' + deep.toFixed(2) + ' mm under the surface');
  }
  human.dispose();
});

const nodesOf = human => {
  const { x } = hangingOf(human).solver.save().bodies.find(body => body.x);
  return Array.from({ length: x.length / 3 }, (_, i) => new Vector3().fromArray(x, 3 * i));
};
for (const file of adults) test(file + ' a pendant swings a little with the step, without a kink in its chain, and comes back', async () => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { wardrobe: ['contrast_v_neck', 'trousers'], accessories: ['pendant'] });
  human.setPose({});
  const motion = createHangingMotion(human), chest = human.socket('chest'), from = human.root.position.x;
  const front = () => { human.root.updateMatrixWorld(true); const nodes = nodesOf(human); return chest.worldToLocal(nodes[nodes.length / 2].clone()); };
  motion.update(1 / 60);
  const rest = front();
  let least = 0, most = 0, turn = 0;
  for (let i = 1; i <= 240; i++) {
    // Two steps a second for two seconds, then stand.
    human.setPose({});
    human.root.position.x = from + (i < 120 ? .025 * Math.sin(Math.PI * i / 30) : 0);
    human.root.updateMatrixWorld(true);
    motion.update(1 / 60);
    const { x } = front();
    least = Math.min(least, x - rest.x);
    most = Math.max(most, x - rest.x);
    const nodes = nodesOf(human), half = nodes.length / 2;
    for (let k = 3; k < nodes.length - 3; k++) if (Math.abs(k - half) > 1) turn = Math.max(turn, nodes[k + 1].clone().sub(nodes[k]).angleTo(nodes[k].clone().sub(nodes[k - 1])) * 180 / Math.PI);
  }
  const span = 1e3 * (most - least), left = 1e3 * front().distanceTo(rest);
  assert.ok(span > 4 && span < 20, 'it swings over ' + span.toFixed(1) + ' mm');
  assert.ok(turn < 25, 'its chain turns ' + turn.toFixed(0) + ' degrees in 7 mm');
  assert.ok(left < 1, 'it stops ' + left.toFixed(1) + ' mm from its place');
  human.dispose();
});

for (const file of adults) test(file + ' a loose chain rests at the nape of somebody who lies on the back', async () => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { wardrobe: ['contrast_v_neck', 'trousers'], accessories: ['pendant'] });
  human.setPose(attitudes.supine);
  human.root.updateMatrixWorld(true);
  // The skin of the nape, below the neck of a lying figure.
  const neck = human.socket('neck').getWorldPosition(new Vector3()), skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), p = new Vector3();
  let nape = Infinity;
  for (let i = 0; i < skin.geometry.attributes.position.count; i++) {
    skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld);
    if (Math.abs(p.x - neck.x) < .02 && Math.abs(p.z - neck.z) < .03) nape = Math.min(nape, p.y);
  }
  const low = 1e3 * (nape - Math.min(...nodesOf(human).map(({ y }) => y)));
  assert.ok(low < 25, 'it hangs ' + low.toFixed(0) + ' mm below the nape');
  human.dispose();
});
