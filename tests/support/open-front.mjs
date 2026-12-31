// What a viewer sees of a top under an open coat, from `turn` degrees to the
// wearer's left: how much of it lies outside the coat, in cm², how long the edges
// are where a part of it was left out, in cm, and how much of the inside of the
// coat shows right beside it up to the neck, in cm².
import { FrontSide } from 'three';
import { placed } from './showing.mjs';

const step = .003, wide = 480, high = 680;

export function sight(human, turn, level = 0) {
  const c = Math.cos(turn * Math.PI / 180), s = Math.sin(turn * Math.PI / 180), layers = {};
  human.root.updateMatrixWorld(true);
  const meshes = human.lod[level].filter(m => m.isMesh && m.visible && /^(Garment_|Human_skin)/.test(m.material.name)).map(mesh => {
    const at = placed(mesh);
    for (let i = 0; i < at.length; i += 3) at.set([(c * at[i] - s * at[i + 2]) / step + wide / 2, at[i + 1] / step, s * at[i] + c * at[i + 2]], i);
    return { mesh, at };
  });
  const all = new Float32Array(wide * high).fill(-9), what = new Uint8Array(wide * high);
  for (const { mesh: { geometry: { index, drawRange }, material: { name, side } }, at } of meshes) {
    const depth = layers[name] ??= new Float32Array(wide * high).fill(-9);
    for (let k = 0; k < Math.min(index.count, drawRange.count); k += 3) {
      const [a, b, d] = [0, 1, 2].map(j => 3 * index.getX(k + j)), ax = at[a], ay = at[a + 1], bx = at[b] - ax, by = at[b + 1] - ay, cx = at[d] - ax, cy = at[d + 1] - ay, area = bx * cy - by * cx;
      if (!area || side === FrontSide && area < 0) continue;
      for (let y = Math.max(0, Math.ceil(ay + Math.min(0, by, cy))); y <= Math.min(high - 1, ay + Math.max(0, by, cy)); y++) for (let x = Math.max(0, Math.ceil(ax + Math.min(0, bx, cx))); x <= Math.min(wide - 1, ax + Math.max(0, bx, cx)); x++) {
        const u = ((x - ax) * cy - (y - ay) * cx) / area, v = (bx * (y - ay) - by * (x - ax)) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = at[a + 2] + u * (at[b + 2] - at[a + 2]) + v * (at[d + 2] - at[a + 2]), i = y * wide + x;
        if (z > all[i]) {
          all[i] = z;
          what[i] = name === 'Garment_top' ? 1 : name === 'Garment_outerwear' && area < 0 ? 2 : 3;
        }
        // The outer side of the coat alone: its lining stands behind the top.
        if (name !== 'Garment_outerwear' || area > 0) depth[i] = Math.max(depth[i], z);
      }
    }
  }
  let through = 0, cut = 0;
  const { Garment_outerwear: coat, Garment_top: top } = layers;
  for (let i = 0; i < all.length; i++) if (top[i] > coat[i] && top[i] < coat[i] + .03 && top[i] === all[i]) through += step * step * 1e4;
  for (const { mesh: { geometry: { index, attributes, userData: { fullIndex } }, material: { name } }, at } of meshes) {
    if (name !== 'Garment_top' || !fullIndex) continue;
    const { count } = attributes.position, shown = edges(index.array, count), whole = edges(fullIndex.array, count);
    for (const [key, n] of shown) {
      if (n > 1 || whole.get(key) < 2) continue;
      const a = 3 * Math.floor(key / count), b = 3 * (key % count), x = (at[a] + at[b]) / 2, y = (at[a + 1] + at[b + 1]) / 2, z = (at[a + 2] + at[b + 2]) / 2;
      const i = Math.round(y) * wide + Math.round(x);
      if (all[i] < z + .003) cut += Math.hypot(at[a] - at[b], at[a + 1] - at[b + 1]) * step * 100;
    }
  }
  let lining = 0;
  const neck = human.bones.neck_01.matrixWorld.elements[13] / step - 10;
  for (let y = 0; y < neck; y++) for (const way of [1, -1]) {
    for (let n = 1, x = way > 0 ? 0 : wide - 1; n < wide; n++, x += way) {
      const i = y * wide + x;
      if (what[i] === 2 && what[i - way] === 1) for (let j = i; what[j] === 2; j += way) lining += step * step * 1e4;
    }
  }
  return { through, cut, lining };
}

function edges(index, count) {
  const found = new Map();
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = index[k + j], b = index[k + (j + 1) % 3], key = Math.min(a, b) * count + Math.max(a, b);
    found.set(key, (found.get(key) ?? 0) + 1);
  }
  return found;
}
