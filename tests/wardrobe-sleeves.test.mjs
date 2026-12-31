import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion } from 'parametric-human/solvers';
import { worldPoint } from '../src/math.mjs';
import { motionPanels } from '../src/shared/cloth.mjs';
import { sleevePattern } from '../src/wardrobe/sleeve-pattern.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES;
const without = name => !folder ? 'Set HUMAN_BASES' : !existsSync(join(folder, name + '.glb')) && 'no ' + name + '.glb';

function cutSleeve(scene, level, side, long, weave) {
  const body = scene.getObjectByName('LOD' + level + '_body'), { skeleton } = body;
  const bones = Object.fromEntries(skeleton.bones.map(b => [b.name, b]));
  const shoulder = bones['upperarm_' + side], start = worldPoint(shoulder);
  const elbow = worldPoint(bones['lowerarm_' + side]), hand = worldPoint(bones['hand_' + side]);
  const spec = { long, sleeve: long ? .8 : .59, weave };
  const axis = long ? hand.sub(elbow) : elbow.clone().sub(start);
  const cut = (long ? elbow : start).clone().addScaledVector(axis, spec.sleeve);
  axis.normalize();
  const points = [], indices = [], cuff = new Set();
  function vertex(p, skin, d) {
    assert.ok(d >= 0);
    assert.ok(skin.length <= 4 && skin.every(([i, w]) => skeleton.bones[i] && w >= 0));
    assert.ok(Math.abs(skin.reduce((sum, [, w]) => sum + w, 0) - 1) < 1e-6);
    if (!d) cuff.add(points.length);
    return points.push(p) - 1;
  }
  const n = level ? 24 : 48;
  const rim = Array.from({ length: n }, (_, j) => {
    const a = 2 * Math.PI * j / n, c = Math.cos(a);
    const p = start.clone().add(new Vector3(Math.sign(start.x) * (.005 + .026 * c),
      .09 * c - .03, .10 * Math.sin(a)));
    const skin = [[skeleton.bones.indexOf(shoulder), 1]];
    return { id: vertex(p, skin, .20), p, skin };
  });
  sleevePattern({ figure: { bones, skeleton }, body, side, spec, level, rim, vertex, indices });
  return { points, indices, cuff, n, cut, axis };
}

// Test the sewn tube before the colour cuts subdivide its triangles.
// An unshared armhole or a reversed strip can split open under skinning.
test('both sleeves share the armhole and turn in at the cut without opening a seam', () => {
  const { scene } = syntheticHuman();
  const shapes = [[false], [true], [true, 'cashmere']];
  for (const level of [0, 1]) for (const side of ['l', 'r']) for (const [long, weave] of shapes) {
    const { points, indices, cuff, n, cut, axis } = cutSleeve(scene, level, side, long, weave);
    const edges = new Map();
    for (let k = 0; k < indices.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = indices[k + j], b = indices[k + (j + 1) % 3];
      const key = a * points.length + b;
      assert.ok(!edges.has(key) && a !== b, 'repeated directed edge');
      edges.set(key, [a, b]);
    }
    let seam = 0, opening = 0;
    for (const [a, b] of edges.values()) {
      if (edges.has(b * points.length + a)) continue;
      if (a < n && b < n) { seam++; continue; }
      assert.ok(cuff.has(a) && cuff.has(b), 'unexpected hole');
      const p = points[a].clone().sub(cut), q = points[b].clone().sub(cut);
      assert.ok(Math.abs(p.dot(axis)) < 1e-6, 'uneven cuff length');
      assert.ok(p.length() > (long ? .035 : .045), 'cuff inside the arm');
      assert.ok(p.cross(q).dot(axis) < 0, 'inside-out sleeve');
      opening++;
    }
    assert.equal(seam, n);
    assert.equal(opening, cuff.size);
    assert.ok(opening >= n, 'cuff has lost sections');
  }
});

