import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Quaternion, Scene, Vector3 } from 'three';
import { createBicycle, createCarryBox, createDogLeash } from '../src/props/activities.mjs';

const x = new Vector3(1, 0, 0), y = new Vector3(0, 1, 0);
const near = (a, b, tolerance = 1e-6) => assert.ok(a.distanceTo(b) < tolerance, `${a.toArray()} differs from ${b.toArray()}`);

test('bicycle axle centres and pedal tops follow the same frame as the rider', () => {
  const bike = {
    wheelRadius: .34, rear: new Vector3(0, .07, -.46), front: new Vector3(0, .07, .60),
    saddle: new Vector3(0, .68, -.15),
    grips: { left: new Vector3(.29, .72, .45), right: new Vector3(-.29, .72, .45) },
    gripRadius: .016, crankLength: .17, pedalOffset: .14,
  };
  const bicycle = createBicycle({ bike });
  const front = bicycle.group.getObjectByName('front-wheel');
  const rear = bicycle.group.getObjectByName('rear-wheel');
  const cranks = bicycle.group.getObjectByName('bicycle-cranks');
  const tyre = front.getObjectByName('front-wheel_tyre');
  bicycle.group.updateMatrixWorld(true);
  assert.ok(Math.abs(new Box3().setFromObject(tyre).min.y - (bike.front.y - bike.wheelRadius)) < 1e-6);
  const orientation = new Quaternion().setFromAxisAngle(y, .82);
  const origin = new Vector3(1, .27, 2);
  for (const angle of [0, 1.4, -.7]) {
    const world = point => point.clone().applyQuaternion(orientation).add(origin);
    const pedals = {
      left: new Vector3(bike.pedalOffset, bike.crankLength * Math.cos(angle), bike.crankLength * Math.sin(angle)),
      right: new Vector3(-bike.pedalOffset, -bike.crankLength * Math.cos(angle), -bike.crankLength * Math.sin(angle)),
    };
    const wheelAngle = angle * 1.4, pitch = -.25 + angle * .14;
    bicycle.update({ origin, orientation, pedals, angle, wheelAngle, feet: { left: { pitch }, right: { pitch: -pitch } } });
    for (const [part, axle] of [[front, bike.front], [rear, bike.rear]]) {
      assert.equal(part.rotation.x, wheelAngle);
      near(part.getWorldPosition(new Vector3()), world(axle));
    }
    assert.equal(cranks.rotation.x, angle);
    for (const [side, sign] of [['left', 1], ['right', -1]]) {
      const pedal = bicycle.group.getObjectByName(side + '-pedal');
      near(pedal.getWorldPosition(new Vector3()), world(pedals[side]));
      assert.equal(pedal.rotation.x, -sign * pitch);
      near(cranks.localToWorld(new Vector3(0, sign * bike.crankLength, 0)), world(pedals[side].clone().setX(0)));
    }
  }
  bicycle.dispose();
});

test('the box follows the frame by its shell centre, including when tilted', () => {
  const size = new Vector3(.42, .32, .30);
  const box = createCarryBox({ size });
  near(new Box3().setFromObject(box.group).getSize(new Vector3()), size, .002);
  const corner = size.clone().multiplyScalar(.5);
  const orientation = new Quaternion().setFromAxisAngle(x, -.38);
  const center = new Vector3(1, .83, 2);
  box.update({ center, orientation });
  near(box.group.localToWorld(corner.clone()), corner.applyQuaternion(orientation).add(center));
  const resting = new Vector3(0, size.y / 2, 0);
  box.update({ center: resting, orientation: new Quaternion() });
  assert.ok(Math.abs(new Box3().setFromObject(box.group).min.y) < 1e-6);
  box.dispose();
});

test('the leash follows the hand and collar without replacing or retaining the old rope', () => {
  const leash = createDogLeash({ gripRadius: .017, side: 'left' });
  const scene = new Scene();
  scene.add(leash.group);
  const rope = leash.group.getObjectByName('leash-rope');
  const clip = leash.group.getObjectByName('leash-clip');
  const geometry = rope.geometry;
  const radius = .0043;
  const ring = (i) => {
    const pos = geometry.getAttribute('position'), center = new Vector3();
    for (let j = 0; j < 8; j++) center.add(new Vector3().fromBufferAttribute(pos, i * 8 + j));
    return rope.localToWorld(center.multiplyScalar(1 / 8));
  };
  for (const turn of [.45, -1.35]) {
    const gripTurn = new Quaternion().setFromAxisAngle(y, turn);
    const handle = new Vector3(.42, .89, turn);
    const junction = new Vector3(0, 0, .105).applyQuaternion(gripTurn).add(handle);
    const anchor = new Vector3(.74, .45, turn + 1);
    const line = Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      const p = junction.clone().lerp(anchor, t);
      p.y -= .16 * Math.sin(Math.PI * t);
      return p;
    });
    leash.update({ handle, gripTurn, anchor, line });
    assert.equal(rope.geometry, geometry);
    near(leash.group.getWorldPosition(new Vector3()), handle);
    near(clip.getWorldPosition(new Vector3()), anchor);
    for (const i of [0, 12, 24]) near(ring(i), line[i]);
    const edge = rope.localToWorld(new Vector3().fromBufferAttribute(geometry.getAttribute('position'), 12 * 8));
    assert.ok(Math.abs(edge.distanceTo(line[12]) - radius) < 1e-6);
  }
  const resources = new Set();
  leash.group.traverse(object => { if (object.isMesh) resources.add(object.geometry).add(object.material); });
  let releases = 0;
  for (const resource of resources) resource.addEventListener('dispose', () => releases++);
  leash.dispose();
  leash.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(releases, resources.size);
});
