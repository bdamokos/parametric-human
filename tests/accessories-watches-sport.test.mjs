import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman, contract, setWatchTime } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, identities } from './support/catalog.mjs';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = ['multisport_watch', 'running_watch'];
// A long sleeve reaches the wrist and is not cut for a watch: these cases stand
// proud of a cuff, so they are checked on bare forearms.
for (const id of ids) accessorySuite([{ id, wardrobes: [[], ['basic_top', 'basic_shorts']] }]);

const worn = human => human.lod[0].filter(mesh => mesh.name.startsWith('Accessory_'));
const display = human => worn(human).find(mesh => mesh.userData.setTime);

// A display that ignored the time, the date or a reading, or redrew over its
// last picture, would still attach and dispose.
const other = {
  multisport_watch: { heartRate: 71, steps: 9120, stepGoal: 7000, sunrise: '05:36', battery: 23 },
  running_watch: { heartRate: 118, distance: 7.4, pace: '5:31' },
};
test('each display shows the given time, date and readings and takes new ones', () => {
  for (const id of ids) {
    const base = syntheticHuman(), picture = human => Buffer.from(display(human).material.map.image.data);
    const usual = assembleHuman(base, { accessories: [id] }), early = assembleHuman(base, { accessories: [{ id, time: '07:05:20' }] });
    const reference = picture(usual), { map } = display(early).material, { version } = map;
    assert.ok(map.image.width >= 768 && map.colorSpace === 'srgb', id + ' needs a sharp sRGB picture');
    assert.notDeepEqual(picture(early), reference, id + ' ignores options.time');
    setWatchTime(early.root, '10:09:36');
    assert.deepEqual(picture(early), reference, id + ' redraws to the same picture as a fresh watch');
    assert.ok(map.version > version, id + ' uploads the new picture');
    for (const change of [{ day: 3 }, { weekday: 4 }, { seconds: 12 }]) {
      setWatchTime(early.root, { hours: 10, minutes: 9, seconds: 36, ...change });
      assert.notDeepEqual(picture(early), reference, id + ' ignores ' + JSON.stringify(change));
    }
    setWatchTime(early.root, '10:09:36');
    for (const [key, value] of Object.entries(other[id])) {
      const before = picture(early);
      setWatchTime(early.root, '10:09:36', { [key]: value });
      assert.notDeepEqual(picture(early), before, id + ' ignores the reading ' + key);
    }
    // Readings given one by one add up to those given at assembly, and stay when left out.
    setWatchTime(early.root, '10:09:36');
    const set = assembleHuman(base, { accessories: [{ id, readings: other[id] }] });
    assert.deepEqual(picture(early), picture(set), id + ' draws its readings option differently');
    for (const human of [usual, early, set]) human.dispose();
  }
});

test('each quality tier keeps its triangle budget', () => {
  for (const id of ids) {
    const [low, standard, studio] = ['crowd', 'live', 'preview'].map(quality => {
      const human = assembleHuman(syntheticHuman(), { level: quality, accessories: [id] });
      const triangles = worn(human).reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0);
      human.dispose();
      return triangles;
    });
    assert.ok(low < 9000 && low < standard && standard < 25000 && standard < studio && studio < 150000, [id, low, standard, studio].join(' '));
  }
});

// Nothing crossing the skin does not show that a strap lies on it. From the
// forearm axis, rays through the inside of the wrist, beside the row of holes,
// must meet skin and then, within a few millimetres, the strap.
const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' sport watch straps lie on the wrist of every build', async () => {
    const base = await loadHuman(join(folder, file));
    for (const id of ids) for (const identity of identities) for (const socket of ['wrist_l', 'wrist_r']) {
      const human = assembleHuman(base, { ...identity, accessories: [{ id, socket }], pose: { joints: { shoulder_l: { abduct: 35 }, shoulder_r: { abduct: 35 } } } });
      human.root.updateMatrixWorld(true);
      const strap = worn(human).find(mesh => mesh.material.name.endsWith('_strap')), skin = human.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
      strap.geometry.computeBoundingBox();
      const along = strap.geometry.boundingBox.getCenter(new Vector3()).y, out = socket === 'wrist_l' ? 1 : -1, hit = new Vector3();
      for (const [x, z] of [[out, 0], [out, .5], [out, -.5], [out, 1], [out, -1]]) {
        const ray = new Ray(new Vector3(0, along + .006, 0).applyMatrix4(strap.matrixWorld), new Vector3(x, 0, z).normalize().transformDirection(strap.matrixWorld));
        const reach = { skin: Infinity, strap: Infinity };
        for (const [key, mesh] of [['skin', skin], ['strap', strap]]) eachFace(mesh, (face, box) => {
          if (ray.intersectsBox(box) && ray.intersectTriangle(...face, false, hit)) reach[key] = Math.min(reach[key], hit.distanceTo(ray.origin));
        });
        const gap = reach.strap - reach.skin;
        assert.ok(gap > 0 && gap < .004, [id, socket, JSON.stringify(identity), x, z, 'gap', gap].join(' '));
      }
      human.dispose();
    }
  });
}
