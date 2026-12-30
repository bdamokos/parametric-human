// A short hem can meet the exposed skin as the thigh spreads. Use up
// the air in the cut before lifting a stitch, and never draw it inwards.
import { Vector3 } from 'three';
import { kneeSkin } from '../shared/knees.mjs';
import { shader } from '../shared/shade-again.mjs';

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
      const out = new Vector3().subVectors(point, hit.point), gap = out.length();
      if (!gap) continue;
      out.divideScalar(gap);
      const weights = hit.triangle.getBarycoord(hit.point, new Vector3());
      const [a, b, c] = hit.ids.map(k => leg.points[k].move);
      stitches.push({ i, weights, a, b, c, out, gap, margin: Math.min(gap, .006), at: new Vector3() });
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
      for (const { i, weights, a, b, c, out, gap, margin, at } of stitches) {
        at.fromBufferAttribute(position, i);
        shift.copy(a).multiplyScalar(weights.x).addScaledVector(b, weights.y).addScaledVector(c, weights.z);
        // Blend through the last few millimetres of clearance. The
        // linear part leaves room for the edge of a coarse triangle.
        const lift = shift.dot(out) - gap;
        if (lift <= -margin) continue;
        const by = lift < 0 ? (lift + margin) ** 2 / (2 * margin) : lift + margin / 2;
        point.copy(at).addScaledVector(out, by).toArray(position.array, 3 * i);
        active = true;
      }
      if (active) {
        position.needsUpdate = true;
        shade();
      }
    },
  };
}
