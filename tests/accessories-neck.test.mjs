import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { hangingOf } from '../src/shared/hanging.mjs';
import { accessorySuite, poses } from './support/catalog.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = ['chain', 'pendant', 'locket', 'pearl_strand', 'choker', 'layered_chains', 'bar_necklace'];
accessorySuite(ids.map(id => ({ id })));

const necklace = human => human.lod[0].filter(m => m.material.name.startsWith('Accessory_'));
const place = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

test('a raised arm lifts only its own side, and lowering it restores the fit', () => {
  const human = assembleHuman(syntheticHuman(), { accessories: ['chain'] }), [mesh] = necklace(human);
  human.setPose(poses.neutral);
  const rest = [...mesh.morphTargetInfluences];
  human.setPose({ joints: { shoulder_l: { raise: 150 } } });
  assert.ok(mesh.morphTargetInfluences[0] > rest[0] + 1 && mesh.morphTargetInfluences[1] < 1, mesh.morphTargetInfluences.join());
  human.setPose(poses.neutral);
  assert.deepEqual(mesh.morphTargetInfluences, rest);
  human.dispose();
});

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
for (const file of bases) test(file + ' necklaces rest on the body instead of floating around it', async () => {
  const base = await loadHuman(join(folder, file));
  // Necklaces ignore one another, so one figure per outfit wears them all.
  const worn = [...ids, 'collar'];
  for (const wardrobe of [[], ['basic_top'], ['jacket']]) {
    const human = assembleHuman(base, { wardrobe, accessories: worn, pose: poses.neutral });
    human.root.updateMatrixWorld(true);
    const faces = [], near = new Vector3(), neck = human.socket('neck').getWorldPosition(new Vector3());
    for (const body of human.lod[0].filter(m => /^(Human_skin|Garment_(top|outerwear))$/.test(m.material.name))) {
      const points = Array.from({ length: body.geometry.attributes.position.count }, (_, i) => place(body, i)), index = body.geometry.index.array;
      for (let k = 0; k < index.length; k += 3) {
        const face = new Triangle(points[index[k]], points[index[k + 1]], points[index[k + 2]]);
        if (face.a.distanceTo(neck) < .26) faces.push({ face, centre: face.getMidpoint(new Vector3()), size: 0 });
      }
    }
    for (const entry of faces) entry.size = Math.max(...['a', 'b', 'c'].map(k => entry.centre.distanceTo(entry.face[k])));
    for (const id of worn) {
      const meshes = necklace(human).filter(m => m.material.name.startsWith('Accessory_' + id + '_'));
      assert.ok(meshes.reduce((sum, m) => sum + m.geometry.index.count / 3, 0) < 30000, id + ' triangle budget');
      // Split the chain itself, which is the longest draw, into 40 stretches and
      // take the closest point of each.
      const mesh = meshes.reduce((a, b) => a.geometry.index.count > b.geometry.index.count ? a : b);
      const { count } = mesh.geometry.attributes.position;
      const gaps = Array.from({ length: 40 }, (_, part) => {
        let least = Infinity;
        for (let i = 0; i < 12; i++) {
          const p = place(mesh, Math.floor((part + i / 12) / 40 * count));
          for (const { face, centre, size } of faces) {
            if (centre.distanceToSquared(p) < (Math.sqrt(least) + size) ** 2) least = Math.min(least, face.closestPointToPoint(p, near).distanceToSquared(p));
          }
        }
        return Math.sqrt(least) * 1000;
      }).sort((a, b) => a - b);
      // Only the band around a collar that reaches the jaw stands off further.
      assert.ok(gaps[34] < 7 && gaps[39] < 10, [id, 'over', wardrobe[0] ?? 'skin', 'stands off by', gaps[34].toFixed(1), 'to', gaps[39].toFixed(1), 'mm'].join(' '));
      // Catches a ribbon as stiff as a hoop, with light between it and the sides of the neck.
      if (id === 'collar') assert.ok(gaps[20] < 4.5, ['half of the ribbon over', wardrobe[0] ?? 'skin', 'stands off by', gaps[20].toFixed(1), 'mm'].join(' '));
    }
    human.dispose();
  }
});

// A chain is taut under its own weight, so it lies in one smooth curve. Only a
// pendant bends it sharply, at the middle. The nodes are 7 mm apart, two links or more
// of most chains.
const adults = bases.filter(file => !file.startsWith('child'));
for (const file of adults) test(file + ' necklaces have no corners', async () => {
  const base = await loadHuman(join(folder, file));
  for (const top of ['basic_top', 'long_sleeve', 'contrast_v_neck', 'oxford_shirt']) {
    const human = assembleHuman(base, { wardrobe: [top, 'trousers'], accessories: ['chain', 'pendant', 'locket', 'layered_chains'] });
    for (const { rest, loaded } of hangingOf(human).solver.chains()) for (let i = 1; i < rest.length - 1; i++) {
      if (loaded && i === rest.length / 2) continue;
      const turn = rest[i + 1].clone().sub(rest[i]).angleTo(rest[i].clone().sub(rest[i - 1])) * 180 / Math.PI;
      assert.ok(turn < 16, [top, 'turns', turn.toFixed(0), 'degrees at', i, 'of', rest.length].join(' '));
    }
    human.dispose();
  }
});

// The solver may tip it a little where cloth moves, but it is not built askew.
for (const file of adults) test(file + ' the stone of a ribbon collar rests upright where it was built', async () => {
  const base = await loadHuman(join(folder, file));
  for (const wardrobe of [[], ['basic_top'], ['oxford_shirt'], ['contrast_v_neck']]) {
    const human = assembleHuman(base, { wardrobe, accessories: ['collar'] });
    const stone = human.lod[0].find(mesh => mesh.name.startsWith('Accessory_collar_stone'));
    const turn = stone.quaternion.angleTo(new Quaternion()) * 180 / Math.PI;
    assert.ok(turn < 3, [wardrobe[0] ?? 'skin', 'turns it', turn.toFixed(1), 'degrees'].join(' '));
    human.dispose();
  }
});
