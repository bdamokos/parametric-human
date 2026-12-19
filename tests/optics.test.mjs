import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Raycaster, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const find = (h, name) => h.lod[0].find(m => m.name === 'LOD0_' + name);
const close = (x, y, tolerance = 1e-6) => assert.ok(Math.abs(x - y) < tolerance, x + ' differs from ' + y);
const world = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

// Measure the actual black centre from the mesh.
function pupil(h, side) {
  const { position, color } = find(h, 'iris_' + side).geometry.attributes;
  let radius = 0;
  for (let i = 0; i < position.count; i++) {
    if (color.getX(i) + color.getY(i) + color.getZ(i) === 0) {
      radius = Math.max(radius, Math.hypot(position.getX(i), position.getY(i)));
    }
  }
  return radius / (h.meta.eyes.radius * Math.sin(h.meta.eyes.irisAngle));
}

test('pupil dilation is absolute per frame, bounded and isolated per figure', () => {
  const base = syntheticHuman(), source = base.scene.getObjectByName('LOD0_eyes').geometry;
  const count = source.index.count;
  const a = assembleHuman(base, { pupilSize: .32, pose: { pupilSize: .85 } });
  const b = assembleHuman(base);
  close(pupil(a, 'l'), .85);
  close(pupil(b, 'l'), .45);
  assert.equal(a.setPose({ pupilSize: .15 }).pupilSize, .15);
  close(pupil(a, 'r'), .15);
  a.setPose({});
  close(pupil(a, 'l'), .32);
  for (const bad of [NaN, '0.5', null, Infinity, .149, .851]) {
    const error = Number.isFinite(bad) ? RangeError : TypeError;
    assert.throws(() => a.setPose({ pupilSize: bad }), error);
    assert.throws(() => assembleHuman(base, { pupilSize: bad }), error);
  }
  const parts = a.lod[0].filter(m => /Human_(iris|cornea)/.test(m.material.name));
  const owned = new Set(parts.flatMap(m => [m.geometry, m.material, m.material.map, m.material.envMap].filter(Boolean)));
  let released = 0;
  for (const resource of owned) resource.addEventListener('dispose', () => released++);
  a.dispose();
  a.dispose();
  assert.equal(released, owned.size);
  assert.ok(parts.every(mesh => !mesh.parent));
  assert.equal(source.index.count, count);
  close(pupil(b, 'r'), .45);
  b.dispose();
});

// Test the optical path from just off the axis. An intact painted cap can
// conceal the new iris even if all added meshes are present and aligned.
function checkChamber(h, side) {
  const eye = h.bones['eye_' + side], pivot = eye.getWorldPosition(new Vector3());
  const forward = new Vector3(0, 1, 0).transformDirection(eye.matrixWorld);
  const lens = find(h, 'cornea_' + side), iris = find(h, 'iris_' + side);
  const radius = h.meta.eyes.radius * h.root.scale.x;
  close(world(lens, 0).distanceTo(pivot.clone().addScaledVector(forward, radius)), 0);
  for (const layer of [lens, iris]) {
    assert.equal(layer.parent, eye);
    for (let i = 0; i < layer.geometry.attributes.position.count; i++) {
      assert.ok(world(layer, i).distanceTo(pivot) <= radius + 1e-7, 'outside the fitted sphere');
    }
  }
  const ray = new Raycaster(lens.localToWorld(new Vector3(.00016, .00029, .04)), forward.negate());
  const hits = ray.intersectObjects([find(h, 'eyes'), iris, lens], false);
  assert.equal(hits[0]?.object.name, lens.name);
  assert.equal(hits[1]?.object.name, iris.name);
  assert.ok(hits[1].distance - hits[0].distance > .001);
  assert.ok(lens.material.transmission > .9 && lens.material.ior > 1 && lens.material.envMap);
  const { map } = iris.material, { uv } = iris.geometry.attributes;
  assert.ok(map?.isDataTexture && uv.count === iris.geometry.attributes.position.count);
  const start = 4 * map.image.width * Math.floor(map.image.height / 2);
  const row = map.image.data.subarray(start, start + 4 * map.image.width);
  assert.ok(new Set(row).size > 64, 'missing pigment variation around the iris');
}

// The distant mesh keeps the diffuse rings. Find the boundary between the
// dark pupil and the first pigmented row on the original spherical surface.
function painted(h, level) {
  const mesh = h.lod[level].find(m => m.material.name === 'Human_eyes');
  const { position, color } = mesh.geometry.attributes;
  const { l, radius, irisAngle } = h.meta.eyes;
  let dark = 0, light = Infinity;
  for (let i = 0; i < position.count; i++) {
    if (position.getX(i) <= 0 || position.getZ(i) <= l[2]) continue;
    const r = Math.hypot(position.getX(i) - l[0], position.getY(i) - l[1]);
    close(Math.hypot(r, position.getZ(i) - l[2]), radius);
    if (color.getX(i) < .01) dark = Math.max(dark, r);
    else light = Math.min(light, r);
  }
  return (light + dark) / (2 * radius * Math.sin(irisAngle));
}

