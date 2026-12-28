// Pick up the movement of the skin under a stitch, keeping the space
// the cutter left between them. Loose cloth bridges the finer folds.
import { MathUtils, Vector3 } from 'three';
import { kneeSkin } from '../shared/knees.mjs';
import { shader } from './pants-fit.mjs';

export function followKnees(mesh) {
  const { geometry, skeleton } = mesh, { position, normal } = geometry.attributes;
  const cut = position.array.slice(), point = new Vector3(), shift = new Vector3();
  let active = false, stitches, shade, normals;
  function fit(legs) {
    stitches = [];
    normals = normal.array.slice();
    for (let i = 0; i < position.count; i++) {
      point.fromArray(cut, 3 * i);
      const leg = legs[point.x < 0 ? 1 : 0];
      if (Math.abs(point.y - leg.origin.y) > .27) continue;
      const hit = leg.nearest(point);
      if (!hit) continue;
      const share = 1 - MathUtils.smoothstep(point.distanceTo(hit.point), .008, .048);
      const weights = hit.triangle.getBarycoord(hit.point, new Vector3()).multiplyScalar(share);
      const [a, b, c] = hit.ids.map(k => leg.points[k].move);
      stitches.push({ i, weights, a, b, c, at: new Vector3() });
    }
    shade = shader(geometry, stitches.map(s => s.i));
  }
  return {
    update() {
      if (!active) return;
      for (const s of stitches) {
        s.at.toArray(position.array, 3 * s.i);
      }
      normal.array.set(normals);
      active = false;
      position.needsUpdate = normal.needsUpdate = true;
    },
    sit() { this.afterPose(); },
    afterPose() {
      const legs = kneeSkin.get(skeleton);
      if (!legs || active) return;
      if (!stitches) fit(legs);
      normals.set(normal.array);
      for (const { i, weights, a, b, c, at } of stitches) {
        at.fromBufferAttribute(position, i);
        shift.copy(a).multiplyScalar(weights.x).addScaledVector(b, weights.y).addScaledVector(c, weights.z);
        shift.add(at).toArray(position.array, 3 * i);
      }
      active = position.needsUpdate = true;
      shade();
    },
  };
}
