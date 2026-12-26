import { Vector3 } from 'three';
import { wornLevels } from '../shared/cloth.mjs';

// Cache vertex membership only. Read the actual skinned vertices with the
// current body shape, pose and clothing layers every time contact is queried.
export function leanSurfaces(human) {
  const { skeleton, lod } = human, worn = wornLevels.get(skeleton), p = new Vector3();
  const regions = skeleton.bones.map(({ name }) => {
    if (/^(spine_0[23]$|scapula_|clavicle_)/.test(name)) return 'upperBack';
    if (/^(head$|neck_|jaw|eye_)/.test(name)) return 'head';
    const side = name.at(-1);
    if (!/_[lr]$/.test(name)) return '';
    if (/^(foot|ball)_/.test(name)) return 'sole_' + side;
    if (/^(hand|thumb|index|middle|ring|pinky)_/.test(name)) return 'hand_' + side;
    if (/^(lowerarm|upperarm_fold)_/.test(name)) return 'forearm_' + side;
    if (/^upperarm_/.test(name)) return 'upperarm_' + side;
    return '';
  });
  const quiet = work => worn ? worn.quietly(work) : work();
  const patches = quiet(() => lod.map(meshes => [...new Set(meshes)].flatMap(mesh => {
    if (mesh.skeleton !== skeleton || mesh.userData.contact === false && !mesh.material.name?.startsWith('Garment_')) return [];
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
    const ids = index ? new Set(index.array) : Array.from({ length: position.count }, (_, i) => i);
    const byRegion = new Map();
    for (const id of ids) {
      let major = 0;
      for (let k = 1; k < skinWeight.itemSize; k++) if (skinWeight.getComponent(id, k) > skinWeight.getComponent(id, major)) major = k;
      const region = regions[skinIndex.getComponent(id, major)];
      if (!byRegion.has(region)) byRegion.set(region, []);
      byRegion.get(region).push(id);
    }
    return [{ mesh, byRegion }];
  })));

  function lowest(level, project, names) {
    return quiet(() => {
      let low = Infinity;
      for (const { mesh, byRegion } of patches[level]) for (const [region, ids] of byRegion) {
        if (names && !names.includes(region)) continue;
        for (const id of ids) {
          mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
          low = Math.min(low, project(p));
        }
      }
      return low;
    });
  }
  return { lowest };
}
