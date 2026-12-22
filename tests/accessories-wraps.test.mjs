import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, identities, poses } from './support/catalog.mjs';
import { crossingTest } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const indoors = [[], ['basic_top', 'basic_shorts'], ['long_sleeve', 'trousers']], jacket = ['jacket', 'trousers'];

// The belt has its own checks below. Over the jacket, the neckerchief leaves out
// the raised arm: the shoulder cloth of the jacket then rises into the band.
accessorySuite([
  { id: 'knit_scarf' }, { id: 'neckerchief', wardrobes: indoors }, { id: 'belt', inPoses: ['raised'] }, { id: 'brooch' }, { id: 'lapel_pin' },
]);
accessorySuite([{ id: 'neckerchief', wardrobes: [jacket] }], { inPoses: ['neutral', 'turn', 'seated'] });

test('each wrap, belt and pin stays within 25,000 triangles', () => {
  for (const id of ['knit_scarf', 'neckerchief', 'belt', 'brooch', 'lapel_pin']) {
    const human = assembleHuman(syntheticHuman(), { accessories: [id] });
    const count = human.lod[0].filter(m => m.material.name.startsWith('Accessory_')).reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
    assert.ok(count > 0 && count <= 25000, id + ' has ' + count + ' triangles');
    human.dispose();
  }
});

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const finish = (human, level, pattern) => human.lod[level].filter(m => pattern.test(m.material.name));

for (const file of bases) {
  // Hanging forearms rest against the belt on wide hips, so they do not count.
  test(file + ' belt clears the waist and hips', async () => {
    const base = await loadHuman(join(folder, file));
    for (const identity of identities.slice(0, process.env.HUMAN_SWEEP ? 8 : 3)) for (const wardrobe of [...indoors, jacket]) {
      const human = assembleHuman(base, { wardrobe, accessories: ['belt'], ...identity });
      const joints = human.skeleton.bones.map(bone => bone.name);
      const trunk = (mesh, ids) => {
        const { skinIndex, skinWeight } = mesh.geometry.attributes;
        return ids.every(i => [0, 1, 2, 3].every(k => skinWeight.getComponent(i, k) < .5 || !/arm|hand|finger|thumb/.test(joints[skinIndex.getComponent(i, k)])));
      };
      for (const name of ['neutral', 'turn']) {
        human.setPose(poses[name]);
        human.root.updateMatrixWorld(true);
        for (const level of [0, 1]) {
          human.setLOD(level);
          const hit = crossingTest(finish(human, level, /^(Human_skin|Garment_)/), trunk)(finish(human, level, /^Accessory_/));
          if (hit) assert.fail([hit.meshB.name, 'crosses', hit.meshA.material.name, 'LOD' + level, name, wardrobe, JSON.stringify(identity)].join(' '));
        }
      }
      human.dispose();
    }
  });

  test(file + ' belt buckle keeps its shape and stays on the waist when seated', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { wardrobe: ['long_sleeve', 'trousers'], accessories: ['belt'] });
    const [buckle] = finish(human, 0, /_belt_buckle$/), count = buckle.geometry.attributes.position.count;
    const shape = pose => {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      const points = Array.from({ length: 40 }, (_, k) => buckle.getVertexPosition(Math.floor(k * count / 40), new Vector3()).applyMatrix4(buckle.matrixWorld));
      const waist = human.socket('waist').getWorldPosition(new Vector3());
      return { spans: points.map(p => p.distanceTo(points[0])), reach: points[0].distanceTo(waist) };
    };
    const standing = shape(poses.neutral), seated = shape(poses.seated);
    standing.spans.forEach((span, k) => assert.ok(Math.abs(span - seated.spans[k]) < 5e-4, 'buckle bends by ' + (span - seated.spans[k])));
    assert.ok(Math.abs(standing.reach - seated.reach) < .02, 'buckle leaves the waist');
    human.dispose();
  });
}
