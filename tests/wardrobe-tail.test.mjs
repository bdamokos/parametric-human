import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion } from 'parametric-human/solvers';
import { motionPanels } from '../src/shared/cloth.mjs';
import { eachFace, crossings } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const standing = both('shoulder', { abduct: 13 });
const seated = { ...standing, ...both('hip', { raise: 100, abduct: 8 }), ...both('knee', { flex: 110 }) };
const step = { ...standing, hip_l: { raise: 32 }, hip_r: { raise: -17 }, knee_r: { flex: 26 } };
const tail = (figure, level) => motionPanels(figure)
  .find(p => p.kind === 'tails' && figure.lod[level].includes(p.mesh)).mesh;

function outfit(...wardrobe) {
  const figure = assembleHuman(syntheticHuman(), { wardrobe, level: 'live' });
  release(figure);
  return figure;
}

// Just below the waist the placket continues on the moving tail.
// Seen in profile there must be no daylight under the button stand.
test('the field jacket closes both edges of the placket below the waist', () => {
  const figure = outfit('field_jacket');
  const belt = figure.bones.spine_01.getWorldPosition(new Vector3()).y + .012;
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const mesh = tail(figure, level);
    const start = new Vector3(0, belt - .016, .5);
    const [stand] = new Raycaster(start, new Vector3(0, 0, -1)).intersectObject(mesh, false);
    // Sight along a thread just inside the front, between snaps.
    start.z = stand.point.z - .002;
    for (const side of [-1, 1]) {
      const ray = new Raycaster(start, new Vector3(side, 0, 0), 0, .035);
      assert.ok(ray.intersectObject(mesh, false).length, 'open side of button stand');
    }
  }
});

// Follow paired stitches, including the little corners of the irregular
// upper cut. An opening here can expose a void where skin was removed.
function checkWaist(figure, poses) {
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const mesh = tail(figure, level);
    const upper = figure.lod[level].find(m => m !== mesh && m.material.name === mesh.material.name && !m.userData.coatInsert);
    const p = new Vector3(), q = new Vector3(), cuts = new Map(), pairs = [];
    const key = (mesh, i) => mesh.getVertexPosition(i, p).toArray().join(',');
    for (let i = 0; i < upper.geometry.attributes.position.count; i++) cuts.set(key(upper, i), i);
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      const match = cuts.get(key(mesh, i));
      if (match !== undefined) pairs.push([match, i]);
    }
    assert.ok(pairs.length >= 20, 'missing common waistline');
    const top = upper.geometry.attributes.uv, skirt = mesh.geometry.attributes.uv;
    for (const [a, b] of pairs) {
      assert.equal(top.getX(a), skirt.getX(b), 'warp jumps across the seam');
      assert.equal(top.getY(a), skirt.getY(b), 'weft jumps across the seam');
    }
    for (const joints of poses) {
      figure.setPose({ joints });
      for (const [a, b] of pairs) {
        upper.getVertexPosition(a, p);
        mesh.getVertexPosition(b, q);
        assert.ok(p.distanceTo(q) < 1e-6, 'open seam at ' + p.toArray());
        p.fromBufferAttribute(upper.geometry.attributes.normal, a);
        q.fromBufferAttribute(mesh.geometry.attributes.normal, b);
        assert.ok(p.distanceTo(q) < 1e-5, 'hard shading break at the waist');
      }
    }
  }
}

test('the waist stays sewn when one leg lifts, the lap folds and the torso turns', () => {
  checkWaist(outfit('peacoat'), [step, seated, { ...step, spine: { twist: 29, lean: 13 } }, standing]);
});

// The back stay must not lift the bodice off the tail as the right
// shoulder goes forward. This exposed the trousers on the female cut.
const folder = process.env.HUMAN_BASES;
if (folder && (await readdir(folder)).includes('female_base.glb')) {
  test('the field jacket stays sewn across the back on a reach and lateral lift', async () => {
    const base = await loadHuman(join(folder, 'female_base.glb'));
    const figure = assembleHuman(base, { level: 'live', wardrobe: ['oxford_shirt', 'field_jacket', 'trousers'] });
    release(figure);
    checkWaist(figure, [{ shoulder_r: { raise: 90, abduct: 14 } }, { shoulder_r: { abduct: 90 } }, standing]);
  });
}

