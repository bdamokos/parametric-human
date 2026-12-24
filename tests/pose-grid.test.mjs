import assert from 'node:assert/strict';
import test from 'node:test';
import { finish, poseGrid, unsolved } from '../src/shared/pose-grid.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);

test('a pose blends the corners around it and solves each of them once', () => {
  const calls = [], grid = poseGrid([[0, 10, 30], [0, 1]], ([x, y]) => { calls.push(x + ',' + y); return [x + 100 * y]; });
  for (const [x, y] of [[0, 0], [4, .5], [10, .5], [22, .25], [30, 1]]) near(grid.blend([x, y], [0])[0], x + 100 * y);
  near(grid.blend([-50, 9], [0])[0], 100);
  near(grid.blend([80, -9], [0])[0], 30);
  assert.equal(new Set(calls).size, calls.length);
  assert.equal(grid.solved, 6);
});

test('the shapes a pose passes on its way do not change where it ends', () => {
  const make = () => poseGrid([[0, 45, 90], [0, 90]], ([a, b]) => [Math.sin(a + b), a * b]);
  const straight = make(), wandering = make(), out = [0, 0];
  for (let a = 0; a <= 90; a += 7) wandering.blend([a, 90 - a], out);
  assert.deepEqual(wandering.blend([61, 33], [0, 0]), straight.blend([61, 33], [0, 0]));
});

test('a turn closes on itself and the simplex blend stays continuous across cells', () => {
  const grid = poseGrid([[0, 90, 180, 270], [0, 1]], ([a, h]) => [Math.cos(a * Math.PI / 180), h], { period: [360], simplex: true });
  assert.deepEqual(grid.blend([360, .4], [0, 0]).map(v => +v.toFixed(9)), [1, .4]);
  for (let a = 0, last = null; a <= 360; a += 1) {
    const [v] = grid.blend([a, .37], [0, 0]);
    if (last != null) assert.ok(Math.abs(v - last) < .02, 'jump of ' + Math.abs(v - last) + ' at ' + a);
    last = v;
  }
});

test('a pose beside a corner needs that corner alone', () => {
  const calls = [], grid = poseGrid([[0, 10], [0, 10]], at => { calls.push(at.join()); return [at[0]]; }, { snap: .05 });
  assert.deepEqual(grid.blend([9.8, .2], [0]), [10]);
  assert.deepEqual(calls, ['10,0']);
});

test('work done ahead is taken up where it was left', () => {
  let steps = 0;
  const grid = poseGrid([[0, 1, 2]], function* ([a]) { for (let n = 0; n < 10; n++) { steps++; yield; } return [a]; });
  const ahead = grid.ahead([1]);
  for (let n = 0; n < 4; n++) ahead.next();
  assert.equal(grid.solved, 0);
  assert.deepEqual(grid.blend([1], [0]), [1]);
  assert.equal(steps, 10);
  while (!ahead.next().done);
  assert.equal(grid.solved, 3);
  assert.equal(steps, 30);
  assert.deepEqual(grid.blend([1], [0]), [1]);
});

// A pose to get ready for may assemble or pose somebody else, who looks for
// missing shapes too. That ended the search around it with an error.
test('a search for missing shapes goes on after another one within it', () => {
  const [outer, inner] = [0, 1].map(() => poseGrid([[1]], ([v]) => [v]));
  const missing = unsolved(() => {
    finish(inner.ready([1]));
    outer.blend([1], [0]);
  });
  assert.equal(inner.solved, 1);
  assert.equal(outer.solved, 0);
  assert.equal(missing.length, 1);
});
