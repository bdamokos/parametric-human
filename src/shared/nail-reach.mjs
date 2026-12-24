// Nails that stand out past the fingertips, for whoever brings a hand to
// something. Points on the free part of each plate, by digit and side, in the
// frame of the last joint.
import { Vector3 } from 'three';

const worn = new WeakMap();
export const wearNails = (skeleton, nails) => { worn.set(skeleton, nails); };
export const longNails = (skeleton, digit, side) => worn.get(skeleton)?.[digit + '_' + side] ?? [];
// Whether any digit of this hand wears one.
export const anyLongNails = (skeleton, side) => Object.entries(worn.get(skeleton) ?? {}).some(([name, points]) => name.endsWith('_' + side) && points.length > 0);

// The point of a nail that goes furthest along a direction in the world.
const p = new Vector3();
export function nailEnd(nail, bone, direction, target = new Vector3()) {
  let most = -Infinity;
  for (let i = 0; i < nail.length; i += 3) {
    const far = bone.localToWorld(p.fromArray(nail, i)).dot(direction);
    if (far > most) {
      most = far;
      target.copy(p);
    }
  }
  return target;
}

// How high the lowest point of a nail lies over a surface, and how far it is
// from the point that touches it.
export function nailGap(nail, bone, point, normal) {
  let gap = Infinity, reach = 1;
  for (let i = 0; i < nail.length; i += 3) {
    bone.localToWorld(p.fromArray(nail, i)).sub(point);
    const height = p.dot(normal);
    if (height < gap) [gap, reach] = [height, p.length()];
  }
  return { gap, reach: Math.max(reach, .005) };
}
