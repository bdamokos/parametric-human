import { Float32BufferAttribute, MathUtils, Uint16BufferAttribute } from 'three';
import { plain } from '../geometry.mjs';
import { finish } from '../shared/pose-grid.mjs';

const { abs, max } = Math;
const { smoothstep } = MathUtils;

// Beside the neck the nearest stitch of the coat swaps between the throat,
// the chest and the shoulder within a centimetre, which crumples a collar as
// soon as the arms come down. Average the coat over a disc as wide as the fall
// instead. The stand, the fall and the shoulder of the coat beneath them then
// read one smooth field and keep their distance in every pose.
export const easeCollar = (...given) => finish(easingCollar(...given));
export function* easingCollar({ geometry: coat, neck, shoulder }, { geometry }) {
  const field = [];
  for (const g of [geometry, coat]) field.push(yield* smoothSkin(coat, g, neck, shoulder));
  [geometry, coat].forEach((g, i) => {
    g.setAttribute('skinIndex', new Uint16BufferAttribute(field[i].joints, 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(field[i].weights, 4));
  });
}

export function* smoothSkin(coat, geometry, neck, shoulder) {
  const radius = .034, low = neck.y - .085, high = neck.y - .045;
  const { position, skinIndex, skinWeight } = geometry.attributes, from = coat.attributes, [at, bone, held] = [from.position, from.skinIndex, from.skinWeight].map(plain);
  const cells = new Map(), cell = (x, y, z) => Math.round(x / radius) + 512 * (Math.round(y / radius) + 512 * Math.round(z / radius));
  for (let i = 0; i < at.length; i += 3) {
    if (at[i + 1] < low - radius) continue;
    const key = cell(at[i], at[i + 1], at[i + 2]);
    if (cells.has(key)) cells.get(key).push(i); else cells.set(key, [i]);
  }
  const joints = Uint16Array.from(skinIndex.array), weights = Float32Array.from(skinWeight.array);
  // The share of every joint so far, and which have one, as they came.
  const shares = new Float64Array(bone.reduce((most, joint) => max(most, joint), 0) + 1);
  const found = new Set();
  function gather(x, y, z) {
    let total = 0;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
      const list = cells.get(cell(x + a * radius, y + b * radius, z + c * radius));
      for (let m = 0; m < list?.length; m++) {
        const j = list[m], d = (at[j] - x) ** 2 + (at[j + 1] - y) ** 2 + (at[j + 2] - z) ** 2;
        if (d >= radius ** 2) continue;
        const share = (1 - d / radius ** 2) ** 2;
        total += share;
        for (let k = j / 3 * 4, end = k + 4; k < end; k++) {
          if (!shares[bone[k]]) found.add(bone[k]);
          shares[bone[k]] += share * held[k];
        }
      }
    }
    return total;
  }
  for (let i = 0; i < position.count; i++) {
    if (!(i % 512)) yield;
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i), mix = smoothstep(y, low, high)
      * (1 - smoothstep(abs(x) / shoulder.x, .66, .86));
    if (!mix) continue;
    found.clear();
    const total = gather(x, y, z);
    if (!total) continue;
    const field = new Map();
    for (const joint of found) {
      field.set(joint, mix * shares[joint] / total);
      shares[joint] = 0;
    }
    for (let k = 0; k < 4; k++) {
      const joint = joints[4 * i + k];
      field.set(joint, (field.get(joint) ?? 0) + (1 - mix) * weights[4 * i + k]);
    }
    // Four joints fit. Take the share of the fifth off each, so that a joint
    // fades out before another takes its place.
    const all = [...field].sort((a, b) => b[1] - a[1]), rest = all[4]?.[1] ?? 0;
    const skin = all.slice(0, 4).map(([joint, w]) => [joint, w - rest]), sum = skin.reduce((s, [, w]) => s + w, 0);
    for (let k = 0; k < 4; k++) {
      joints[4 * i + k] = skin[k]?.[0] ?? 0;
      weights[4 * i + k] = (skin[k]?.[1] ?? 0) / sum;
    }
  }
  return { joints, weights };
}
