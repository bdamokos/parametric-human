import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Raycaster, Triangle, Vector3 } from 'three';
import { assembleHuman, setWatchTime } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { classics } from '../src/accessories/wrist.mjs';
import { createLibrary } from '../src/library.mjs';
import { accessorySuite, poses } from './support/catalog.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = ['tennis_bracelet', 'chain_bracelet', 'cuff_bracelet', 'beaded_bracelet', 'dress_watch'];
accessorySuite(ids.slice(0, 4).map(id => ({ id })));
accessorySuite([{ id: 'dress_watch' }]);

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const wear = (base, id, socket) => {
  const human = assembleHuman(base, { accessories: [{ id, socket }] });
  human.root.updateMatrixWorld(true);
  return { human, meshes: human.lod[0].filter(m => m.name.startsWith('Accessory_')) };
};

// The dial sits in a solid case. If the case rises above it, the printed and
// applied marks vanish, yet nothing crosses the skin.
test('the case of the watch leaves the dial in view', () => {
  for (const id of ['dress_watch']) for (const socket of ['wrist_l', 'wrist_r']) {
    const { human, meshes } = wear(syntheticHuman(), id, socket), centre = new Vector3();
    const crystal = meshes.find(m => m.material.name.endsWith('_crystal'));
    crystal.geometry.computeBoundingBox();
    crystal.geometry.boundingBox.getCenter(centre);
    const out = socket === 'wrist_l' ? -1 : 1, inside = meshes.filter(m => m !== crystal);
    for (let i = 0; i < 12; i++) {
      const a = Math.PI * 2 * (i + .5) / 12, from = centre.clone().add(new Vector3(out * .02, .011 * Math.cos(a), .011 * Math.sin(a)));
      const ray = new Raycaster(from.applyMatrix4(crystal.matrixWorld), new Vector3(-out, 0, 0).transformDirection(crystal.matrixWorld));
      const name = ray.intersectObjects(inside, false)[0]?.object.material.name.split('_').at(-1);
      assert.ok(name && !['case', 'bracelet', 'polish', 'strap'].includes(name), [id, socket, 'shows its', name, 'at', i].join(' '));
    }
    human.dispose();
  }
});

// Setting a worn watch has to agree with building it at that time.
test('the watch shows the time it is given', () => {
  const hands = human => human.lod[0].filter(m => /_(hour|minute|second)$/.test(m.material.name));
  for (const socket of ['wrist_l', 'wrist_r']) {
    const made = time => assembleHuman(syntheticHuman(), { accessories: [{ id: 'dress_watch', socket, time }] });
    const set = made('10:09:36'), built = made('16:42:05');
    assert.equal(hands(set).length, 3);
    const gap = () => Math.max(...hands(set).map((m, k) => m.geometry.attributes.position.array.reduce((most, v, i) =>
      Math.max(most, Math.abs(v - hands(built)[k].geometry.attributes.position.array[i])), 0)));
    assert.ok(gap() > .002, 'the two times differ');
    setWatchTime(set.root, '16:42:05');
    assert.ok(gap() < 1e-5, socket + ' is set to the new time');
    set.dispose();
    built.dispose();
  }
});

// The closed shapes of a mesh in millimetres, as corners and faces.
function shapesOf({ geometry: { index, attributes: { position } } }) {
  const seen = new Map(), points = [], ids = range(position.count, i => {
    const p = new Vector3().fromBufferAttribute(position, i).multiplyScalar(1000), key = p.toArray().map(v => v.toFixed(4)).join();
    if (!seen.has(key)) seen.set(key, points.push(p) - 1);
    return seen.get(key);
  });
  const parent = points.map((_, i) => i), shapes = new Map();
  for (let k = 0; k < index.count; k += 3) for (const j of [1, 2]) parent[root(parent, ids[index.getX(k + j)])] = root(parent, ids[index.getX(k)]);
  for (let k = 0; k < index.count; k += 3) {
    const face = [0, 1, 2].map(j => points[ids[index.getX(k + j)]]), id = root(parent, ids[index.getX(k)]);
    if (!shapes.has(id)) shapes.set(id, { corners: new Set(), faces: [], box: new Box3() });
    const shape = shapes.get(id);
    shape.faces.push(new Triangle(...face));
    for (const p of face) {
      shape.corners.add(p);
      shape.box.expandByPoint(p);
    }
  }
  return [...shapes.values()];
}
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
function root(parent, i) {
  while (parent[i] !== i) i = parent[i] = parent[parent[i]];
  return i;
}

// Every link, stone and clasp part has to touch its neighbours.
for (const file of bases) test(file + ' bracelets hold together without floating pieces', async () => {
  const base = await loadHuman(join(folder, file)), slack = .35, nearest = new Vector3();
  const near = (a, b) => [...a.corners].some(p => b.box.distanceToPoint(p) < slack &&
    b.faces.some(face => face.closestPointToPoint(p, nearest).distanceTo(p) < slack));
  for (const id of ['chain_bracelet', 'tennis_bracelet']) for (const socket of ['wrist_l', 'wrist_r']) {
    const { human, meshes } = wear(base, id, socket), shapes = meshes.flatMap(shapesOf), parent = shapes.map((_, i) => i);
    for (const [i, a] of shapes.entries()) for (let j = 0; j < i; j++) {
      const b = shapes[j];
      if (root(parent, i) === root(parent, j) || !a.box.clone().expandByScalar(slack).intersectsBox(b.box)) continue;
      if (near(a, b) || near(b, a)) parent[root(parent, i)] = root(parent, j);
    }
    const pieces = new Set(shapes.map((_, i) => root(parent, i))).size;
    assert.equal(pieces, 1, [id, socket, 'is in', pieces, 'pieces'].join(' '));
    human.dispose();
  }
});

// The enamel cuff keeps the id, sockets and colour of the original part.
for (const file of bases) test(file + ' enamel cuff clears the wrist and takes its colour', async () => {
  const base = await loadHuman(join(folder, file)), library = createLibrary({ accessories: classics });
  const accessories = ['wrist_l', 'wrist_r'].map(socket => ({ id: 'bracelet', socket, color: '#5a2433' }));
  for (const recipe of [{}, { build: 'soft', morphs: { height_delta: 1 } }, { build: 'muscular', stature: 'tall' }]) {
    const human = assembleHuman(base, { ...recipe, accessories }, { library });
    const find = (level, name) => human.lod[level].filter(m => m.material.name === 'Accessory_bracelet_' + name);
    for (const m of find(0, 'enamel')) assert.equal(m.material.color.getHexString(), '5a2433');
    for (const name of ['neutral', 'raised', 'seated']) {
      human.setPose(poses[name]);
      human.root.updateMatrixWorld(true);
      for (const level of [0, 1]) {
        human.setLOD(level);
        const cuffs = [...find(level, 'cuff'), ...find(level, 'enamel')];
        assert.equal(cuffs.length, 4);
        const hit = firstCrossing(human.lod[level].filter(m => m.isSkinnedMesh), cuffs);
        assert.ok(!hit, [hit?.meshB.name, name, 'LOD' + level, JSON.stringify(recipe)].join(' '));
      }
    }
    human.dispose();
  }
});
