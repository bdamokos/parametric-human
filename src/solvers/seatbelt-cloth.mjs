// The taut band takes up a little of the loft in the clothes. Carry the
// impression through the layers together, fading it out at either edge.
import { Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { impressions, sample } from './contact-indent-mesh.mjs';

const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

export function liftBelt(human) {
  motionStates.get(human)?.belt?.clear();
}

export function pressBelt(human, width, bands) {
  const state = motionStates.get(human);
  if (!state || human.meta.stage !== 'adult' || human.level.parts.motion === 'joints') return false;
  const meshes = human.lod[state.level()].filter(m => m.skeleton === human.skeleton && /^Garment_(top|outerwear|bottom)/.test(m.material.name));
  if (!meshes.length) return false;
  const cloth = state.belt ??= impressions(), surfaces = [], half = width / 2;
  const p = new Vector3(), v = new Vector3(), move = new Vector3();
  const segments = bands.flatMap(([core, line]) => line.slice(1).map((b, i) => {
    const a = line[i], d = b.clone().sub(a), n = core.from(a.clone().lerp(b, .5)).way;
    return { a, d, length: d.lengthSq(), n: n.projectOnPlane(d).normalize() };
  }));
  for (const mesh of meshes) {
    const surface = sample(mesh), { points, shadow } = surface;
    for (let i = 0; i < points.length; i += 3) {
      p.fromArray(points, i);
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
  return true;
}
