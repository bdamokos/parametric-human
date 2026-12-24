// The tan of somebody who wears a T-shirt outdoors: head, neck and the arms from
// the middle of the upper arm. It lies in the colours of the vertices, so every
// level shows it.
import { Vector3 } from 'three';
import { smooth } from './chart.mjs';
import { skinSurface } from './layers.mjs';
import { shift } from './tone.mjs';

/** Darken `colour` where the sun falls. `palm` tells how much of a palm a vertex is. */
export function tan(mesh, skeleton, amount, { melanin }, colour, palm = () => 0) {
  const { points, joints } = skinSurface(mesh, skeleton), { skinIndex, skinWeight } = mesh.geometry.attributes;
  const names = skeleton.bones.map(bone => bone.name), p = new Vector3(), axis = new Vector3(), neck = joints.get('neck_01');
  for (let i = 0; i < points.length / 3; i++) {
    let arm = 0;
    for (let j = 0; j < 4; j++) if (/^(upperarm|lowerarm|hand|\w+_metacarpal|(thumb|index|middle|ring|pinky)_)/.test(names[skinIndex.getComponent(i, j)])) arm += skinWeight.getComponent(i, j);
    p.fromArray(points, 3 * i);
    let sun;
    if (arm > .5) {
      const side = p.x > 0 ? '_l' : '_r', top = joints.get('upperarm' + side);
      axis.copy(joints.get('lowerarm' + side)).sub(top);
      sun = smooth(.5, .56, p.sub(top).dot(axis) / axis.lengthSq()) * (1 - .85 * palm(i));
      // The collar sits lower in front.
    } else sun = neck ? smooth(-.006, .006, p.y - neck.y + .45 * Math.max(0, p.z - neck.z)) : 0;
    if (sun) for (let c = 0; c < 3; c++) colour[3 * i + c] *= shift(amount * sun * (.3 + .12 * melanin), .06 * amount * sun, c);
  }
}
