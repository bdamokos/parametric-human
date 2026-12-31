import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Triangle, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion } from 'parametric-human/solvers';
import { motionPanels } from '../src/shared/cloth.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { crossingTest } from './support/clearance.mjs';
import { release } from './support/release.mjs';

function outfit(name, level = 0, base = syntheticHuman(), build) {
  const figure = assembleHuman(base, { wardrobe: [name], level: 'live', build });
  release(figure);
  figure.setLOD(level);
  const { mesh, data } = motionPanels(figure).find(panel => panel.kind === 'skirt' && panel.mesh.visible);
  const motion = createGarmentMotion(figure);
  motion.settle();
  return { figure, motion, mesh, ...data };
}

// Measure tangential travel in posed mesh space, removing the rotation
// of the wearer. A skirt glued to the legs would read zero throughout.
test('a maxi hem trails a turn, swings past rest and settles with the belt pinned', () => {
  const { figure, motion, mesh, fit, cloth } = outfit('maxi_skirt');
  const { position } = mesh.geometry.attributes;
  const fixed = position.array.slice(0, 3 * cloth[0].id);
  const hem = cloth.filter(v => v.d > fit.length - .025);
  const rest = hem.map(({ id }) => mesh.getVertexPosition(id, new Vector3()));
  const p = new Vector3();
  function travel() {
    return hem.reduce((sum, { id }, i) => {
      const q = rest[i];
      mesh.getVertexPosition(id, p).sub(q);
      return sum + (q.z * p.x - q.x * p.z) / Math.hypot(q.x, q.z);
    }, 0) / hem.length;
  }
  for (let i = 1; i <= 8; i++) {
    figure.setPose({ root: { yaw: i / 15 } });
    motion.step(1 / 30);
  }
  assert.ok(travel() < -.02);
  assert.deepEqual(position.array.subarray(0, fixed.length), fixed);
  motion.step(1 / 30);
  assert.ok(travel() < -.02, 'no abrupt stop with the wearer');
  for (let i = 0; i < 12; i++) motion.step(1 / 30);
  assert.ok(travel() > .001, 'rebound');
  motion.settle();
  assert.ok(Math.abs(travel()) < 1e-6);
});

// A render loop picks the level by distance after each step.
test('choosing a level of detail keeps the simulated skirt on display', () => {
  const { figure, motion } = outfit('a_line_skirt');
  const levels = [0, 1].map(level => motionPanels(figure).find(p => p.kind === 'skirt' && figure.lod[level].includes(p.mesh)).mesh);
  const [near, far] = levels.map(mesh => mesh.geometry.attributes.position.array);
  figure.setPose({ joints: { hip_l: { raise: 50 }, knee_l: { flex: 70 } } });
  const apart = (a, b) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);
  const posed = [near.slice(), far.slice()];
  motion.step(1 / 60);
  const drawn = near.slice();
  assert.ok(apart(drawn, posed[0]) > .01, 'the simulation moves the skirt');
  figure.setLOD(0);
  assert.equal(apart(near, drawn), 0);
  figure.setLOD(1);
  const switched = far.slice();
  assert.ok(apart(switched, posed[1]) > .01, 'the far skirt is simulated too');
  motion.step(0);
  assert.ok(apart(far, switched) < 1e-6);
  motion.reset();
  figure.setLOD(0);
  assert.ok(apart(near, posed[0]) < 1e-6, 'no simulation is left behind');
});

