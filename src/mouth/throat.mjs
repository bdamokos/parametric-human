// The front of the neck during a swallow. The larynx rides up and forward
// under the skin and sinks back. Its bump travels over the resting surface, so
// the skin is lifted where the cartilage passes and carries its shading along.
import { Vector3 } from 'three';
import { upload } from '../shared/upload.mjs';
import { chartAt, smooth } from './chart.mjs';

const RISE = 17, DRAG = 5;                     // mm the larynx and the skin over it travel
const HEIGHT = { male: 5, female: 3.6 };       // mm the bump stands out
const TALL = 9, WIDE = 10, NEAR = 45;            // mm, spread of the bump and reach of the patch

export function createThroat(mesh, positions, { neck, head }, family, unit) {
  const up = head.clone().sub(neck).setX(0).normalize(), ahead = new Vector3(0, -up.z, up.y), p = new Vector3();
  const { uv1 } = mesh.geometry.attributes, count = positions.length / 3, middle = neck.clone().lerp(head, .21);
  let front = -Infinity;
  for (let i = 0; i < count; i++) {
    p.fromArray(positions, 3 * i).sub(middle).divideScalar(unit);
    if (Math.abs(p.x) < 6 && Math.abs(p.dot(up)) < 6) front = Math.max(front, p.dot(ahead));
  }
  const ids = [], at = [];
  if (front > -Infinity) for (let i = 0; i < count; i++) {
    p.fromArray(positions, 3 * i).sub(middle).divideScalar(unit);
    const x = p.x, h = p.dot(up);
    // The skin up to 60 mm from the lips belongs to the lips.
    const free = smooth(60, 74, chartAt(uv1, i)?.[0] ?? 99);
    if (!free || Math.abs(x) > NEAR || Math.abs(h) > NEAR || p.dot(ahead) < front - 32) continue;
    ids.push(i);
    at.push(x, h, free);
  }
  const { position } = mesh.geometry.attributes, base = Float32Array.from(ids.flatMap(i => [0, 1, 2].map(c => position.array[3 * i + c])));
  const height = HEIGHT[family] ?? HEIGHT.female, first = Math.min(...ids), last = Math.max(...ids);
  // Buffers with the throat at rest. A layer may give the mesh a copy of another.
  const still = new WeakSet();
  let normals;
  return amount => {
    const { position, normal: shared } = mesh.geometry.attributes;
    if (!ids.length || !amount && (!normals || still.has(position))) return;
    if (amount) still.delete(position);
    else still.add(position);
    if (!normals) {
      const rest = shared.clone();
      mesh.geometry.setAttribute('normal', rest);
      normals = Float32Array.from(ids.flatMap(i => [0, 1, 2].map(c => rest.array[3 * i + c])));
    }
    const { normal } = mesh.geometry.attributes, n = new Vector3();
    ids.forEach((i, k) => {
      const x = at[3 * k], h = at[3 * k + 1], share = amount * at[3 * k + 2], a = h - RISE * amount;
      const bump = share * height * Math.exp(-.5 * ((x / WIDE) ** 2 + (a / TALL) ** 2));
      const drag = share * DRAG * Math.exp(-.5 * ((x / 16) ** 2 + (h / 14) ** 2));
      p.fromArray(base, 3 * k).addScaledVector(ahead, unit * bump).addScaledVector(up, unit * drag).toArray(position.array, 3 * i);
      n.fromArray(normals, 3 * k).addScaledVector(up, bump * a / TALL ** 2);
      n.x += bump * x / WIDE ** 2;
      n.normalize().toArray(normal.array, 3 * i);
    });
    const range = [[3 * first, 3 * (last - first + 1)]];
    upload(position, range);
    upload(normal, range);
  };
}
