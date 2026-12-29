import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import {
  Bone, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Skeleton, SkinnedMesh,
  Uint8BufferAttribute, Uint16BufferAttribute, Vector3,
} from 'three';
import { createContactIndent } from 'parametric-human/solvers/contact-indent';
import { assembleHuman } from 'parametric-human';
import { readField } from '../src/solvers/contact-indent-field.mjs';
import { paint, sample } from '../src/solvers/contact-indent-mesh.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman(), { level: 'crowd' });
after(() => human.dispose());
const controller = () => createContactIndent(human);
const contact = (mesh, point = [0, 0, 0]) =>
  ({ mesh, point, normal: [0, 0, 1], radii: [.020, .024], kind: 'fabric', penetration: .003 });
const close = (a, b, epsilon = 1e-7) => assert.ok(Math.abs(a - b) < epsilon, a + ' differs from ' + b);

// Each interior edge must have a matching opposite edge, including across
// separately indexed islands. A T junction leaves three unmatched segments.
function checkSheet(geometry, side) {
  const { position: p } = geometry.attributes, index = geometry.index.array;
  const keys = Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)].join(','));
  const edges = new Map();
  let area = 0;
  for (let f = 0; f < index.length; f += 3) {
    const a = index[f], b = index[f + 1], c = index[f + 2];
    const cross = (p.getX(b) - p.getX(a)) * (p.getY(c) - p.getY(a)) - (p.getX(c) - p.getX(a)) * (p.getY(b) - p.getY(a));
    assert.ok(cross > 0, 'winding and positive area');
    area += cross / 2;
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      if (edges.delete(keys[j] + '/' + keys[i])) continue;
      edges.set(keys[i] + '/' + keys[j], [i, j]);
    }
  }
  close(area, side * side);
  for (const [i, j] of edges.values()) {
    const boundary = (x, y) => x === y && Math.abs(Math.abs(x) - side / 2) < 1e-7;
    assert.ok(boundary(p.getX(i), p.getX(j)) || boundary(p.getY(i), p.getY(j)), 'unmatched interior edge');
  }
}

test('a contact inside a coarse face resolves the depression and raised rim without spreading across the garment', () => {
  const source = new PlaneGeometry(.4, .4, 4, 4), mesh = new Mesh(source);
  const control = controller(), press = contact(mesh, [.05, .05, 0]);
  const [result] = control.apply([press]);
  assert.ok(result.depth > 0);
  const { geometry } = mesh, { position: p } = geometry.attributes;
  checkSheet(geometry, .4);
  assert.deepEqual(geometry.index.array.slice(0, 3), source.index.array.slice(0, 3));
  const core = new Set(), rim = new Set();
  let deepest = 0;
  for (let i = source.attributes.position.count; i < p.count; i++) {
    const x = p.getX(i) - .05, y = p.getY(i) - .05;
    deepest = Math.max(deepest, -p.getZ(i));
    assert.ok(Math.hypot(x, y) < .15, 'local transitions');
    if (Math.abs(y) > .00001 || x < 0) continue;
    if (p.getZ(i) < -.0001) core.add(x);
    if (p.getZ(i) > .0001) rim.add(x);
  }
  close(deepest, result.depth);
  assert.ok(core.size >= 5 && rim.size >= 5, 'multiple samples on each side of the zero crossing');
  const index = geometry.index.array.slice(), positions = p.array.slice();
  let disposed = 0;
  geometry.addEventListener('dispose', () => disposed++);
  control.apply([contact(mesh, [-.135, -.026, 0])]);
  assert.equal(disposed, 1);
  control.apply([press]);
  assert.deepEqual(mesh.geometry.index.array, index);
  assert.deepEqual(mesh.geometry.attributes.position.array, positions);
  control.clear();
  assert.equal(mesh.geometry, source);
  control.apply([press]);
  control.apply([{ ...press, penetration: 0 }]);
  assert.equal(mesh.geometry, source);
  assert.equal(mesh.frustumCulled, true);
  control.dispose();
});