test('wrap ties bob independently from a fixed knot as the wearer accelerates and brakes', () => {
  const { figure, motion, mesh, tails, cloth, fit } = outfit('wrap_dress', 1);
  const p = id => mesh.getVertexPosition(id, new Vector3());
  const ends = tails.map(({ start, cols, rows }) => start + rows * (cols + 1) + Math.floor(cols / 2));
  assert.equal(ends.length, 2);
  const tips = ends.map(p), roots = tails.map(({ start }) => p(start));
  const hem = cloth.filter(v => v.d > fit.length - .02);
  const centre = () => hem.reduce((sum, v) => sum + p(v.id).x, 0) / hem.length;
  const x = centre();
  for (let i = 1; i <= 8; i++) {
    figure.setPose({ root: { x: 2.5 * (i / 30) ** 2 } });
    motion.step(1 / 30);
  }
  assert.ok(centre() < x - .015, 'free panel lags lateral acceleration');
  for (const [i, id] of ends.entries()) {
    assert.ok(p(tails[i].start).distanceTo(roots[i]) < 1e-6);
    const delta = p(id).sub(tips[i]);
    assert.ok(delta.x < -.006 && delta.y > .0002 && delta.z > 0);
  }
  for (let j = 0; j < 3; j++) motion.step(1 / 30);
  const a = p(ends[0]).sub(tips[0]), b = p(ends[1]).sub(tips[1]);
  assert.ok(a.x > 0 && b.x > 0 && Math.abs(a.x - b.x) > .001, 'unequal lengths give different rebound times');
});

test('a change of stride alone produces hem lag on opposite sides', () => {
  const { figure, motion, mesh, cloth, fit } = outfit('a_line_skirt');
  const hem = cloth.filter(v => v.d > fit.length - .02 && Math.abs(v.x) > fit.width);
  const p = new Vector3();
  function separation() {
    let z = 0;
    for (const { id, x } of hem) z += Math.sign(x) * mesh.getVertexPosition(id, p).z;
    return z / hem.length;
  }
  figure.setPose({ joints: { hip_l: { raise: 25 }, hip_r: { raise: -12 }, knee_r: { flex: 20 } } });
  motion.step(1 / 30);
  const moving = separation();
  motion.settle();
  assert.ok(separation() - moving > .01, 'the hem should catch up with the legs');
});

test('a turning crossover keeps the wrap hem clear without snapping between shins', () => {
  const { figure, motion, mesh, cloth, fit } = outfit('wrap_dress');
  const hem = cloth.filter(v => v.d > fit.length - .09);
  assert.ok(hem.length);
  const joint = name => figure.bones[name].getWorldPosition(new Vector3()).applyMatrix4(mesh.bindMatrixInverse);
  const q = new Vector3();
  let previous, older;
  for (let i = 0; i <= 12; i++) {
    const abduct = -5 - i / 2, swing = 16 * i / 12;
    figure.setPose({ root: { yaw: i * .035 }, joints: {
      hip_l: { raise: 24 - swing, abduct }, hip_r: { raise: 5 + swing, abduct },
      knee_l: { flex: 40 }, knee_r: { flex: 18 },
    } });
    if (i) motion.step(1 / 30);
    else motion.settle();
    const shins = ['l', 'r'].map(s => new Line3(joint('calf_' + s), joint('foot_' + s)));
    const current = hem.map(({ id }) => mesh.getVertexPosition(id, new Vector3()));
    for (const [j, p] of current.entries()) {
      for (const shin of shins) assert.ok(shin.closestPointToPoint(p, true, q).distanceTo(p) >= .05,
        'shin penetration at frame ' + i + ', stitch ' + hem[j].id);
      // Under steady joint velocities a contact should pick up the cloth
      // gradually. Check each stitch so a local fold cannot hide in a mean.
      if (older) assert.ok(q.copy(p).add(older[j]).addScaledVector(previous[j], -2).length() < .025,
        'hem snap at frame ' + i + ', stitch ' + hem[j].id);
    }
    older = previous;
    previous = current;
  }
});

test('the satin beside the curved overlap has no diagonal ridges', () => {
  const { mesh, cloth, fit } = outfit('wrap_dress');
  const fabric = new Set(cloth.filter(({ a, d }) =>
    a > -.52 && a < -.17 && d > .64 * fit.length && d < .83 * fit.length).map(v => v.id));
  const indices = mesh.geometry.index.array;
  const point = k => mesh.getVertexPosition(indices[k], new Vector3());
  const normal = k => Triangle.getNormal(point(k), point(k + 1), point(k + 2), new Vector3());
  // The regular rows after the waistband are sewn in pairs of triangles.
  // Measure bending inside each quad, leaving folds along its edges free.
  let worst = 0, count = 0;
  for (let k = indices.length - 6; k >= 0; k -= 6) {
    if (!fabric.has(indices[k]) || !indices.subarray(k, k + 6).every(i => fabric.has(i))) continue;
    worst = Math.max(worst, normal(k).angleTo(normal(k + 3)));
    count++;
  }
  assert.ok(count > 0 && worst < Math.PI / 12, 'largest diagonal bend in radians ' + worst);
});

