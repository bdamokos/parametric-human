// The taut band takes up a little of the loft in the clothes. Carry the
// impression through the layers together, fading it out at either edge.
import { Line3, Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { isAdult } from '../shared/grown.mjs';
import { impressions, sample } from './contact-indent-mesh.mjs';

const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

// How much of the upper arm supports the strap at the shoulder.
export const shoulderRadius = (left, right) => .45 * left.distanceTo(right) / 2;

export function liftBelt(human) {
  motionStates.get(human)?.belt?.clear();
}

export function pressBelt(human, width, bands) {
  const state = motionStates.get(human);
  if (!state || !isAdult(human) || human.level.parts.motion === 'joints') return;
  const meshes = human.lod[state.level()].filter(m => m.skeleton === human.skeleton && /^Garment_(top|outerwear|bottom)/.test(m.material.name));
  if (!meshes.length) return;
  const cloth = state.belt ??= impressions(), surfaces = [], half = width / 2;
  const p = new Vector3(), v = new Vector3(), move = new Vector3();
  const sleeves = ['l', 'r'].map(side => {
    const joint = name => human.bones[name + '_' + side].getWorldPosition(new Vector3());
    const elbow = joint('lowerarm');
    return { upper: new Line3(joint('upperarm'), elbow), lower: new Line3(elbow, joint('hand')), points: [] };
  });
  const radius = shoulderRadius(sleeves[0].upper.start, sleeves[1].upper.start);
  const arms = human.skeleton.bones.map(b => /^(lowerarm|upperarm)_/.test(b.name) && sleeves[b.name.endsWith('_l') ? 0 : 1]);
  const segments = bands.flatMap(([core, line]) => line.slice(1).map((b, i) => {
    const a = line[i], d = b.clone().sub(a), n = core.from(a.clone().lerp(b, .5)).way;
    return { a, d, length: d.lengthSq(), n: n.projectOnPlane(d).normalize() };
  }));
  for (const mesh of meshes) {
    const surface = sample(mesh), { points, shadow } = surface;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < points.length; i += 3) {
      // A sleeve lies on the other side of the webbing from the trunk.
      p.fromArray(points, i);
      let sleeve, share = 0;
      for (let j = 0; j < 4; j++) {
        const arm = arms[skinIndex.getComponent(i / 3, j)], weight = skinWeight.getComponent(i / 3, j);
        if (arm && weight) { sleeve = arm; share += weight; }
      }
      if (share > .4 && p.distanceTo(sleeve.upper.start) > radius) {
        sleeve.points.push({ surface, i });
        continue;
      }
      let pressure = 0;
      for (const { a, d, length, n } of segments) {
        v.subVectors(p, a);
        if (!length || v.lengthSq() > 2 * (length + (half + .025) ** 2)) continue;
        v.addScaledVector(d, -Math.min(1, Math.max(0, v.dot(d) / length)));
        const gap = v.dot(n), across = v.addScaledVector(n, -gap).length();
        const weight = smooth((half + .016 - across) / .025) * smooth((.025 - Math.abs(gap)) / .02);
        if (weight > pressure) { pressure = weight; move.copy(n); }
      }
      if (!pressure) continue;
      p.addScaledVector(move, -.0035 * pressure).toArray(points, i);
      shadow[i / 3] = .18 * pressure;
    }
    surfaces.push(surface);
  }
  cloth.apply(surfaces);
  // A sleeve rests on the lap or sweeps over the diagonal in a turn.
  // Let it give towards the arm. One contact plane per point of webbing,
  // fading away from its edges, keeps the cuff and its lining together.
  return strips => {
    let changed = false;
    for (const { upper, lower, points } of sleeves) {
      if (!points.length) continue;
      const planes = [];
      for (const { rows } of strips) for (const row of rows) for (const q of row) {
        const n = lower.closestPointToPoint(q, true, new Vector3()).sub(q);
        upper.closestPointToPoint(q, true, v).sub(q);
        if (v.lengthSq() < n.lengthSq()) n.copy(v);
        if (n.lengthSq() < .13 ** 2) planes.push({ q, n: n.normalize() });
      }
      if (!planes.length) continue;
      for (const { surface, i } of points) {
        p.fromArray(surface.points, i);
        let rise = 0;
        for (const { q, n } of planes) {
          v.subVectors(p, q);
          if (v.lengthSq() > .055 ** 2) continue;
          const gap = v.dot(n), across = v.addScaledVector(n, -gap).length();
          const by = Math.min(.032, .004 - gap) * smooth((.035 - across) / .021);
          if (by > rise) { rise = by; move.copy(n); }
        }
        if (!rise) continue;
        p.addScaledVector(move, rise).toArray(surface.points, i);
        changed = true;
      }
    }
    if (changed) {
      cloth.clear();
      cloth.apply(surfaces);
    }
  };
}
