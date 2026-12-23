import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { motionPanels } from '../src/shared/cloth.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

// Measure the actual standing fabric. Smooth vertex normals can disguise
// a kink until that fold reaches the silhouette. Include the back seam
// and the whole turn onto the inside of the skirt.
function checkTailoring({ mesh, data: { cloth } }, label) {
  // Follow complete courses from back seam to back seam. The waist
  // can pin part of the first row and details can follow the last one.
  const rows = [], seam = cloth.reduce((a, v) => Math.min(a, v.a), Infinity);
  const start = cloth.findIndex(v => v.a === seam);
  const count = cloth.findIndex((v, i) => i > start && v.a === seam) - start;
  assert.ok(count > 2, label + ' missing panel');
  for (let k = start; cloth[k]?.a === seam; k += count) {
    rows.push(cloth.slice(k, k + count).map(({ id }) => mesh.getVertexPosition(id, new Vector3())));
  }
  const u = new Vector3(), v = new Vector3();
  const turn = (p, q, r) => u.subVectors(q, p).angleTo(v.subVectors(r, q)) * 180 / Math.PI;
  let across = 0, along = 0, facing = Infinity;
  for (let i = 0; i < count; i++) {
    let low = Infinity;
    for (const [j, row] of rows.entries()) {
      const p = row[i];
      low = Math.min(low, p.y);
      across = Math.max(across, turn(row.at(i - 1), p, row[(i + 1) % count]));
      if (j && j + 1 < rows.length) along = Math.max(along, turn(rows[j - 1][i], p, rows[j + 1][i]));
    }
    facing = Math.min(facing, rows.at(-1)[i].y - low);
  }
  assert.ok(across < 60, label + ' abrupt fold around the skirt, degrees ' + across);
  assert.ok(along < 35, label + ' abrupt turn down the grain, degrees ' + along);
  assert.ok(facing > .015, label + ' hem does not turn back up inside');
}

for (const name of ['a_line_skirt', 'maxi_skirt']) {
  test(name + ' falls continuously and rolls under at both detail levels', () => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [name], level: 'crowd' });
    release(figure);
    for (const level of [0, 1]) {
      figure.setLOD(level);
      const panel = motionPanels(figure).find(p => p.kind === 'skirt' && p.mesh.visible);
      checkTailoring(panel, name + ' LOD' + level);
    }
  });
}
