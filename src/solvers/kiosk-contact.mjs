import { Quaternion, Vector3 } from 'three';

import { longNails } from '../shared/nail-reach.mjs';
import { DIGITS } from '../shared/hand-model.mjs';

const p = new Vector3();

// The largest projection along +Z is closest to the kiosk. Keep a real
// vertex on that supporting plane for the public contact report.
export function support(points, toward, aim) {
  let depth = -Infinity, nearest = Infinity, point = new Vector3();
  for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i);
    const along = p.dot(toward), distance = aim ? p.distanceToSquared(aim) : 0;
    if (along < depth - 1e-8 || Math.abs(along - depth) <= 1e-8 && distance >= nearest) continue;
    point.copy(p);
    depth = along;
    nearest = distance;
  }
  return { depth, point };
}

export function contactSkin({ lod, bones, skeleton }, side) {
  const mesh = lod[0].find(o => o.material.name === 'Human_skin');
  if (!mesh) throw TypeError('Kiosk reach requires an adult with fitted skin');
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const own = name => new RegExp('^' + name + '.*_' + side + '$');
  const hand = own('(?:hand|thumb|index|middle|ring|pinky|lowerarm)');
  const index = own('index_03');
  const names = skeleton.bones.map(b => b.name);
  const all = [], tip = [];
  for (let i = 0; i < skinIndex.count; i++) {
    let share = 0, biggest = 0, dominant;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k), name = names[skinIndex.getComponent(i, k)];
      if (w > biggest) { biggest = w; dominant = name; }
      if (hand.test(name)) share += w;
    }
    if (share > .25) all.push(i);
    if (index.test(dominant)) tip.push(i);
  }
  if (!tip.length) throw RangeError('Kiosk reach requires an adult index fingertip');
  const nails = DIGITS.flatMap(d => longNails(skeleton, d, side).map(vertices => ({
    vertices, bone: bones[d + '_03_' + side], index: d === 'index',
  })));
  function posed(ids, plates) {
    const out = new Float64Array(3 * ids.length + plates.reduce((n, { vertices }) => n + vertices.length, 0));
    return () => {
      let k = 0;
      for (const id of ids) {
        mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld).toArray(out, k);
        k += 3;
      }
      for (const { vertices, bone } of plates) for (let i = 0; i < vertices.length; i += 3) {
        p.fromArray(vertices, i).applyMatrix4(bone.matrixWorld).toArray(out, k);
        k += 3;
      }
      return out;
    };
  }
  return { hand: posed(all, nails), tip: posed(tip, nails.filter(nail => nail.index)) };
}

export function meshPoints(root) {
  root.updateMatrixWorld(true);
  const local = root.matrixWorld.clone().invert(), result = [];
  root.traverse(object => {
    const vertices = object.geometry?.attributes.position;
    if (!vertices) return;
    const transform = local.clone().multiply(object.matrixWorld);
    for (let i = 0; i < vertices.count; i++) result.push(...p.fromBufferAttribute(vertices, i).applyMatrix4(transform).toArray());
  });
  return new Float64Array(result);
}

export function transformPoints(points, quaternion, position, scale = 1) {
  const out = new Float64Array(points.length);
  for (let i = 0; i < points.length; i += 3)
    p.fromArray(points, i).multiplyScalar(scale).applyQuaternion(quaternion).add(position).toArray(out, i);
  return out;
}

export function devicePoints(device, points) {
  const q = new Quaternion(), position = new Vector3(), scale = new Vector3();
  device.matrixWorld.decompose(position, q, scale);
  return transformPoints(points, q, position, scale.x);
}
