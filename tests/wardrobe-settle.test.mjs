import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { clothContact, relaxJersey, relaxSkirt } from '../src/wardrobe/cloth-settle.mjs';

test('cloth grips the support through small slips, slides under load and releases in free flight', () => {
  const normal = new Vector3(3, 0, 4).normalize(), old = normal.clone();
  const plane = { normal, offset: 1 };
  function contact(depth, slip) {
    const p = old.clone().addScaledVector(normal, -depth);
    p.y = slip;
    clothContact({ old, p, plane }, .5);
    assert.ok(Math.abs(p.dot(normal) - (1 - Math.min(0, depth))) < 1e-10);
    return p.y;
  }
  assert.equal(contact(.004, .001), 0);
  assert.ok(Math.abs(contact(.004, -.003) + .001) < 1e-10);
  assert.equal(contact(-.004, .001), .001);
});

// A flared panel of known length. Compare to the original coordinates,
// including samples between the simulated columns and across the join.
function panel(rows, columns, length, flare) {
  return Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: columns }, (_, i) => {
    const a = 2 * Math.PI * i / columns, t = j / rows;
    const r = .18 + t * (flare + .012 * Math.sin(7 * a + .4 * t));
    return { a, x: r * Math.sin(a), z: r * Math.cos(a), d: t * length };
  }));
}

const radius = p => Math.hypot(p.x, p.z);
const distance = (p, q) => Math.hypot(p.x - q.x, p.z - q.z, p.d - q.d);
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

test('hanging cloth loads the waistband, carries the facing and responds to the fabric', () => {
  function hang(rows, columns, weave, facing) {
    const ref = panel(rows, columns, .69, .13), grid = structuredClone(ref);
    relaxSkirt(grid, { leg: .158, front: .13, back: .13 }, { weave }, facing);
    assert.deepEqual(grid[0], ref[0]);
    for (let j = 1; j <= rows; j++) for (let i = 0; i < columns; i++) {
      const strain = distance(grid[j][i], grid[j - 1][i]) / distance(ref[j][i], ref[j - 1][i]) - 1;
      assert.ok(Math.abs(strain) < .055, 'warp distorted at row ' + j + ', column ' + i);
    }
    const drop = mean(grid[rows].map(p => p.d - .69));
    const draw = mean(grid[rows].map((p, i) => radius(ref[rows][i]) - radius(p)));
    assert.ok(drop > .002 && drop < .012 && draw > .002);
    return { drop, draw };
  }
  const bare = hang(44, 168, 'canvas', 0), faced = hang(44, 168, 'canvas', .027);
  const coarse = hang(22, 56, 'canvas', .027), linen = hang(44, 168, 'linen', .027);
  assert.ok(faced.drop > bare.drop && faced.draw > bare.draw);
  assert.ok(Math.abs(faced.drop - coarse.drop) < .0001);
  assert.ok(linen.draw > faced.draw);
});

test('a tucked knit can settle between two fixed seams', () => {
  const grid = panel(24, 64, .27, .012), ref = structuredClone(grid);
  relaxJersey(grid, 'knit');
  assert.deepEqual(grid[0], ref[0]);
  assert.deepEqual(grid.at(-1), ref.at(-1));
  assert.ok(mean(grid[12].map((p, i) => distance(p, ref[12][i]))) > .0005);
});
