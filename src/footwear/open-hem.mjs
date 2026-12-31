import { bareLegs } from '../wardrobe/bare-legs.mjs';
import { skinMesh } from './open-last.mjs';

// Metres over the knee between which a hem is that of shorts. Skirts show the legs by themselves.
const lowest = .03, highest = .26;

// A deep reach can lift the sewn hem above the strip of skin normally
// retained inside it. Restore the adjacent faces of both thighs while
// crouching, using the original skin and the same mechanism as a raised skirt.
export function shortHemSkin(figure) {
  if (figure.lod[0].some(mesh => mesh.userData.hangs)) return null;
  const { bones, boneInverses } = figure.skeleton;
  const knees = ['calf_l', 'calf_r'].map(name => boneInverses[bones.findIndex(bone => bone.name === name)].clone().invert().elements[13]);
  const thigh = new Map(['left', 'right'].flatMap((side, i) => {
    const name = side[0], links = ['thigh_', 'thigh_half_', 'calf_'];
    return links.map(prefix => [bones.findIndex(bone => bone.name === prefix + name), i]).filter(([joint]) => joint >= 0);
  }));
  const bodies = [...new Set(figure.lod.map(skinMesh).filter(Boolean))].map(body => {
    let active, geometry, reveal;
    return show => {
      if (geometry !== body.geometry) {
        if (active) reveal?.(0);
        active = false;
        reveal = undefined;
        geometry = body.geometry;
      }
      if (active === show) return;
      if (show && !reveal) {
        const { index, userData: { fullIndex, fullPosition }, attributes: { skinIndex, skinWeight } } = geometry;
        if (!index || !fullIndex || !fullPosition) return;
        const seen = new Uint8Array(fullPosition.count), side = new Int8Array(fullPosition.count).fill(-1);
        for (const i of index.array) seen[i] = 1;
        const opening = [Infinity, Infinity];
        for (const i of new Set(fullIndex.array)) {
          let left = 0, right = 0;
          for (let j = 0; j < skinIndex.itemSize; j++) {
            const leg = thigh.get(skinIndex.getComponent(i, j));
            const weight = skinWeight.getComponent(i, j);
            if (leg === 0) left += weight;
            if (leg === 1) right += weight;
          }
          if (Math.max(left, right) < .70) continue;
          const leg = side[i] = left >= right ? 0 : 1;
          const y = fullPosition.getY(i);
          if (!seen[i] && y > knees[leg]) opening[leg] = Math.min(opening[leg], y);
        }
        reveal = bareLegs(body, i => {
          const edge = opening[side[i]], above = edge - knees[side[i]];
          return above > lowest && above < highest && fullPosition.getY(i) < edge + .080 ? 1 : 0;
        });
      }
      reveal?.(show ? 1 : 0);
      active = show;
    };
  });
  return show => { for (const body of bodies) body(show); };
}
