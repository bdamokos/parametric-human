// The tan of somebody who wears a T-shirt outdoors: head, neck and the arms from
// the middle of the upper arm. It lies in the colours of the vertices, so every
// level shows it.
import { Vector3 } from 'three';
import { smooth } from './chart.mjs';
import { skinSurface } from './layers.mjs';
import { shift } from './tone.mjs';

/**
 * How much sun reaches a point of the fitted body, from 0 under the shirt to 1.
 * `joints` holds the places of the joints. `arm` tells how much of an arm the point
 * is, and `palm` how much of a palm.
 */
export function sunReach(joints) {
  const axis = new Vector3(), q = new Vector3(), neck = joints.get('neck_01');
  return (p, arm, palm = 0) => {
    // The collar sits lower in front.
    if (!(arm > .5)) return neck ? smooth(-.006, .006, p.y - neck.y + .45 * Math.max(0, p.z - neck.z)) : 0;
    const side = p.x > 0 ? '_l' : '_r', top = joints.get('upperarm' + side);
    axis.copy(joints.get('lowerarm' + side)).sub(top);
    return smooth(.5, .56, q.copy(p).sub(top).dot(axis) / axis.lengthSq()) * (1 - .85 * palm);
  };
}

/** Darken `colour` where the sun falls. `palm` tells how much of a palm a vertex is. */
export function tan(mesh, skeleton, amount, { melanin }, colour, palm = () => 0) {
  const { points, joints } = skinSurface(mesh, skeleton), { skinIndex, skinWeight } = mesh.geometry.attributes;
  const names = skeleton.bones.map(bone => bone.name), p = new Vector3(), reach = sunReach(joints);
  for (let i = 0; i < points.length / 3; i++) {
    let arm = 0;
    for (let j = 0; j < 4; j++) if (/^(upperarm|lowerarm|hand|\w+_metacarpal|(thumb|index|middle|ring|pinky)_)/.test(names[skinIndex.getComponent(i, j)])) arm += skinWeight.getComponent(i, j);
    const sun = reach(p.fromArray(points, 3 * i), arm, palm(i));
    if (sun) for (let c = 0; c < 3; c++) colour[3 * i + c] *= shift(amount * sun * (.3 + .12 * melanin), .06 * amount * sun, c);
  }
}