test('UV and material seams share the subdivision but retain distinct packed colours and morphs', () => {
  const source = new PlaneGeometry(.2, .2).toNonIndexed(), { uv } = source.attributes;
  const rgba = [], shift = [], tilt = [];
  for (let i = 0; i < uv.count; i++) {
    rgba.push(7 + uv.getX(i) * 227, 11 + uv.getY(i) * 199, 190, i < 3 ? 110 : 220);
    shift.push(0, 0, uv.getX(i) * .006);
    tilt.push(uv.getY(i) * .01, 0, 0);
    if (i >= 3) uv.setX(i, uv.getX(i) + 2);
  }
  source.setAttribute('color', new Uint8BufferAttribute(rgba, 4, true));
  source.morphTargetsRelative = true;
  source.morphAttributes.position = [new Float32BufferAttribute(shift, 3)];
  source.morphAttributes.normal = [new Float32BufferAttribute(tilt, 3)];
  source.addGroup(0, 3, 0);
  source.addGroup(3, 3, 1);
  source.setDrawRange(0, 6);
  source.userData.fullIndex = new Uint16BufferAttribute([0, 1, 2, 3, 4, 5, 0, 1, 2], 1);
  const mesh = new Mesh(source, [0, 1].map(() => new MeshStandardMaterial({ vertexColors: true })));
  const control = controller();
  control.apply([{ ...contact(mesh, [.003, -.005, 0]), shadow: 0 }]);
  const { geometry: g } = mesh, { position, color } = g.attributes;
  assert.ok(position.count > 6);
  checkSheet(g, .2);
  assert.equal(g.drawRange.count, g.index.count);
  assert.equal(g.groups[1].start, g.groups[0].count);
  assert.equal(g.groups[1].start + g.groups[1].count, g.index.count);
  assert.deepEqual(g.groups.map(group => group.materialIndex), [0, 1]);
  assert.equal(color.normalized, true);
  assert.equal(g.morphTargetsRelative, true);
  for (const { start, count, materialIndex } of g.groups) {
    for (const i of new Set(g.index.array.subarray(start, start + count))) {
      const u = position.getX(i) / .2 + .5, v = position.getY(i) / .2 + .5;
      close(g.attributes.uv.getX(i), u + 2 * materialIndex);
      close(g.attributes.uv.getY(i), v);
      close(color.getX(i), (7 + u * 227) / 255, .5001 / 255);
      close(color.getY(i), (11 + v * 199) / 255, .5001 / 255);
      close(color.getW(i), (materialIndex ? 220 : 110) / 255);
      close(g.morphAttributes.position[0].getZ(i), .006 * u);
      close(g.morphAttributes.normal[0].getX(i), .01 * v);
    }
  }
  control.dispose();
  assert.equal(mesh.geometry, source);
  assert.equal(source.index, null);
  assert.deepEqual(Array.from(source.attributes.color.array), rgba);
  assert.equal(source.morphAttributes.normal[0].count, 6);
});

test('only drawn cloth contributes to collision, with both active footprints refined at their own scale', () => {
  const source = new PlaneGeometry(.32, .08, 4, 1), mesh = new Mesh(source);
  source.setDrawRange(6, 12);
  source.userData.fullIndex = new Uint16BufferAttribute([0, 5, 1], 1);
  const press = x => ({ ...contact(mesh, [x, 0, 0]), radii: x < 0 ? [.006, .009] : [.017, .014] });
  const hidden = sample(mesh, [readField(press(.12))]);
  assert.deepEqual(hidden.index, source.index.array.slice(6, 18));
  assert.equal(hidden.before.length, source.attributes.position.count * 3);
  const loads = [press(-.04), press(.04)], fields = loads.map(readField);
  const surface = sample(mesh, fields), control = controller();
  control.apply(loads);
  const { index, drawRange, attributes: { position: p } } = mesh.geometry;
  assert.deepEqual(surface.index, index.array.slice(drawRange.start, drawRange.start + drawRange.count));
  assert.ok(drawRange.start > 0 && drawRange.start + drawRange.count < index.count);
  for (const i of surface.index) assert.ok(Math.abs(p.getX(i)) < .080001);
  for (const { point, a, b } of fields) {
    let samples = 0;
    for (let i = source.attributes.position.count; i < p.count; i++) {
      if (Math.hypot((p.getX(i) - point.x) / a, p.getY(i) / b) < .5 && p.getZ(i) < 0) samples++;
    }
    assert.ok(samples > 20);
  }
  control.dispose();
});

