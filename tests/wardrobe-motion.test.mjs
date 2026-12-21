import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Matrix4, Vector3 } from 'three';
import { assembleHuman, definePlugin } from 'parametric-human';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { motionPanels } from '../src/shared/cloth.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

function outfit(t, wardrobe = ['hoodie', 'jeans', 'court_sneaker'], quality = 'standard') {
  const figure = assembleHuman(syntheticHuman(), { quality, wardrobe });
  t.after(() => figure.dispose());
  return figure;
}

function buffers(figure, level, attribute = 'position') {
  return figure.lod[level].filter(mesh => mesh.material.name.startsWith('Garment_'))
    .map(mesh => mesh.geometry.attributes[attribute].array);
}

// Turn a normal the way the vertex shader does.
function skinnedNormal({ skeleton, geometry, bindMatrix, bindMatrixInverse }, id, normal) {
  const { skinIndex, skinWeight } = geometry.attributes, sum = new Matrix4().multiplyScalar(0), m = new Matrix4();
  for (let j = 0; j < 4; j++) {
    const i = skinIndex.getComponent(id, j), w = skinWeight.getComponent(id, j);
    m.multiplyMatrices(skeleton.bones[i].matrixWorld, skeleton.boneInverses[i]);
    m.elements.forEach((v, k) => { sum.elements[k] += w * v; });
  }
  return normal.transformDirection(sum.multiply(bindMatrix).premultiply(bindMatrixInverse));
}

const snapshot = arrays => arrays.map(a => a.slice());
function unchanged(arrays, reference) {
  for (const [i, a] of arrays.entries()) {
    const k = a.findIndex((v, j) => v !== reference[i][j]);
    assert.equal(k, -1, 'mesh ' + i + ' changed at component ' + k);
  }
}

// A frame of motion must not be baked into the next static pose or
// into the next controller when a figure is reused by an editor.
test('garment motion is reversible, including reselection, pausing and disposal', t => {
  const figure = outfit(t), motion = createGarmentMotion(figure);
  const reach = { joints: { shoulder_l: { raise: 136 }, elbow_l: { flex: 82 }, knee_r: { flex: 95 } } };
  figure.setPose(reach);
  const points = buffers(figure, 0), arrays = [...points, ...buffers(figure, 0, 'normal')], still = snapshot(arrays);
  assert.throws(() => createGarmentMotion(figure), /already/);
  for (const dt of [-1, NaN, Infinity]) assert.throws(() => motion.step(dt), RangeError);
  motion.settle();
  const settled = snapshot(arrays);
  assert.ok(points.some((a, i) => a.some((v, j) => Math.abs(v - still[i][j]) > .005)));
  motion.reset();
  unchanged(arrays, still);
  figure.setPose({});
  motion.step(1 / 60);
  figure.setPose(reach);
  unchanged(arrays, still);
  motion.step(2);
  unchanged(arrays, settled);
  motion.dispose();
  unchanged(arrays, still);
  assert.throws(() => motion.step(1 / 60), /disposed/);
  const next = createGarmentMotion(figure);
  next.step(0);
  unchanged(arrays, settled);
  figure.dispose();
  assert.throws(() => next.step(1 / 60), /disposed/);
  assert.equal(motionPanels(figure).length, 0);
  assert.throws(() => createGarmentMotion(figure), /disposed/);
});

const stride = { joints: { hip_l: { raise: 30 }, hip_r: { raise: -16 }, knee_r: { flex: 40 } } };

test('a controller started by a plugin picks up panels installed later', t => {
  let motion;
  const plugin = definePlugin({ id: 'motion', install({ figure }) {
    motion = createGarmentMotion(figure);
    motion.step(0);
  } });
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['maxi_skirt'], quality: 'low' }, { plugins: [plugin] });
  t.after(() => figure.dispose());
  const points = motionPanels(figure).find(p => p.mesh.visible).mesh.geometry.attributes.position.array;
  // The settled skirt hangs a little off the static fit that reset restores.
  motion.reset();
  const fitted = points.slice();
  motion.settle();
  const rest = points.slice();
  for (const x of [.01, .03, .06]) {
    figure.root.position.x = x;
    motion.step(1 / 30);
  }
  assert.ok(points.some((v, i) => Math.abs(v - rest[i]) > .001), 'skirt did not trail the accelerating root');
  motion.reset();
  unchanged([points], [fitted]);
});

