// Standard checks for one family of hairstyles or accessories: every part
// installs on the synthetic figure, and on the built bases it clears the skin
// and clothes across builds, levels of detail and poses.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessoryCatalog } from '../../src/accessories.mjs';
import { hairCatalog } from '../../src/hair.mjs';
import { hangingOf } from '../../src/shared/hanging.mjs';
import { crossingTest, firstCrossing } from './clearance.mjs';
import { cover, seed } from './cover.mjs';
import { check } from './known.mjs';
import { syntheticHuman } from './synthetic.mjs';
import { workOf } from './work.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const relaxed = { ...both('shoulder', { abduct: 12 }), ...both('elbow', { flex: 7 }) };
export const poses = {
  neutral: { joints: relaxed },
  turn: { joints: { ...relaxed, head: { yaw: 40, pitch: 6 }, spine: { twist: 8 } } },
  gaze: { joints: { ...relaxed, head: { yaw: -22, pitch: -14, tilt: 8 } }, gaze: [.4, 1.9, 1] },
  // The raised arm stays clear of the head. Straight up, a thick sleeve presses against it.
  raised: { joints: { ...relaxed, shoulder_l: { raise: 150, abduct: -8 }, elbow_l: { flex: 25 }, shoulder_r: { raise: 75, abduct: 20 }, elbow_r: { flex: 80 } } },
  seated: { joints: { ...both('hip', { raise: 100, abduct: 8 }), ...both('knee', { flex: 110 }), ...both('ankle', { flex: -10 }),
    ...both('shoulder', { raise: 17, abduct: 20 }), ...both('elbow', { flex: 52 }), spine: { lean: 10 } } },
};
// What fitPerson finds for short, heavy people of 72 (1.50 and 1.60 m, body mass
// index 31) and tall, slim people of 30 (1.82 and 1.93 m, 20), between the sexes.
export const shortHeavy = { age: 72, morphs: { weight: 1, body_fat_soft: 1, face_soft: 1, curvy: -.2 }, proportions: {
  neck: { height: .88, width: 1.08, depth: 1.08 }, shoulders: .72, chest: { height: .83, width: 1.28, depth: 1.22 }, waist: { height: .89, width: 1.24, depth: 1.16 },
  pelvis: { height: .93, width: .84, depth: 1.05 }, upperarm: { length: .97, girth: .97 }, forearm: { length: .8, girth: .9 }, hand: { length: .9, width: .97, depth: .97 },
  thigh: { length: 1, girth: 1 }, shin: { length: .8, girth: .94 }, foot: { length: .98, width: .96, height: .96 },
} };
export const tallSlim = { heightScale: 1.03, morphs: { curvy: .2, face_narrow: 1 }, proportions: {
  neck: { height: 1.08 }, shoulders: .85, chest: { width: 1.1, depth: 1.05 }, waist: { height: 1.03 }, pelvis: { height: 1.05, width: .88, depth: .97 },
  upperarm: { length: 1.09, girth: .97 }, forearm: { length: .95 }, hand: { width: .99, depth: .99 }, thigh: { length: 1.13 }, shin: { length: .985, girth: .96 }, foot: { length: 1.1 },
} };
export const identities = [
  {},
  { build: 'soft', morphs: { height_delta: 1, face_soft: 1 } },
  { build: 'muscular', age: 75, stature: 'tall', morphs: { face_narrow: 1 } },
  { build: 'lean', stature: 'short' }, { build: 'broad' }, { build: 'athletic', morphs: { height_delta: -1 } },
];
export const everybody = [...identities, shortHeavy, tallSlim];
// The first three stand for all, unless HUMAN_SWEEP is set.
export const tried = process.env.HUMAN_SWEEP ? everybody : identities.slice(0, 3);
const hairMeshes = meshes => meshes.filter(m => m.material.name.startsWith('Hair_'));
const skinOf = meshes => meshes.find(m => m.material.name === contract.asset.materials.skin);