// In this fixture each thigh is a 75 mm radius capsule and each shin
// 50 mm. Test their interiors even where the garment hides the skin.
// At the opening also check complete triangles against visible skin.
for (const [name, level] of [['pleated_skirt', 0], ['pencil_skirt', 1], ['maxi_skirt', 0], ['a_line_skirt', 1]]) {
  test(name + ' clears moving thighs, knees and calves through a turning stride and sit', () => {
    const { figure, mesh, motion, cloth } = outfit(name, level);
    const skin = figure.lod[level].find(m => m.material.name === contract.asset.materials.skin);
    const panel = new Set(cloth.filter(v => v.d > .23).map(v => v.id));
    const joint = name => new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld)
      .applyMatrix4(mesh.bindMatrixInverse);
    const p = new Vector3(), q = new Vector3();
    const poses = [
      [13, -6, 9, 10], [25, -13, 4, 22], [30, -16, 10, 40], [18, 0, 65, 6], [-12, 23, 25, 11],
      [0, 0, 0, 0], [42, 42, 37, 37, 5], [72, 72, 80, 80, 6], [100, 100, 110, 110, 8],
    ];
    for (const [i, [l, r, a, b, abduct = 0]] of poses.entries()) {
      figure.setPose({ root: { x: .032 * Math.sin(i * .96), yaw: .74 * Math.sin(i * .23) }, joints: {
        shoulder_l: { abduct: 13 }, shoulder_r: { abduct: 13 },
        hip_l: { raise: l, abduct }, hip_r: { raise: r, abduct }, knee_l: { flex: a }, knee_r: { flex: b },
      } });
      motion.step(1 / 18);
      if (i < 6) for (const side of ['_l', '_r']) {
        const knee = joint('calf' + side);
        const thigh = new Line3(joint('thigh' + side), knee), calf = new Line3(knee, joint('foot' + side));
        let inner = Infinity, lower = Infinity;
        for (const id of panel) {
          mesh.getVertexPosition(id, p);
          inner = Math.min(inner, thigh.closestPointToPoint(p, true, q).distanceTo(p));
          lower = Math.min(lower, calf.closestPointToPoint(p, true, q).distanceTo(p));
        }
        assert.ok(inner >= .075 && lower >= .05, 'frame ' + i + side + ' clearance ' + inner + ', ' + lower);
      }
      // Cloth on a lap touches the flat sides of the capsules.
      if (i === 1 || i === 4 || i > 5) {
        const hit = crossingTest([skin])([mesh], (_, ids) => ids.some(id => panel.has(id)));
        assert.ok(!hit, 'skin crosses fabric on frame ' + i);
      }
    }
  });
}

// Both knees advance together here. A stride-only guard misses the
// back of the calf before the seated lap has reached its final shape.
const folder = process.env.HUMAN_BASES;
const available = folder ? await readdir(folder) : [];
if (available.includes('male_base.glb')) {
  test('pencil hem clears the folded knee during the descent to sitting', async () => {
    const base = await loadHuman(join(folder, 'male_base.glb'));
    const { figure, motion, mesh } = outfit('pencil_skirt', 1, base, 'athletic');
    const skin = figure.lod[1].find(m => m.material.name === contract.asset.materials.skin);
    const hip = { raise: 72, abduct: 6 }, knee = { flex: 80 }, arm = { abduct: 13 };
    const pose = { joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee, shoulder_l: arm, shoulder_r: arm } };
    figure.setPose(pose);
    const fitted = mesh.geometry.attributes.position.array.slice();
    motion.settle();
    assert.ok(!crossingTest([skin])([mesh]));
    figure.setPose(pose);
    assert.deepEqual(mesh.geometry.attributes.position.array, fitted);
  });
}