test('a slow frame at constant speed adds no impulse to a skirt or shoelace', t => {
  const figure = outfit(t, ['maxi_skirt', 'runner'], 'low'), motion = createGarmentMotion(figure);
  const fast = 1 / 60;
  for (const [kind, source] of [['skirt', figure.root], ['cords', figure.bones.foot_l]]) {
    const { mesh } = motionPanels(figure).find(p => p.kind === kind && p.mesh.visible);
    const points = mesh.geometry.attributes.position.array;
    motion.settle();
    const rest = points.slice();
    for (const dt of [fast, fast, .1, fast, fast, fast, fast]) {
      source.position.x += dt;
      motion.step(dt);
      assert.ok(points.every((v, i) => Math.abs(v - rest[i]) < 1e-6), kind + ' kicked at dt ' + dt);
    }
  }
});

test('settling before a render sees the latest parent and root transforms', t => {
  const figure = outfit(t, ['maxi_skirt']), motion = createGarmentMotion(figure);
  const group = new Group().add(figure.root);
  figure.setPose(stride);
  motion.settle();
  const arrays = buffers(figure, 0), local = snapshot(arrays);
  group.position.z = 2;
  figure.root.position.x += 1;
  motion.settle();
  assert.equal(figure.root.matrixWorld.elements[14], 2 + figure.root.position.z);
  assert.ok(arrays.every((a, i) => a.every((v, j) => Math.abs(v - local[i][j]) < 1e-6)));
});

function accelerate(figure, motion, switchLOD = false) {
  for (let i = 1; i <= 10; i++) {
    if (switchLOD && i >= 9) figure.setLOD(i === 9 ? 1 : 0);
    figure.root.position.x = .5 * 3.5 * (i / 30) ** 2;
    motion.step(1 / 30);
  }
}

test('one frame at the other LOD preserves the full motion history', t => {
  for (const wardrobe of [['maxi_skirt'], ['wrap_dress'], ['hoodie', 'joggers']]) {
    const figure = outfit(t, wardrobe), motion = createGarmentMotion(figure);
    function run(switchLOD) {
      figure.setPose({});
      motion.settle();
      figure.setPose(stride);
      accelerate(figure, motion, switchLOD);
      return buffers(figure, 0);
    }
    const reference = snapshot(run(false));
    unchanged(run(true), reference);
  }
});

test('reusing the input pose for another frame cannot move a cuff or coat tail', t => {
  const figure = outfit(t, ['hoodie', 'joggers']), motion = createGarmentMotion(figure);
  const pose = { seat: false, joints: { ankle_l: { flex: 0 } } };
  figure.setPose(pose);
  motion.settle();
  accelerate(figure, motion);
  const arrays = buffers(figure, 0), reference = snapshot(arrays);
  figure.setPose(pose);
  pose.joints.ankle_l.flex = -35;
  pose.seat = true;
  motion.settle();
  accelerate(figure, motion);
  unchanged(arrays, reference);
});

test('jogger cords have the same rest lengths when motion starts seated', t => {
  const figure = outfit(t, ['joggers']);
  const hip = { raise: 95 }, knee = { flex: 100 };
  const seated = { seat: true, joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } };
  function run(motion) {
    figure.setPose(seated);
    motion.settle();
    accelerate(figure, motion);
    const result = snapshot(buffers(figure, 0));
    motion.dispose();
    return result;
  }
  const standing = run(createGarmentMotion(figure));
  unchanged(run(createGarmentMotion(figure)), standing);
});

