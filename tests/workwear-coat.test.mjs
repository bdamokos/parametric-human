import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife, planStanding } from 'parametric-human/solvers';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

// The collar was cut to both sides of the middle of the chest, also when a trunk
// that leans over one hip has its neck beside it, and a shoulder that rolls
// forward took the front edge along. The coat then slid off the shoulder and
// left the shirt beside it bare.
for (const file of bases) test(file + ' an open coat stays on both shoulders with the weight on one leg and the arms crossed or the hands clasped', async t => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['oxford_shirt', 'chinos', { id: 'lab_coat', closed: false }] });
  t.after(() => human.dispose());
  const at = name => human.bones[name].getWorldPosition(new Vector3()), bare = [];
  for (let seed = 0; seed < 7; seed++) {
    const standing = planStanding(human, { seed, uses: ['crossed', 'clasp'] }), ways = standing.ways.filter(way => way?.use);
    assert.deepEqual(ways.map(way => way.use).sort(), ['clasp', 'crossed']);
    for (const way of ways) {
      human.setPose(createIdleLife({ seed, standing: { ...standing, first: 1, ways: [way, way] }, restlessness: 0 }).sample(0, { pose: { surfaceY: 0 } }).pose);
      human.root.updateMatrixWorld(true);
      // The coat as seen from in front of the chest.
      const neck = at('neck_01'), left = at('upperarm_l').sub(at('upperarm_r')).normalize(), front = left.clone().cross(neck.clone().sub(at('spine_01'))).normalize(), up = front.clone().cross(left);
      const mesh = human.lod[0].find(m => m.material.name === 'Accessory_lab_coat_cloth'), { index, attributes: { position } } = mesh.geometry;
      const flat = Array.from({ length: position.count }, (_, i) => { const p = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(neck); return [p.dot(left), p.dot(up), p.dot(front)]; });
      const places = ['l', 'r'].flatMap(side => [.74, .8, .86].flatMap(share => [.06, .08, .1].map(down => ({ name: `${way.use} ${seed}${side} ${share}/${down}`, x: share * at('upperarm_' + side).sub(neck).dot(left), y: -down }))));
      for (let k = 0; k < index.count; k += 3) {
        const corners = [0, 1, 2].map(i => flat[index.getX(k + i)]);
        if (corners.every(c => c[2] < .06)) continue;
        for (const place of places) {
          const turns = corners.map((a, i) => { const b = corners[(i + 1) % 3]; return (b[0] - a[0]) * (place.y - a[1]) - (b[1] - a[1]) * (place.x - a[0]); });
          if (turns.every(turn => turn >= 0) || turns.every(turn => turn <= 0)) place.covered = true;
        }
      }
      bare.push(...places.filter(place => !place.covered).map(place => place.name));
    }
  }
  assert.deepEqual(bare, []);
});
