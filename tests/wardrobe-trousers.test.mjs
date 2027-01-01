import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Ray, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { createGarmentMotion } from 'parametric-human/solvers';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { motionPanels } from '../src/shared/cloth.mjs';
import { eachFace, firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const trousers = figure => motionPanels(figure).filter(panel => panel.kind === 'trousers');
const seated = { joints: {
  hip_l: { raise: 100, abduct: 8 }, hip_r: { raise: 100, abduct: 8 },
  knee_l: { flex: 110 }, knee_r: { flex: 110 },
} };

// Measure the outermost layer seen from the front. A reversed lap can
// otherwise pass the same topology, skin and motion checks.
function frontDepth(mesh, probes) {
  const result = probes.map(() => -Infinity), hit = new Vector3();
  const rays = probes.map(([x, y]) => new Ray(new Vector3(x, y, .5), new Vector3(0, 0, -1)));
  eachFace(mesh, (face, { min, max }) => {
    for (let i = 0; i < rays.length; i++) {
      const { x, y } = rays[i].origin;
      if (x < min.x || x > max.x || y < min.y || y > max.y) continue;
      if (rays[i].intersectTriangle(...face, false, hit)) result[i] = Math.max(result[i], hit.z);
    }
  });
  assert.ok(result.every(Number.isFinite), 'missing front panel');
  return result;
}

test('tailored flies change sides, jeans keep a left lap and the two legs break at different heights', () => {
  for (const family of ['male', 'female']) for (const style of ['jeans', 'pleated_trousers']) {
    const figure = assembleHuman(syntheticHuman({ family }), { wardrobe: [style] });
    try {
      const fly = figure.bones.spine_01.getWorldPosition(new Vector3()).y - .090;
      const probes = [[.012, fly], [-.012, fly]];
      for (let i = 0; i < 17; i++) for (const side of ['l', 'r']) {
        const foot = figure.bones['foot_' + side].getWorldPosition(new Vector3());
        probes.push([foot.x, foot.y + .060 + i * .005]);
      }
      for (const { mesh } of trousers(figure)) {
        const [left, right, ...ankles] = frontDepth(mesh, probes);
        const leftOver = style === 'jeans' || family === 'male';
        assert.ok((leftOver ? left - right : right - left) > .001, family + ' ' + style + ' fly');
        const deltas = [];
        for (let i = 0; i < ankles.length; i += 2) deltas.push(ankles[i] - ankles[i + 1]);
        assert.ok(Math.max(...deltas) > .003 && Math.min(...deltas) < -.003, 'mirrored ankle folds');
      }
    } finally { figure.dispose(); }
  }
});

// The wide cut at the top of a leg went round with the thigh. It stood out by up to 40 mm in front of
// the hips and at both sides when the feet pointed outwards, most of all late in a pregnancy.
test('trousers keep their outline round the hips when the thighs turn out or in', () => {
  const both = (joint, value) => ({ [joint + '_l']: value, [joint + '_r']: value }), v = new Vector3();
  for (const id of ['jeans', 'pleated_trousers', 'joggers']) {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [id] });
    const mesh = figure.lod[0].find(({ material }) => material.name === 'Garment_bottom');
    // How far the cloth reaches forward and outwards from the hip joint, by height in steps of 2 cm.
    const outline = twist => {
      figure.setPose({ joints: both('hip', { raise: 2, abduct: 15, twist }) });
      figure.root.updateMatrixWorld(true);
      const hip = figure.bones.thigh_l.getWorldPosition(new Vector3()), front = Array(13).fill(0), side = Array(13).fill(0);
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).sub(hip);
        const row = Math.round(-v.y / .02) + 3;
        if (v.x < -hip.x || !(row in front)) continue;
        front[row] = Math.max(front[row], v.z);
        side[row] = Math.max(side[row], v.x);
      }
      return { front, side };
    };
    try {
      const plain = outline(0);
      for (const twist of [-35, 12, 20, 40]) for (const [name, rows] of Object.entries(outline(twist))) rows.forEach((reach, row) => {
        const out = Math.round(1000 * (reach - plain[name][row]));
        assert.ok(out < 12, `${id}, thighs turned by ${twist} degrees: ${out} mm further out at the ${name}, ${2 * row - 6} cm below the hip joint`);
      });
    } finally { figure.dispose(); }
  }
});

