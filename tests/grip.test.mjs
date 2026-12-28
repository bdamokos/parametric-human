import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { press } from '../src/shared/hand-contact.mjs';
import {
  solveGrip,
  gripTarget,
  solveHandChain,
  motionPath,
  directionAt,
  pointAt,
  partVertices,
  movingGeometry,
} from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const panel = { half: [0.16, 0.009, 0.1] };
const anchor = { point: [0, 0, -0.1], normal: [0, 0, -1] };
const vec = (a) => new Vector3(...a);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b);
const nearVec = (a, b) => near(vec(a).distanceTo(vec(b)), 0);

test('a joint just short of its limit does not stop the rest of the hand from closing', () => {
  const step = new Float64Array(2);
  press([2, 0, -1, 1], [2, -.5], [], [-1, -1], [1e-10, 1], step);
  assert.ok(Math.abs(step[1] + .5) < 1e-4, `the free joint moved ${step[1]} radians`);
  assert.ok(step[0] <= 1e-10);
});

// Sample each capsule against the neighbouring capsules independently of
// the exact segment test. Check that the pad centres came from those links.
function checkHand({ links, pads }) {
  assert.equal(links.length, 15);
  for (const p of pads) {
    const end = links.find((l) => l.digit === p.digit && l.pad);
    nearVec(end.b, vec(p.point).addScaledVector(vec(p.normal), p.radius).toArray());
  }
  for (const a of links)
    for (const b of links)
      if (a.digit !== b.digit) {
        const axis = vec(b.b).sub(vec(b.a));
        for (let i = 0; i <= 12; i++) {
          const p = vec(a.a)
            .lerp(vec(a.b), i / 12)
            .sub(vec(b.a));
          const t = Math.max(0, Math.min(1, p.dot(axis) / axis.lengthSq()));
          assert.ok(p.addScaledVector(axis, -t).length() > a.radius + b.radius, a.digit + ' touches ' + b.digit);
        }
      }
}

test('opposed pads meet both panel faces at individual depths with clear neighbouring fingers', () => {
  for (const side of ['left', 'right'])
    for (const reverse of [false, true]) {
      const grip = solveGrip(panel, { ...anchor, side, reverse });
      checkHand(grip);
      const [thumb, ...fingers] = grip.pads;
      assert.equal(fingers.length, 4);
      near(thumb.point[1], reverse ? 0.009 : -0.009);
      for (const f of fingers) {
        near(f.point[1], -thumb.point[1]);
        near(vec(thumb.normal).dot(vec(f.normal)), -1);
      }
      const depths = fingers.map((p) => p.point[2]);
      assert.ok(depths[1] > depths[0] && depths[1] > depths[2] && depths[1] - depths[3] > 0.015);
    }
});

test('trim shortens only the affected rays and an obstructed grip is rejected', () => {
  const trim = { center: [-0.01, 0.022, 0.005], half: [0.017, 0.013, 0.064] };
  const grip = solveGrip(panel, { ...anchor, trim: [trim] });
  checkHand(grip);
  const [, index, middle, ring] = grip.pads;
  for (const p of [middle, ring]) assert.ok(p.point[2] + p.radius < -0.059);
  assert.ok(grip.fingers[0].angles[1] < grip.fingers[1].angles[1]);
  assert.ok(index.point[0] > trim.center[0] + trim.half[0]);
  assert.equal(solveGrip(panel, { ...anchor, trim: [{ half: [0.4, 0.4, 0.4] }] }), null);
});

test('a short lip supports five digits or an index pinch within span and aperture', () => {
  const lip = { half: [0.1, 0.01, 0.012] },
    edge = { ...anchor, point: [0, 0, -0.012] };
  const grip = solveGrip(lip, edge);
  checkHand(grip);
  for (const p of grip.pads) {
    near(Math.abs(p.point[1]), 0.01);
    assert.ok(Math.abs(p.point[2]) < 0.012);
  }
  const pinch = solveGrip(lip, { ...edge, style: 'pinch' });
  assert.deepEqual(
    pinch.pads.map((p) => p.digit),
    ['thumb', 'index'],
  );
  checkHand(pinch);
  assert.equal(solveGrip(lip, { ...edge, limits: { maxApertureM: 0.019 } }), null);
  assert.equal(solveGrip(lip, { ...edge, limits: { maxFingerBendDeg: 20 } }), null);
  assert.equal(solveGrip(lip, { ...edge, point: [0.099, 0, -0.012] }), null);
  assert.equal(solveGrip(lip, { ...edge, point: [0, 0, -0.025] }), null);
});

test('vertical and horizontal rails have radial contacts and a wrapped grip', () => {
  for (const horizontal of [false, true]) {
    const part = { type: 'cylinder', height: 0.25, radius: 0.016, horizontal };
    const grip = solveGrip(part, { ...anchor, point: [0, 0, -0.016] });
    checkHand(grip);
    for (const p of grip.pads) {
      const radial = [...p.point];
      radial[horizontal ? 0 : 1] = 0;
      near(vec(radial).length(), part.radius);
      nearVec(vec(radial).normalize().toArray(), p.normal);
    }
    assert.ok(grip.pads[1].point[2] > 0);
  }
});

