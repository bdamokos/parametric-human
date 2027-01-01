import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { motionPanels } from '../src/shared/cloth.mjs';
import { cordMotion } from '../src/solvers/garment-cords.mjs';
import { crossingTest } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

// A darker stripe alone can pass a colour check. Follow the changing
// slope across the front of the rib, then sit and check the same wales.
// Between the thighs the whole band slopes, so each wale counts against the
// cloth around it.
test('the hoodie waistband keeps its relief when gathered over a seated lap', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['hoodie'], level: 'live' });
  release(figure);
  figure.setLOD(0);
  const { mesh } = motionPanels(figure).find(p => p.kind === 'tails' && p.mesh.visible);
  const { position, normal } = mesh.geometry.attributes;
  const front = Array.from({ length: position.count }, (_, i) => i)
    .filter(i => Math.abs(position.getX(i)) < .039 && position.getZ(i) > .07);
  const low = Math.min(...front.map(i => position.getY(i)));
  const row = front.filter(i => {
    const h = position.getY(i) - low;
    return h > .014 && h < .031;
  }).sort((a, b) => position.getX(a) - position.getX(b)), across = row.map(i => position.getX(i));
  const around = across.map(x => row.filter((_, k) => Math.abs(across[k] - x) < .009));
  function ridges() {
    let up = false, count = 0;
    for (const [k, i] of row.entries()) {
      const slope = normal.getX(i) - around[k].reduce((sum, j) => sum + normal.getX(j), 0) / around[k].length;
      if (slope < -.12) up = true;
      if (slope > .12 && up) { count++; up = false; }
    }
    return count;
  }
  assert.ok(ridges() >= 12, 'smooth band at rest');
  const hip = { raise: 100 }, knee = { flex: 110 };
  figure.setPose({ seat: true, joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } });
  assert.ok(position.getY(row[0]) > low + .05, 'band stayed at the standing hip');
  assert.ok(ridges() >= 12, 'rib flattened over the lap');
});

// The chest rises towards the centre and the lower fold projects beyond
// the eyelets. A string clear at rest may disappear on its inward swing.
const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' drawcords clear the hood and chest through a lateral swing', async () => {
    const base = await loadHuman(join(folder, file));
    const figure = assembleHuman(base, { wardrobe: ['hoodie'], build: 'athletic', level: 'live' });
    release(figure);
    for (const level of [0, 1]) {
      figure.setLOD(level);
      const { mesh, data } = motionPanels(figure).find(p => p.kind === 'cords' && p.mesh.visible);
      const body = figure.lod[level].find(m => m.uuid === mesh.userData.coatInsert);
      const { position } = mesh.geometry.attributes, rest = position.array.slice();
      const apply = cordMotion(figure, mesh, data);
      const cord = (i, skip) => data.some(({ start, sides, rings }) =>
        i >= start + sides * skip && i < start + sides * rings);
      const fixed = crossingTest([body, mesh], (m, ids) => m === body || ids.every(i => !cord(i, 0)));
      // The first bend is seated in the bore of the eyelet.
      const loose = (_, ids) => ids.every(i => cord(i, 2));
      for (const x of [0, -5, 5]) {
        position.array.set(rest);
        apply({ settle: true, dt: 0, stride: 0, turn: 0, gravity: new Vector3(0, -9.81, 0),
          acceleration: new Vector3(x, 0, x ? 4 : 0) });
        const hit = fixed([mesh], loose);
        if (hit) assert.fail('LOD' + level + ' at ' + x + ' m/s², cord crossing at ' + hit.point.toArray());
      }
    }
  });
}
