// The flesh round a bent knee: it keeps its volume, and calf and thigh press
// against each other and share only a little room, hidden in the fold.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { foldShare } from '../src/shared/hinge-fold.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, CUT = .1, NEAR = .24, CELL = .003;
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());

test('a fold gives way without a jump, and earlier the more flesh it has', () => {
  let last = 0;
  for (let bend = 0; bend <= 155; bend++) {
    const [thin, thick] = [.27, .34].map(flesh => foldShare('knee', flesh, bend * Math.PI / 180));
    assert.ok(thin >= last && thin - last < .03, `jump at ${bend}°`);
    assert.ok(thick >= thin, `a heavy leg folds later at ${bend}°`);
    last = thin;
  }
  assert.equal(foldShare('knee', .3, .6), 0, 'folds before anything touches');
});

test('the joints that carry the flesh of a knee depend on its bend alone', () => {
  const human = assembleHuman(syntheticHuman()), carried = ['thigh_fold_l', 'calf_fold_l', 'calf_half_l'].map(name => human.bones[name]);
  const read = flex => (human.setPose({ joints: { knee_l: { flex } } }), carried.flatMap(b => [...b.position, ...b.quaternion]));
  const first = read(120);
  read(150);
  read(0);
  read(120).forEach((x, i) => assert.ok(Math.abs(x - first[i]) < 1e-9, 'the knee remembers its last pose'));
});

// Volume between two cuts beside the knee, and how much of it is there twice, in
// cubic metres. Rays run across the leg and count how often they enter the skin.
function flesh(human, mesh, triangles, side) {
  human.root.updateMatrixWorld(true);
  const joint = at(human, 'calf_l'), up = at(human, 'thigh_l').sub(joint).normalize(), down = at(human, 'foot_l').sub(joint).normalize();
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

for (const [family, build] of [['female', 'athletic'], ['male', 'soft']]) test(`a knee of ${family}, ${build} keeps its flesh and folds`, { skip: !folder && 'needs HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { build, wardrobe: [] }), mesh = human.lod[0].find(m => m.material.name === 'Human_skin');
  const index = (mesh.geometry.userData.fullIndex ?? mesh.geometry.index).array, side = new Vector3(1, 0, 0), triangles = [], p = new Vector3();
  human.setPose({ joints: { knee_l: { flex: 0 } } });
  human.root.updateMatrixWorld(true);
  const joint = at(human, 'calf_l'), close = new Map(), isClose = i => {
    if (!close.has(i)) close.set(i, mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).x > 0 && p.distanceTo(joint) < NEAR);
    return close.get(i);
  };
  for (let k = 0; k < index.length; k += 3) if ([0, 1, 2].every(j => isClose(index[k + j]))) triangles.push(index[k], index[k + 1], index[k + 2]);
  const [straight] = flesh(human, mesh, triangles, side);
  for (const flex of [75, 100, 125]) {
    human.setPose({ joints: { knee_l: { flex } } });
    const [volume, overlap] = flesh(human, mesh, triangles, side);
    assert.ok(volume > .9 * straight && volume < 1.08 * straight, `${(100 * volume / straight).toFixed(0)} % of the volume left at ${flex}°`);
    assert.ok(overlap < 16e-6, `calf and thigh share ${(1e6 * overlap).toFixed(1)} cm³ at ${flex}°`);
  }
  human.dispose();
});
