import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Vector3 } from 'three';
import { assembleHuman, hairStrands } from 'parametric-human';
import { syntheticHuman } from './support/synthetic.mjs';

const styles = ['long_waves', 'afro', 'locs', 'fade', 'ponytail'];

test('every kind of hair becomes strands that lie where its cards lie', () => {
  const base = syntheticHuman();
  for (const id of styles) {
    const human = assembleHuman(base, { hair: id }), strands = hairStrands(human), { points, counts, radius, color } = strands;
    const total = counts.reduce((sum, n) => sum + n, 0);
    assert.equal(points.length, 3 * total, id);
    assert.equal(radius.length, total, id);
    assert.equal(color.length, 3 * counts.length, id);
    assert.ok(counts.length > 40000 && counts.length < 320000, id + ' has ' + counts.length + ' strands');
    assert.ok(counts.every(n => n >= 2) && points.every(Number.isFinite) && color.every(x => x >= 0 && x < 1.5), id);
    // Millimetre units: hair is 0.05 to 0.14 mm across and thinner at the tip.
    assert.ok(radius.every(r => r > 4e-6 && r < 8e-5), id);
    const cell = .012, near = new Set(), p = new Vector3(), key = (x, y, z) => (x * 4096 + y) * 4096 + z;
    for (const mesh of human.lod[0].filter(mesh => mesh.userData.film?.strands)) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      const [x, y, z] = p.toArray().map(v => Math.round(v / cell));
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) near.add(key(x + a, y + b, z + c));
    }
    let off = 0, seen = 0;
    for (let i = 0; i < total; i += 97, seen++) if (!near.has(key(...[0, 1, 2].map(k => Math.round(points[3 * i + k] / cell))))) off++;
    assert.ok(off < .02 * seen, id + ': ' + off + ' of ' + seen + ' points are away from the cards');
    human.dispose();
  }
});

// A renderer reads one frame after another. A strand that comes and goes, or
// changes its number of points, flickers and breaks motion blur.
test('strands keep their number, order and points while the figure moves', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'locs' }), before = hairStrands(human);
  human.setPose({ joints: { head: { yaw: 40, pitch: 12 }, spine: { twist: 10 } } });
  const after = hairStrands(human);
  for (const key of ['counts', 'color', 'radius']) {
    assert.equal(after[key].length, before[key].length, key);
    assert.ok(after[key].every((x, i) => x === before[key][i]), key);
  }
  assert.ok(after.points.some((x, i) => Math.abs(x - before.points[i]) > .01), 'they follow the head');
  human.dispose();
});

test('a limit keeps fewer, thicker strands', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long' }), mean = a => a.reduce((sum, x) => sum + x, 0) / a.length;
  const full = hairStrands(human), few = hairStrands(human, { limit: 20000 });
  assert.ok(few.counts.length < .3 * full.counts.length);
  assert.ok(mean(few.radius) > 1.15 * mean(full.radius));
  human.dispose();
});

test('the limit and the spacing hold for every kind of hair, follicles included', () => {
  const base = syntheticHuman();
  for (const id of ['bob', 'long_curls', 'locs', 'afro', 'buzz']) {
    const human = assembleHuman(base, { hair: id });
    for (const limit of [1000, 30000]) {
      const n = hairStrands(human, { limit }).counts.length;
      assert.ok(n <= limit && n > .85 * limit, id + ' has ' + n + ' strands for a limit of ' + limit);
    }
    for (const spacing of [.007, .003]) {
      const { points, counts } = hairStrands(human, { limit: 4000, spacing });
      let most = 0, at = 0;
      for (const n of counts) {
        for (let i = 3 * at + 3; i < 3 * (at + n); i += 3) most = Math.max(most, Math.hypot(points[i] - points[i - 3], points[i + 1] - points[i - 2], points[i + 2] - points[i - 1]));
        at += n;
      }
      assert.ok(most <= spacing, id + ' has a straight piece of ' + (1e3 * most).toFixed(1) + ' mm for a spacing of ' + 1e3 * spacing);
    }
    human.dispose();
  }
});

// Three.js updates world matrices when it renders. An exporter may never have.
test('strands follow a parent that has just moved', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long' }), before = hairStrands(human, { limit: 3000 }), group = new Group();
  group.add(human.root);
  group.position.set(2, 0, 0);
  const after = hairStrands(human, { limit: 3000 });
  assert.equal(after.points.length, before.points.length);
  assert.ok(after.points.every((x, i) => Math.abs(x - before.points[i] - (i % 3 ? 0 : 2)) < 1e-5));
  human.dispose();
});
