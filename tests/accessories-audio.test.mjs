import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, identities } from './support/catalog.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const buds = ['earbuds_stem', 'earbuds_pro', 'earbuds_pebble'];
const pairs = ['headphones_aluminum', 'headphones_vintage', 'headphones_travel', 'headphones_everyday'];
const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

// A silicone tip goes into the ear canal, which the skin closes, and the
// soft arc of the pebble tucks under a fold.
accessorySuite(buds.map(id => ({ id, hair: 'short', touch: /_(tip|wing)$/, wardrobes: [[], ['jacket', 'trousers']], inPoses: ['neutral', 'turn'] })));
// A raised arm meets the cup, as it would.
accessorySuite(pairs.map(id => ({ id, hair: 'bob' })), { inPoses: ['neutral', 'turn', 'seated'] });

const draws = (human, id) => [...new Set(human.lod.flat())].filter(mesh => mesh.material.name.startsWith('Accessory_' + id + '_'));
const triangles = meshes => meshes.reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0);
// Vertices in millimetres in the frame of a socket.
function points(mesh, frame) {
  const p = new Vector3();
  return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(frame).multiplyScalar(1000).clone());
}
const nearest = (from, to) => from.reduce((least, p) => to.reduce((d, q) => Math.min(d, p.distanceTo(q)), least), Infinity);

test('lower quality tiers of the audio parts drop detail', () => {
  const base = syntheticHuman();
  for (const id of [...buds, ...pairs]) {
    const [low, standard, studio] = ['crowd', 'live', 'preview'].map(quality => {
      const human = assembleHuman(base, { level: quality, accessories: [id] }), count = triangles(draws(human, id));
      assert.equal(draws(human, id).some(mesh => mesh.material.map), quality !== 'crowd', id + ' maps at ' + quality);
      human.dispose();
      return count;
    });
    assert.ok(low < .6 * standard && standard < .5 * studio, id + ' tiers ' + [low, standard, studio]);
    const limit = pairs.includes(id) ? [30000, 150000] : [12500, 30000];
    assert.ok(standard < limit[0] && studio < limit[1], id + ' triangle budget ' + [standard, studio]);
  }
});

for (const file of bases) test(file + ' earbuds rest in the bowl of each ear', async () => {
  const base = await loadHuman(join(folder, file));
  for (const identity of identities.slice(0, process.env.HUMAN_SWEEP ? 6 : 3)) for (const id of buds) {
    const human = assembleHuman(base, { accessories: ['ear_l', 'ear_r'].map(socket => ({ id, socket })), ...identity });
    human.root.updateMatrixWorld(true);
    const skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
    for (const [socket, side] of [['ear_l', 1], ['ear_r', -1]]) {
      const frame = human.socket(socket).matrixWorld.clone().invert(), label = [id, socket, JSON.stringify(identity)].join(' ');
      const ear = points(skin, frame).filter(p => p.length() < 60);
      const bud = draws(human, id).filter(mesh => mesh.parent === human.socket(socket) && !/_(tip|wing)$/.test(mesh.material.name))
        .flatMap(mesh => points(mesh, frame));
      // The socket is at the front of the lobe: the bowl lies above it and
      // deeper than the rim of the ear.
      const deepest = bud.reduce((a, b) => side * a.x < side * b.x ? a : b), rim = Math.max(...ear.map(p => side * p.x));
      assert.ok(nearest(bud, ear) < 2.5, label + ' floats off the ear');
      assert.ok(deepest.y > 8 && deepest.y < 36 && side * deepest.x < rim - 9, label + ' sits outside the bowl: ' + deepest.toArray().map(Math.round));
    }
    human.dispose();
  }
});

for (const file of bases) test(file + ' headphones seal round the ears and ride on the hair', async () => {
  const base = await loadHuman(join(folder, file));
  for (const hair of [undefined, 'short', 'bob', 'long']) for (const id of pairs) {
    const human = assembleHuman(base, { hair, accessories: [id] });
    human.root.updateMatrixWorld(true);
    const frame = human.socket('head').matrixWorld.clone().invert(), label = [id, 'on', hair ?? 'a bare head'].join(' ');
    const under = human.lod[0].filter(mesh => /^(Human_skin|Hair_)/.test(mesh.material.name)).flatMap(mesh => points(mesh, frame))
      .filter(p => Math.abs(p.x) > 40);
    const cushions = draws(human, id).filter(mesh => mesh.material.name.endsWith('_cushions')).flatMap(mesh => points(mesh, frame));
    for (const side of [1, -1]) {
      const head = under.filter(p => side * p.x > 40 && Math.abs(p.y - 10) < 70 && Math.abs(p.z) < 70);
      assert.ok(nearest(cushions.filter(p => side * p.x > 0), head) < 3, label + ' leaves a gap at the cushion');
    }
    // Over the crown, nothing of the head stands above the underside of the
    // band, and the band does not stand off it.
    const band = draws(human, id).filter(mesh => /_(pad|canopy)$/.test(mesh.material.name)).flatMap(mesh => points(mesh, frame))
      .filter(p => Math.abs(p.x) < 30);
    const front = Math.max(...band.map(p => p.z)), back = Math.min(...band.map(p => p.z));
    const column = x => Math.round(x / 3), low = new Map();
    for (const p of band) low.set(column(p.x), Math.min(low.get(column(p.x)) ?? Infinity, p.y));
    let rise = -Infinity;
    for (const mesh of human.lod[0].filter(mesh => /^(Human_skin|Hair_)/.test(mesh.material.name))) {
      const corners = points(mesh, frame), { array } = mesh.geometry.index;
      for (let t = 0; t < array.length; t += 3) {
        const [a, b, c] = [corners[array[t]], corners[array[t + 1]], corners[array[t + 2]]];
        if (Math.min(a.y, b.y, c.y) < 60) continue;
        // Sample across the face: the skin of the crown has few vertices.
        for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8 - i; j++) {
          const p = a.clone().multiplyScalar(1 - (i + j) / 8).addScaledVector(b, i / 8).addScaledVector(c, j / 8);
          if (Math.abs(p.x) < 27 && p.z < front - 4 && p.z > back + 4) rise = Math.max(rise, p.y - low.get(column(p.x)));
        }
      }
    }
    assert.ok(rise < 1, label + ' sinks ' + rise.toFixed(1) + ' mm into the crown');
    assert.ok(rise > -7, label + ' floats ' + (-rise).toFixed(1) + ' mm over the crown');
    human.dispose();
  }
});
