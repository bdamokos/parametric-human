import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Vector3 } from 'three';
import { assembleHuman, definePlugin } from 'parametric-human';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { motionPanels } from '../src/shared/cloth.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

function outfit(wardrobe = ['hoodie', 'jeans', 'court_sneaker'], quality = 'live') {
  const figure = assembleHuman(syntheticHuman(), { level: quality, wardrobe });
  release(figure);
  return figure;
}

function buffers(figure, level, attribute = 'position') {
  return figure.lod[level].filter(mesh => mesh.material.name.startsWith('Garment_'))
    .map(mesh => mesh.geometry.attributes[attribute].array);
}

const snapshot = arrays => arrays.map(a => a.slice());
function unchanged(arrays, reference) {
  for (const [i, a] of arrays.entries()) {
    const k = a.findIndex((v, j) => v !== reference[i][j]);
    assert.equal(k, -1, 'mesh ' + i + ' changed at component ' + k);
  }
}

// Under a raised arm the pattern is doubled up and says nothing about how the
// posed cloth faces. Motion that leaves the shoulder alone must not relight it.
test('cloth that motion leaves alone keeps its shading under a raised arm', () => {
  const figure = outfit(['oxford_shirt', 'chinos']), arm = { raise: 150, abduct: -8 };
  figure.setPose({ joints: { shoulder_l: arm, shoulder_r: arm } });
  const [mesh] = figure.lod[0].filter(m => m.material.name === 'Garment_top'), { position, normal } = mesh.geometry.attributes;
  const points = position.array.slice(), light = normal.array.slice(), index = mesh.geometry.index.array, near = new Uint8Array(position.count);
  createGarmentMotion(figure).settle();
  const stays = i => [0, 1, 2].every(c => position.array[3 * i + c] === points[3 * i + c]);
  for (let k = 0; k < index.length; k += 3) if (![0, 1, 2].every(j => stays(index[k + j]))) for (let j = 0; j < 3; j++) near[index[k + j]] = 1;
  for (let i = 0; i < position.count; i++) if (!near[i]) for (let c = 0; c < 3; c++) assert.equal(normal.array[3 * i + c], light[3 * i + c], 'vertex ' + i);
});

// A frame of motion must not be baked into the next static pose or
// into the next controller when a figure is reused by an editor.
test('garment motion is reversible, including reselection, pausing and disposal', () => {
  const figure = outfit(), motion = createGarmentMotion(figure);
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

test('a controller started by a plugin picks up panels installed later', () => {
  let motion;
  const plugin = definePlugin({ id: 'motion', install({ figure }) {
    motion = createGarmentMotion(figure);
    motion.step(0);
  } });
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['maxi_skirt'], level: 'crowd' }, { plugins: [plugin] });
  release(figure);
  const points = motionPanels(figure).find(p => p.mesh.visible).mesh.geometry.attributes.position.array;
  motion.settle();
  const rest = points.slice();
  for (const x of [.01, .03, .06]) {
    figure.root.position.x = x;
    motion.step(1 / 30);
  }
  assert.ok(points.some((v, i) => Math.abs(v - rest[i]) > .001), 'skirt did not trail the accelerating root');
  motion.reset();
  unchanged([points], [rest]);
});

