import { Vector3 } from 'three';
import { wornLevels } from '../shared/cloth.mjs';

const SLICE = .015, WAYS = 48;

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
    if (/^calf_/.test(name)) return 'shin_' + side;
    if (/^thigh_/.test(name)) return 'thigh_' + side;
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
  // The least room between the two legs up to a height, clothes and shoes included,
  // in metres, below zero where they are in each other. Measured in level slices:
  // cut across, a leg has no hollows, so a straight line parts two that are clear.
  function apart(level, top) {
    return quiet(() => {
      const slices = new Map();
      for (const { mesh, byRegion } of patches[level]) for (const [region, ids] of byRegion) {
        if (!/^(thigh|shin|sole)_/.test(region)) continue;
        const own = region.endsWith('l') ? 0 : 1;
        for (const id of ids) {
          mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
          if (p.y > top) continue;
          const key = Math.floor(p.y / SLICE);
          // Into both halves of an edge, so that nothing slips between two slices.
          for (const at of [key, key + 1]) {
            if (!slices.has(at)) slices.set(at, [0, 1].map(() => new Float64Array(WAYS).fill(-Infinity)));
            const most = slices.get(at)[own];
            for (let k = 0; k < WAYS; k++) most[k] = Math.max(most[k], p.x * Math.cos(2 * Math.PI * k / WAYS) + p.z * Math.sin(2 * Math.PI * k / WAYS));
          }
        }
      }
      let least = Infinity;
      for (const [a, b] of slices.values()) if (a[0] > -Infinity && b[0] > -Infinity) {
        let room = -Infinity;
        for (let k = 0; k < WAYS; k++) room = Math.max(room, -a[k] - b[(k + WAYS / 2) % WAYS]);
        least = Math.min(least, room);
      }
      return least;
    });
  }
  return { lowest, apart };
}
