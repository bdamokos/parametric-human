// Measure the skin currently on screen, independently of the angles and
// contact estimates cached by the planner. Include the palm and free fingers.
import { Quaternion, Vector3 } from 'three';
import { DIGITS } from '../../src/shared/hand-model.mjs';
import { handSkin } from '../../src/shared/hand-contact.mjs';
import { partDistance } from '../../src/solvers/part-distance.mjs';

// On the coarse skin the gap between adjacent vertices is comparable
// to the shaft radius. Check the edges of the actual thumb triangles
// as well as their ends, in the local frame of an upright cylinder.
export function coarseThumbGap(human, hand, part, pose) {
  const mesh = human.lod[1].find(m => m.material.name === 'Human_skin');
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const origin = new Vector3().fromArray(pose.position);
  const inverse = new Quaternion().fromArray(pose.rotation).invert();
  const distance = partDistance([{ ...part, yaw: (part.yaw ?? 0) * Math.PI / 180 }]), points = new Map();
  let gap = Infinity;
  for (let i = 0; i < skinIndex.count; i++) {
    let thumb = 0;
    for (let j = 0; j < 4; j++) {
      const bone = human.skeleton.bones[skinIndex.getComponent(i, j)];
      if (bone.name.startsWith('thumb_') && bone.name.endsWith('_' + hand[0])) thumb += skinWeight.getComponent(i, j);
    }
    if (thumb <= .5) continue;
    const p = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(origin).applyQuaternion(inverse);
    points.set(i, p);
    gap = Math.min(gap, distance(p.toArray()).gap);
  }
  const indices = mesh.geometry.index.array, [x, , z] = part.center;
  for (let i = 0; i < indices.length; i++) {
    const a = points.get(indices[i]), b = points.get(indices[i % 3 === 2 ? i - 2 : i + 1]);
    if (!a || !b) continue;
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz);
    if (t > 0 && t < 1) gap = Math.min(gap, distance(a.clone().lerp(b, t).toArray()).gap);
  }
  return gap;
}

export function objectContact(human, side, parts, frame) {
  human.root.updateMatrixWorld(true);
  const { mesh, sources, region } = handSkin(human.skeleton, side);
  const v = new Vector3(), xyz = [], labels = [...DIGITS, 'palm'];
  return Object.fromEntries(parts.map(part => {
    const pose = part.fixed ? frame.fixed : frame.moving;
    const origin = new Vector3().fromArray(pose.position);
    const inverse = new Quaternion().fromArray(pose.rotation).invert();
    const distance = partDistance([{ ...part, yaw: (part.yaw ?? 0) * Math.PI / 180 }]);
    const nearest = labels.map(() => Infinity);
    for (let i = 0; i < sources.length; i++) {
      mesh.getVertexPosition(sources[i], v).applyMatrix4(mesh.matrixWorld).sub(origin).applyQuaternion(inverse);
      const { gap } = distance(v.toArray(xyz));
      nearest[region[i]] = Math.min(nearest[region[i]], gap);
    }
    return [part.id, Object.fromEntries(labels.map((label, i) => [label, nearest[i]]))];
  }));
}