// `ids` are library hairstyles. On the bases each one must clear the skin in
// every pose of `inPoses`, bare and under each accessory of `hats`, and on each
// build of `tried`. The builds take turns under the hats.
export function hairSuite(ids, { inPoses = ['neutral', 'turn', 'gaze'], hats = [] } = {}) {
  for (const [title, qualities] of [['attach at live', ['live']], ['attach, switch detail and dispose', ['preview', 'crowd']]]) test('hairstyles ' + ids.join(', ') + ' ' + title, () => {
    const base = syntheticHuman();
    for (const id of ids) {
      const entry = hairCatalog.find(item => item.id === id);
      assert.ok(entry?.label && entry.group && entry.family, id + ' needs a catalog entry');
      for (const quality of qualities) {
        const { result: human, work } = workOf(() => assembleHuman(base, { hair: { id, color: '#a75d49' }, level: quality, morphs: { height_delta: quality === 'crowd' ? -1 : 1 } }));
        const allowed = quality === 'preview' ? 300 : 100;
        assert.ok(work < allowed * 1e6, `${id} at ${quality} takes ${work / 1e6 | 0} million steps, more than ${allowed}`);
        const count = level => hairMeshes(human.lod[level]).reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
        assert.ok(count(0) > count(1) && count(1) > 0, id + ' needs a lighter LOD1');
        if (quality === 'live') assert.ok(count(1) < 30000 && count(0) < 160000, id + ' triangle budget');
        human.setPose({ root: { yaw: 17 }, joints: { head: { yaw: 37, pitch: -12 }, spine: { lean: 10 } } });
        for (const level of [0, 1]) {
          human.setLOD(level);
          const meshes = hairMeshes(human.lod[level]);
          assert.ok(meshes.some(m => m.parent === human.socket('head')), id + ' needs a crown on the head socket');
          assert.equal(meshes.some(m => m.material.map), quality !== 'crowd', id + ' cards');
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
  for (const file of bases) test(file + ' hair ' + ids.join(', ') + ' clears the posed skin at both LODs', async t => {
    const base = await loadHuman(join(folder, file));
    const pairs = [['id', 'hat'], ['id', 'identity']];
    for (const { id, hat, identity } of cover({ id: ids, hat: [null, ...hats], identity: tried }, { pairs })) {
      const human = assembleHuman(base, { hair: id, level: 'live', accessories: hat ? [hat] : [], ...identity });
      for (const name of inPoses) {
        human.setPose(poses[name]);
        for (const [level, meshes] of human.lod.entries()) {
          human.setLOD(level);
          const hit = firstCrossing([skinOf(meshes)], hairMeshes(meshes));
          await check(t, !hit, hit && [id, hit.meshB.name, 'crosses skin at', hit.point.toArray().map(v => v.toFixed(4)), name, JSON.stringify(identity), hat].join(' '));
        }
      }
      human.dispose();
    }
  });
}

const dressed = [[], ['basic_top', 'basic_shorts'], ['long_sleeve', 'trousers'], ['jacket', 'trousers']];
const attached = new Set();
const accessoryMeshes = human => human.lod.flat().filter(m => m.material.name.startsWith('Accessory_'));

// `entries` are { id, sockets, options, touch, hair, wardrobes, inPoses }.
// All but `id` are optional. `sockets` defaults to every socket of the part,
// `touch` is a pattern of material names that may cross the skin by design
// (an ear post), `hair` a style to wear with it, `wardrobes` the outfits to
// try and `inPoses` the poses from the list above. `note` tells suites of the
// same parts apart by name.
export function accessorySuite(entries, { inPoses = ['neutral', 'turn', 'raised', 'seated'], note = '', catalog = accessoryCatalog } = {}) {
  const label = entries.map(entry => entry.id).join(', ');
  const picks = entries.flatMap(({ id, sockets, options }) =>
    (sockets ?? library.accessories.get(id).sockets).map(socket => ({ id, socket, ...options })));
  // The same pieces in another hairstyle or outfit attach the same way.
  const same = JSON.stringify(picks), seen = attached.has(same);
  attached.add(same);
  if (!seen) test('accessories ' + label + note + ' attach to their sockets and dispose', () => {
    for (const { id } of entries) {
      const entry = catalog.find(item => item.id === id);
      assert.ok(entry?.label && entry.group && entry.family && entry.shot, id + ' needs a catalog entry');
    }
    // Hair and clothes where they meet the part.
    const near = pattern => picks.some(({ socket }) => pattern.test(socket));
    const { result: human, work } = workOf(() => assembleHuman(syntheticHuman(), { accessories: picks, hair: near(/head|ear|neck/) ? 'bob' : null, wardrobe: near(/neck|chest|waist|shoulder|wrist/) ? ['basic_top', 'trousers'] : [], morphs: { height_delta: 1 } }));
    const allowed = (near(/head|ear|neck/) ? 60 : 20) + 40 * picks.length;
    assert.ok(work < allowed * 1e6, `${label} takes ${work / 1e6 | 0} million steps, more than ${allowed}`);
    const meshes = [...new Set(accessoryMeshes(human))];
    for (const { id, socket } of picks) {
      assert.ok(meshes.some(m => m.material.name.startsWith('Accessory_' + id + '_') && m.name.endsWith('_' + socket)), id + '@' + socket);
    }
    for (const { id, socket, side = /_([lr])$/.exec(socket)?.[1] } of picks) if (['l', 'r'].includes(side)) {
      const box = new Box3(), own = meshes.filter(m => m.material.name.startsWith('Accessory_' + id + '_') && m.name.endsWith('_' + socket));
      for (const mesh of own) box.expandByObject(mesh, true);
      assert.ok((box.min.x + box.max.x) * (side === 'l' ? 1 : -1) > 0, id + '@' + socket + ' belongs on side ' + side);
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
        else assert.ok(m.parent.name.startsWith('socket_') && (m.matrixWorld.equals(m.parent.matrixWorld) || hangingOf(human)?.solver.holds(m)), m.name);
      }
    }
    human.dispose();
    assert.equal(released, owned.size);
  });
  for (const file of bases) test(file + ' accessories ' + label + note + ' clear skin and clothes in every pose', async t => {
    const base = await loadHuman(join(folder, file));
    // Everything worn with the same outfit and hair goes on one figure.
    const groups = new Map();
    for (const entry of entries) for (const outfit of entry.wardrobes ?? dressed) {
      const key = JSON.stringify([outfit, entry.hair]);
      groups.set(key, { outfit, hair: entry.hair, worn: [...groups.get(key)?.worn ?? [], entry] });
    }
    for (const { outfit, hair, worn, identity } of figuresOf([...groups.values()])) {
      const ids = new Set(worn.map(entry => entry.id));
      const human = assembleHuman(base, { wardrobe: outfit, hair, accessories: picks.filter(pick => ids.has(pick.id)), ...identity });
      for (const name of new Set(worn.flatMap(entry => entry.inPoses ?? inPoses))) {
        human.setPose(poses[name]);
        human.root.updateMatrixWorld(true);
        for (const level of [0, 1]) {
          human.setLOD(level);
          const crosses = crossingTest(human.lod[level].filter(m => m.isSkinnedMesh && !m.material.name.startsWith('Accessory_') && !m.material.name.startsWith('Hair_')));
          for (const mesh of human.lod[level].filter(m => m.material.name.startsWith('Accessory_'))) {
            const entry = worn.find(item => mesh.material.name.startsWith('Accessory_' + item.id + '_'));
            if (!(entry.inPoses ?? inPoses).includes(name) || entry.touch?.test(mesh.material.name)) continue;
            // Nose pads follow the detailed skin, not the coarse one.
            if (level && mesh.material.name.endsWith('_pads')) continue;
            const hit = crosses([mesh]);
            await check(t, !hit, hit && [mesh.name, 'crosses', hit.meshA.material.name, 'at', hit.point.toArray().map(v => v.toFixed(4)), 'LOD' + level, name, outfit, JSON.stringify(identity)].join(' '));
          }
        }
      }
      human.dispose();
    }
  });
}

// Every group once, and every item on every build of `tried`, in as few figures as that takes.
function figuresOf(groups) {
  const missing = new Map(), figures = [];
  for (const { worn } of groups) for (const entry of worn) missing.set(entry, new Set(tried));
  const gain = (group, identity) => group.worn.filter(entry => missing.get(entry).has(identity)).length;
  const add = group => {
    const turned = tried.map((_, i) => tried[(i + figures.length + seed) % tried.length]);
    const identity = turned.reduce((a, b) => gain(group, b) > gain(group, a) ? b : a);
    for (const entry of group.worn) missing.get(entry).delete(identity);
    figures.push({ ...group, identity });
  };
  for (const group of groups) add(group);
  const most = group => Math.max(...tried.map(identity => gain(group, identity)));
  while ([...missing.values()].some(left => left.size)) add(groups.reduce((a, b) => most(b) > most(a) ? b : a));
  return figures;
}
