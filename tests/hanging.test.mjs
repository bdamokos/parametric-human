import assert from 'node:assert/strict';
import test from 'node:test';
import { Object3D, Vector3 } from 'three';
import { createHangingSolver } from '../src/shared/hanging.mjs';

const hoop = { shape: 'ring', length: .0225, radius: .0225, axis: [1, 0, 0], thickness: .0008, damping: .12 };
const degrees = 180 / Math.PI, down = new Vector3(0, -1, 0);
const lowest = object => new Vector3(0, -1, 0).transformDirection(object.matrixWorld);
function hang(spec = hoop, more = {}) {
  const anchor = new Object3D(), target = new Object3D(), solver = createHangingSolver();
  anchor.add(target);
  const handle = solver.add({ anchor, target, ...spec, ...more });
  return { anchor, target, solver, handle };
}

test('an upright rest leaves the part as it was built', () => {
  const { anchor, target, solver } = hang(hoop, { pivot: [.01, .02, -.004] });
  anchor.position.set(.1, 1.6, 0);
  anchor.rotation.y = .7;
  solver.settle();
  assert.deepEqual([...target.position, ...target.quaternion], [0, 0, 0, 0, 0, 0, 1]);
});

test('a free pendulum hangs along gravity however its anchor lies', () => {
  const { anchor, target, solver } = hang(hoop, { pivot: [.01, .02, -.004] });
  for (const x of [-1.5, -.7, 0, .7, 1.5, 3]) for (const z of [-1.4, -.6, 0, .6, 1.4]) {
    anchor.rotation.set(x, .4, z);
    solver.settle();
    assert.ok(lowest(target).angleTo(down) * degrees < .1, x + ' ' + z);
    const hole = new Vector3(.01, .02, -.004);
    assert.ok(target.localToWorld(hole.clone()).distanceTo(anchor.localToWorld(hole)) < 1e-9, 'the hole stays where it is');
  }
});

test('limits hold a part that gravity pulls out of its plane', () => {
  const { anchor, target, solver } = hang(hoop, { limits: { across: 35 / degrees } });
  anchor.rotation.z = Math.PI / 2;
  solver.settle();
  const angle = new Vector3(0, -1, 0).applyQuaternion(target.quaternion).angleTo(down) * degrees;
  assert.ok(angle > 28 && angle < 35.1, 'tips ' + angle);
});

test('a hoop of 45 mm swings at about two hertz and dies down', () => {
  const { anchor, target, solver } = hang();
  solver.settle();
  anchor.rotation.x = .2;
  anchor.updateMatrixWorld(true);
  solver.settle();
  // A push of the joint sets it going.
  const crossings = [], swing = [];
  let last = 0;
  for (let i = 1; i <= 720; i++) {
    anchor.position.z = .01 * Math.min(1, i / 12);
    solver.update(1 / 240);
    const z = lowest(target).z;
    if (last < 0 && z >= 0) crossings.push(i / 240);
    swing.push(Math.abs(z));
    last = z;
  }
  const hertz = 1 / (crossings[2] - crossings[1]);
  assert.ok(hertz > 1.9 && hertz < 2.5, hertz + ' Hz');
  assert.ok(Math.max(...swing) > .05 && Math.max(...swing.slice(-60)) < .1 * Math.max(...swing));
});

test('the swing is the same at 30, 60 and 144 frames a second', () => {
  const ends = [30, 60, 144].map(fps => {
    const { anchor, target, solver, handle } = hang();
    const pearl = new Object3D();
    anchor.add(pearl);
    solver.add({ anchor, target: pearl, parent: handle, pivot: [0, -.012, 0], length: .006, radius: .0036, damping: .2 });
    const pose = t => { anchor.position.set(.05 * Math.sin(3 * t), 1.5, .8 * t + .01 * Math.sin(9 * t)); anchor.rotation.set(.3 * Math.sin(2 * t), t, 0); };
    pose(0);
    solver.settle();
    for (let i = 1; i <= 2 * fps; i++) { pose(i / fps); solver.update(1 / fps); }
    return [lowest(target), lowest(pearl)];
  });
  for (const other of ends.slice(1)) other.forEach((d, k) => assert.ok(d.angleTo(ends[0][k]) < 1e-3, 'part ' + k + ' differs by ' + d.angleTo(ends[0][k])));
});

test('a part hangs free below its parent, and rests on what it touches', () => {
  const { anchor, target, solver, handle } = hang(hoop, { limits: { along: .5, across: .5 } });
  const pearl = new Object3D(), wall = { push: (p, r, out) => p.z - r < -.008 && Boolean(out.set(0, 0, r - .008 - p.z)) };
  anchor.add(pearl);
  solver.add({ anchor, target: pearl, parent: handle, pivot: [0, -.012, 0], length: .006, radius: .0036, contacts: [wall] });
  anchor.rotation.x = 1;
  solver.settle();
  const joint = new Vector3(0, -.012, 0);
  assert.ok(target.localToWorld(joint.clone()).distanceTo(pearl.localToWorld(joint.clone())) < 1e-9);
  assert.ok(pearl.localToWorld(new Vector3(0, -.018, 0)).z - .0036 > -.0081, 'not in the wall');
});

test('a saved swing goes on the same, and removal gives the part back', () => {
  const { anchor, target, solver, handle } = hang();
  solver.settle();
  const run = from => { for (let i = from; i < from + 30; i++) { anchor.position.x = .02 * Math.sin(i / 5); solver.update(1 / 50); } return target.quaternion.toArray(); };
  run(0);
  const state = solver.save(), first = run(30);
  solver.load(state);
  assert.deepEqual(run(30), first);
  handle.remove();
  assert.deepEqual(target.quaternion.toArray(), [0, 0, 0, 1]);
  assert.equal(solver.bodies, 0);
});
