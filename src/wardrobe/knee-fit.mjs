// Pick up the movement of the skin under a stitch, keeping the space
// the cutter left between them. Loose cloth bridges the finer folds.
import { MathUtils, Vector3 } from 'three';
import { kneeSkin } from '../shared/knees.mjs';
import { shader } from './pants-fit.mjs';

export function followKnees(mesh, clearance) {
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
      const gap = point.distanceTo(hit.point);
      const share = 1 - (clearance ? MathUtils.smoothstep(gap, .044, .065) : MathUtils.smoothstep(gap, .008, .048));
      if (!share) continue;
      // The plain trouser leg hangs away from the shin when standing.
      // Under tension it uses up the slack over the knee, keeping the
      // thickness and ease of the original cut. Other patterns drape
      // themselves, so only the change in the skin comes through.
      const slack = clearance && gap > clearance && new Vector3().subVectors(hit.point, point)
        .multiplyScalar(share * (1 - clearance / gap) * (1 - MathUtils.smoothstep(Math.abs(point.y - leg.origin.y), .07, .235)));
      const weights = hit.triangle.getBarycoord(hit.point, new Vector3()).multiplyScalar(share);
      const [a, b, c] = hit.ids.map(k => leg.points[k].move);
      stitches.push({ i, weights, a, b, c, leg, slack, at: new Vector3() });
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
    sit() { this.update(); this.afterPose(); },
    afterPose() {
      const legs = kneeSkin.get(skeleton);
      if (!legs || active) return;
      if (!stitches) fit(legs);
      normals.set(normal.array);
      for (const { i, weights, a, b, c, leg, slack, at } of stitches) {
        at.fromBufferAttribute(position, i);
        shift.copy(a).multiplyScalar(weights.x).addScaledVector(b, weights.y).addScaledVector(c, weights.z);
        if (slack) shift.addScaledVector(slack, leg.pressure);
        shift.add(at).toArray(position.array, 3 * i);
      }
      active = position.needsUpdate = true;
      shade();
    },
  };
}
