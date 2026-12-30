import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Bone, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Raycaster, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createContactIndent } from 'parametric-human/solvers/contact-indent';
import { rememberFigure } from '../src/shared/own-geometry.mjs';
import { markStage } from '../src/shared/grown.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const adult = assembleHuman(syntheticHuman(), { level: 'crowd' });
after(() => adult.dispose());
const v = (x, y, z) => new Vector3(x, y, z);
const close = (a, b, epsilon = 1e-6) => assert.ok(Math.abs(a - b) <= epsilon, a + ' differs from ' + b);

function patch({ segments = 48, height = () => 0, colors = false } = {}) {
  const geo = new PlaneGeometry(.12, .12, segments, segments), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, height(p.getX(i), p.getY(i)));
  if (colors) geo.setAttribute('color', new Float32BufferAttribute(new Float32Array(p.count * 3).fill(.8), 3));
  geo.computeVertexNormals();
  return new Mesh(geo, new MeshStandardMaterial({ vertexColors: colors }));
}

function mark(mesh, options = {}) {
  return { mesh, point: [0, 0, 0], normal: [0, 0, 1], radii: [.020, .025], penetration: .003, ...options };
}

function heightAt(mesh, x, y) {
  return new Raycaster(v(x, y, 1), v(0, 0, -1)).intersectObject(mesh)[0].point.z;
}

function volume(mesh) {
  const { position } = mesh.geometry.attributes, ix = mesh.geometry.index.array;
  const a = v(), b = v(), c = v();
  let total = 0;
  for (let k = 0; k < ix.length; k += 3) {
    a.fromBufferAttribute(position, ix[k]);
    b.fromBufferAttribute(position, ix[k + 1]);
    c.fromBufferAttribute(position, ix[k + 2]);
    total += a.dot(b.cross(c)) / 6;
  }
  return total;
}

test('pad conforms to a plane, spreads sideways and moves the displaced volume into its rim', () => {
  const mesh = patch({ height: (x, y) => -1.6 * (x * x + 1.3 * y * y) / .16 });
  const control = createContactIndent(adult), source = mesh.geometry, base = volume(mesh);
  const contact = mark(mesh, { kind: 'pad', maxDepth: .006 });
  const [result] = control.apply([contact]);
  close(result.depth, .003);
  for (const x of [-.006, 0, .006]) close(heightAt(mesh, x, 0), -.003, .00006);
  const original = source.attributes.position, moved = mesh.geometry.attributes.position;
  const sample = 24 * 49 + 26;
  assert.ok(moved.getX(sample) > original.getX(sample));
  const rim = 24 * 49 + 35;
  assert.ok(moved.getZ(rim) > original.getZ(rim));
  close(volume(mesh), base, 1e-10);
  assert.deepEqual(Object.keys(mesh.geometry.attributes), Object.keys(source.attributes));
  const positions = moved.array.slice(), normals = mesh.geometry.attributes.normal.array.slice();
  control.apply([contact]);
  assert.deepEqual(mesh.geometry.attributes.position.array, positions);
  assert.deepEqual(mesh.geometry.attributes.normal.array, normals);
  control.apply([{ ...contact, penetration: 0 }]);
  assert.equal(mesh.geometry, source);
  assert.equal(mesh.frustumCulled, true);
  control.apply([contact]);
  control.dispose();
  assert.equal(mesh.geometry, source);
});

test('mismatched cloth and skin tessellation retain clearance and shade through the existing color attribute', () => {
  const outer = patch({ colors: true }), inner = patch({ segments: 8, height: () => -.0007 });
  const control = createContactIndent(adult), source = outer.geometry;
  const outside = mark(outer, { kind: 'fabric', under: [inner], penetration: .005 });
  const [fit] = control.apply([outside]);
  assert.ok(fit.scale > 0 && fit.scale < 1);
  assert.equal(fit.initialOverlap, false);
  let min = Infinity;
  for (let y = -.027; y <= .027; y += .0021) {
    for (let x = -.025; x <= .025; x += .0017) min = Math.min(min, heightAt(outer, x, y) - heightAt(inner, x, y));
  }
  assert.ok(min >= .00025 - 1e-6, 'min gap: ' + min);
  const center = 24 * 49 + 24;
  assert.ok(outer.geometry.attributes.color.getX(center) < .79);
  close(source.attributes.color.getX(center), .8);
  assert.deepEqual(Object.keys(outer.geometry.attributes), Object.keys(source.attributes));
  close(volume(outer), 0, 1e-10);
  control.dispose();
});