test('a prism grip lies on two adjacent planes and requires a real corner', () => {
  const part = { type: 'prism', height: 0.26, radius: 0.11, sides: 3 };
  const grip = solveGrip(part, { ...anchor, point: [0, 0, -0.11] });
  checkHand(grip);
  for (const pad of grip.pads) {
    const [x, , z] = pad.point;
    near(Math.abs(x) * Math.sqrt(3), z + 0.11);
    assert.equal(Math.sign(x), pad.digit === 'thumb' ? 1 : -1);
  }
  assert.equal(solveGrip({ ...part, yaw: Math.PI / 3 }, { ...anchor, point: [0, 0, -0.11] }), null);
});

test('grip targets preserve solved phalanx directions on a rolled skeleton', () => {
  const human = assembleHuman(syntheticHuman());
  const grip = solveGrip(panel, { ...anchor, side: 'left' });
  const transform = { position: [0.4, 1.3, 0.47], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] };
  const target = gripTarget(grip, transform);
  nearVec(target.position.toArray(), pointAt(transform, grip.wrist));
  nearVec(target.fingerDir.toArray(), directionAt(transform, grip.frame.palmAxisZ));
  const result = solveHandChain(human.skeleton, 'left', target);
  const across = result.fingerDir.clone().cross(result.palmNormal);
  for (const [i, link] of grip.links.entries()) {
    const pos = (k) => human.bones[link.digit + '_0' + k + '_l'].getWorldPosition(new Vector3());
    const [x, y, z] = link.direction;
    const expected = across
      .clone()
      .multiplyScalar(x)
      .addScaledVector(result.palmNormal, -y)
      .addScaledVector(result.fingerDir, z);
    const direction =
      i % 3 === 2
        ? new Vector3(0, 1, 0).applyQuaternion(
            human.bones[link.digit + '_03_l'].getWorldQuaternion(new Quaternion()),
          )
        : pos((i % 3) + 2)
            .sub(pos((i % 3) + 1))
            .normalize();
    near(direction.dot(expected), 1);
  }
  human.dispose();
});

test('hinge rotates around its own origin, moving every triangle rigidly', () => {
  const transform = motionPath({ type: 'hinge', pivot: [3, 2, 1], axis: [0, 0, 2], endAngleDeg: 180 }).at(0.5);
  nearVec(pointAt(transform, [1, 0, 0]), [3, 3, 1]);
  nearVec(directionAt(transform, [0, 1, 0]), [-1, 0, 0]);
  const parts = [
    panel,
    { type: 'prism', radius: 0.1, height: 0.3 },
    { type: 'cylinder', radius: 0.03, height: 0.2, horizontal: true, yaw: 0.7 },
  ];
  movingGeometry(parts, transform).forEach(({ triangles }, i) => {
    const points = partVertices(parts[i]);
    assert.equal(triangles.length, points.length * 3);
    points.forEach(([x, y, z], j) => nearVec(triangles.slice(3 * j, 3 * j + 3), [3 - y, 2 + x, 1 + z]));
  });
});

test('waypoints take the short quaternion arc even across opposite quaternion signs', () => {
  const path = motionPath({
    type: 'waypoints',
    waypoints: [[0, 0, 0], { position: [2, 0, 0], rotation: [0, 0, -1, -1] }, [2, 1, 0]],
  });
  nearVec(pointAt(path.at(0.25), [1, 0, 0]), [1 + Math.SQRT1_2, Math.SQRT1_2, 0]);
  nearVec(path.at(0.75).position, [2, 0.5, 0]);
  assert.throws(
    () => motionPath({ type: 'linear', start: [0, 0, 0], end: { position: [0, 0, 0], rotation: [0, 0, 0, -1] } }),
    /must move/,
  );
  assert.throws(
    () => motionPath({ type: 'hinge', pivot: [0, 0, 0], axis: [0, 0, 0], endAngleDeg: 10 }),
    /direction/,
  );
  assert.throws(() => solveGrip(panel, { ...anchor, normal: [0, 0, 0] }), /direction/);
  assert.throws(
    () => solveGrip(panel, { ...anchor, limits: { minExtensionBendDeg: 90, maxFingerBendDeg: 10 } }),
    /range/,
  );
  assert.throws(() => partVertices({ type: 'prism', height: 1, radius: 1, sides: 2 }), /sides/);
});

test('rounded anchors snap back to the exact surface before contact', () => {
  const box = solveGrip(panel, { point: [0, 0, -0.09995], normal: [0, 0.003, -1] });
  for (const p of box.pads) near(Math.abs(p.point[1]), 0.009);
  const rail = solveGrip(
    { type: 'cylinder', height: 0.2, radius: 0.02 },
    { point: [0, 0, -0.02009], normal: [0, 0, -1] },
  );
  for (const p of rail.pads) near(Math.hypot(p.point[0], p.point[2]), 0.02);
});
