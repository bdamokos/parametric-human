import assert from 'node:assert/strict';
import test from 'node:test';
import { Object3D, Vector3 } from 'three';
import { createHangingSolver } from '../src/shared/hanging.mjs';

const down = new Vector3(0, -1, 0), row = (n, step) => Array.from({ length: n }, (_, i) => [i * step, 0, 0]);
const node = (chain, i) => new Vector3().fromArray(chain.body.points, 3 * i);
// A table through the origin, tilted about Z.
const table = tilt => ({ gap: 0, push(p, r, out) {
  const n = [-Math.sin(tilt), Math.cos(tilt)], high = p.x * n[0] + p.y * n[1] - r;
  this.gap = high;
  return high < 0 && Boolean(out.set(-high * n[0], -high * n[1], 0));
} });

test('a chain between two ends hangs as a catenary and does not stretch', () => {
  const anchor = new Object3D(), solver = createHangingSolver(), span = .2, n = 41;
  const rest = Array.from({ length: n }, (_, i) => [span * i / (n - 1), -.16 * Math.sin(Math.PI * i / (n - 1)), 0]);
  const chain = solver.add({ kind: 'chain', anchor, rest, length: .4, held: [{ node: 0 }, { node: n - 1 }] });
  solver.settle();
  // 2 a sinh(span / 2a) = length, and it hangs a (cosh(span / 2a) - 1) deep.
  let low = .01, high = 1;
  for (let i = 0; i < 60; i++) { const a = (low + high) / 2; if (2 * a * Math.sinh(span / 2 / a) > .4) low = a; else high = a; }
  const deep = low * (Math.cosh(span / 2 / low) - 1), middle = node(chain, (n - 1) / 2);
  assert.ok(Math.abs(middle.y + deep) < .002 && Math.abs(middle.x - span / 2) < .002, middle.toArray() + ' instead of ' + deep);
  let most = 0;
  for (let i = 1; i < 120; i++) {
    anchor.position.set(.06 * Math.sin(i / 7), .04 * Math.sin(i / 5), 0);
    solver.update(1 / 60);
    most = Math.max(most, chain.body.stretch);
  }
  assert.ok(most < .02, 'longer by ' + most);
});

test('a chain laid on a tilted table stays where it lies, and slides when it is steep', () => {
  for (const [tilt, slides] of [[.2, false], [.9, true]]) {
    const anchor = new Object3D(), solver = createHangingSolver(), radius = .001;
    const rest = Array.from({ length: 20 }, (_, i) => [-radius * Math.sin(tilt), radius * Math.cos(tilt), .007 * i]);
    const chain = solver.add({ kind: 'chain', anchor, rest, radius, contacts: [table(tilt)] });
    solver.settle();
    if (slides) { assert.ok(node(chain, 9).x < -.05); continue; }
    const before = node(chain, 9);
    for (let i = 0; i < 600; i++) solver.update(1 / 60);
    assert.ok(node(chain, 9).distanceTo(before) < 5e-5, 'creeps ' + node(chain, 9).distanceTo(before));
    assert.ok(before.length() < .08);
  }
});

test('a prop carries a chain over an edge of a table, with something at its end', () => {
  const anchor = new Object3D(), solver = createHangingSolver(), tag = new Object3D(), links = row(20, .007).map(() => new Object3D());
  anchor.add(tag, ...links);
  anchor.position.y = .03;
  const chain = solver.add({ kind: 'chain', anchor, rest: row(20, .007), held: [{ node: 0 }], radius: .001, load: [{ node: 19, mass: 4 }], contacts: [table(0)], target: links });
  solver.add({ anchor, parent: chain, node: 19, target: tag, pivot: [.133, 0, 0], length: .01, radius: .002, contacts: [table(0)] });
  solver.settle();
  for (let i = 0; i < 20; i++) assert.ok(node(chain, i).y > .0009 && node(chain, i).y < .0301);
  const joint = new Vector3(.133, 0, 0), end = new Vector3(.133, 0, 0);
  assert.ok(links[19].localToWorld(end).distanceTo(node(chain, 19)) < 1e-9, 'the link is at its node');
  assert.ok(tag.localToWorld(joint).distanceTo(node(chain, 19)) < 1e-9, 'the tag hangs from the last link');
  assert.ok(tag.localToWorld(new Vector3(.133, -.01, 0)).y > .0018, 'and lies on the table');
  // Taken away from the table, the tag hangs plumb.
  anchor.position.y = 1;
  solver.settle();
  assert.ok(new Vector3(0, -1, 0).transformDirection(tag.matrixWorld).angleTo(down) < .02);
});

