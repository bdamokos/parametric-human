// Every model of an aid on wheels has the sizes, the pivots and the surfaces of
// its record: the light ones, and with HUMAN_BASES the built ones in its aids/.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, DoubleSide, Group, Quaternion, Raycaster, Triangle, Vector3 } from 'three';
import { parseGLB } from 'parametric-human/node';
import { aids, createAid, moveAid, wearAid } from 'parametric-human/props/aids';

const V = a => new Vector3(...a), at = o => o.getWorldPosition(new Vector3());
const close = (a, b, tolerance, what) => assert.ok(a.distanceTo(b) < tolerance, `${what} is at ${a.toArray().map(x => x.toFixed(4))} and not at ${b.toArray()}`);

function* faces(root) {
  const corners = [new Vector3(), new Vector3(), new Vector3()];
  for (const mesh of meshes(root)) {
    const { index, attributes: { position } } = mesh.geometry;
    for (let i = 0; i < (index ?? position).count; i += 3) yield corners.map((p, k) => p.fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld));
  }
}
function meshes(root) {
  const list = [];
  root.updateMatrixWorld(true);
  root.traverse(o => o.isMesh && list.push(o));
  return list;
}

function check(root, record, tolerance) {
  const { size, wheels, contacts, tiller, joystick, rims, handles } = record, touched = new Map(), triangle = new Triangle(), p = new Vector3();
  const put = (name, point, slack = tolerance) => point && touched.set(name, { point: V(point), gap: Infinity, slack });
  put('seat', contacts?.seat); put('back', contacts?.back);
  for (const side of ['left', 'right']) { put(side + ' foot', contacts?.feet?.[side]); if (rims || tiller || joystick) put(side + ' hand', contacts.hands[side]); }
  if (joystick) put('box under the joystick', [joystick.at[0], joystick.at[1] - .072, joystick.at[2]], .02);
  let low = Infinity, high = -Infinity, wide = 0, front = -Infinity, back = Infinity, triangles = 0;
  for (const corners of faces(root)) {
    triangles++;
    for (const { x, y, z } of corners) {
      assert.ok(Number.isFinite(x + y + z));
      low = Math.min(low, y); high = Math.max(high, y); wide = Math.max(wide, Math.abs(x)); front = Math.max(front, z); back = Math.min(back, z);
    }
    triangle.set(...corners);
    for (const spot of touched.values()) spot.gap = Math.min(spot.gap, triangle.closestPointToPoint(spot.point, p).distanceTo(spot.point));
  }
  assert.ok(Math.abs(low) < Math.min(tolerance, .003), 'it floats or sinks by ' + low);
  for (const [i, value] of [2 * wide, Math.max(high, handles?.y ?? 0), front - back].entries()) assert.ok(Math.abs(value - size[i]) < 2 * tolerance, `size[${i}] is ${value} and not ${size[i]}`);
  for (const [name, { gap, slack }] of touched) assert.ok(gap < slack, `the surface is ${(gap * 1000).toFixed(1)} mm from the ${name}`);

  const state = {};
  for (const [part, wheel] of Object.entries({ fixed: wheels.fixed, caster: wheels.casters, rear: wheels.rear, steered: wheels.steered })) if (wheel) {
    for (const [side, k] of wheel.x ? [['_left', 1], ['_right', -1]] : [['', 0]]) {
      close(at(root.getObjectByName(part + side)), new Vector3(k * wheel.x, wheel.r, wheel.z - (wheel.trail ?? 0)), .0005, part + side);
      if (wheel.trail) close(at(root.getObjectByName(part + side + '_fork')), new Vector3(k * wheel.x, 0, wheel.z), .0005, part + side + '_fork');
      state[part + side] = part === 'fixed' ? { spin: 1 } : { spin: 1, steer: .5 };
    }
  }
  if (joystick) close(at(root.getObjectByName('joystick')), V(joystick.at), .0005, 'joystick');
  if (tiller) {
    const part = root.getObjectByName('tiller'), rake = tiller.rake * Math.PI / 180, axis = new Vector3(0, Math.cos(rake), -Math.sin(rake));
    assert.ok(new Vector3(0, 1, 0).applyQuaternion(part.getWorldQuaternion(new Quaternion())).angleTo(axis) < .001, 'the tiller turns about another axis');
    assert.ok(at(part).sub(V(tiller.at)).cross(axis).length() < .001, 'the tiller turns beside its axis');
  }
  // Turning the parts twice is the same as once, and a caster swings about its kingpin.
  if (wheels.casters) {
    const hub = root.getObjectByName('caster_left'), before = at(hub);
    for (const _ of [0, 1]) moveAid(root, { position: new Vector3(), quaternion: new Quaternion(), wheels: state });
    root.updateMatrixWorld(true);
    assert.ok(Math.abs(at(hub).distanceTo(before) - 2 * wheels.casters.trail * Math.sin(.25)) < 1e-6);
  }
  return triangles;
}

