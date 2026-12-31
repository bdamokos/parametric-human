import assert from 'node:assert/strict';
import test from 'node:test';
import { bendFibre, reachOf, turned } from '../src/footwear/flex.mjs';

const DEG = Math.PI / 180, across = [-1.2, -.6, 0, .6, 1.2];
// Heights over the joint of the toes from the tread of a thick sole to the top of the vamp.
const heights = Array.from({ length: 27 }, (_, i) => -.065 + .005 * i);
const place = (x, y, z, angle) => bendFibre([0, 0], y, z, ...reachOf(x, y), turned(angle)).slice();

test('a shoe that nobody bends keeps its cut, and foot and toes stay rigid when it bends', () => {
  for (const x of across) for (const y of heights) for (let z = -.09; z <= .09; z += .006) {
    const [up, ahead] = place(x, y, z, 0);
    assert.ok(Math.hypot(up - y, ahead - z) < 1e-9, `moved without a bend at ${x}, ${y}, ${z}`);
    const [behind, before] = reachOf(x, y);
    for (const angle of [15, 40, 70]) {
      const [up, ahead] = place(x, y, z, angle), c = Math.cos(angle * DEG), s = Math.sin(angle * DEG);
      if (z <= -behind) assert.ok(Math.hypot(up - y, ahead - z) < 1e-9, 'the back of the shoe left the foot');
      if (z >= before) assert.ok(Math.hypot(up - z * s - y * c, ahead - z * c + y * s) < 1e-9, 'the front of the shoe left the toes');
    }
  }
});

test('nothing in a shoe is folded over or torn, up to 70 degrees', () => {
  // The area that a small square of the side view takes up after the bend.
  const e = 1e-5;
  for (const angle of [10, 30, 50, 70]) for (const x of across) for (const y of heights) {
    let last = place(x, y, -.09, angle);
    for (let z = -.0895; z <= .06; z += .0005) {
      // Only the shaft of a boot is as high as this, and it stands further back.
      if (y > .05 && z > -.045) break;
      const [a, b] = place(x, y, z, angle), [c, d] = place(x, y, z + e, angle), [f, g] = place(x, y + e, z, angle), area = ((d - b) * (f - a) - (c - a) * (g - b)) / (e * e);
      assert.ok(area > .08, `the shoe folds over itself at ${angle} degrees: ${x}, ${y.toFixed(3)}, ${z.toFixed(4)} keeps ${area.toFixed(3)}`);
      assert.ok(Math.hypot(a - last[0], b - last[1]) < .002, `a tear at ${angle} degrees: ${x}, ${y.toFixed(3)}, ${z.toFixed(4)}`);
      last = [a, b];
    }
  }
});

test('the sole rolls off the floor in a curve and the vamp stays full', () => {
  for (const x of across) for (const y of [-.06, -.045, -.035]) {
    // How far the sole turns within any centimetre, against the 50 degrees that a hinge puts into one place.
    const path = Array.from({ length: 1200 }, (_, i) => place(x, y, -.06 + i * 1e-4, 50));
    let most = 0;
    for (let i = 0, j = 0; i < path.length - 2; i++) {
      for (let long = 0; j < path.length - 2 && (long = Math.hypot(path[j][0] - path[i][0], path[j][1] - path[i][1])) < .01;) j++;
      const way = k => Math.atan2(path[k + 1][0] - path[k][0], path[k + 1][1] - path[k][1]) / DEG;
      most = Math.max(most, Math.abs(way(j) - way(i)));
      assert.ok(path[i][0] * Math.cos(50 * DEG) - path[i][1] * Math.sin(50 * DEG) > y - 1e-9, 'the sole dips below the toes and into the floor');
    }
    assert.ok(most < 20, `the sole turns by ${most.toFixed(1)} degrees within a centimetre at ${x}, ${y}`);
  }
  for (const x of across) for (const y of [.01, .02, .03, .04]) for (const angle of [30, 50]) {
    // Half way through the bend, where bones alone leave a notch.
    let near = Infinity, high = 0;
    for (let z = -.06; z < .06; z += 1e-4) {
      const [up, ahead] = place(x, y, z, angle), off = Math.abs(Math.atan2(-ahead, up) - angle / 2 * DEG);
      if (off < near) { near = off; high = Math.hypot(up, ahead); }
    }
    assert.ok(high > y && high < y + .013, `the vamp is ${(1e3 * high).toFixed(1)} mm over the joint instead of ${1e3 * y} at ${angle} degrees`);
  }
});