if (available.includes('female_base.glb')) {
  test('the free wrap ties stay above the seated lap', async () => {
    const base = await loadHuman(join(folder, 'female_base.glb'));
    const { figure, motion } = outfit('wrap_dress', 0, base, 'athletic');
    const hip = { raise: 100, abduct: 8 }, knee = { flex: 110 };
    figure.setPose({ joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } });
    for (const level of [0, 1]) {
      figure.setLOD(level);
      motion.settle();
      const { mesh, data: { tails } } = motionPanels(figure).find(panel => panel.kind === 'skirt' && panel.mesh.visible);
      // Exclude the knot and the sewn attachment at the first third.
      const free = (_, ids) => tails.some(({ start, cols, rows }) =>
        ids.every(i => i >= start + Math.ceil(rows / 3) * (cols + 1) && i < start + (rows + 1) * (cols + 1)));
      const shell = (_, ids) => ids.every(i => i < tails[0].start);
      assert.ok(!crossingTest([mesh], free)([mesh], shell));
    }
  });
}

// Somebody who gets up over the front leg bows, so the thigh comes near the trunk as in a seat, and a skirt that takes it for a lap lets the knee through.
test('the front knee stays under the skirt while the weight goes over it', () => {
  for (const name of ['wrap_dress', 'shirt_dress', 'pleated_skirt']) {
    const { figure, motion, mesh } = outfit(name), skin = figure.lod[0].find(m => m.material.name === contract.asset.materials.skin), p = new Vector3();
    for (const [pitch, thigh] of [[10, 85], [20, 75], [30, 65], [35, 55]]) {
      figure.setPose({ root: { pitch }, joints: { hip_r: { raise: thigh + pitch }, knee_r: { flex: thigh }, hip_l: { raise: pitch - 20 }, knee_l: { flex: 45 } } });
      motion.settle(); figure.root.updateMatrixWorld(true);
      const knee = figure.bones.calf_r.getWorldPosition(new Vector3()), near = (_, ids) => ids.every(i => skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).distanceTo(knee) < .16);
      assert.ok(!crossingTest([skin], near)([mesh]), `the knee comes through the ${name}, bowed by ${pitch} degrees with the thigh at ${thigh}`);
    }
  }
});

test('a skirt hangs plumb from a lifted knee instead of closing under the thigh', () => {
  for (const name of ['a_line_skirt', 'pleated_skirt', 'maxi_skirt', 'pencil_skirt']) {
    const { figure, motion, mesh, cloth, fit } = outfit(name), p = new Vector3();
    for (const raise of [35, 50, 80]) {
      figure.setPose({ joints: { hip_l: { raise }, knee_l: { flex: 1.1 * raise }, hip_r: { raise: -10 }, knee_r: { flex: 15 } } });
      motion.settle();
      const front = stitches => stitches.reduce((most, { id }) => Math.max(most, mesh.getVertexPosition(id, p).z), -Infinity);
      const widest = front(cloth), hem = front(cloth.filter(v => v.d > fit.length - .03));
      assert.ok(widest - hem < .006, `the hem of the ${name} is ${widest - hem} m behind the knee at ${raise}°`);
    }
  }
});

test('a running skirt goes from one leg to the other without a snap', () => {
  for (const name of ['a_line_skirt', 'maxi_skirt']) {
    const { figure, motion, mesh, cloth, fit } = outfit(name), hem = cloth.filter(v => v.d > fit.length - .1);
    const leg = turn => ({ raise: 20 + 38 * Math.sin(turn), flex: 50 + 45 * Math.cos(turn) });
    let previous, older;
    for (let i = 0; i <= 84; i++) {
      const turn = 2 * Math.PI * i / 42, l = leg(turn), r = leg(turn + Math.PI);
      figure.setPose({ joints: { hip_l: { raise: l.raise }, knee_l: { flex: l.flex }, hip_r: { raise: r.raise }, knee_r: { flex: r.flex } } });
      if (i) motion.step(1 / 60);
      else motion.settle();
      const current = hem.map(({ id }) => mesh.getVertexPosition(id, new Vector3()));
      if (older) {
        const jolts = current.map((p, j) => older[j].add(p).addScaledVector(previous[j], -2).length()).sort((a, b) => a - b);
        assert.ok(jolts[Math.floor(.98 * jolts.length)] < .1, `the ${name} snaps at frame ${i}`);
      }
      older = previous;
      previous = current;
    }
  }
});
