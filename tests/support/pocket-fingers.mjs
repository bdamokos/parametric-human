import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { eachFace } from './clearance.mjs';

// How far the fingers and knuckles come through the cloth of the pocket, seen
// along the back of the hand. Skin with no cloth over it counts as out.
export function outside(figure, side, level, depth = 1) {
  figure.root.updateMatrixWorld(true);
  const s = side[0], at = name => figure.bones[name + '_' + s].getWorldPosition(new Vector3());
  const along = at('middle_01').sub(at('hand')), length = along.length();
  along.normalize();
  const out = at('index_01').sub(at('pinky_01')).cross(along).multiplyScalar(s === 'l' ? 1 : -1).normalize(), across = along.clone().cross(out);
  const flat = p => [p.dot(across), p.dot(along), p.dot(out)], cell = .01, bins = new Map();
  const patch = figure.lod[level].find(mesh => mesh.name.startsWith('Pocket_') && /_(both|[lr])$/.exec(mesh.name)[1][0].replace('b', s) === s);
  assert.ok(patch, 'no open pocket on the ' + side);
  eachFace(patch, face => {
    const f = face.map(flat), [u, v] = [0, 1].map(a => f.map(p => Math.floor(p[a] / cell)));
    for (let i = Math.min(...u); i <= Math.max(...u); i++) for (let j = Math.min(...v); j <= Math.max(...v); j++) {
      const key = i + '_' + j;
      bins.set(key, [...bins.get(key) ?? [], f]);
    }
  });
  const skin = figure.lod[level].find(mesh => mesh.material.name === 'Human_skin'), { skinIndex, skinWeight, position } = skin.geometry.attributes;
  const digits = skin.skeleton.bones.map(bone => /^(index|middle|ring|pinky)_/.test(bone.name) && bone.name.endsWith('_' + s));
  const used = new Set(skin.geometry.index.array), root = at('hand').dot(along), p = new Vector3();
  let worst = -Infinity, seen = 0;
  for (let i = 0; i < position.count; i++) {
    if (!used.has(i) || ![0, 1, 2, 3].some(k => digits[skinIndex.getComponent(i, k)] && skinWeight.getComponent(i, k) > .3)) continue;
    const [x, y, z] = flat(skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld));
    // The knuckles can stand in the mouth, and above it on the way in.
    if (y < root + (.8 + 2.6 * (1 - depth)) * length) continue;
    let top = -Infinity;
    for (const [a, b, c] of bins.get(Math.floor(x / cell) + '_' + Math.floor(y / cell)) ?? []) {
      const bu = b[0] - a[0], bv = b[1] - a[1], cu = c[0] - a[0], cv = c[1] - a[1], det = bu * cv - cu * bv;
      if (Math.abs(det) < 1e-13) continue;
      const v = ((x - a[0]) * cv - cu * (y - a[1])) / det, w = (bu * (y - a[1]) - (x - a[0]) * bv) / det;
      if (v >= -1e-3 && w >= -1e-3 && v + w <= 1.001) top = Math.max(top, a[2] + v * (b[2] - a[2]) + w * (c[2] - a[2]));
    }
    seen++;
    worst = Math.max(worst, z - top);
  }
  assert.ok(seen > 40, 'only ' + seen + ' points of the fingers found');
  return worst;
}
