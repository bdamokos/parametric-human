// A stocking has one end, even when the toes inside it move separately.
// Cut across the ball and stretch rings of stitches over the supporting
// planes of the toes. The rings and their neighbours stay the same as the
// points touching the cloth change, including when a toe lifts or curls.
import { MathUtils, Matrix4, Vector3 } from 'three';

const { PI, sin, cos, min, max } = Math;
const rings = 29, around = 72;
const planes = [];
for (let j = -4; j <= 12; j++) {
  const pitch = j * PI / 24, count = Math.max(1, Math.round(48 * cos(pitch)));
  for (let i = 0; i < count; i++) {
    const turn = 2 * PI * i / count;
    planes.push(new Vector3(cos(turn) * cos(pitch), sin(turn) * cos(pitch), sin(pitch)));
  }
}

export function toeBox(body, leg, points, nails) {
  const { skeleton } = body, joint = skeleton.bones.findIndex(b => b.name === 'ball_' + leg.suffix);
  if (joint < 0) return;
  const sign = Math.sign(leg.ankle.x);
  let heel = Infinity, tip = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    if (points[i] * sign <= 0 || points[i + 1] > leg.ankle.y - .012) continue;
    heel = min(heel, points[i + 2]);
    tip = max(tip, points[i + 2]);
  }
  const length = tip - heel, cut = tip - .33 * length;
  if (length < .14) return;
  const ids = [], plates = [], seam = new Set();
  for (let i = 0; i < points.length; i += 3) {
    if (points[i] * sign > 0 && points[i + 1] < leg.ankle.y && points[i + 2] >= cut - .005) ids.push(i / 3);
  }
  const nailsAt = nails?.geometry.attributes.position;
  for (let i = 0; i < (nailsAt?.count ?? 0); i++) if (nailsAt.getX(i) * sign > 0) plates.push(i);
  const surface = Array.from({ length: ids.length + plates.length }, () => new Vector3());
  const into = new Matrix4(), centre = new Vector3(), p = new Vector3();
  const bounds = new Float64Array(planes.length);
  const end = new Vector3(), ray = new Vector3(), axis = new Vector3();
  const web = new Vector3(), along = new Vector3(), fold = new Vector3();
  const rays = [];

  // The post draws a fold down the first web and round the front of
  // the pocket. Stop it against the toe pads and nails. A paraboloid
  // around each sample lets the yarn slide smoothly past grazing contact.
  function drawFold(pull) {
    const across = Math.abs(p.x - web.x);
    if (across >= .014) return;
    fold.subVectors(p, web).setX(0);
    const t = fold.dot(along);
    if (t <= -.012) return;
    fold.addScaledVector(along, -min(t, .022)).normalize();
    // The part against the footbed stays under the load of the toes.
    const free = MathUtils.smoothstep(fold.y, -.3, .5);
    if (!free) return;
    const radius = .0024;
    let travel = .009 * pull * free * MathUtils.smoothstep(t, -.012, .004)
      * (1 - MathUtils.smoothstep(across, 0, .014)) ** 2;
    for (const v of surface) {
      const d = max(0, ray.subVectors(p, v).dot(fold));
      if (d >= travel + radius) continue;
      travel = min(travel, d - radius + (ray.lengthSq() - d * d) / (2 * radius));
    }
    p.addScaledVector(fold, -max(0, travel));
  }

  function knit({ position, faces, stitch }) {
    const rim = Array.from(seam, i => ({ i, p: new Vector3().fromArray(position, 3 * i) }));
    const x = rim.map(v => v.p.x), y = rim.map(v => v.p.y);
    const mid = (min(...x) + max(...x)) / 2, height = (min(...y) + max(...y)) / 2;
    const rx = (max(...x) - min(...x)) / 2, ry = (max(...y) - min(...y)) / 2;
    for (const v of rim) v.angle = Math.atan2((v.p.y - height) / ry, (v.p.x - mid) / rx);
    rim.sort((a, b) => a.angle - b.angle);
    const start = position.length / 3;
    const edge = [];
    for (let i = 0, k = 0; i < around; i++) {
      const angle = rim[0].angle + i * 2 * PI / around;
      while (rim[k + 1]?.angle <= angle) k++;
      const a = rim[k], b = rim[(k + 1) % rim.length];
      const t = (angle - a.angle) / ((k + 1 < rim.length ? b.angle : b.angle + 2 * PI) - a.angle);
      edge.push({ a, b, t, v: new Vector3() });
    }
    for (let j = 1; j <= rings; j++) {
      const pitch = j * PI / (2 * rings);
      for (let i = 0; i < (j === rings ? 1 : around); i++) {
        rays.push({ edge: edge[i], depth: sin(pitch), radius: cos(pitch) });
        stitch(joint, (tip - cut) * sin(pitch));
      }
    }
    // Join the irregular cut to the first evenly spaced row.
    for (let i = 0, k = 0; i < around || k < rim.length;) {
      const a = rim[k % rim.length].i, b = start + i % around;
      const next = rim[k + 1]?.angle ?? rim[0].angle + 2 * PI;
      if (k < rim.length && (i === around || next <= rim[0].angle + (i + 1) * 2 * PI / around)) {
        faces.push(a, rim[++k % rim.length].i, b);
      } else faces.push(a, start + ++i % around, b);
    }
    for (let j = 1; j < rings; j++) for (let i = 0; i < around; i++) {
      const a = start + (j - 1) * around + i, b = a - i + (i + 1) % around;
      if (j === rings - 1) faces.push(a, b, start + rays.length - 1);
      else faces.push(a, b, a + around, b, b + around, a + around);
    }

    const smooth = new Float64Array(3 * rays.length), raw = new Float64Array(smooth.length);
    // Work in the frame of the toes. Skin at the cut can be carried partly
    // by the foot, while every new stitch travels with the toe bone.
    function fit(out, mesh) {
      if (mesh) into.multiplyMatrices(skeleton.bones[joint].matrixWorld, skeleton.boneInverses[joint]).invert().multiply(body.matrixWorld);
      let low = Infinity, high = -Infinity, left = Infinity, right = -Infinity, sum = 0;
      for (const { i, p } of rim) {
        p.fromArray(out, i * 3);
        if (mesh) mesh.applyBoneTransform(i, p).applyMatrix4(into);
        left = min(left, p.x); right = max(right, p.x);
        low = min(low, p.y); high = max(high, p.y);
        sum += p.z;
      }
      centre.set((left + right) / 2, (low + high) / 2, sum / rim.length);
      for (const { a, b, t, v } of edge) v.copy(a.p).lerp(b.p, t).sub(centre);
      end.setScalar(0);
      let count = 0;
      for (let j = 0; j < ids.length; j++) {
        const i = ids[j], v = surface[j];
        if (mesh) body.getVertexPosition(i, v).applyMatrix4(into);
        else v.fromArray(points, 3 * i);
        if (points[3 * i + 2] > tip - .022) { end.add(v); count++; }
      }
      end.divideScalar(count).sub(centre);
      end.multiplyScalar((tip - cut) / end.length());
      const post = leg.post;
      if (post) {
        post.mesh.getVertexPosition(post.index, web).applyMatrix4(into).sub(centre);
        web.x += post.dx;
        web.z += post.dz;
        along.set(0, end.y, end.z).normalize();
      }
      // The nail plates are rigidly attached to the toe bone.
      for (let j = 0; j < plates.length; j++) surface[ids.length + j].fromBufferAttribute(nails.geometry.attributes.position, plates[j]);
      for (const v of surface) v.sub(centre);
      for (let i = 0; i < planes.length; i++) {
        const normal = planes[i];
        let limit = 0;
        for (const v of surface) limit = max(limit, v.dot(normal));
        bounds[i] = limit + .00235;
      }
      for (let i = 0; i < rays.length; i++) {
        // Advance the centre of each ring along the toes so the end
        // stays finely sampled as they lift together.
        const { edge, depth, radius } = rays[i];
        axis.copy(end).multiplyScalar(.55 * depth);
        ray.copy(edge.v).multiplyScalar(radius).addScaledVector(end, .45 * depth);
        let inverse = 0;
        for (let j = 0; j < planes.length; j++) {
          const plane = planes[j];
          inverse = max(inverse, ray.dot(plane) / max(.001, bounds[j] - axis.dot(plane)));
        }
        p.copy(ray).multiplyScalar(1 / inverse).add(axis);
        // Between points of contact the yarn yields inwards. Leave a
        // hint of the toe pads without tracing the walls of each cleft.
        // The first rows must still bridge the bend at the ball.
        if (depth > .20) {
          let distance = .012 ** 2;
          for (const v of surface) distance = min(distance, p.distanceToSquared(v));
          const give = max(0, Math.sqrt(distance) - .0028) * .64;
          p.addScaledVector(ray.normalize(), -give * min(1, (depth - .20) / .33));
          if (post) drawFold(post.pull);
        }
        p.add(centre).toArray(raw, i * 3);
        p.toArray(out, (start + i) * 3);
      }
      // Ease the knit over the ridges where two supporting planes meet.
      // Keep the first row at the join and bound the cumulative change.
      const last = rays.length - 1;
      for (let pass = 0; pass < 5; pass++) {
        for (let i = around; i < last; i++) {
          const col = i % around;
          const a = i - (col ? 1 : 1 - around), b = i + (col === around - 1 ? 1 - around : 1);
          for (let k = 0; k < 3; k++) {
            const at = 3 * start + k;
            smooth[3 * i + k] = .25 * (out[at + 3 * a] + out[at + 3 * b]
              + out[at + 3 * (i - around)] + out[at + 3 * min(last, i + around)]);
          }
        }
        for (let i = around; i < last; i++) {
          p.fromArray(raw, 3 * i);
          ray.fromArray(smooth, 3 * i).sub(p).clampLength(0, .00135 * min(1, Math.floor(i / around) / 4));
          p.add(ray).toArray(out, 3 * (start + i));
        }
      }
    }
    fit(position, false);
    return fit;
  }
  return { cut, seam, knit };
}