test('folds break differently on each arm but leave the cut symmetric and repeatable', () => {
  const { scene } = syntheticHuman();
  for (const long of [false, true]) {
    const { points, cuff } = cutSleeve(scene, 0, 'l', long);
    const right = cutSleeve(scene, 0, 'r', long).points;
    const repeated = cutSleeve(scene, 0, 'l', long).points;
    let distinct = 0;
    for (const [i, p] of points.entries()) {
      assert.ok(p.equals(repeated[i]), 'fold moved between identical fittings');
      const q = right[i], distance = Math.hypot(p.x + q.x, p.y - q.y, p.z - q.z);
      if (cuff.has(i)) assert.ok(distance < 1e-6, 'unmatched cuffs');
      if (distance > .0015) distinct++;
    }
    assert.ok(distinct > points.length * .025, 'folds mirror each other');
  }
});

test('a cuff draws back along its own posed forearm and releases without drift', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['breton'] });
  release(figure);
  const motion = createGarmentMotion(figure);
  const bend = { elbow_l: { flex: 105 } }, reach = { shoulder_l: { raise: 150 } };
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const { mesh, data } = motionPanels(figure).find(p => p.kind === 'sleeve' && p.mesh.visible);
    const { position } = mesh.geometry.attributes;
    const { axis, elbow, cuff } = data.find(d => d.side === 'l');
    const edge = [];
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i).sub(elbow);
      if (Math.abs(p.dot(axis) - cuff) < 1e-5) edge.push(i);
    }
    assert.ok(edge.length > 10);
    function travel(joints) {
      figure.setPose({ root: { yaw: .8, pitch: .2 }, joints });
      const back = worldPoint(figure.bones.lowerarm_l).sub(worldPoint(figure.bones.hand_l)).normalize();
      const point = i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
      const before = edge.map(point), base = position.array.slice();
      motion.settle();
      const distance = point(edge[0]).sub(before[0]).dot(back);
      motion.step(1 / 60);
      for (const [j, i] of edge.entries()) {
        assert.ok(point(i).sub(before[j]).addScaledVector(back, -distance).length() < 1e-6);
      }
      for (let i = 0; i < position.count; i++) {
        // The raised arm draws in the loose cloth below it, and the body lets
        // it out again. Past the middle of the back the trunk stays put.
        const x = base[3 * i], moved = x < .25 && new Vector3().fromBufferAttribute(position, i).distanceTo(new Vector3().fromArray(base, 3 * i));
        assert.ok(!moved || x > -.25 && joints.shoulder_l && moved < (x > -.02 ? .006 : 1e-4), 'the trunk or the opposite arm moved');
      }
      motion.reset();
      assert.deepEqual(position.array, base);
      return distance;
    }
    assert.ok(Math.abs(travel({})) < 1e-6);
    const bent = travel(bend), raised = travel(reach), both = travel({ ...bend, ...reach });
    assert.ok(bent > .001 && raised > .001);
    assert.ok(both > Math.max(bent, raised) && both < .020);
  }
});

test('the shirt edge and blazer fastenings travel with the jacket cuff', () => {
  const figure = assembleHuman(syntheticHuman(), { level: { name: 'crowd', motion: 'settled' }, wardrobe: ['blazer', 'oxford_shirt'] });
  release(figure);
  const motion = createGarmentMotion(figure);
  figure.setPose({ joints: { shoulder_r: { raise: 140 }, elbow_r: { flex: 10 } } });
  const { data } = motionPanels(figure).find(p => p.kind === 'sleeve');
  const { elbow, axis, cuff } = data.find(d => d.side === 'r');
  const centre = elbow.clone().addScaledVector(axis, cuff);
  for (const [level, meshes] of figure.lod.entries()) {
    figure.setLOD(level);
    // Include all the sewn pieces, even if a trim was inadvertently
    // left out of the motion registry.
    const edge = [];
    for (const mesh of meshes.filter(m => m.material.name.startsWith('Garment_'))) {
      const { position } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        const p = new Vector3().fromBufferAttribute(position, i);
        if (p.distanceTo(centre) < .095 && p.clone().sub(centre).dot(axis) >= -.025) edge.push({ position, i, p });
      }
    }
    assert.ok(edge.some(({ p }) => p.clone().sub(centre).dot(axis) > .005), 'missing shirt edge');
    motion.settle();
    const shift = ({ position, i, p }) => new Vector3().fromBufferAttribute(position, i).sub(p);
    const travel = shift(edge[0]);
    assert.ok(travel.dot(axis) < -.025, 'a raised arm leaves the cuff at the wrist');
    for (const point of edge) assert.ok(shift(point).distanceTo(travel) < 1e-6, 'cuff layers separated');
    motion.reset();
  }
});

