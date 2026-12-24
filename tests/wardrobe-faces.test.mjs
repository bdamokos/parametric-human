import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Color, MathUtils, Ray, Sphere, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { worldPoint } from '../src/math.mjs';
import { eachFace } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES, step = .004, size = 520;

// How much of each garment shows the back of its triangles, seen from all
// round and from a little above.
function backs(figure) {
  const p = new Vector3(), seen = new Map();
  const meshes = figure.lod[1].filter(mesh => mesh.visible).map(mesh => {
    const points = Float64Array.from({ length: 3 * mesh.geometry.attributes.position.count });
    for (let i = 0; i < points.length; i += 3) mesh.getVertexPosition(i / 3, p).applyMatrix4(mesh.matrixWorld).toArray(points, i);
    return { mesh, points, index: mesh.geometry.index.array };
  });
  for (let view = 0; view < 6; view++) {
    const turn = view * Math.PI / 3 + .2, back = new Vector3(Math.sin(turn), .3, Math.cos(turn)).normalize();
    const right = new Vector3(0, 1, 0).cross(back).normalize(), up = back.clone().cross(right);
    const depth = new Float64Array(size * size).fill(-Infinity), front = new Int8Array(size * size), owner = new Int16Array(size * size).fill(-1);
    for (const [m, { points, index }] of meshes.entries()) {
      const flat = points.slice();
      for (let i = 0; i < flat.length; i += 3) {
        p.fromArray(points, i);
        flat[i] = p.dot(right) / step + size / 2;
        flat[i + 1] = p.dot(up) / step + 40;
        flat[i + 2] = p.dot(back);
      }
      for (let k = 0; k < index.length; k += 3) {
        const [a, b, c] = [3 * index[k], 3 * index[k + 1], 3 * index[k + 2]];
        const ux = flat[b] - flat[a], uy = flat[b + 1] - flat[a + 1], vx = flat[c] - flat[a], vy = flat[c + 1] - flat[a + 1], area = ux * vy - vx * uy;
        if (!area) continue;
        const range = j => [Math.max(0, Math.ceil(Math.min(flat[a + j], flat[b + j], flat[c + j]))), Math.min(size - 1, Math.floor(Math.max(flat[a + j], flat[b + j], flat[c + j])))];
        const [x0, x1] = range(0), [y0, y1] = range(1);
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const s = ((x - flat[a]) * vy - vx * (y - flat[a + 1])) / area, t = (ux * (y - flat[a + 1]) - (x - flat[a]) * uy) / area;
          if (s < 0 || t < 0 || s + t > 1) continue;
          const z = flat[a + 2] + s * (flat[b + 2] - flat[a + 2]) + t * (flat[c + 2] - flat[a + 2]), at = y * size + x;
          if (z <= depth[at]) continue;
          depth[at] = z;
          front[at] = area > 0;
          owner[at] = m;
        }
      }
    }
    for (let at = 0; at < owner.length; at++) if (owner[at] >= 0) {
      const { mesh } = meshes[owner[at]], sum = seen.get(mesh) ?? seen.set(mesh, [0, 0]).get(mesh);
      sum[front[at]]++;
    }
  }
  return [...seen].filter(([mesh]) => /^Garment_(top|outerwear)/.test(mesh.material.name)).map(([, [away, towards]]) => ({ share: away / (away + towards), seen: away + towards }));
}

// An engine that draws one side of a triangle leaves holes where a collar, a
// lapel or a pocket is sewn on inside out.
test('collars, lapels, bands and pockets show their outer side', { skip: !folder }, async () => {
  const source = await loadHuman(join(folder, 'female_base.glb'));
  for (const id of ['blazer', 'dinner_jacket', 'denim_jacket', 'field_jacket', 'oxford_shirt', 'henley', 'shift_dress']) {
    const figure = assembleHuman(source, { wardrobe: [id], level: 'crowd' });
    figure.setLOD(1);
    figure.root.updateMatrixWorld(true);
    for (const { share, seen } of backs(figure)) if (seen > 150)
      assert.ok(share < .06, `${id}: ${(100 * share).toFixed(1)} % of a piece shows its back`);
    figure.dispose();
  }
});

// On a deep chest the neckline lies far outside the neck. A collar that ends
// above it leaves a hole, through which one sees its foot from outside.
test('the folded collar of a turtleneck reaches the sweater on every chest', { skip: !folder }, async () => {
  const deep = { proportions: { neck: { height: .90, width: 1.14, depth: 1.14 }, shoulders: { width: .72 }, chest: { height: .77, width: 1.27, depth: 1.38 } }, morphs: { weight: 1, body_fat_soft: 1 } };
  const ray = new Ray(), hit = new Vector3(), dye = new Color();
  for (const family of ['female', 'male']) for (const body of [{ build: 'athletic' }, deep]) {
    const source = await loadHuman(join(folder, family + '_base.glb'));
    const figure = assembleHuman(source, { ...body, wardrobe: [{ id: 'rib_turtleneck', color: '#ffffff', trim: '#ff0000' }], level: 'live' });
    const neck = worldPoint(figure.bones.neck_01);
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      figure.root.updateMatrixWorld(true);
      const collar = [], others = [];
      for (const mesh of meshes) eachFace(mesh, ([a, b, c], _, ids) => {
        const ball = new Sphere().setFromPoints([a, b, c]);
        if (ball.center.distanceTo(neck) > .30) return;
        // The foot is a shade of red that the seams do not have.
        const foot = /^Garment_top/.test(mesh.material.name) && ids.every(i => (dye.fromBufferAttribute(mesh.geometry.attributes.color, i), dye.g < .01 && Math.abs(dye.r - .69) < .03));
        (foot ? collar : others).push({ ball, corners: [a.clone(), b.clone(), c.clone()] });
      });
      let feet = 0, all = 0;
      for (let turn = 0; turn < 360; turn += 10) for (const rise of [0, 20]) {
        const [a, e] = [turn, rise].map(MathUtils.degToRad), out = new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
        for (let y = -.08; y <= .04; y += .004, all++) {
          ray.origin.set(neck.x, neck.y + y, neck.z).addScaledVector(out, .5);
          ray.direction.copy(out).negate();
          // Over the near rim one may look down at the foot on the far side.
          const nearest = (list, near) => Math.min(near, ...list.map(({ ball, corners }) => ray.intersectsSphere(ball) && ray.intersectTriangle(...corners, false, hit) ? hit.distanceTo(ray.origin) : Infinity));
          const foot = nearest(collar, .5);
          if (foot < .5 && nearest(others, foot) === foot) feet++;
        }
      }
      assert.ok(feet < .004 * all, `${family} ${body.build ?? 'deep chest'} level ${level}: ${feet} of ${all} looks meet the foot of the collar`);
    }
    figure.dispose();
  }
});
