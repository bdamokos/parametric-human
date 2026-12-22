// Standard checks for one family of hairstyles or accessories: every part
// installs on the synthetic figure, and on the built bases it clears the skin
// and clothes across builds, levels of detail and poses.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessoryCatalog } from '../../src/accessories.mjs';
import { hairCatalog } from '../../src/hair.mjs';
import { crossingTest, firstCrossing } from './clearance.mjs';
import { syntheticHuman } from './synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const relaxed = { ...both('shoulder', { abduct: 16 }), ...both('elbow', { flex: 7 }) };
export const poses = {
  neutral: { joints: relaxed },
  turn: { joints: { ...relaxed, head: { yaw: 40, pitch: 6 }, spine: { twist: 8 } } },
  gaze: { joints: { ...relaxed, head: { yaw: -22, pitch: -14, tilt: 8 } }, gaze: [.4, 1.9, 1] },
  raised: { joints: { ...relaxed, shoulder_l: { raise: 150, abduct: -14 }, elbow_l: { flex: 25 }, shoulder_r: { raise: 75, abduct: 20 }, elbow_r: { flex: 60 } } },
  seated: { joints: { ...both('hip', { raise: 100, abduct: 8 }), ...both('knee', { flex: 110 }), ...both('ankle', { flex: -10 }),
    ...both('shoulder', { raise: 17, abduct: 20 }), ...both('elbow', { flex: 52 }), spine: { lean: 10 } } },
};
// Two opposite sets of limb and trunk proportions near the ends of the adult range.
export const petite = {
  neck: { height: .9 }, shoulders: .92, chest: { height: .92, width: .92 }, waist: { height: .9, depth: 1.12 }, pelvis: { width: 1.1 },
  upperarm: { length: .88, girth: 1.1 }, forearm: .88, hand: .88, thigh: { length: .88, girth: 1.08 }, shin: { length: .87 }, foot: .88,
};
export const rangy = {
  neck: { height: 1.12, width: 1.1 }, shoulders: 1.08, chest: { height: 1.07, width: 1.08, depth: 1.06 }, waist: { height: 1.08 },
  upperarm: { length: 1.12 }, forearm: { length: 1.13, girth: 1.1 }, hand: { length: 1.13, width: 1.08 }, thigh: { length: 1.1 }, shin: 1.12, foot: 1.12,
};
export const identities = [
  {},
  { build: 'soft', morphs: { height_delta: 1, face_soft: 1 }, proportions: petite },
  { build: 'muscular', age: 'older_adult', stature: 'tall', morphs: { face_narrow: 1 }, proportions: rangy },
  { build: 'lean', stature: 'short' }, { build: 'broad' }, { build: 'athletic', morphs: { height_delta: -1 } },
];
const hairMeshes = meshes => meshes.filter(m => m.material.name.startsWith('Hair_'));
const skinOf = meshes => meshes.find(m => m.material.name === contract.asset.materials.skin);

// `ids` are library hairstyles. On the bases each one must clear the skin in
// every pose of `inPoses` for the first three identities, or all six when
// HUMAN_SWEEP is set. `hats` repeats the check under those accessories.
export function hairSuite(ids, { inPoses = ['neutral', 'turn', 'gaze'], hats = [] } = {}) {
  test('hairstyles ' + ids.join(', ') + ' attach, switch detail and dispose', () => {
    const base = syntheticHuman();
    for (const id of ids) {
      const entry = hairCatalog.find(item => item.id === id);
      assert.ok(entry?.label && entry.group && entry.family, id + ' needs a catalog entry');
      for (const quality of ['standard', 'studio', 'low']) {
        const human = assembleHuman(base, { hair: { id, color: '#a75d49' }, quality, morphs: { height_delta: quality === 'low' ? -1 : 1 } });
        const count = level => hairMeshes(human.lod[level]).reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
        assert.ok(count(0) > count(1) && count(1) > 0, id + ' needs a lighter LOD1');
        if (quality === 'standard') assert.ok(count(1) < 30000 && count(0) < 160000, id + ' triangle budget');
        human.setPose({ root: { yaw: 17 }, joints: { head: { yaw: 37, pitch: -12 }, spine: { lean: 10 } } });
        for (const level of [0, 1]) {
          human.setLOD(level);
          const meshes = hairMeshes(human.lod[level]);
          assert.ok(meshes.some(m => m.parent === human.socket('head')), id + ' needs a crown on the head socket');
          assert.equal(meshes.some(m => m.material.map), quality !== 'low', id + ' cards');
          for (const m of meshes) {
            assert.ok(m.visible && m.userData.contact === false, m.name);
            assert.equal(m.material.color.getHexString(), 'a75d49');
            if (m.isSkinnedMesh) assert.equal(m.skeleton, human.skeleton);
            for (const a of Object.values(m.geometry.attributes)) assert.ok(a.array.every(Number.isFinite), m.name);
          }
          assert.ok(hairMeshes(human.lod[1 - level]).every(m => !m.visible));
        }
        const owned = new Set(hairMeshes(human.lod.flat()).flatMap(m => [m.geometry, m.material, m.material.map].filter(Boolean)));
        let released = 0;
        for (const resource of owned) resource.addEventListener('dispose', () => released++);
        human.dispose();
        assert.equal(released, owned.size, id + ' releases what it made');
      }
    }
  });
  for (const file of bases) test(file + ' hair ' + ids.join(', ') + ' clears the posed skin at both LODs', async () => {
    const base = await loadHuman(join(folder, file));
    for (const id of ids) for (const identity of identities.slice(0, process.env.HUMAN_SWEEP ? 6 : 3)) {
      for (const accessories of [[], ...hats.map(hat => [hat])]) {
        const human = assembleHuman(base, { hair: id, quality: 'standard', accessories, ...identity });
        for (const name of inPoses) {
          human.setPose(poses[name]);
          for (const [level, meshes] of human.lod.entries()) {
            human.setLOD(level);
            const hit = firstCrossing([skinOf(meshes)], hairMeshes(meshes));
            if (hit) assert.fail([id, hit.meshB.name, 'crosses skin at', hit.point.toArray().map(v => v.toFixed(4)), name, JSON.stringify(identity), accessories].join(' '));
          }
        }
        human.dispose();
      }
    }
  });
}