for (const [id, record] of Object.entries(aids)) if (record.wheels) test(`the light ${id} matches its record`, () => {
  // Close by, both kinds of tyre have ribs and blocks of their own.
  const close = ['pram', 'wheelchair'].includes(id) ? ['still'] : [], [low, high] = ['crowd', 'live', ...close].map(level => {
    const model = createAid(id, { level }), triangles = check(model, record, .03);
    model.userData.dispose();
    return triangles;
  });
  assert.ok(low < .6 * high);
});

// One that leans forward lets the shirt of whoever sits there show through from behind.
test('a backrest leans back as much as its record says', () => {
  for (const id of ['wheelchair', 'power_chair', 'scooter']) {
    const model = createAid(id), { contacts: { back: [, y, z] }, seat: { width } } = aids[id];
    model.updateMatrixWorld(true);
    for (const up of [-.08, .12, .2]) {
      const [hit] = new Raycaster(new Vector3(.2 * width, y + up, z + .3), new Vector3(0, 0, -1)).intersectObject(model, true);
      assert.ok(Math.abs(hit.point.z - (z - .1 * up)) < .012, `${id}: ${up} m above the middle the backrest is ${(1000 * (hit.point.z - (z - .1 * up))).toFixed(0)} mm off`);
    }
    model.userData.dispose();
  }
});

const still = { position: new Vector3(), quaternion: new Quaternion() }, wheelsOf = root => ['fixed_left', 'caster_right'].map(name => root.getObjectByName(name));

test('cloning a fitted chair lets each rider change or remove their own footplate risers', () => {
  const chair = createAid('wheelchair'), blocks = root => meshes(root).filter(m => m.name.startsWith('riser_'));
  const risers = Object.fromEntries(Object.entries(aids.wheelchair.contacts.feet).map(([side, at]) => [side, { at, height: .04 }]));
  moveAid(chair, { ...still, risers });
  const empty = chair.clone(), fitted = chair.clone(), disposed = [];
  for (const mesh of blocks(chair)) for (const owned of [mesh.geometry, mesh.material])
    owned.addEventListener('dispose', () => disposed.push(mesh.name));
  moveAid(empty, still);
  assert.equal(blocks(empty).length, 0);
  moveAid(fitted, { ...still, risers });
  assert.equal(blocks(fitted).length, 2);
  assert.ok(blocks(fitted).every(m => m.material.isMaterial));
  moveAid(fitted, still);
  assert.equal(blocks(fitted).length, 0);
  assert.equal(blocks(chair).length, 2);
  assert.deepEqual(disposed, []);
  chair.userData.dispose();
});

test('a riser on a nested footplate folds about its hinge and returns to the shoe', () => {
  const chair = new Group(), frame = new Group(), plate = new Group(), foot = aids.wheelchair.contacts.feet.left;
  chair.add(frame); frame.add(plate); plate.name = 'footplate_left';
  frame.position.set(.03, .04, .08); frame.rotation.y = .3;
  plate.position.set(.14, .05, .34);
  const fold = angle => moveAid(chair, { ...still, risers: { left: { at: foot, height: .04 } }, parts: { footplate_left: { axis: [0, 0, 1], angle } } });
  fold(-Math.PI / 2);
  const [block] = meshes(plate);
  assert.ok(at(block).distanceTo(V(foot)) > .02);
  fold(0);
  close(at(block), V(foot), 1e-6, 'the unfolded riser');
  close(block.localToWorld(new Vector3(0, .04, 0)), V(foot).add(new Vector3(0, .04, 0)), 1e-6, 'the tread');
  moveAid(chair, still);
});

// The points of a wheel near the floor: how far below it, and how long the flat patch is.
function contact(wheel) {
  let low = 0, front = -Infinity, back = Infinity;
  const p = new Vector3();
  wheel.updateWorldMatrix(true, true);
  wheel.traverse(o => {
    if (o.isMesh) for (let i = 0; i < o.geometry.attributes.position.count; i++) {
      p.fromBufferAttribute(o.geometry.attributes.position, i).applyMatrix4(o.matrixWorld);
      low = Math.min(low, p.y);
      if (p.y < .0002) { front = Math.max(front, p.z); back = Math.min(back, p.z); }
    }
  });
  return { low, length: front - back };
}
function loaded(root, least) {
  const shapes = [];
  for (const spin of [0, 1, 2.5, 0]) {
    moveAid(root, { ...still, wheels: { fixed_left: { spin }, caster_right: { spin: -spin, steer: .6 } } });
    for (const [i, wheel] of wheelsOf(root).entries()) {
      const { low, length } = contact(wheel);
      assert.ok(low > -1e-5, `${wheel.name} sinks ${-low * 1000} mm into the floor after ${spin} rad`);
      assert.ok(length > least[i], `${wheel.name} touches the floor over ${(length * 1000).toFixed(1)} mm after ${spin} rad`);
    }
    shapes.push(meshes(wheelsOf(root)[0]).map(m => m.geometry.attributes.position.array.slice()));
  }
  // A dent that stays behind would still show after the wheel has turned back.
  assert.ok(shapes[0].every((list, i) => list.every((x, k) => Math.abs(x - shapes[3][i][k]) < 1e-6)), 'the tyre keeps a dent');
}