// Catches batting that begins all at once on the arm, with a ledge across the front
// of the shoulder: 58 degrees from one face to the next.
for (const id of ['bomber_jacket', 'puffer_jacket']) test('the padding of a ' + id + ' runs smoothly over the shoulder', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: [id] }), mesh = figure.lod[0].find(m => m.material.name === 'Garment_outerwear');
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes, index = mesh.geometry.index.array, arm = mesh.skeleton.bones.map(b => /^upperarm/.test(b.name));
  const onArm = i => [0, 1, 2, 3].reduce((sum, j) => sum + (arm[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) > .3;
  const shoulder = worldPoint(figure.bones.upperarm_l), down = worldPoint(figure.bones.lowerarm_l).sub(shoulder).normalize(), edges = new Map();
  let bent = 0, seen = 0;
  for (let k = 0; k < index.length; k += 3) {
    const face = Array.from(index.subarray(k, k + 3));
    if (!face.every(onArm)) continue;
    const [a, b, c] = face.map(i => new Vector3().fromBufferAttribute(position, i)), normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const at = a.add(b).add(c).divideScalar(3).sub(shoulder);
    if (normal.z < .4 || at.length() > .13 || at.dot(down) < -.02) continue;
    for (let j = 0; j < 3; j++) {
      const edge = [face[j], face[(j + 1) % 3]].sort((a, b) => a - b).join();
      if (edges.has(edge)) { bent = Math.max(bent, edges.get(edge).angleTo(normal)); seen++; }
      edges.set(edge, normal);
    }
  }
  assert.ok(seen > 500, 'the front of the shoulder was not found');
  assert.ok(bent < 40 * Math.PI / 180, `a ledge of ${(bent * 180 / Math.PI).toFixed(0)} degrees`);
  figure.dispose();
});

// A sleeve below .35 is cut round the arm. That cut counted the bent forearm as covered, and forearms and hands wore gloves.
for (const variant of ['female', 'male']) test(variant + ' has bare forearms below a cap sleeve', { skip: without(variant + '_base') }, async () => {
  const base = await loadHuman(join(folder, variant + '_base.glb'));
  for (const sleeve of [.21, .34]) {
    const human = assembleHuman(base, { wardrobe: [{ id: 'basic_top', sleeve }] });
    for (const level of [0, 1]) {
      const { geometry: { attributes: { skinIndex, skinWeight } }, skeleton } = human.lod[level].find(mesh => mesh.material.name === 'Garment_top');
      const below = new Set(), points = [];
      for (const side of 'lr') human.bones['lowerarm_' + side].traverse(bone => below.add(skeleton.bones.indexOf(bone)));
      for (let i = 0; i < skinIndex.count; i++) if ([0, 1, 2, 3].reduce((sum, k) => sum + skinWeight.getComponent(i, k) * below.has(skinIndex.getComponent(i, k)), 0) > .5) points.push(i);
      assert.equal(points.length, 0, `points of a sleeve of ${sleeve} that move with the forearm, LOD${level}`);
    }
    human.dispose();
  }
});