test('skirt normals follow a stride and restore the exact fitted shading', t => {
  const figure = outfit(t, ['maxi_skirt']), motion = createGarmentMotion(figure);
  const { mesh } = motionPanels(figure).find(p => p.mesh.visible), { geometry } = mesh;
  const { normal } = geometry.attributes;
  figure.setPose(stride);
  const still = normal.array.slice();
  motion.settle();
  accelerate(figure, motion);
  // The shading belongs to the posed cloth, so skin both before comparing.
  figure.root.updateMatrixWorld(true);
  const expected = geometry.clone(), { position } = expected.attributes, moving = motionPanels(figure).find(p => p.mesh === mesh).data.cloth;
  const p = new Vector3(), tip = new Vector3();
  for (let i = 0; i < position.count; i++) position.setXYZ(i, ...mesh.getVertexPosition(i, p));
  expected.computeVertexNormals();
  for (const { id } of moving.filter(v => v.d > .2)) {
    const lit = skinnedNormal(mesh, id, tip.fromBufferAttribute(normal, id));
    assert.ok(lit.dot(p.fromBufferAttribute(expected.attributes.normal, id)) > .999, 'stitch ' + id + ' is lit from another pose');
  }
  expected.dispose();
  motion.reset();
  unchanged([normal.array], [still]);
});

test('a raised lap reshades the coat and sewn trims only around the gather', t => {
  const figure = outfit(t, ['peacoat'], 'low');
  figure.setLOD(1);
  const tail = motionPanels(figure).find(p => p.kind === 'tails' && p.mesh.visible).mesh;
  const upper = figure.lod[1].find(m => m !== tail && m.material.name === tail.material.name && !m.userData.coatInsert);
  const pieces = [upper, ...figure.lod[1].filter(m => m.userData.coatInsert === upper.uuid)];
  const lap = { joints: { hip_l: { raise: 100 } } };
  // The shading turns with the cloth and stays close to that of the faces.
  const agreement = () => pieces.map(({ geometry }) => {
    const flat = geometry.clone(), { normal } = geometry.attributes, a = new Vector3(), b = new Vector3();
    flat.computeVertexNormals();
    let sum = 0;
    for (let i = 0; i < normal.count; i++) sum += a.fromBufferAttribute(normal, i).dot(b.fromBufferAttribute(flat.attributes.normal, i));
    flat.dispose();
    return sum / normal.count;
  });
  const smooth = agreement();
  figure.setPose(lap);
  agreement().forEach((v, i) => assert.ok(v > smooth[i] - .03, 'shading left behind by the gather ' + v + ' of ' + smooth[i]));
  figure.setPose({});
  const panels = pieces.map(({ geometry }) => {
    const { position, normal } = geometry.attributes;
    // Custom normals make both a blanket recomputation and a reset
    // that loses the original shading visible to the test.
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 1, 0, 0);
    return { geometry, rest: position.array.slice(), shading: normal.array.slice() };
  });
  figure.setPose(lap);
  let gatheredTrim = false;
  for (const { geometry, rest, shading } of panels) {
    const { position, normal } = geometry.attributes, faces = geometry.index.array;
    const touched = new Set(), moved = i => position.getY(i) !== rest[3 * i + 1];
    for (let k = 0; k < faces.length; k += 3) {
      const a = faces[k], b = faces[k + 1], c = faces[k + 2];
      if (moved(a) || moved(b) || moved(c)) touched.add(a).add(b).add(c);
    }
    if (geometry === upper.geometry) assert.ok(touched.size);
    else if (touched.size) gatheredTrim = true;
    assert.ok(normal.array.every((v, k) => touched.has(Math.floor(k / 3)) || v === shading[k]), 'reshaded beyond the gather');
    assert.ok(!touched.size || normal.array.some((v, k) => Math.abs(v - shading[k]) > .05), 'the gather kept its flat shading');
  }
  assert.ok(gatheredTrim);
  figure.setPose({});
  for (const { geometry, rest, shading } of panels) {
    const { position, normal } = geometry.attributes;
    unchanged([position.array, normal.array], [rest, shading]);
  }
});

test('changing LOD leaves no displacement on the hidden clothing', t => {
  const figure = outfit(t), motion = createGarmentMotion(figure);
  figure.setPose({ joints: { knee_r: { flex: 105 } } });
  // Exclude the shoes, which share a mesh between both levels.
  const tiers = [0, 1].map(level => buffers(figure, level).filter(a => !buffers(figure, 1 - level).includes(a)));
  const still = tiers.map(snapshot);
  for (const i of [0, 1, 0]) {
    figure.setLOD(i);
    motion.step(1 / 60);
    assert.ok(tiers[i].some((a, k) => a.some((v, j) => Math.abs(v - still[i][k][j]) > .005)));
    unchanged(tiers[1 - i], still[1 - i]);
  }
});