// WebGL leaves out what is wound inside out, and no count or bound shows it.
test('close light models show the outside of every surface', () => {
  const walker = { ...aids.walker, support: { ...aids.walker.support, length: .88 } };
  for (const id of ['pram', 'pushchair', 'wheelchair', 'rollator', walker]) {
    const aid = createAid(id, { level: 'preview' }), list = meshes(aid), ray = new Raycaster(), inside = new Set();
    for (const m of list) {
      // Triangles without an area leave black specks and files that viewers refuse.
      const { normal } = m.geometry.attributes, n = new Vector3();
      for (let i = 0; i < normal.count; i++) assert.ok(n.fromBufferAttribute(normal, i).length() > .99, `${m.name} has a normal without a length`);
      m.material = m.material.clone(); m.material.side = DoubleSide;
    }
    aid.updateMatrixWorld(true);
    for (let i = 0; i < 240; i++) {
      // Golden angles around it, at points low down in turn.
      const turn = i * 2.39996, rise = .5 * (i * .618 % 1), way = new Vector3(Math.sin(turn) * Math.cos(rise), Math.sin(rise), Math.cos(turn) * Math.cos(rise));
      ray.set(new Vector3(.6 * (i * .755 % 1) - .3, .75 * (i * .57 % 1), .8 * (i * .43 % 1) - .4).addScaledVector(way, 3), way.clone().negate());
      const [hit] = ray.intersectObjects(list, false);
      if (hit?.face.normal.clone().transformDirection(hit.object.matrixWorld).dot(way) < 0) inside.add(hit.object.name);
    }
    assert.deepEqual([...inside], []);
    aid.userData.dispose();
  }
});

test('a tyre is flat where it stands, also after it has turned', () => {
  const pram = createAid('pram', { level: 'preview' });
  loaded(pram, [.03, .02]);
  // A wheel that a kerb or a ramp has raised or lowered presses on that ground, as deep as before.
  for (const lift of [.03, -.02]) {
    moveAid(pram, { ...still, wheels: { fixed_left: { spin: 1, lift } } });
    const lowest = new Box3().setFromObject(pram.getObjectByName('fixed_left'), true).min.y;
    assert.ok(Math.abs(lowest - lift) < 1e-4, `a wheel on ground at ${lift} m ends at ${lowest} m`);
  }
  pram.userData.dispose();
});

test('live models keep their round tyres and plain colours', () => {
  const pram = createAid('pram'), before = meshes(pram).map(m => m.geometry);
  moveAid(pram, still);
  assert.ok(meshes(pram).every((m, i) => m.geometry === before[i] && !m.geometry.attributes.color));
});

test('wear follows its seed, and none leaves the model as it was made', () => {
  const pram = createAid('pram', { level: 'preview', wear: 0 }), made = meshes(pram).map(m => [m.geometry, m.material]);
  const colors = seed => meshes(wearAid(pram, { seed })).map(m => m.geometry.attributes.color.array);
  const [one, other, again] = [colors(1), colors(2), colors(1)];
  assert.deepEqual(one[0].slice(0, 300), again[0].slice(0, 300));
  assert.ok(one.some((list, i) => list.some((v, k) => Math.abs(v - other[i][k]) > .05)), 'two seeds look the same');
  wearAid(pram, { wear: 0 });
  assert.ok(meshes(pram).every((m, i) => m.geometry === made[i][0] && m.material === made[i][1]), 'the showroom model is not clean');
  assert.throws(() => wearAid(pram, { wear: 35 }), /from 0 to 1/);
});

const folder = join(process.env.HUMAN_BASES ?? '', 'aids');
const mirrored = ([x, y, z]) => [-x, y, z], { joystick, contacts } = aids.power_chair;
const built = { ...aids, power_chair_left: { ...aids.power_chair, joystick: { ...joystick, at: mirrored(joystick.at) }, contacts: { ...contacts, hands: { left: mirrored(contacts.hands.right), right: mirrored(contacts.hands.left) } } } };
for (const id of process.env.HUMAN_BASES ? ['wheelchair', 'power_chair', 'power_chair_left', 'scooter', 'scooter_3w'] : []) {
  const file = join(folder, id + '.glb');
  test(`the built ${id} matches its record`, { skip: !existsSync(file) }, async () => {
    const { scene } = await parseGLB(await readFile(file));
    assert.ok(check(scene, built[id], .004) < 4e5);
    if (built[id].wheels.casters) loaded(wearAid(scene), [.02, .008]);
  });
}
