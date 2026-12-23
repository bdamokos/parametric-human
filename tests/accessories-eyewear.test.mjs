import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { assembleHuman, createLibrary } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { classics, parts } from '../src/accessories/eyewear.mjs';
import { accessorySuite, everybody, poses } from './support/catalog.mjs';
import { crossingTest } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const frames = Object.keys(parts).filter(id => id !== 'glasses_chain');
const named = (human, id, finish = '') => [...new Set(human.lod.flat())].filter(m => m.material.name.startsWith('Accessory_' + id + '_' + finish));
const triangles = meshes => meshes.reduce((sum, m) => sum + m.geometry.index.count / 3, 0);

// The frames rest on the head, so one outfit is enough for them.
accessorySuite(frames.map(id => ({ id, wardrobes: [['basic_top', 'basic_shorts']] })));
// The chain lies on the neck and on whatever covers it.
accessorySuite([{ id: 'glasses_chain' }]);

test('a frame colour and a lens tint reach their own parts', () => {
  for (const id of frames) {
    const plain = assembleHuman(syntheticHuman(), { accessories: [id] });
    const tinted = assembleHuman(syntheticHuman(), { accessories: [{ id, color: '#3366aa', lens: '#884422' }] });
    const frame = named(tinted, id).find(m => m.material.color.getHexString() === '3366aa');
    assert.ok(frame && !/lenses|pads/.test(frame.material.name), id);
    const [before] = named(plain, id, 'lenses'), [after] = named(tinted, id, 'lenses');
    assert.equal(after.material.userData.finish, 'lens');
    assert.ok(after.material.transparent && after.material.opacity >= before.material.opacity && after.geometry.attributes.color, id);
    assert.ok(triangles(named(plain, id)) < 25000, id + ' triangle budget');
    plain.dispose();
    tinted.dispose();
  }
});

// The bridge is a separate strip, welded to the rims along a seam.
test('acetate fronts are closed, with no gap between the bridge and the rims', () => {
  const human = assembleHuman(syntheticHuman(), { accessories: ['rectangle_acetate', 'cat_eye', 'bold_acetate'] });
  for (const id of ['rectangle_acetate', 'cat_eye', 'bold_acetate']) {
    const { array } = named(human, id, 'frame')[0].geometry.index, edges = new Set();
    for (let k = 0; k < array.length; k += 3) for (let j = 0; j < 3; j++) edges.add(array[k + j] + '>' + array[k + (j + 1) % 3]);
    assert.ok([...edges].every(edge => edges.has(edge.split('>').reverse().join('>'))), id);
  }
  human.dispose();
});

test('acetate comes in four cuts and rejects any other', () => {
  for (const pattern of ['solid', 'tortoise', 'crystal', 'matte']) {
    const human = assembleHuman(syntheticHuman(), { accessories: [{ id: 'cat_eye', pattern }] });
    const { material } = named(human, 'cat_eye', 'frame')[0];
    assert.equal(Boolean(material.map), pattern === 'tortoise');
    assert.equal(material.transparent, pattern === 'crystal');
    human.dispose();
  }
  assert.throws(() => assembleHuman(syntheticHuman(), { accessories: [{ id: 'cat_eye', pattern: 'marble' }] }), RangeError);
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  // Clearing the face is easy for a frame that floats off it or sits askew.
  test(file + ' frames rest on the nose, centre on the eyes and reach behind the ears', async () => {
    const base = await loadHuman(join(folder, file));
    for (const identity of everybody) {
      // Frames ignore one another, so one face carries them all.
      const human = assembleHuman(base, { ...identity, accessories: frames });
      human.root.updateMatrixWorld(true);
      const socket = human.socket('head'), touches = crossingTest([human.lod[0].find(m => m.material.name === 'Human_skin')]);
      for (const id of frames) {
        const label = id + ' ' + JSON.stringify(identity);
        const eye = socket.worldToLocal(human.bones.eye_l.getWorldPosition(new Vector3()));
        const box = new Box3(), lens = new Box3();
        for (const m of named(human, id)) box.union(m.geometry.boundingBox ?? (m.geometry.computeBoundingBox(), m.geometry.boundingBox));
        const points = named(human, id, 'lenses')[0].geometry.attributes.position;
        for (let i = 0; i < points.count; i++) if (points.getX(i) > 0) lens.expandByPoint(new Vector3().fromBufferAttribute(points, i));
        assert.ok(lens.containsPoint(eye.clone().setZ((lens.min.z + lens.max.z) / 2)), label + ' pupils');
        assert.ok(lens.min.z - eye.z > .012 && lens.min.z - eye.z < .034, label + ' lens distance ' + (lens.min.z - eye.z));
        assert.ok(box.min.z < -.02 && box.min.y < eye.y - .012, label + ' tips');
        // Moved 1.5 mm towards the face, the pads have to touch the nose.
        const pads = named(human, id, /pads/.test(named(human, id).map(m => m.material.name)) ? 'pads' : 'frame');
        for (const m of pads) {
          m.position.z -= .0015;
          m.updateMatrixWorld(true);
        }
        assert.ok(touches(pads), label + ' pads');
      }
      human.dispose();
    }
  });

  test(file + ' refined classic glasses clear the face in every pose', async () => {
    const base = await loadHuman(join(folder, file)), library = createLibrary({ accessories: classics });
    for (const identity of everybody) {
      const human = assembleHuman(base, { ...identity, accessories: [{ id: 'glasses', color: '#3366aa' }] }, { library });
      assert.equal(named(human, 'glasses', 'frame')[0].material.color.getHexString(), '3366aa');
      for (const name of ['neutral', 'turn', 'gaze']) {
        human.setPose(poses[name]);
        human.root.updateMatrixWorld(true);
        for (const level of [0, 1]) {
          human.setLOD(level);
          const hit = crossingTest(human.lod[level].filter(m => m.isSkinnedMesh))(named(human, 'glasses'));
          if (hit) assert.fail([hit.meshB?.name, hit.meshA.name, name, level, JSON.stringify(identity)].join(' '));
        }
      }
      human.dispose();
    }
  });
}
