// A stocking has one end, even when the toes inside it move separately.
// Cut across the ball and stretch rings of stitches over the supporting
// planes of the toes. The rings and their neighbours stay the same as the
// points touching the cloth change, including when a toe lifts or curls.
import { MathUtils, Matrix4, Vector3 } from 'three';

const { PI, sin, cos, min, max } = Math;
const rings = 29, around = 72, reach = .034;
const planes = [];
for (let j = -4; j <= 12; j++) {
  const pitch = j * PI / 24, count = Math.max(1, Math.round(48 * cos(pitch)));
  for (let i = 0; i < count; i++) {
    const turn = 2 * PI * i / count;
    planes.push(cos(turn) * cos(pitch), sin(turn) * cos(pitch), sin(pitch));
  }
}
const sides = planes.length / 3;

// Finds the skin nearest to a stitch, up to three cells away. A pose moves
// thousands of points under thousands of stitches, too many to compare all.
const cell = .004, reachOf = 3;
function neighbours(points) {
  const count = points.length / 3, low = [0, 0, 0], size = [0, 0, 0];
  const at = new Int32Array(count), order = new Int32Array(count);
  let first = new Int32Array(1);
  const place = (value, k) => Math.floor((value - low[k]) / cell);
  function sort() {
    for (let k = 0; k < 3; k++) {
      let from = Infinity, to = -Infinity;
      for (let i = k; i < points.length; i += 3) { from = min(from, points[i]); to = max(to, points[i]); }
      low[k] = from;
      size[k] = Math.floor((to - from) / cell) + 1;
    }
    const cells = size[0] * size[1] * size[2];
    if (first.length < cells + 1) first = new Int32Array(cells + 1);
    else first.fill(0);
    for (let i = 0; i < count; i++) {
      at[i] = (place(points[3 * i], 0) * size[1] + place(points[3 * i + 1], 1)) * size[2] + place(points[3 * i + 2], 2);
      first[at[i]]++;
    }
    for (let c = 1; c <= cells; c++) first[c] += first[c - 1];
    for (let i = count - 1; i >= 0; i--) order[--first[at[i]]] = i;
  }
  // Returns the squared distance, or the square of the reach if nothing is closer.
  function nearest({ x, y, z }) {
    const cx = place(x, 0), cy = place(y, 1), cz = place(z, 2);
    let best = (reachOf * cell) ** 2;
    for (let r = 0; r <= reachOf; r++) {
      for (let i = max(0, cx - r); i <= min(size[0] - 1, cx + r); i++) {
        for (let j = max(0, cy - r); j <= min(size[1] - 1, cy + r); j++) {
          const shell = Math.abs(i - cx) === r || Math.abs(j - cy) === r;
          for (let k = cz - r; k <= cz + r; k += shell || !r ? 1 : 2 * r) {
            if (k < 0 || k >= size[2]) continue;
            const c = (i * size[1] + j) * size[2] + k;
            for (let n = first[c]; n < first[c + 1]; n++) {
              const o = 3 * order[n], dx = x - points[o], dy = y - points[o + 1], dz = z - points[o + 2];
              best = min(best, dx * dx + dy * dy + dz * dz);
            }
          }
        }
      }
      if (best <= (r * cell) ** 2) break;
    }
    return best;
  }
  return { sort, nearest };
}

// How far the points reach along each plane. Points close together at rest
// stay close, so most groups fall short of the furthest one as a whole.
const pack = 24;
function reaches(points) {
  const count = points.length / 3, groups = Math.ceil(count / pack), balls = new Float64Array(4 * groups);
  return into => {
    for (let g = 0; g < groups; g++) {
      const from = 3 * g * pack, to = min(points.length, from + 3 * pack);
      let x = 0, y = 0, z = 0, far = 0;
      for (let o = from; o < to; o += 3) { x += points[o]; y += points[o + 1]; z += points[o + 2]; }
      const n = (to - from) / 3;
      x /= n; y /= n; z /= n;
      for (let o = from; o < to; o += 3) far = max(far, (points[o] - x) ** 2 + (points[o + 1] - y) ** 2 + (points[o + 2] - z) ** 2);
      balls[4 * g] = x; balls[4 * g + 1] = y; balls[4 * g + 2] = z; balls[4 * g + 3] = Math.sqrt(far) + 1e-9;
    }
    let likely = 0;
    for (let i = 0; i < sides; i++) {
      const x = planes[3 * i], y = planes[3 * i + 1], z = planes[3 * i + 2], guess = likely;
      let limit = 0;
      for (let turn = -1; turn < groups; turn++) {
        const g = turn < 0 ? guess : turn;
        if (turn === guess || balls[4 * g] * x + balls[4 * g + 1] * y + balls[4 * g + 2] * z + balls[4 * g + 3] <= limit) continue;
        for (let o = 3 * g * pack, to = min(points.length, o + 3 * pack); o < to; o += 3) {
          const along = points[o] * x + points[o + 1] * y + points[o + 2] * z;
          if (along > limit) { limit = along; likely = g; }
        }
      }
      into[i] = limit;
    }
  };
}