// At the height of the cut edge the front may just be missed. The ends of cables
// and zip then ran through the woman to her back, and showed a cut above the hem.
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' cables and zip stay on the front of a sweater down to the hem', async () => {
    const base = await loadHuman(join(folder, file)), a = new Vector3(), b = new Vector3();
    for (const top of ['cable_sweater', 'track_top']) {
      const figure = assembleHuman(base, { level: 'live', wardrobe: [top, 'jeans'] });
      for (const level of [0, 1]) {
        const { geometry } = figure.lod[level].find(m => m.material.name === 'Garment_top' && m.userData.coatInsert), { position } = geometry.attributes;
        const { array } = geometry.index;
        let longest = 0;
        for (let i = 0; i < array.length; i++) {
          longest = Math.max(longest, a.fromBufferAttribute(position, array[i]).distanceTo(b.fromBufferAttribute(position, array[i % 3 === 2 ? i - 2 : i + 1])));
        }
        assert.ok(longest > 0 && longest < .06, top + ' has a stitch of ' + (1000 * longest).toFixed() + ' mm at level ' + level);
      }
      figure.dispose();
    }
  });
}

// A top that stops at the belt looks cut off, and shows skin as an arm goes up.
test('loose tops cover the waistband, and tucked ones stay inside it', () => {
  for (const [top, hem] of Object.entries({ contrast_v_neck: 1, henley: 1, pique_polo: 1, breton: 1, cable_sweater: 1,
    rib_turtleneck: 1, varsity_sweatshirt: 1, track_top: 1, athletic_jersey: 1, pintuck_blouse: 0, western_shirt: 0 })) {
    const figure = outfit(top, 'jeans'), belt = figure.bones.spine_01.getWorldPosition(new Vector3()).y + .012, p = new Vector3();
    for (const level of [0, 1]) {
      figure.setLOD(level);
      let low = Infinity;
      for (const mesh of figure.lod[level].filter(m => m.material.name === 'Garment_top')) {
        // The front, clear of the hanging sleeves.
        for (const i of mesh.geometry.index.array) {
          mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
          if (Math.abs(p.x) < .06) low = Math.min(low, p.y);
        }
      }
      assert.ok(hem ? low < belt - .05 : low > belt - .012, top + ' ends ' + (1000 * (belt - low)).toFixed() + ' mm below the belt');
    }
  }
});

// A raised lap can leave an opening between the waist of the trousers
// and the front panel even when their triangles never intersect.
function checkLining(figure, mesh, beneath = []) {
  const centre = figure.bones.spine_01.getWorldPosition(new Vector3());
  const rays = new Set(), point = new Vector3();
  for (const height of [.012, .035, .063, .089]) {
    const origin = centre.clone();
    origin.y += height * figure.root.scale.y;
    for (const a of [-.50, .025, .50]) rays.add(new Ray(origin, new Vector3(Math.sin(a), 0, Math.cos(a))));
  }
  // The skirt of a coat lies on the lap, above the lowest of these rays.
  // Those leave through the clothes it lies on.
  for (const cloth of [mesh, ...beneath]) eachFace(cloth, face => {
    for (const ray of rays) if (ray.intersectTriangle(...face, false, point)) rays.delete(ray);
    return !rays.size;
  });
  assert.equal(rays.size, 0, 'uncovered waist inside the seated lap');
}

test('the cardigan opens below its button band and covers the sides of the hips', () => {
  const figure = outfit('cardigan');
  const hip = figure.bones.thigh_l.getWorldPosition(new Vector3());
  for (const level of [0, 1]) {
    const mesh = tail(figure, level);
    function covered(x, y) {
      const ray = new Ray(new Vector3(x, y, hip.z), new Vector3(0, 0, 1)), hit = new Vector3();
      return eachFace(mesh, face => !!ray.intersectTriangle(...face, false, hit));
    }
    assert.ok(covered(0, hip.y + .084));
    assert.ok(!covered(0, hip.y - .05));
    for (const x of [-hip.x, hip.x]) assert.ok(covered(x, hip.y - .05));
  }
});

// Probe just inside and outside each possible leading edge. A central
// strip or a reversed facing would put the step on the wrong side.
test('the blazer crosses the button line on opposite sides for the two cuts', () => {
  for (const family of ['male', 'female']) {
    const figure = assembleHuman(syntheticHuman({ family }), { wardrobe: ['blazer'], level: 'crowd' });
    release(figure);
    const origin = figure.bones.spine_01.getWorldPosition(new Vector3());
    origin.y += .005;
    for (const level of [0, 1]) {
      function front(x) {
        const ray = new Ray(origin.clone(), new Vector3(0, 0, 1)), hit = new Vector3();
        ray.origin.x = x;
        let z = -Infinity;
        eachFace(tail(figure, level), face => {
          if (ray.intersectTriangle(...face, false, hit)) z = Math.max(z, hit.z);
        });
        assert.ok(Number.isFinite(z));
        return z;
      }
      const step = sign => front(.028 * sign) - front(.036 * sign);
      const side = family === 'male' ? -1 : 1;
      assert.ok(step(side) > step(-side) + .001, family + ' facing fails to cross centre');
    }
  }
});