test('new skin blends reproduce the posed triangles, including unmoved transition vertices', () => {
  const geometry = new PlaneGeometry(.2, .2), { position } = geometry.attributes;
  const joints = [], weights = [], target = position.clone();
  for (let i = 0; i < 4; i++) {
    joints.push(...(i % 2 ? [0, 1, 2, 3] : [4, 5, 2, 3]));
    weights.push(121, 71, 45, 18);
    target.setZ(i, .018 * (i - 1));
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Uint8BufferAttribute(weights, 4, true));
  geometry.morphAttributes.position = [target];
  const mesh = new SkinnedMesh(geometry), parent = new Group();
  const bones = Array.from({ length: 6 }, () => new Bone());
  parent.add(mesh);
  mesh.add(...bones);
  mesh.bind(new Skeleton(bones));
  mesh.morphTargetInfluences[0] = .35;
  bones[0].rotation.y = .61;
  bones[4].rotation.y = -.37;
  bones[5].position.set(.015, .01, .005);
  parent.rotation.set(.3, -.6, .2);
  parent.scale.set(1.4, .9, 1.1);
  parent.position.set(.4, -.1, .2);
  parent.updateMatrixWorld(true);
  const world = i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
  const corners = Array.from({ length: 4 }, (_, i) => world(i));
  const center = corners[1].clone().lerp(corners[2], .5);
  const normal = corners[2].clone().sub(corners[0]).cross(corners[1].clone().sub(corners[0])).normalize();
  const surface = sample(mesh, [readField({ ...contact(mesh, center), normal })]);
  let moved = 0, still = 0;
  for (let i = 4; i < surface.points.length / 3; i++) {
    const p = new Vector3().fromArray(surface.before, 3 * i);
    if (p.distanceTo(center) < .015) {
      p.addScaledVector(normal, -.003).toArray(surface.points, 3 * i);
      moved++;
    } else still++;
  }
  assert.ok(moved && still);
  const posed = paint(surface);
  mesh.geometry = posed.geometry;
  const { uv, skinIndex, skinWeight } = mesh.geometry.attributes;
  let checkedBlend = false;
  for (let i = 4; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i), p = new Vector3();
    const barycentric = v >= u ? [v - u, u, 1 - v, 0] : [0, v, 1 - u, u - v];
    corners.forEach((corner, j) => p.addScaledVector(corner, barycentric[j]));
    close(p.distanceTo(new Vector3().fromArray(surface.before, 3 * i)), 0);
    close(world(i).distanceTo(new Vector3().fromArray(surface.points, 3 * i)), 0);
    const weights = [0, 1, 2, 3].map(k => skinWeight.getComponent(i, k));
    close(weights.reduce((a, b) => a + b), 1);
    if (u === .5 && v === .5) {
      const ids = weights.map((_, k) => skinIndex.getComponent(i, k));
      assert.deepEqual(ids, [0, 4, 2, 1]);
      close(weights[2], 90 / (121 + 121 + 90 + 71), 1 / 255);
      checkedBlend = true;
    }
  }
  assert.ok(checkedBlend);
  mesh.geometry = geometry;
  posed.geometry.dispose();
});