// Finer than a stored position. Below it a foot has not changed shape.
const grain = 2 ** 24;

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
  const ids = [], plates = [], seam = new Set(), instep = [];
  for (let i = 0; i < points.length; i += 3) {
    if (points[i] * sign > 0 && points[i + 1] < leg.ankle.y && points[i + 2] >= cut - .005) ids.push(i / 3);
  }
  const nailsAt = nails?.geometry.attributes.position;
  for (let i = 0; i < (nailsAt?.count ?? 0); i++) if (nailsAt.getX(i) * sign > 0) plates.push(i);
  const block = (array, i) => [0, 2, 1].reduce((key, k) => 64 * key + 32 + Math.floor(array[3 * i + k] / .008), 0);
  const inBlocks = (list, array) => list.map(i => [block(array, i), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach(([, i], n) => { list[n] = i; });
  inBlocks(ids, points);
  if (nailsAt) inBlocks(plates, nailsAt.array);
  const surface = new Float64Array(3 * (ids.length + plates.length)), skin = neighbours(surface), measure = reaches(surface);
  const into = new Matrix4(), centre = new Vector3(), p = new Vector3();
  const bounds = new Float64Array(sides), room = new Float64Array(sides);
  const end = new Vector3(), ray = new Vector3(), axis = new Vector3();
  const web = new Vector3(), along = new Vector3(), fold = new Vector3();
  const rays = [], nearPost = [];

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
    for (const o of nearPost) {
      if (Math.abs(p.x - surface[o]) > .0145 || Math.abs(p.y - surface[o + 1]) > .0145 || Math.abs(p.z - surface[o + 2]) > .0145) continue;
      const d = max(0, ray.set(p.x - surface[o], p.y - surface[o + 1], p.z - surface[o + 2]).dot(fold));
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
    // Stitches behind the cut, with their place round the foot. They ease
    // up to the pocket over the instep. The sole stays under the load.
    const ease = [], was = new Float64Array(3 * instep.length), rise = new Float64Array(around);
    let eased = false;
    for (const { i, normal, z } of instep) {
      const weight = MathUtils.smoothstep(z, cut - reach, cut) * MathUtils.smoothstep(normal.y, -.6, 0);
      const angle = Math.atan2((position[3 * i + 1] - height) / ry, (position[3 * i] - mid) / rx);
      const at = MathUtils.euclideanModulo((angle - rim[0].angle) / (2 * PI), 1) * around;
      if (weight) ease.push({ i, normal, weight, at: Math.floor(at) % around, t: at % 1 });
    }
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
    function release(out) {
      if (eased) ease.forEach(({ i }, n) => { for (let k = 0; k < 3; k++) out[3 * i + k] = was[3 * n + k]; });
      eased = false;
    }
    // The pocket bridges hollows that the skin still has at the cut. Carry
    // the bridge back over the instep, so the knit does not jump out along
    // one row. It only ever moves away from the skin.
    function easeInstep(out) {
      for (let i = 0; i < around; i++) {
        const { x, y, z } = edge[i].v;
        let gap = Infinity;
        for (let j = 0, o = 0; j < sides; j++, o += 3) gap = min(gap, bounds[j] - (x * planes[o] + y * planes[o + 1] + z * planes[o + 2]));
        rise[i] = min(max(0, gap), .008);
      }
      for (let pass = 0; pass < 3; pass++) {
        const first = rise[0];
        let before = rise[around - 1];
        for (let i = 0; i < around; i++) {
          const here = rise[i];
          rise[i] = .25 * (before + 2 * here + (i + 1 < around ? rise[i + 1] : first));
          before = here;
        }
      }
      ease.forEach(({ i, normal, weight, at, t }, n) => {
        const by = weight * MathUtils.lerp(rise[at], rise[(at + 1) % around], t);
        for (let k = 0; k < 3; k++) {
          was[3 * n + k] = out[3 * i + k];
          out[3 * i + k] += by * normal.getComponent(k);
        }
      });
      eased = true;
    }
    // Several solvers settle a pose in turn. Most leave the toes as
    // they were, so keep the last fit and the shape that it belongs to.
    const shape = new Float64Array(3 * rim.length + surface.length + 4).fill(NaN), done = new Float64Array(3 * rays.length);
    let entry = 0, changed = false;
    function note(value) {
      const v = Math.round(value * grain) / grain;
      if (shape[entry] !== v) { shape[entry] = v; changed = true; }
      entry++;
      return v;
    }
    const noted = v => v.set(note(v.x), note(v.y), note(v.z));
    // Work in the frame of the toes. Skin at the cut can be carried partly
    // by the foot, while every new stitch travels with the toe bone.
    function fit(out, mesh) {
      release(out);
      entry = 0;
      changed = false;
      if (mesh) into.multiplyMatrices(skeleton.bones[joint].matrixWorld, skeleton.boneInverses[joint]).invert().multiply(body.matrixWorld);
      let low = Infinity, high = -Infinity, left = Infinity, right = -Infinity, sum = 0;
      for (const { i, p } of rim) {
        p.fromArray(out, i * 3);
        if (mesh) mesh.applyBoneTransform(i, p).applyMatrix4(into);
        noted(p);
        left = min(left, p.x); right = max(right, p.x);
        low = min(low, p.y); high = max(high, p.y);
        sum += p.z;
      }
      centre.set((left + right) / 2, (low + high) / 2, sum / rim.length);
      for (const { a, b, t, v } of edge) v.copy(a.p).lerp(b.p, t).sub(centre);
      end.setScalar(0);
      let count = 0;
      for (let j = 0; j < ids.length; j++) {
        const i = ids[j];
        if (mesh) body.getVertexPosition(i, p).applyMatrix4(into);
        else p.fromArray(points, 3 * i);
        noted(p);
        if (points[3 * i + 2] > tip - .022) { end.add(p); count++; }
        p.sub(centre).toArray(surface, 3 * j);
      }
      end.divideScalar(count).sub(centre);
      end.multiplyScalar((tip - cut) / end.length());
      const post = leg.post;
      if (post) {
        post.mesh.getVertexPosition(post.index, web).applyMatrix4(into);
        web.x += post.dx;
        web.z += post.dz;
        noted(web).sub(centre);
        along.set(0, end.y, end.z).normalize();
      }
      // The nail plates are rigidly attached to the toe bone.
      for (let j = 0; j < plates.length; j++) noted(p.fromBufferAttribute(nails.geometry.attributes.position, plates[j])).sub(centre).toArray(surface, 3 * (ids.length + j));
      note(post?.pull ?? 0);
      if (!changed) {
        for (let k = 0; k < done.length; k++) out[3 * start + k] = done[k];
        if (mesh) easeInstep(out);
        return false;
      }
      skin.sort();
      nearPost.length = 0;
      if (post) for (let o = 0; o < surface.length; o += 3) if (Math.abs(surface[o] - web.x) < .029) nearPost.push(o);
      measure(bounds);
      for (let i = 0; i < sides; i++) bounds[i] += .00235;
      if (mesh) easeInstep(out);
      for (let i = 0; i < rays.length; i++) {
        // Advance the centre of each ring along the toes so the end
        // stays finely sampled as they lift together.
        const { edge, depth, radius } = rays[i];
        if (i % around === 0) {
          axis.copy(end).multiplyScalar(.55 * depth);
          for (let j = 0, o = 0; j < sides; j++, o += 3) room[j] = max(.001, bounds[j] - (axis.x * planes[o] + axis.y * planes[o + 1] + axis.z * planes[o + 2]));
        }
        ray.copy(edge.v).multiplyScalar(radius).addScaledVector(end, .45 * depth);
        let inverse = 0;
        const { x, y, z } = ray;
        for (let j = 0, o = 0; j < sides; j++, o += 3) inverse = max(inverse, (x * planes[o] + y * planes[o + 1] + z * planes[o + 2]) / room[j]);
        p.copy(ray).multiplyScalar(1 / inverse).add(axis);
        // Between points of contact the yarn yields inwards. Leave a
        // hint of the toe pads without tracing the walls of each cleft.
        // The first rows must still bridge the bend at the ball.
        if (depth > .20) {
          const give = max(0, Math.sqrt(skin.nearest(p)) - .0028) * .64;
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
      for (let k = 0; k < done.length; k++) done[k] = out[3 * start + k];
      return true;
    }
    fit(position, false);
    return { fit, release };
  }
  return { cut, seam, instep, reach, knit };
}
