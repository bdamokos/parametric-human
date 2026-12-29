// The cheek of a broad laugh, fitted once to the finished smile, jaw and face.
// In the upper fold the same tissue can sit forward at rest with age and be
// lifted again by the smile target. Fit one surface through those two shapes.
import { Vector3 } from 'three';
import { smooth } from './chart.mjs';
import { smile } from './smile.mjs';

const { abs, exp, hypot, max } = Math;
const PEAK = { expr_smile_duchenne: 1, expr_laugh: 1, expr_jaw_drop: .5 };
const bell = (x, y) => exp(-x * x - y * y);

// A moving least-squares plane through the cheek, in mm. Fit over more than
// the width of the fold (about 8 mm each way), keeping the slope towards the
// ear. Each sample represents its share of skin, however fine the triangles.
// Return the change in depth at the centre, allowing the sag to lift away.
function depth({ x, y, z }, samples) {
  let n = 0, u = 0, v = 0, h = 0, uu = 0, uv = 0, vv = 0, uh = 0, vh = 0;
  for (const p of samples) {
    const a = p.x - x, b = p.y - y, c = p.z - z;
    const d = a * a + b * b + c * c;
    if (d > 25 ** 2) continue;
    const w = p.area * exp(-d / 125), f = c - .8 * p.sag;
    n += w;
    u += w * a; v += w * b; h += w * f;
    uu += w * a * a; uv += w * a * b; vv += w * b * b;
    uh += w * a * f; vh += w * b * f;
  }
  if (!n) return 0;
  // Centre the moments and add 1 mm² of variance so even a row of samples
  // on the edge of a coarse mesh has a well-defined slope.
  uu += n - u * u / n;
  vv += n - v * v / n;
  uv -= u * v / n;
  uh -= u * h / n;
  vh -= v * h / n;
  return (h - ((u * vv - v * uv) * uh + (v * uu - u * uv) * vh) / (uu * vv - uv * uv)) / n;
}

// Measure on the original triangles. Normals follow the final, rounded skin.
function accumulate(points, { array }, measuring) {
  const edge = new Vector3(), cross = new Vector3();
  for (let k = 0; k < array.length; k += 3) {
    const a = points.get(array[k]);
    if (!a) continue;
    const b = points.get(array[k + 1]), c = points.get(array[k + 2]);
    if (!b || !c) continue;
    cross.subVectors(b.p, a.p).cross(edge.subVectors(c.p, a.p));
    if (measuring) {
      const area = cross.length();
      a.area += area; b.area += area; c.area += area;
    } else {
      a.normal.add(cross); b.normal.add(cross); c.normal.add(cross);
    }
  }
}

export function* fitCheek(level, frame, eyeL, eyeR) {
  const { mesh, chart, rest, deltas } = level;
  const { geometry, morphTargetDictionary: names } = mesh;
  if (!eyeL || !eyeR || !deltas.has('expr_laugh') || !geometry.index) return;
  // The shape that `ageing/face.mjs` adds, if it is there.
  const age = geometry.morphAttributes.position[names.aged], eye = eyeL.clone().lerp(eyeR, .5);
  const inverse = frame.clone().invert().elements;
  // Include what the mouth adds to the expression targets as the jaw drops.
  const peak = new Float64Array(rest.length);
  smile(level, PEAK, peak);
  for (let k = 0; k < peak.length; k++) peak[k] += rest[k];
  for (const [name, w] of Object.entries(PEAK)) {
    const by = deltas.get(name);
    if (by) for (let k = 0; k < peak.length; k++) peak[k] += w * by[k];
  }
  const points = new Map(), sides = [[], []], corners = [null, null];
  // Keep the measurements (out from the middle, down from the eyes, forward)
  // fixed while p moves. A later fit must see the same surface as the first.
  for (let v = 0; v < chart.ids.length; v++) {
    const i = chart.ids[v], d = chart.d[v];
    if (d < -1) continue;
    const p = new Vector3().fromArray(peak, 3 * v).applyMatrix4(frame).sub(eye).multiplyScalar(1000);
    const x = abs(p.x), y = -p.y, z = p.z, side = p.x < 0 ? 1 : 0;
    if (x < 10 || x > 68 || y < 5 || y > 85 || z < -32) continue;
    if (abs(d) < 1 && x > (corners[side]?.x ?? 0)) corners[side] = { x, y };
    const point = { i, v, p, x, y, z, sag: max(0, (age?.getZ(i) ?? 0) * 1000), area: 0, normal: new Vector3() };
    points.set(i, point);
    if (x > 21 && x < 60 && d > 8 && y > 14 && y < 74) sides[side].push(point);
  }
  accumulate(points, geometry.userData.sourceIndex ?? geometry.index, true);
  yield;
  const patch = [], shade = new Map();
  for (const [side, cheek] of sides.entries()) {
    const samples = cheek.filter(p => p.area);
    const corner = corners[side];
    if (!corner || corner.y <= 26 || !samples.length) continue;
    const pupil = abs((side ? eyeR : eyeL).x - eye.x) * 1000;
    for (const a of cheek) {
      const { x, y, z, v } = a, d = chart.d[v];
      const mask = smooth(21, 28, x) * smooth(56, 45, x) * smooth(16, 25, y) * smooth(70, 53, y)
        * smooth(8.5, 15, d) * smooth(58, 46, d) * smooth(-12, 4, z);
      if (!mask) continue;
      // The ellipse starts at the wing of the nose and passes 9 mm outside
      // the moving corner. The cheek rises over it in a rounded step.
      const radius = corner.x + 9 - 16;
      const off = hypot(x - 16, radius * (y - corner.y) / (corner.y - 26)) - radius;
      const fold = bell(off / 12, (y - 38) / 18) * (smooth(-4, 5, off) - .4);
      const pad = bell((x - pupil - 8) / 15, (y - 25) / 12);
      const dz = mask * (depth(a, samples) + 1.7 * fold + 1.8 * pad);
      const dy = mask * .85 * pad;
      a.p.y += dy;
      a.p.z += dz;
      // Back to millimetres in the tilted mouth frame for the contact solve.
      patch.push([3 * v, (inverse[5] * dy + inverse[9] * dz) / 1000, (inverse[6] * dy + inverse[10] * dz) / 1000]);
      shade.set(a.i, { mask, normal: a.normal });
    }
    yield;
  }
  accumulate(points, geometry.index, false);
  for (const [i, { normal }] of shade) {
    if (normal.lengthSq()) normal.normalize();
    else shade.delete(i);
  }
  return { shade, patch };
}