test('a slow frame at constant speed adds no impulse to a skirt or shoelace', () => {
  const figure = outfit(['maxi_skirt', 'runner'], 'crowd'), motion = createGarmentMotion(figure);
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

test('settling before a render sees the latest parent and root transforms', () => {
  const figure = outfit(['maxi_skirt']), motion = createGarmentMotion(figure);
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

test('one frame at the other LOD preserves the full motion history', () => {
  for (const wardrobe of [['maxi_skirt'], ['wrap_dress'], ['hoodie', 'joggers']]) {
    const figure = outfit(wardrobe), motion = createGarmentMotion(figure);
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

// A figure that is about to appear swings its cloth for a second first. A spring
// that waits meanwhile would start from rest in full view.
test('cloth that nobody sees swings on, and is laid with the first step that is seen', () => {
  const figure = outfit(['hoodie', 'maxi_skirt', 'runner']), motion = createGarmentMotion(figure), arrays = buffers(figure, 0);
  function run(seen) {
    figure.root.position.x = 0;
    figure.setPose(stride);
    motion.settle();
    for (let i = 1; i <= 12; i++) {
      figure.root.position.x = .5 * 3.5 * (i / 30) ** 2;
      const before = snapshot(arrays);
      motion.step(1 / 30, { seen: seen || i > 9 });
      if (!seen && i > 1 && i < 10) unchanged(arrays, before);
    }
    return snapshot(arrays);
  }
  const reference = run(true);
  unchanged(run(false), reference);
  motion.reset();
  assert.ok(arrays.some((array, i) => array.some((v, k) => Math.abs(v - reference[i][k]) > .002)), 'nothing swings');
});

test('reusing the input pose for another frame cannot move a cuff or coat tail', () => {
  const figure = outfit(['hoodie', 'joggers']), motion = createGarmentMotion(figure);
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

test('jogger cords have the same rest lengths when motion starts seated', () => {
  const figure = outfit(['joggers']);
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

// How far each normal is from the cloth, in radians and from the least. Beside a
// knee the blend of thigh and shin turns the cloth, which its pattern does not
// show, so look at the faces as they lie on the wearer.
function strayed(mesh) {
  const { geometry } = mesh, { position, normal } = geometry.attributes, lying = geometry.clone(), p = new Vector3(), q = new Vector3(), n = new Vector3();
  for (let i = 0; i < normal.count; i++) lying.attributes.position.setXYZ(i, ...mesh.getVertexPosition(i, p));
  lying.setIndex(geometry.userData.sewnIndex ?? geometry.index);
  lying.computeVertexNormals();
  const apart = Float32Array.from({ length: normal.count }, (_, i) => {
    mesh.applyBoneTransform(i, p.fromBufferAttribute(position, i));
    mesh.applyBoneTransform(i, q.fromBufferAttribute(position, i).add(n.fromBufferAttribute(normal, i)));
    return q.sub(p).angleTo(n.fromBufferAttribute(lying.attributes.normal, i));
  }).sort();
  lying.dispose();
  return share => apart[Math.floor(share * apart.length)];
}

test('skirt normals follow a stride and restore the exact fitted shading', () => {
  const figure = outfit(['maxi_skirt']);
  const { mesh } = motionPanels(figure).find(p => p.mesh.visible), { normal } = mesh.geometry.attributes;
  const cut = normal.array.slice();
  // Fault: a skirt held in a stride was lit as if it still hung straight.
  figure.setPose(stride);
  const held = strayed(mesh);
  assert.ok(held(.95) < .25, `shading of a held stride strays by ${held(.95)}`);
  figure.setPose({});
  unchanged([normal.array], [cut]);
  const motion = createGarmentMotion(figure);
  figure.setPose(stride);
  const still = normal.array.slice();
  motion.settle();
  accelerate(figure, motion);
  const swung = strayed(mesh);
  assert.ok(swung(.5) < 1e-3, 'the swing kept its old shading');
  assert.ok(swung(.95) < .25 && swung(.99) < .45, 'shading strays from the cloth');
  motion.reset();
  unchanged([normal.array], [still]);
});

test('a raised lap reshades the coat and sewn trims only around the gather', () => {
  const figure = outfit(['peacoat'], { name: 'crowd', motion: 'settled' });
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
    const { position, normal, skinIndex, skinWeight } = geometry.attributes;
    // The sleeves fold and shade themselves in every pose.
    const sleeve = i => [0, 1, 2, 3].some(j => skinWeight.getComponent(i, j) &&
      /arm/.test(figure.skeleton.bones[skinIndex.getComponent(i, j)].name));
    // Custom normals make both a blanket recomputation and a reset
    // that loses the original shading visible to the test.
    for (let i = 0; i < normal.count; i++) if (!sleeve(i)) normal.setXYZ(i, 1, 0, 0);
    return { geometry, sleeve, rest: position.array.slice(), shading: normal.array.slice() };
  });
  figure.setPose(lap);
  let gatheredTrim = false;
  for (const { geometry, sleeve, rest, shading } of panels) {
    const { position, normal } = geometry.attributes, faces = geometry.index.array;
    const touched = new Set(), moved = i => [0, 1, 2].some(a => position.getComponent(i, a) !== rest[3 * i + a]);
    for (let k = 0; k < faces.length; k += 3) {
      const a = faces[k], b = faces[k + 1], c = faces[k + 2];
      if (moved(a) || moved(b) || moved(c)) touched.add(a).add(b).add(c);
    }
    if (geometry === upper.geometry) assert.ok(touched.size);
    else if (touched.size) gatheredTrim = true;
    assert.ok(normal.array.every((v, k) => touched.has(Math.floor(k / 3)) || v === shading[k] || sleeve(Math.floor(k / 3))), 'reshaded beyond the gather');
    assert.ok(!touched.size || normal.array.some((v, k) => Math.abs(v - shading[k]) > .05), 'the gather kept its flat shading');
  }
  assert.ok(gatheredTrim);
  figure.setPose({});
  for (const { geometry, rest, shading } of panels) {
    const { position, normal } = geometry.attributes;
    unchanged([position.array, normal.array], [rest, shading]);
  }
});

test('changing LOD leaves no displacement on the hidden clothing', () => {
  const figure = outfit(), motion = createGarmentMotion(figure);
  figure.setPose({ joints: { knee_r: { flex: 105 } } });
  // Exclude the shoes, which share a mesh between both levels.
  const tiers = [0, 1].map(level => buffers(figure, level).filter(a => !buffers(figure, 1 - level).includes(a)));
  // How each level lies in this pose, on display and then hidden.
  const still = [], hidden = [];
  for (const i of [0, 1, 0]) {
    figure.setLOD(i);
    still[i] = snapshot(tiers[i]);
    hidden[1 - i] = snapshot(tiers[1 - i]);
  }
  for (const i of [0, 1, 0]) {
    figure.setLOD(i);
    motion.step(1 / 60);
    assert.ok(tiers[i].some((a, k) => a.some((v, j) => Math.abs(v - still[i][k][j]) > .005)));
    unchanged(tiers[1 - i], hidden[1 - i]);
  }
});