test('a pendant slides to the lowest point of its chain, and stops at a clasp', () => {
  const make = (to = 27) => {
    const anchor = new Object3D(), solver = createHangingSolver(), tag = new Object3D();
    anchor.add(tag);
    const rest = Array.from({ length: 30 }, (_, i) => [.1 * Math.sin(Math.PI * i / 29), -.007 * i, 0]), at = rest[8];
    const chain = solver.add({ kind: 'chain', anchor, rest, held: [{ node: 0 }, { node: 29, at: [.08, 0, 0] }], load: [{ node: 8, mass: 6, slide: { from: 2, to } }] });
    solver.add({ anchor, parent: chain, node: 8, target: tag, pivot: at, length: .01 });
    return { anchor, solver, chain, tag, at: new Vector3().fromArray(at) };
  };
  const { anchor, solver, chain, tag, at } = make();
  solver.settle();
  const [u] = chain.body.beads, lowest = () => Math.min(...Array.from({ length: 30 }, (_, i) => node(chain, i).y));
  assert.ok(u > 10 && u < 20, 'from node 8 to ' + u);
  assert.ok(tag.localToWorld(at.clone()).y < lowest() + .001, 'it hangs at the bottom');
  // Tilted the other way in motion, it gets where a rest there puts it.
  anchor.rotation.z = -.9;
  for (let i = 0; i < 900; i++) solver.update(1 / 60);
  const [moved] = chain.body.beads;
  assert.ok(tag.localToWorld(at.clone()).y < lowest() + .001);
  solver.settle();
  assert.ok(Math.abs(moved - chain.body.beads[0]) < 1.5, moved + ' and ' + chain.body.beads[0]);
  const short = make(10);
  short.solver.settle();
  assert.deepEqual(short.chain.body.beads, [10]);
});

test('a chain swings the same at 30, 60 and 144 frames a second, and goes on from a saved state', () => {
  const make = () => {
    const anchor = new Object3D(), solver = createHangingSolver();
    const chain = solver.add({ kind: 'chain', anchor, rest: Array.from({ length: 12 }, (_, i) => [0, -.007 * i, 0]), held: [{ node: 0 }], load: [{ node: 11, mass: 5 }] });
    return { chain, solver, pose: t => { anchor.position.set(.04 * Math.sin(5 * t), 0, .6 * t); anchor.rotation.y = t; } };
  };
  const ends = [30, 60, 144].map(fps => {
    const { chain, solver, pose } = make();
    pose(0);
    solver.settle();
    for (let i = 1; i <= 2 * fps; i++) { pose(i / fps); solver.update(1 / fps); }
    return node(chain, 11);
  });
  for (const other of ends.slice(1)) assert.ok(other.distanceTo(ends[0]) < 2.5e-4, 'differs by ' + other.distanceTo(ends[0]));
  const { chain, solver, pose } = make(), run = from => { for (let i = from; i < from + 30; i++) { pose(i / 50); solver.update(1 / 50); } return [...chain.body.points]; };
  pose(0);
  solver.settle();
  run(1);
  const state = solver.save(), first = run(31);
  pose(30 / 50);
  solver.load(state);
  assert.deepEqual(run(31), first);
});
