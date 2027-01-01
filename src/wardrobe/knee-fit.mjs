// A short hem can meet the exposed skin as the thigh spreads. Use up
// the air in the cut before lifting a stitch, and never draw it inwards.
// A long leg is laid on the front of the knee as the joints alone bend it, and `long`
// takes that front along where the kneecap sinks in.
import { MathUtils, Vector3 } from 'three';
import { kneeSkin } from '../shared/knees.mjs';
import { made } from '../shared/pose-grid.mjs';
import { shader } from '../shared/shade-again.mjs';

const { smoothstep } = MathUtils;
// `under` is the fit that lays the cloth first.
export function followKnees(mesh, under, long = false) {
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
      const x = point.x - leg.origin.x, z = point.z - leg.origin.z, front = long ? smoothstep(z / Math.hypot(x, z), .3, .8) : 0;
      if (long && !front) continue;
      const hit = leg.nearest(point, long ? .12 : undefined);
      if (!hit) continue;
      const out = new Vector3().subVectors(point, hit.point), gap = out.length();
      if (!gap) continue;
      out.divideScalar(gap);
      const weights = hit.triangle.getBarycoord(hit.point, new Vector3());
      const [a, b, c] = hit.ids.map(k => leg.points[k].move);
      stitches.push({ i, weights, a, b, c, out, gap, margin: Math.min(gap, .006), follows: .8 * front * (1 - smoothstep(gap, .08, .12)), at: new Vector3() });
    }
    shade = shader(geometry, stitches.map(s => s.i));
  }
  function release() {
    if (!active) return;
    for (const { i, at } of stitches) at.toArray(position.array, 3 * i);
    normal.array.set(normals);
    active = false;
    position.needsUpdate = normal.needsUpdate = true;
  }
  function lift() {
    const legs = kneeSkin.get(skeleton);
    if (!legs) return;
    if (!stitches) fit(legs);
    normals.set(normal.array);
    for (const { i, weights, a, b, c, out, gap, margin, follows, at } of stitches) {
      at.fromBufferAttribute(position, i);
      shift.copy(a).multiplyScalar(weights.x).addScaledVector(b, weights.y).addScaledVector(c, weights.z);
      if (long) {
        const by = follows * Math.min(0, shift.dot(out));
        if (!by) continue;
        point.copy(at).addScaledVector(out, by).toArray(position.array, 3 * i);
        active = true;
        continue;
      }
      // Blend through the last few millimetres of clearance. The
      // linear part leaves room for the edge of a coarse triangle.
      const rise = shift.dot(out) - gap;
      if (rise <= -margin) continue;
      const by = rise < 0 ? (rise + margin) ** 2 / (2 * margin) : rise + margin / 2;
      point.copy(at).addScaledVector(out, by).toArray(position.array, 3 * i);
      active = true;
    }
    if (active) {
      position.needsUpdate = true;
      shade();
    }
  }
  return {
    update() {
      release();
      under?.update();
    },
    sit() {
      release();
      under?.sit();
      lift();
    },
    * afterPose() {
      release();
      // What the fit below tells about the pose goes on to whoever asked.
      const raised = yield* made(under?.afterPose());
      lift();
      under?.light?.();
      return raised;
    },
  };
}