// Shaded in the cut, cloth turned back at the thighs went dark in front between the legs, in some pictures
// of somebody who gets up from a squat with the feet apart and not in others.
test('trousers are shaded as they lie when raised thighs turn out', () => {
  const both = (joint, value) => ({ [joint + '_l']: value, [joint + '_r']: value }), move = new Matrix4(), blend = new Matrix4(), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (const id of ['jeans', 'dinner_trousers']) {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [id] });
    try {
      const mesh = figure.lod[0].find(({ material }) => material.name === 'Garment_bottom'), { index, attributes: { position, normal, skinIndex, skinWeight } } = mesh.geometry, { bones, boneInverses } = mesh.skeleton;
      for (const raise of [45, 60, 75]) {
        figure.setPose({ joints: { ...both('hip', { raise, abduct: 35, twist: 45 }), ...both('knee', { flex: raise + 20 }) } });
        figure.root.updateMatrixWorld(true);
        const at = Array.from({ length: position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)), lies = at.map(() => new Vector3());
        for (let i = 0; i < index.count; i += 3) {
          const corners = [0, 1, 2].map(k => index.getX(i + k)), [p, q, r] = corners.map(k => at[k]);
          b.subVectors(q, p).cross(c.subVectors(r, p));
          for (const k of corners) lies[k].add(b);
        }
        const hips = figure.bones.thigh_l.getWorldPosition(new Vector3()).lerp(figure.bones.thigh_r.getWorldPosition(c), .5);
        let seen = 0, wrong = 0;
        for (let i = 0; i < position.count; i++) {
          a.copy(at[i]).sub(hips);
          if (Math.abs(a.x) > .1 || a.y > 0 || a.y < -.18 || a.z < .05) continue;
          blend.elements.fill(0);
          for (let k = 0; k < 4; k++) {
            const bone = skinIndex.getComponent(i, k), weight = skinWeight.getComponent(i, k);
            move.multiplyMatrices(bones[bone].matrixWorld, boneInverses[bone]).elements.forEach((value, n) => { blend.elements[n] += weight * value; });
          }
          seen++;
          if (a.fromBufferAttribute(normal, i).transformDirection(blend).angleTo(lies[i]) > Math.PI / 3) wrong++;
        }
        assert.ok(seen > 500 && wrong < .01 * seen, `${id}, thighs raised by ${raise} degrees: ${wrong} of ${seen} stitches between the legs are shaded as if they faced another way`);
      }
    } finally { figure.dispose(); }
  }
});

// The pressed crease stood up like a fin, 6 mm high, along the top of a thigh that lies turned out.
test('a pressed crease lies flat on the thighs of somebody who sits cross-legged', () => {
  const v = new Vector3(), side = new Vector3(), up = new Vector3(0, 1, 0);
  for (const id of ['pleated_trousers', 'dinner_trousers']) {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [id] });
    try {
      createFloorPosture(figure, { posture: 'cross_legged', age: 30 }).pose();
      figure.root.updateMatrixWorld(true);
      const mesh = figure.lod[0].find(({ material }) => material.name === 'Garment_bottom'), { index, attributes: { position } } = mesh.geometry;
      const hip = figure.bones.thigh_l.getWorldPosition(new Vector3()), along = figure.bones.calf_l.getWorldPosition(new Vector3()).sub(hip), cut = .6 * along.length();
      side.crossVectors(along.normalize(), up).normalize();
      const over = new Vector3().crossVectors(side, along);
      const at = Array.from({ length: position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(hip)), far = at.map(p => p.dot(along) - cut);
      // A section through the cloth at 60 % of the thigh, in steps of 5 degrees over its top.
      const ring = Array(25).fill(0);
      for (let i = 0; i < index.count; i++) {
        const a = index.getX(i), b = index.getX(i % 3 < 2 ? i + 1 : i - 2);
        if (far[a] > 0 === far[b] > 0) continue;
        v.lerpVectors(at[a], at[b], far[a] / (far[a] - far[b]));
        const x = v.dot(side), y = v.dot(over), step = Math.round(Math.atan2(x, y) * 36 / Math.PI) + 12;
        if (step in ring) ring[step] = Math.max(ring[step], Math.hypot(x, y));
      }
      for (let i = 2; i < 23; i++) {
        const ridge = Math.round(10000 * (ring[i] - (ring[i - 2] + ring[i + 2]) / 2)) / 10;
        assert.ok(ring[i] && ridge < 3, `${id}: a ridge of ${ridge} mm, ${5 * i - 60} degrees from the top of the thigh`);
      }
    } finally { figure.dispose(); }
  }
});

// Follow the connected cloth, leaving separate pocket facings, buttons
// and stitching out of the edge count. An unsewn fork adds a fourth rim.
function openings({ index, attributes: { position } }) {
  const links = Array.from({ length: position.count }, () => new Set());
  const edge = new Map(), count = position.count;
  for (let i = 0; i < index.count; i += 3) for (let k = 0; k < 3; k++) {
    const a = index.getX(i + k), b = index.getX(i + (k + 1) % 3);
    links[a].add(b);
    const key = Math.min(a, b) * count + Math.max(a, b);
    if (!edge.has(key)) edge.set(key, a);
    else {
      assert.equal(edge.get(key), b, 'reversed face or non-manifold seam');
      edge.set(key, -1);
    }
  }
  const cloth = new Set([index.getX(0)]);
  for (const i of cloth) for (const j of links[i]) cloth.add(j);
  const boundary = new Map();
  for (const [key, a] of edge) if (cloth.has(a)) {
    const b = Math.floor(key / count) + key % count - a;
    assert.ok(!boundary.has(a), 'branch in a cut edge');
    boundary.set(a, b);
  }
  const rims = [];
  while (boundary.size) {
    const start = boundary.keys().next().value, loop = [];
    let i = start;
    do {
      loop.push(i);
      const next = boundary.get(i);
      assert.ok(boundary.delete(i), 'open seam');
      i = next;
    } while (i !== start);
    rims.push(loop);
  }
  return rims;
}