const dressed = [[], ['basic_top', 'basic_shorts'], ['long_sleeve', 'trousers'], ['jacket', 'trousers']];
const accessoryMeshes = human => human.lod.flat().filter(m => m.material.name.startsWith('Accessory_'));

// `entries` are { id, sockets, options, touch, hair, wardrobes, inPoses }.
// All but `id` are optional. `sockets` defaults to every socket of the part,
// `touch` is a pattern of material names that may cross the skin by design
// (an ear post), `hair` a style to wear with it, `wardrobes` the outfits to
// try and `inPoses` the poses from the list above.
export function accessorySuite(entries, { inPoses = ['neutral', 'turn', 'raised', 'seated'] } = {}) {
  const label = entries.map(entry => entry.id).join(', ');
  const picks = entries.flatMap(({ id, sockets, options }) =>
    (sockets ?? library.accessories.get(id).sockets).map(socket => ({ id, socket, ...options })));
  test('accessories ' + label + ' attach to their sockets and dispose', () => {
    for (const { id } of entries) {
      const entry = accessoryCatalog.find(item => item.id === id);
      assert.ok(entry?.label && entry.group && entry.family && entry.shot, id + ' needs a catalog entry');
    }
    const human = assembleHuman(syntheticHuman(), { accessories: picks, hair: 'bob', wardrobe: ['basic_top', 'trousers'], morphs: { height_delta: 1 } });
    const meshes = [...new Set(accessoryMeshes(human))];
    for (const { id, socket } of picks) {
      assert.ok(meshes.some(m => m.material.name.startsWith('Accessory_' + id + '_') && m.name.endsWith('_' + socket)), id + '@' + socket);
    }
    const owned = new Set(meshes.flatMap(m => [m.geometry, m.material, m.material.map].filter(Boolean)));
    let released = 0;
    for (const resource of owned) resource.addEventListener('dispose', () => released++);
    human.setPose(poses.raised);
    for (const level of [0, 1]) {
      human.setLOD(level);
      for (const m of meshes) {
        assert.ok(human.lod[level].includes(m) && m.visible, m.name + ' at LOD' + level);
        assert.ok(m.geometry.index.count > 0 && m.userData.contact === false, m.name);
        for (const a of Object.values(m.geometry.attributes)) assert.ok(a.array.every(Number.isFinite), m.name);
        if (m.isSkinnedMesh) assert.equal(m.skeleton, human.skeleton);
        else assert.ok(m.parent.name.startsWith('socket_') && m.matrixWorld.equals(m.parent.matrixWorld), m.name);
      }
    }
    human.dispose();
    assert.equal(released, owned.size);
  });
  for (const file of bases) test(file + ' accessories ' + label + ' clear skin and clothes in every pose', async () => {
    const base = await loadHuman(join(folder, file));
    for (const identity of identities.slice(0, process.env.HUMAN_SWEEP ? 6 : 3)) {
      const outfits = new Set(entries.flatMap(entry => (entry.wardrobes ?? dressed).map(JSON.stringify)));
      for (const outfit of outfits) {
        const worn = entries.filter(entry => (entry.wardrobes ?? dressed).some(w => JSON.stringify(w) === outfit));
        for (const hair of new Set(worn.map(entry => entry.hair))) {
          const group = worn.filter(entry => entry.hair === hair), ids = new Set(group.map(entry => entry.id));
          const human = assembleHuman(base, { wardrobe: JSON.parse(outfit), hair, accessories: picks.filter(pick => ids.has(pick.id)), ...identity });
          for (const name of new Set(group.flatMap(entry => entry.inPoses ?? inPoses))) {
            human.setPose(poses[name]);
            human.root.updateMatrixWorld(true);
            for (const level of [0, 1]) {
              human.setLOD(level);
              const crosses = crossingTest(human.lod[level].filter(m => m.isSkinnedMesh && !m.material.name.startsWith('Accessory_') && !m.material.name.startsWith('Hair_')));
              for (const mesh of human.lod[level].filter(m => m.material.name.startsWith('Accessory_'))) {
                const entry = group.find(item => mesh.material.name.startsWith('Accessory_' + item.id + '_'));
                if (!(entry.inPoses ?? inPoses).includes(name) || entry.touch?.test(mesh.material.name)) continue;
                const hit = crosses([mesh]);
                if (hit) assert.fail([mesh.name, 'crosses', hit.meshA.material.name, 'at', hit.point.toArray().map(v => v.toFixed(4)), 'LOD' + level, name, outfit, JSON.stringify(identity)].join(' '));
              }
            }
          }
          human.dispose();
        }
      }
    }
  });
}