// Find the two open ends of each strand without assuming a section count.
// Roots left on the transparent card float above the skin at oblique angles.
function checkRoots(h, mesh) {
  const { array } = mesh.geometry.index, edges = new Map(), loops = [];
  for (let k = 0; k < array.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = array[k + j], b = array[k + (j + 1) % 3];
    if (!edges.delete(b + ',' + a)) edges.set(a + ',' + b, [a, b]);
  }
  const next = new Map(edges.values());
  while (next.size) {
    const points = [];
    for (let i = next.keys().next().value; next.has(i);) {
      points.push(world(mesh, i));
      const j = next.get(i);
      next.delete(i);
      i = j;
    }
    const centre = points.reduce((v, p) => v.add(p), new Vector3()).divideScalar(points.length);
    loops.push({ centre, radius: centre.distanceTo(points[0]), gap: Infinity });
  }
  loops.sort((a, b) => a.radius - b.radius);
  const roots = loops.slice(loops.length / 2);
  assert.ok(roots.length > 10 && loops[roots.length - 1].radius < .25 * roots[0].radius, 'blunt tips');
  const sample = roots.filter((root, i) => i % Math.ceil(roots.length / 8) === 0);
  const triangle = new Triangle(), p = new Vector3();
  eachFace(find(h, 'body'), (face, box) => {
    for (const root of sample) {
      if (box.distanceToPoint(root.centre) > .001) continue;
      triangle.set(...face).closestPointToPoint(root.centre, p);
      root.gap = Math.min(root.gap, p.distanceTo(root.centre));
    }
  });
  assert.ok(sample.every(root => root.gap < .00015), 'detached brow roots');
}

function checkFeatures(h) {
  const margin = find(h, 'waterline'), lash = find(h, 'lash_fibres'), brow = find(h, 'brow_fibres');
  const snapshot = mesh => mesh.geometry.attributes.position.array.slice();
  const higher = (mesh, before, sign = 1) => {
    const p = mesh.geometry.attributes.position;
    let left = 0, right = 0;
    for (let i = 0; i < p.count; i++) {
      const dy = p.getY(i) - before[3 * i + 1];
      if (p.getX(i) > 0) left = Math.max(left, sign * dy);
      else right = Math.max(right, Math.abs(dy));
    }
    return { left, right };
  };
  h.setPose({});
  const wet = snapshot(margin), fringe = snapshot(lash), hair = snapshot(brow);
  h.setPose({ joints: { head: { yaw: 28, pitch: 12 } }, morphs: { blink_l: 1 } });
  for (const [mesh, before] of [[margin, wet], [lash, fringe]]) {
    const { left, right } = higher(mesh, before, -1);
    assert.ok(left > .007 && right < 1e-6, 'wink did not stay on one side');
  }
  h.setPose({ morphs: { expr_brow_raise: 1 } });
  assert.ok(higher(brow, hair).left > .002, 'brow fibres detached from the expression');
  checkRoots(h, brow);
  const down = { eyes: { pitch: 30 } };
  h.setPose(down);
  assert.ok(higher(margin, wet, -1).left > .001 && higher(lash, fringe, -1).left > .001);
  const lookedDown = snapshot(lash);
  h.setPose(down);
  assert.deepEqual(snapshot(lash), lookedDown);
  h.setPose({ eyes: { pitch: -25 } });
  assert.ok(higher(margin, wet).left > .0005);
  h.setPose({});
  assert.deepEqual(snapshot(margin), wet);
  assert.deepEqual(snapshot(brow), hair);
  h.setLOD(1);
  assert.ok([margin, lash, brow, find(h, 'iris_l'), find(h, 'cornea_l')].every(m => !m.visible));
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' keeps both chambers inside the fitted pivots and tracks the moving lids', async () => {
    const base = await loadHuman(join(folder, file));
    const low = assembleHuman(base, { quality: 'low' });
    assert.ok(!find(low, 'cornea_l') && !find(low, 'waterline'));
    for (const size of [.15, .85]) {
      low.setPose({ pupilSize: size });
      for (const level of [0, 1]) close(painted(low, level), size, .0001);
    }
    low.dispose();

    const morphs = { face_narrow: .4, height_delta: -.7 };
    for (const quality of ['standard', 'studio']) {
      const h = assembleHuman(base, { quality, morphs, irisHex: '#347570', heightScale: .92 });
      h.setPose({ eyes: { yaw: -35, pitch: 30 }, pupilSize: .85, joints: { head: { yaw: 27 } } });
      for (const side of ['l', 'r']) {
        checkChamber(h, side);
        close(pupil(h, side), .85);
      }
      close(painted(h, 1), .85, .0001);
      if (h.meta.appearance.quality !== 'low') {
        assert.ok(find(h, 'waterline')?.visible);
        if (quality === 'studio') checkFeatures(h);
        else assert.equal(find(h, 'lash_fibres'), undefined);
      }
      h.dispose();
    }
  });
}
