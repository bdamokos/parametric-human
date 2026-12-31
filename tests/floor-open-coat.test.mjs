// A coat worn open on somebody low down: it parts over the lap instead of being
// drawn together, and what is worn under it lies there too.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { FLOOR_POSTURES, createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { placed } from './support/showing.mjs';

enableWardrobeStyling();
const bases = process.env.HUMAN_BASES, skip = !bases && 'set HUMAN_BASES to a folder of generated bases';
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());

test('an open coat stays parted over the lap, and the shirt under it lies there', { skip }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'male_base.glb')), { wardrobe: ['henley', 'chinos', { id: 'field_jacket', open: true }, 'derby'] }), loose = name => human.lod[0].find(mesh => mesh.material.name === name && mesh.userData.contact === false), coat = loose('Garment_outerwear'), shirt = loose('Garment_top'), faces = coat.geometry.index.array;
  const apart = (points, i, j) => Math.hypot(...[0, 1, 2].map(e => points[3 * i + e] - points[3 * j + e]));
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const stood = placed(coat);
  for (const posture of FLOOR_POSTURES) {
    const own = createFloorPosture(human, { posture });
    own.pose();
    human.root.updateMatrixWorld(true);
    const now = placed(coat), hem = placed(shirt), low = Math.min(...Array.from(new Set(shirt.geometry.index.array), i => hem[3 * i + 1])), hips = (at(human, 'thigh_l').y + at(human, 'thigh_r').y) / 2;
    assert.ok(low > hips - .04, `${posture}: the shirt hangs ${1000 * (hips - low)} mm below the hips`);
    if (posture === 'cross_legged' || posture === 'side_sit') {
      let all = 0, torn = 0;
      for (let k = 0; k < faces.length; k++) {
        const i = faces[k], j = faces[k % 3 === 2 ? k - 2 : k + 1], rest = apart(stood, i, j);
        if (rest < .004) continue;
        all++;
        if (apart(now, i, j) > 1.8 * rest) torn++;
      }
      assert.ok(torn < .05 * all, `${posture}: ${100 * torn / all} % of the coat is dragged into the gap`);
    }
    own.dispose();
    human.setPose({ surfaceY: 0 });
  }
});

// A lip of a vent that goes with the cloth on the other side is drawn out into a
// stiff pointed tail across the gap.
test('the vents of an open coat part on the floor, and no cloth spans them', { skip }, async () => {
  const file = await loadHuman(join(bases, 'male_base.glb'));
  for (const id of ['field_jacket', 'peacoat']) {
    const human = assembleHuman(file, { level: 'live', wardrobe: ['henley', 'chinos', { id, open: true }, 'derby'] }), coat = human.lod[0].find(mesh => mesh.material.name === 'Garment_outerwear' && mesh.userData.contact === false), faces = coat.geometry.index.array;
    const long = (points, i, j) => Math.hypot(...[0, 1, 2].map(e => points[3 * i + e] - points[3 * j + e]));
    human.setPose({ surfaceY: 0 });
    human.root.updateMatrixWorld(true);
    const stood = placed(coat);
    for (const posture of ['cross_legged', 'side_sit']) {
      const own = createFloorPosture(human, { posture });
      own.pose();
      human.root.updateMatrixWorld(true);
      const now = placed(coat);
      let most = 0;
      for (let k = 0; k < faces.length; k++) {
        const i = faces[k], j = faces[k % 3 === 2 ? k - 2 : k + 1];
        most = Math.max(most, long(now, i, j) - long(stood, i, j));
      }
      assert.ok(most < .1, `${id}, ${posture}: cloth is drawn out by ${Math.round(1000 * most)} mm`);
      own.dispose();
      human.setPose({ surfaceY: 0 });
    }
    human.dispose();
  }
});
