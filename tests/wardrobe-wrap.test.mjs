import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Color } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { wrapSkirt } from '../src/wardrobe/wrap-skirt.mjs';
import { release } from './support/release.mjs';

// A small gap can start directly below the sash even when the two
// fronts have plenty of overlap around the knees. Check every course
// through the top of the slit, not just the widest part of the hip.
test('the inner front stays behind the free edge from the knot down to the knee', () => {
  const pattern = { band: .066, flare: .036 };
  const fit = { length: .77, width: .2, front: .15, back: .13, clearance: .21, leg: .17 };
  for (const level of [0, 1]) {
    const { rows, columns, point } = wrapSkirt(pattern, fit, level, new Color(), new Color());
    const j = columns.findIndex(c => c.split);
    for (const row of rows) {
      if (row.d <= pattern.band || row.d > .63) continue;
      const outside = point(columns[j - 1], row), inside = point(columns[j], row);
      assert.ok(inside.a < outside.a, 'gap below the knot at ' + row.d);
      if (row.d > .23) assert.ok(inside.x < 0 && outside.x > 0, 'centre front needs two layers');
    }
  }
});

// An inside row eased too far towards the shoulder can fold upwards
// across an otherwise sharp V. Measure the visible silhouette of the
// whole chest, including the cloth behind the edge of the opening.
const base = process.env.HUMAN_BASES && join(process.env.HUMAN_BASES, 'female_base.glb');
if (base && existsSync(base)) {
  test('the wrap fronts meet at a V without an upturned fold hiding its point', async () => {
    const recipe = { wardrobe: ['wrap_dress'], build: 'lean', quality: 'standard' };
    const figure = assembleHuman(await loadHuman(base), recipe);
    release(figure);
    for (const lod of figure.lod) {
      const { index, attributes: { position: p } } = lod.find(m => m.material.name === 'Garment_top').geometry;
      function lip(x) {
        let y = -Infinity;
        for (let k = 0; k < index.count; k++) {
          const i = index.getX(k), j = index.getX(k % 3 === 2 ? k - 2 : k + 1);
          if (p.getZ(i) < .08 || p.getZ(j) < .08 || p.getX(i) > x || p.getX(j) <= x) continue;
          const t = (x - p.getX(i)) / (p.getX(j) - p.getX(i));
          y = Math.max(y, p.getY(i) + t * (p.getY(j) - p.getY(i)));
        }
        assert.ok(Number.isFinite(y));
        return y;
      }
      const apex = lip(0);
      for (const side of [-1, 1]) {
        assert.ok(lip(side * .020) - apex > .016, 'rounded or folded-in neckline');
      }
    }
  });
}