test('trousers form one continuous rise with a waist and two distinct leg openings', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_trousers'] });
  release(figure);
  for (const { mesh } of trousers(figure)) {
    const { position } = mesh.geometry.attributes;
    const rims = openings(mesh.geometry);
    assert.equal(rims.length, 3);
    for (const sign of [-1, 1]) {
      assert.ok(rims.some(ring => ring.every(i => position.getY(i) < .20 && sign * position.getX(i) > 0)));
    }
  }
});

function reachesSkin(figure, level, point, direction) {
  const mesh = figure.lod[level].find(m => m.material.name === contract.asset.materials.skin);
  const { index } = mesh.geometry, ray = new Ray(point, direction);
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
  const read = (i, p) => mesh.getVertexPosition(index.getX(i), p).applyMatrix4(mesh.matrixWorld);
  for (let k = 0; k < index.count; k += 3) {
    if (ray.intersectTriangle(read(k, a), read(k + 1, b), read(k + 2, c), false, hit)
      && hit.distanceTo(point) < .074) return true;
  }
  return false;
}

test('each cuff follows its knee, stays over visible ankle skin and resets on pose or LOD changes', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['jeans'] });
  release(figure);
  const motion = createGarmentMotion(figure);
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const { mesh } = trousers(figure).find(panel => panel.mesh.visible);
    const { position, metalness } = mesh.geometry.attributes;
    assert.ok(metalness.array.some(n => n > .5) && metalness.array.some(n => !n));
    const hidden = trousers(figure).find(panel => !panel.mesh.visible).mesh.geometry.attributes.position;
    function travel(pose) {
      figure.setPose(pose);
      const rest = position.array.slice(), other = hidden.array.slice(), lift = [0, 0];
      motion.settle();
      assert.deepEqual(hidden.array, other);
      for (let i = 0; i < position.count; i++) {
        const j = position.getX(i) > 0 ? 0 : 1;
        const dy = position.getY(i) - rest[3 * i + 1];
        if (rest[3 * i + 1] > .40) assert.equal(dy, 0, 'cuff motion moved the thigh');
        lift[j] = Math.max(lift[j], dy);
      }
      const moved = position.array.slice();
      motion.step(1 / 60);
      assert.deepEqual(position.array, moved, 'cuff accumulated drift');
      return lift;
    }
    const standing = travel({});
    assert.deepEqual(standing, [0, 0]);
    // The tongue lifts only the front of the flexed ankle, even with
    // the knee straight. Pulling the whole cuff would expose the heel.
    const straight = position.array.slice();
    const [toe, other] = travel({ joints: { ankle_l: { flex: -24 } } });
    assert.ok(toe > .020 && toe < .060 && other === 0);
    let heels = 0;
    for (let i = 0; i < position.count; i++) {
      if (straight[3 * i] > 0 && straight[3 * i + 1] < .20 && straight[3 * i + 2] < -.040) {
        assert.equal(position.getY(i), straight[3 * i + 1]);
        heels++;
      }
    }
    assert.ok(heels > 0);
    const [step, planted] = travel({ joints: { knee_l: { flex: 41 } } });
    assert.ok(step > .003 && step < .014 && planted === 0);
    for (const lift of travel(seated)) assert.ok(lift > step && lift < .040);
    const body = figure.lod[level].find(m => m.material.name === contract.asset.materials.skin);
    const crossing = firstCrossing([body], [mesh], { includeB: (_, ids) => ids.some(i => position.getY(i) < .28) });
    assert.ok(!crossing, 'calf protrudes through the raised cuff');
    for (const side of ['l', 'r']) {
      const ankle = figure.bones['foot_' + side].getWorldPosition(new Vector3());
      const axis = figure.bones['calf_' + side].getWorldPosition(new Vector3()).sub(ankle).normalize();
      const around = new Vector3(1, 0, 0).projectOnPlane(axis).normalize();
      const point = ankle.addScaledVector(axis, .045);
      for (let i = 0; i < 8; i++) {
        assert.ok(reachesSkin(figure, level, point, around), 'hidden skin exposed below the hem');
        around.applyAxisAngle(axis, Math.PI / 4);
      }
    }
    assert.deepEqual(travel({}), standing);
  }
});
