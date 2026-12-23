import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';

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
  for (const id of ['blazer', 'dinner_jacket', 'denim_jacket', 'oxford_shirt', 'henley', 'shift_dress']) {
    const figure = assembleHuman(source, { wardrobe: [id], level: 'crowd' });
    figure.setLOD(1);
    figure.root.updateMatrixWorld(true);
    for (const { share, seen } of backs(figure)) if (seen > 150) {
      if (process.env.SAY) console.log(id, seen, (100 * share).toFixed(1));
      assert.ok(share < .12, `${id}: ${(100 * share).toFixed(1)} % of a piece shows its back`);
    }
    figure.dispose();
  }
});
