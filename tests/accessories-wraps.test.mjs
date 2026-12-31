import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, poses, tried } from './support/catalog.mjs';
import { crossingTest } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const indoors = [[], ['basic_top', 'basic_shorts'], ['long_sleeve', 'trousers']], jacket = ['jacket', 'trousers'];

// The belt has its own checks below. Over the jacket, the neckerchief leaves out
// the raised arm: the shoulder cloth of the jacket then rises into the band.
accessorySuite([
  { id: 'knit_scarf' }, { id: 'neckerchief', wardrobes: indoors }, { id: 'belt', inPoses: ['raised'] }, { id: 'brooch', options: { side: 'l' } },
  { id: 'lapel_pin', options: { side: 'r' } },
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
  // Pushed off the collar of a coat, the rolls used to stand on edge over the shoulders like two hoops.
  test(file + ' knit scarf lies down on the shoulders of a coat', async () => {
    const base = await loadHuman(join(folder, file)), p = new Vector3();
    for (const coat of ['blazer', 'peacoat']) {
      const human = assembleHuman(base, { wardrobe: ['oxford_shirt', 'trousers', coat], accessories: ['knit_scarf'] });
      human.setPose({});
      human.root.updateMatrixWorld(true);
      const neck = human.bones.neck_01.getWorldPosition(new Vector3()), [mesh] = finish(human, 0, /knit_scarf_knit/);
      const places = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(neck).toArray());
      const size = values => Math.max(...values) - Math.min(...values);
      let across = 0, high = 0;
      for (const degrees of [70, 90, 110, -70, -90, -110]) {
        const cut = places.filter(([x, , z]) => Math.abs(Math.atan2(x, z) * 180 / Math.PI - degrees) < 4);
        across += size(cut.map(([x, , z]) => Math.hypot(x, z)));
        high += size(cut.map(([, y]) => y));
      }
      assert.ok(across > high, `over a ${coat} the scarf is ${(across / 6 * 1000).toFixed()} mm wide and ${(high / 6 * 1000).toFixed()} mm high on the shoulders`);
      human.dispose();
    }
  });

  // Hanging forearms rest against the belt on wide hips, so they do not count.
  test(file + ' belt clears the waist and hips', async () => {
    const base = await loadHuman(join(folder, file));
    for (const identity of tried) for (const wardrobe of [...indoors, jacket]) {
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

// Pressed off the shoulders by the room it keeps there, a roll once shrank to a
// ribbon on edge, two centimetres above the coat.
for (const file of bases.filter(file => /^(fe)?male_/.test(file))) test(file + ' a scarf lies on a coat in full rolls', async () => {
  const base = await loadHuman(join(folder, file)), turns = 88;
  for (const coat of ['peacoat', 'field_jacket', 'blazer']) {
    const human = assembleHuman(base, { wardrobe: ['basic_top', 'trousers', coat], accessories: ['knit_scarf'] }), { position } = finish(human, 0, /knit_scarf_knit/)[0].geometry.attributes, middles = [];
    // The first turn, then the second, each a ring of stitches at every station.
    let first = 0;
    for (const columns of [30, 38]) {
      for (let i = 1; i <= turns; i++) {
        const ring = Array.from({ length: columns }, (_, j) => new Vector3().fromBufferAttribute(position, first + i * (columns + 1) + j)), middle = ring.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(columns), area = new Vector3();
        let around = 0;
        ring.forEach((p, j) => { const q = ring[(j + 1) % columns]; around += p.distanceTo(q); area.add(p.clone().sub(middle).cross(q.clone().sub(middle)).divideScalar(2)); });
        const round = 4 * Math.PI * area.length() / around ** 2;
        assert.ok(round > .3, `${coat}: at ${i} of ${turns} a roll of ${columns} is flat, ${round.toFixed(2)}`);
        middles.push(middle.y);
      }
      first += (turns + 3) * (columns + 1);
    }
    for (let i = 36; i < 52; i++) {
      const under = middles[i] - middles[turns + i];
      assert.ok(under > .01 && under < .065, `${coat}: behind the neck the second turn is ${Math.round(1000 * under)} mm below the first`);
    }
    human.dispose();
  }
});
