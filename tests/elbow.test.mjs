// The flesh round a bent elbow: it keeps its volume, and forearm and upper arm
// press against each other and share only a little room, hidden in the crook.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { foldShare, turnFolds } from '../src/shared/hinge-fold.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, CUT = .07, NEAR = .17, CELL = .003;
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());

test('a crook gives way without a jump, and earlier the more flesh it has', () => {
  let last = 0;
  for (let bend = 0; bend <= 155; bend++) {
    const [thin, thick] = [.27, .34].map(flesh => foldShare(flesh, bend * Math.PI / 180));
    assert.ok(thin >= last && thin - last < .03, `jump at ${bend}°`);
    assert.ok(thick >= thin, `a heavy arm folds later at ${bend}°`);
    last = thin;
  }
  assert.equal(foldShare(.3, 1), 0, 'folds before anything touches');
});

test('the flesh of an elbow depends on its bend alone and moves in small steps', () => {
  const human = assembleHuman(syntheticHuman()), names = ['upperarm_fold_l', 'lowerarm_half_l', 'lowerarm_fold_l'], arm = human.bones.upperarm_l;
  // Where the three joints stand and point to, on the upper arm.
  const read = () => (human.root.updateMatrixWorld(true), names.flatMap(name => [[0, 0, 0], [0, .1, 0], [.1, 0, 0]].map(p => arm.worldToLocal(human.bones[name].localToWorld(new Vector3(...p))))));
  const bend = flex => (human.setPose({ joints: { elbow_l: { flex } } }), read());
  const apart = (a, b) => Math.max(...a.map((p, i) => p.distanceTo(b[i]))), first = bend(120);
  let last = bend(0);
  for (let flex = 1; flex <= 145; flex++) {
    const now = bend(flex);
    assert.ok(apart(now, last) < .005, `jump of ${apart(now, last)} at ${flex}°`);
    last = now;
  }
  assert.ok(apart(bend(120), first) < 1e-9, 'the elbow remembers its last pose');
  human.bones.lowerarm_l.rotateY(1);
  turnFolds(human.skeleton, human.bones.lowerarm_l);
  assert.ok(apart(read(), first) < 1e-6, `the twist of the forearm moves the crook by ${apart(read(), first)}`);
});

// Volume between two cuts beside the elbow, and how much of it is there twice, in
// cubic metres. Rays run across the arm and count how often they enter the skin.
function flesh(human, mesh, triangles, side) {
  human.root.updateMatrixWorld(true);
  const joint = at(human, 'lowerarm_l'), up = at(human, 'upperarm_l').sub(joint).normalize(), down = at(human, 'hand_l').sub(joint).normalize();
  const v = up.clone(), w = new Vector3().crossVectors(side, v).normalize(), u = new Vector3().crossVectors(v, w).normalize(), n = Math.ceil(2 * NEAR / CELL);
  const hits = Array.from({ length: n * n }, () => []), points = new Map(), p = new Vector3();
  const place = i => {
    if (!points.has(i)) points.set(i, (mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(joint), [p.dot(v), p.dot(w), p.dot(u)]));
    return points.get(i);
  };
  const cell = x => (x + NEAR) / CELL - .5, clip = x => Math.max(0, Math.min(n - 1, x));
  for (let k = 0; k < triangles.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map(j => place(triangles[k + j])), area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-14) continue;
    const [low, high] = [[Math.min, Math.ceil], [Math.max, Math.floor]].map(([end, whole]) => [0, 1].map(d => clip(whole(cell(end(a[d], b[d], c[d]))))));
    for (let i = low[0]; i <= high[0]; i++) for (let j = low[1]; j <= high[1]; j++) {
      const x = (i + .5) * CELL - NEAR, y = (j + .5) * CELL - NEAR;
      const s = ((b[0] - x) * (c[1] - y) - (c[0] - x) * (b[1] - y)) / area, t = ((c[0] - x) * (a[1] - y) - (a[0] - x) * (c[1] - y)) / area;
      if (s >= 0 && t >= 0 && s + t <= 1) hits[i * n + j].push([s * a[2] + t * b[2] + (1 - s - t) * c[2], Math.sign(area)]);
    }
  }
  let once = 0, twice = 0;
  hits.forEach((line, q) => {
    const x = (Math.floor(q / n) + .5) * CELL - NEAR, y = (q % n + .5) * CELL - NEAR;
    if (x > CUT || x * down.dot(v) + y * down.dot(w) > CUT) return;
    line.sort((a, b) => a[0] - b[0]);
    let deep = 0;
    for (let k = 0; k + 1 < line.length; k++) {
      deep -= line[k][1];
      const length = line[k + 1][0] - line[k][0];
      if (deep) once += length;
      if (Math.abs(deep) > 1) twice += length;
    }
  });
  return [once, twice].map(x => x * CELL * CELL);
}

for (const [family, build] of [['female', 'athletic'], ['male', 'soft']]) test(`an elbow of ${family}, ${build} keeps its flesh and folds`, { skip: !folder && 'needs HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { build, wardrobe: [] }), mesh = human.lod[0].find(m => m.material.name === 'Human_skin');
  const { index: shown, attributes: { skinIndex, skinWeight }, userData } = mesh.geometry, index = (userData.fullIndex ?? shown).array, triangles = [], p = new Vector3();
  const pose = flex => (human.setPose({ joints: { elbow_l: { flex } } }), human.root.updateMatrixWorld(true));
  pose(90);
  const joint = at(human, 'lowerarm_l'), side = at(human, 'upperarm_l').sub(joint).cross(at(human, 'hand_l').sub(joint)).normalize();
  const toArm = side.applyQuaternion(human.bones.upperarm_l.getWorldQuaternion(new Quaternion()).invert());
  pose(0);
  const middle = at(human, 'lowerarm_l'), arm = human.skeleton.bones.map(b => /^(upperarm|lowerarm|hand)_.*l$/.test(b.name)), close = new Map(), isClose = i => {
    if (!close.has(i)) close.set(i, [0, 1, 2, 3].reduce((sum, j) => sum + arm[skinIndex.getComponent(i, j)] * skinWeight.getComponent(i, j), 0) > .9 && mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).distanceTo(middle) < NEAR);
    return close.get(i);
  };
  for (let k = 0; k < index.length; k += 3) if ([0, 1, 2].every(j => isClose(index[k + j]))) triangles.push(index[k], index[k + 1], index[k + 2]);
  const look = () => flesh(human, mesh, triangles, toArm.clone().applyQuaternion(human.bones.upperarm_l.getWorldQuaternion(new Quaternion()))), [straight] = look();
  for (const flex of [90, 135]) {
    pose(flex);
    const [volume, overlap] = look();
    assert.ok(volume > .84 * straight && volume < 1.12 * straight, `${(100 * volume / straight).toFixed(0)} % of the volume left at ${flex}°`);
    assert.ok(overlap < 1.2e-5, `forearm and upper arm share ${(1e6 * overlap).toFixed(1)} cm³ at ${flex}°`);
  }
  human.dispose();
});