test('the hoodie rib gathers unevenly over the hips and returns to the same folds', () => {
  const figure = outfit('hoodie');
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const { position } = tail(figure, level).geometry.attributes;
    const initial = position.array.slice();
    const span = Math.max(...initial.filter((_, i) => i % 3 === 0));
    const low = sign => {
      let y = Infinity;
      for (let i = 0; i < position.count; i++) {
        if (sign * position.getX(i) > .84 * span) y = Math.min(y, position.getY(i));
      }
      assert.ok(Number.isFinite(y));
      return y;
    };
    assert.ok(Math.abs(low(1) - low(-1)) > .002, 'level or mirrored rib at the hips');
    figure.setPose({ joints: step });
    figure.setPose({ joints: standing });
    // Reading a level folds it for the pose, also the one that is not on display.
    const { array } = tail(figure, level).geometry.attributes.position;
    assert.ok(array.every((v, i) => v === initial[i]), 'the relaxed folds changed on a repeated pose');
  }
});

test('the coat lags a turn at the hem, leaves the waist fixed and sheds all motion on reset', () => {
  const figure = outfit('field_jacket'), motion = createGarmentMotion(figure);
  figure.setLOD(0);
  const position = tail(figure, 0).geometry.attributes.position;
  const coarse = tail(figure, 1).geometry.attributes.position;
  const base = position.array.slice(), other = coarse.array.slice();
  const hip = figure.bones.thigh_l.getWorldPosition(new Vector3()).applyMatrix4(tail(figure, 0).bindMatrixInverse);
  motion.settle();
  for (let i = 1; i <= 8; i++) {
    figure.setPose({ root: { yaw: i * .08 }, joints: standing });
    motion.step(1 / 30);
  }
  function offset() {
    let displacement = 0, n = 0;
    for (let i = 0; i < position.count; i++) {
      const x = base[3 * i], y = base[3 * i + 1], z = base[3 * i + 2];
      if (y > hip.y + .06) assert.equal(position.getX(i), x, 'waist drifted');
      if (y < hip.y - .135 && z > .09) {
        displacement += position.getX(i) - x;
        n++;
      }
    }
    return displacement / n;
  }
  assert.ok(offset() < -.002, 'front hem did not trail the turn');
  assert.deepEqual(coarse.array, other, 'hidden LOD moved');
  motion.step(1 / 30);
  assert.ok(offset() < -.001, 'lost inertia at a stop');
  motion.reset();
  assert.deepEqual(position.array, base);
});

// The full triangles catch an intrusion between vertices, including
// the moving pleats and the inside face of the turned hem.
for (const bottom of ['trousers', 'pleated_skirt']) {
  test('the peacoat clears ' + bottom + ' through a stride and a seat', () => {
    const figure = outfit(bottom, 'peacoat'), motion = createGarmentMotion(figure);
    const bending = { ...standing, ...both('hip', { raise: 60, abduct: 6 }), ...both('knee', { flex: 67 }) };
    for (const level of [0, 1]) {
      figure.setLOD(level);
      const mesh = tail(figure, level), layer = figure.lod[level].filter(m => m.material.name === 'Garment_bottom');
      assert.ok(layer.length);
      const base = mesh.geometry.attributes.position.array.slice();
      for (const joints of [standing, step, bending, seated]) {
        figure.setPose({ joints });
        motion.step(1 / 30);
        // What the seat presses together under the thighs stays out of sight.
        const raised = joints === bending || joints === seated;
        const lowest = raised ? figure.bones.thigh_l.getWorldPosition(new Vector3()).y - .07 : -Infinity;
        const hits = crossings(layer, [mesh]).filter(({ point }) => point.y > lowest);
        assert.ok(!hits.length, hits.length + ' layer crossings at ' + hits[0]?.point.toArray());
        if (joints === seated) checkLining(figure, mesh, figure.lod[level].filter(m => m !== mesh && m.material.name.startsWith('Garment_')));
      }
      figure.setPose({ joints: standing });
      assert.deepEqual(mesh.geometry.attributes.position.array, base, 'seat deformation persisted');
    }
  });
}
