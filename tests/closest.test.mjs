import assert from 'node:assert/strict';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { closestOnTriangle, triangleCells } from '../src/shared/closest.mjs';

// Numbers from -.5 to .5, the same on every run.
function numbers(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - .5;
}

test('the nearest point of a triangle is the one that three finds, at its corners, edges and inside', () => {
  const next = numbers(3), triangle = new Triangle(), p = new Vector3(), out = [0, 0, 0], places = new Set();
  for (let n = 0; n < 4000; n++) {
    // Every seventh triangle is as thin as a needle.
    const t = Array.from({ length: 9 }, (_, i) => next() * (n % 7 || i < 6 ? 1 : 1e-6) + (n % 7 || i < 6 ? 0 : n));
    if (!(n % 7)) for (let k = 0; k < 3; k++) t[6 + k] = t[k] + 1e-6 * next();
    triangle.a.fromArray(t, 0);
    triangle.b.fromArray(t, 3);
    triangle.c.fromArray(t, 6);
    p.set(2 * next(), 2 * next(), 2 * next());
    closestOnTriangle(t, 0, p.x, p.y, p.z, out);
    assert.deepEqual(out, triangle.closestPointToPoint(p, new Vector3()).toArray());
    places.add(triangle.getBarycoord(new Vector3(...out), new Vector3())?.toArray().map(w => +(w > 1e-9)).join(''));
  }
  for (const place of ['100', '010', '001', '110', '101', '011', '111']) assert(places.has(place), place);
});

// Nearest over the border of a cell, or in a triangle much larger than one.
test('a search by cells finds the triangle that a look at all of them finds', () => {
  const next = numbers(11), corners = new Float64Array(9 * 300), size = .06, spot = [0, 0, 0];
  for (let n = 0; n < 300; n++) {
    const at = [next(), next(), next()], wide = n % 10 ? .08 : .5;
    for (let k = 0; k < 9; k++) corners[9 * n + k] = at[k % 3] + wide * next();
  }
  const cells = triangleCells(corners, size), away = (x, y, z) => (a => Math.hypot(a[0] - x, a[1] - y, a[2] - z));
  for (let n = 0; n < 1500; n++) {
    const [x, y, z] = [1.3 * next(), 1.3 * next(), 1.3 * next()], far = away(x, y, z), limit = { least: Infinity };
    let least = Infinity, met = 0;
    for (let k = 0; k < 300; k++) {
      closestOnTriangle(corners, 9 * k, x, y, z, spot);
      least = Math.min(least, far(spot));
    }
    cells.begin();
    for (let ring = 0; (ring - 1) * size <= limit.least; ring++) cells.ring(x, y, z, ring, limit, (_, found) => {
      met++;
      limit.least = Math.min(limit.least, far(found));
    });
    assert.equal(limit.least, least);
    assert(met < 300);
  }
});