test('a deep fabric press limits the shoulder while preserving a curved crown and volume', () => {
  const mesh = new Mesh(new PlaneGeometry(.12, .12, 480, 12), new MeshStandardMaterial());
  const control = createContactIndent(adult);
  const [fit] = control.apply([mark(mesh, { kind: 'fabric', radii: [.018, .024], maxDepth: .010, penetration: .012 })]);
  assert.ok(fit.scale > 0 && fit.scale < 1);
  const p = mesh.geometry.attributes.position, section = new Map();
  let highest = 0;
  for (let i = 0; i < p.count; i++) {
    highest = Math.max(highest, p.getZ(i));
    if (p.getX(i) > 0 && Math.abs(p.getY(i)) < 1e-8) section.set(p.getX(i), p.getZ(i));
  }
  assert.ok(highest > .001 && highest <= .018 * .11 + 1e-7);
  const crest = Math.max(...section.values());
  assert.equal([...section.values()].filter(z => crest - z < 1e-9).length, 1, 'a strap shoulder must have a curved crest');

  close(volume(mesh), 0, 1e-10);
  control.dispose();
});

test('a cheek press stays within a fingertip footprint and reverses its small shear fold', () => {
  const mesh = patch(), source = mesh.geometry, control = createContactIndent(adult);
  const eye = adult.bones.eye_l.getWorldPosition(v()), mouth = adult.bones.tongue_04.getWorldPosition(v());
  // Centre the patch in the mobile cheek, below the eye and above the jaw.
  const cheek = v(eye.x, eye.y + .8 * (mouth.y - eye.y), mouth.z);
  mesh.position.copy(cheek);
  mesh.updateMatrixWorld(true);
  const face = mark(mesh, { kind: 'face', point: cheek, radii: [.031, .035], tangent: [1, 0, 0], penetration: .003 });
  const [result] = control.apply([{ ...face, shear: .8 }]);
  assert.equal(result.scale, 1);
  const positive = mesh.geometry.attributes.position.array.slice(), center = 24 * 49 + 24;
  const right = center + 5, left = center - 5;
  assert.ok(positive[3 * center] > .0008 && positive[3 * center] < .0015);
  assert.ok(positive[3 * right + 2] > positive[3 * left + 2] + .00025);
  for (let i = 0; i < source.attributes.position.count; i++) {
    const { position } = source.attributes;
    if (Math.hypot(position.getX(i), position.getY(i)) >= .028) {
      assert.deepEqual(positive.slice(3 * i, 3 * i + 3), position.array.slice(3 * i, 3 * i + 3));
    }
    assert.ok(positive[3 * i + 2] <= .00175);
  }
  control.apply([{ ...face, shear: -.8 }]);
  const negative = mesh.geometry.attributes.position;
  close(negative.getX(center), -positive[3 * center]);
  close(negative.getZ(left), positive[3 * right + 2]);
  control.apply([{ ...face, presser: 'pillow', shear: 0 }]);
  assert.ok(heightAt(mesh, cheek.x + .02, cheek.y) - cheek.z < -.0005, 'a pillow has a broader compression footprint');
  control.dispose();
});

test('facial contact leaves the orbital rim and mandibular border still', () => {
  const bone = (x, y) => {
    const node = new Bone();
    node.position.set(x, y, 0);
    return node;
  };
  const head = new Bone(), bones = { head, eye_l: bone(.031, .035), eye_r: bone(-.031, .035), tongue_04: bone(0, -.020) };
  head.add(bones.eye_l, bones.eye_r, bones.tongue_04);
  const scene = new Group(), mesh = patch();
  scene.add(head, mesh);
  scene.updateMatrixWorld(true);
  const skeleton = new Skeleton(Object.values(bones)), figure = { meta: adult.meta, root: scene, bones, skeleton };
  markStage(scene, 'adult');
  rememberFigure(figure);
  const control = createContactIndent(figure);
  const point = [.035, .003, 0];
  const face = mark(mesh, { kind: 'face', point, tangent: [0, 1, 0], penetration: .0026, shear: .7 });
  const [cheek] = control.apply([face]);
  assert.ok(cheek.depth > .0015);
  assert.ok(heightAt(mesh, .035, .003) < -.0015);
  close(heightAt(mesh, .035, .023), 0, 1e-8);
  const cheekPositions = mesh.geometry.attributes.position.array.slice();
  const [jaw] = control.apply([{ ...face, point: [.035, -.035, 0] }]);
  assert.ok(jaw.depth > .001);
  assert.ok(heightAt(mesh, .035, -.035) < -.001);
  close(heightAt(mesh, .035, -.056), 0, 1e-8);

  control.clear();
  scene.rotation.set(.45, .55, -.12);
  scene.position.set(.4, 1.2, .5);
  scene.updateMatrixWorld(true);
  const matrix = scene.matrixWorld;
  control.apply([{ ...face, point: v(...point).applyMatrix4(matrix),
    normal: v(0, 0, 1).transformDirection(matrix), tangent: v(0, 1, 0).transformDirection(matrix) }]);
  const rotated = mesh.geometry.attributes.position.array;
  for (let i = 0; i < rotated.length; i++) close(rotated[i], cheekPositions[i], 1e-7);
  control.dispose();
});

