import { Vector3 } from 'three';

const point = bone => bone.getWorldPosition(new Vector3());

// The front of the trunk, and how far it goes into thighs that are as thick as
// they are while the figure stands. Near the hip belly and thigh always meet.
export function bellyInThighs(human) {
  const { bones } = human, skin = human.lod[0].filter(m => m.material.name === 'Human_skin'), p = new Vector3(), points = [];
  human.setPose({ surfaceY: 0 });
  const hip = point(bones.thigh_l).y, back = point(bones.spine_01).z;
  const along = side => {
    const from = point(bones['thigh_' + side]), axis = point(bones['calf_' + side]).sub(from), length = axis.length();
    axis.divideScalar(length);
    return q => { const t = q.sub(from).dot(axis); return [t / length, Math.sqrt(Math.max(0, q.lengthSq() - t * t))]; };
  };
  const thighs = ['l', 'r'].map(side => ({ side, at: along(side), radii: Array.from({ length: 14 }, () => []) }));
  for (const mesh of skin) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let most = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
      const { name } = mesh.skeleton.bones[skinIndex.getComponent(i, most)], place = () => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (/^(pelvis|spine_0)/.test(name)) { if (place().z > back + .05 && p.y > hip + .02) points.push([mesh, i]); continue; }
      const thigh = /^thigh/.test(name) && thighs.find(({ side }) => name.endsWith('_' + side));
      if (!thigh) continue;
      const [t, r] = thigh.at(place());
      if (t >= 0 && t < 1) thigh.radii[Math.floor(14 * t)].push(r);
    }
  }
  for (const thigh of thighs) thigh.radii = thigh.radii.map(list => list.sort((a, b) => a - b)[list.length >> 1] ?? 0);
  return () => {
    let deepest = 0;
    for (const { side, radii } of thighs) {
      const at = along(side);
      for (const [mesh, i] of points) {
        const [t, r] = at(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
        if (t >= .3 && t < 1) deepest = Math.max(deepest, radii[Math.floor(14 * t)] - r);
      }
    }
    return deepest;
  };
}
