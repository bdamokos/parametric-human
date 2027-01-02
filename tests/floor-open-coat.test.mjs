// A coat worn open on somebody low down: it parts over the lap instead of being
// drawn together, and what is worn under it lies there too.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { FLOOR_POSTURES, createFloorPosture, floorToStand } from 'parametric-human/solvers/floor-postures';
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

// A thigh that comes up lifts the front of a coat off its own facing, which turns
// over and, lit from its old side, shone pale through the cloth as if that were torn.
test('an open coat is lit from the side it shows while the wearer gets up', { skip }, async () => {
  const [a, b, c, n, way] = Array.from({ length: 5 }, () => new Vector3());
  for (const sex of ['male', 'female']) {
    const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), { level: 'live', wardrobe: ['henley', 'chinos', { id: 'peacoat', open: true }, 'derby'] }), coat = human.lod[0].filter(mesh => mesh.material.name === 'Garment_outerwear');
    // The area of the cloth that is lit from behind, in square centimetres.
    const wrong = () => {
      human.root.updateMatrixWorld(true);
      return 1e4 * coat.reduce((sum, mesh) => {
        const { index: { array: faces }, attributes: { position, normal } } = mesh.geometry, points = placed(mesh);
        // Where each stitch would be a millimetre further out.
        const { array } = position, own = array.slice();
        for (let k = 0; k < array.length; k++) array[k] += .001 * normal.array[k];
        const out = placed(mesh);
        array.set(own);
        for (let k = 0; k < faces.length; k += 3) {
          [a, b, c].forEach((p, e) => p.fromArray(points, 3 * faces[k + e]));
          way.subVectors(b, a).cross(c.sub(a));
          n.set(0, 0, 0);
          for (let e = 0; e < 3; e++) n.add(b.fromArray(out, 3 * faces[k + e]).sub(c.fromArray(points, 3 * faces[k + e])));
          if (way.dot(n) < -.3 * way.length() * n.length()) sum += way.length() / 2;
        }
        return sum;
      }, 0);
    };
    human.setPose({ surfaceY: 0 });
    const stands = wrong();
    const up = floorToStand(human, { from: 'cross_legged' });
    for (const share of [.45, .55]) {
      up.sample(share * up.duration);
      // It was 500 to 1100 while the turned cloth kept its old light.
      const more = wrong() - stands;
      assert.ok(more < 300, `${sex}, ${share} of the way up: ${Math.round(more)} square centimetres are lit from behind`);
    }
    human.dispose();
  }
});