test('posed displacement and normals pass through a two-bone blend and a morph', () => {
  const { geometry, material } = patch({ segments: 24 }), n = geometry.attributes.position.count;
  const joints = new Uint16Array(4 * n), weights = new Float32Array(joints.length), stretch = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    joints[i * 4 + 1] = 1;
    weights[i * 4] = .4;
    weights[i * 4 + 1] = .6;
    stretch[i * 3 + 2] = .008;
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [new Float32BufferAttribute(stretch, 3)];
  const parent = new Group(), a = new Bone(), b = new Bone(), mesh = new SkinnedMesh(geometry, material);
  parent.add(mesh);
  mesh.add(a, b);
  mesh.bind(new Skeleton([a, b]));
  mesh.morphTargetInfluences[0] = .8;
  a.rotation.y = .3;
  b.rotation.y = -.5;
  parent.rotation.z = .4;
  parent.position.set(1, .6, .3);
  parent.updateMatrixWorld(true);
  const center = 12 * 25 + 12, world = i => mesh.getVertexPosition(i, v()).applyMatrix4(mesh.matrixWorld);
  const origin = world(center), tangent = world(center + 1).sub(origin).normalize();
  const normal = tangent.clone().cross(world(center - 25).sub(origin)).normalize();
  const figure = { meta: adult.meta, root: parent, skeleton: mesh.skeleton };
  markStage(parent, 'adult');
  rememberFigure(figure);
  const control = createContactIndent(figure);
  const [result] = control.apply([mark(mesh, { point: origin, normal, tangent, kind: 'skin' })]);
  assert.ok(result.depth > .002);
  assert.ok(world(center).distanceTo(origin.clone().addScaledVector(normal, -result.depth)) < 1e-7);
  const side = center + 3;
  const triNormal = world(side + 1).sub(world(side - 1)).cross(world(side - 25).sub(world(side + 25))).normalize();
  const bindNormal = v().fromBufferAttribute(mesh.geometry.attributes.normal, side);
  const gpuNormal = mesh.applyBoneTransform(side, bindNormal).sub(mesh.applyBoneTransform(side, v())).transformDirection(mesh.matrixWorld);
  assert.ok(gpuNormal.dot(triNormal) > .99);
  control.dispose();
  assert.ok(world(center).distanceTo(origin) < 1e-8);
});

test('minor figures are rejected before mesh access', () => {
  for (const stage of ['baby', 'child', 'teen']) assert.throws(() => createContactIndent({ meta: { stage } }), /adult/);
  assert.throws(() => createContactIndent({ ...adult, recipe: { age: 17 } }), /adult/);
});

test('contact checks every layer before applying it and refuses foreign or ownerless skin', t => {
  const stranger = assembleHuman(syntheticHuman(), { level: 'crowd' }), control = createContactIndent(adult);
  t.after(() => { control.dispose(); stranger.dispose(); });
  const room = new Group(), cushion = patch(), ownerless = new SkinnedMesh(cushion.geometry, cushion.material);
  room.add(cushion);
  const [outside, inside] = stranger.lod.map(level => level.find(mesh => mesh.isSkinnedMesh));
  const local = adult.lod[1].find(mesh => mesh.isSkinnedMesh);
  const source = cushion.geometry;
  assert.throws(() => control.apply([mark(cushion), mark(outside)]), /own meshes/);
  assert.throws(() => control.apply([mark(cushion, { under: [inside] })]), /own meshes/);
  assert.throws(() => control.apply([mark(ownerless)]), /own meshes/);
  assert.equal(cushion.geometry, source);
  inside.removeFromParent();
  assert.throws(() => control.apply([mark(inside)]), /own meshes/);
  control.apply([mark(local, { penetration: 0 }), mark(cushion)]);
  assert.notEqual(cushion.geometry, source);
});
