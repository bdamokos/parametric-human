import { MathUtils, Quaternion, Vector3 } from 'three';
import { worldPoint, Z } from '../math.mjs';
import { finish } from '../shared/pose-grid.mjs';

const { abs, atan2, floor, hypot, max, min, sin } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const pitch = .064;

// Horizontal sections of the finished shell, independent of vertex order.
// Smooth the measures so a pocket, vent or gather does not change the
// pitch of every thread on that row. Omit the sleeves from the girths.
function profile(position, sleeves) {
  let top = -Infinity, base = Infinity;
  for (let i = 0; i < position.count; i++) {
    if (sleeves?.[i] > .5) continue;
    base = min(base, position.getY(i));
    top = max(top, position.getY(i));
  }
  if (top < base) return p => p.x;
  const steps = max(1, Math.ceil((top - base) / .04));
  const scale = steps / max(.001, top - base);
  const rows = Array.from({ length: steps + 1 }, () => ({ width: 0, front: -Infinity, back: Infinity }));
  for (let i = 0; i < position.count; i++) {
    if (sleeves?.[i] > .5) continue;
    const row = rows[Math.round(scale * (position.getY(i) - base))];
    row.width = max(row.width, abs(position.getX(i)));
    row.front = max(row.front, position.getZ(i));
    row.back = min(row.back, position.getZ(i));
  }
  for (let j = 0; j <= steps; j++) {
    const row = rows[j];
    if (!Number.isFinite(row.back)) Object.assign(row, rows[j - 1]);
    row.depth = max(.01, (row.front - row.back) * .5);
    row.centre = (row.front + row.back) * .5;
  }
  for (const key of ['width', 'depth', 'centre']) {
    for (let pass = 0; pass < 3; pass++) {
      const current = rows.map(r => r[key]);
      rows.forEach((r, i) => {
        r[key] = .5 * current[i] + .25 * ((current[i - 1] ?? current[i]) + (current[i + 1] ?? current[i]));
      });
    }
  }
  return p => {
    const t = clamp((p.y - base) * scale, 0, steps), j = min(steps - 1, floor(t));
    const a = rows[j], b = rows[j + 1];
    const w = lerp(a.width, b.width, t - j), d = lerp(a.depth, b.depth, t - j);
    const z = p.z - lerp(a.centre, b.centre, t - j);
    // Arc length along an ellipse to first order in its eccentricity.
    // Reflect the back panel at the two side seams. No triangle ever
    // interpolates from one end of the whole circumference to the other.
    const angle = atan2(p.x * d, abs(z) * w);
    return .5 * (w + d) * angle + .25 * (w - d) * sin(2 * angle);
  };
}

// Transport the cutting line from the upper arm through the bent elbow
// without picking up roll from either joint's own reference axes.
function sleeve(bones, side) {
  const sign = side === 'l' ? 1 : -1;
  const start = worldPoint(bones['upperarm_' + side]), elbow = worldPoint(bones['lowerarm_' + side]);
  const upper = elbow.clone().sub(start), lower = worldPoint(bones['hand_' + side]).sub(elbow).normalize();
  const length = upper.length();
  upper.normalize();
  const out = Z.clone().cross(upper).normalize();
  const wrist = out.clone().applyQuaternion(new Quaternion().setFromUnitVectors(upper, lower));
  const q = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
  return (p, weight, u, v) => {
    q.subVectors(p, elbow);
    const t = smoothstep(q.dot(upper) + q.dot(lower), -.204, .204);
    along.lerpVectors(upper, lower, t).normalize();
    across.lerpVectors(out, wrist, t);
    front.crossVectors(along, across).normalize();
    across.crossVectors(front, along);
    const x = q.dot(across), z = q.dot(front);
    const arc = atan2(x, abs(z)) * hypot(x, z);
    p.x = lerp(u, sign * (abs(start.x) + .015) + arc, weight);
    p.y = lerp(v, start.y - length - q.dot(along), weight);
  };
}

function armWeights(figure, { skinIndex, skinWeight }) {
  const arm = figure.skeleton.bones.map(b => /^(upperarm|lowerarm|hand)_/.test(b.name));
  const result = new Float32Array(skinIndex.count);
  for (let i = 0; i < result.length; i++) for (let j = 0; j < 4; j++) {
    if (arm[skinIndex.getComponent(i, j)]) result[i] += skinWeight.getComponent(i, j);
  }
  return result;
}

// A triangle straddling a side seam can have almost coincident UVs on
// opposite sides of the fold. Restore its area in pattern space, keeping
// the orientation of each panel. Average the corrections by physical area
// so the little triangles at cut edges cannot drag the surrounding cloth.
function* easeSeams({ attributes: { position, uv }, index }) {
  const ids = index.array;
  const area = new Float32Array(ids.length / 3), sum = new Float32Array(position.count);
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let t = 0; t < ids.length; t += 3) {
    const i = ids[t], j = ids[t + 1], k = ids[t + 2];
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, j).sub(a);
    c.fromBufferAttribute(position, k).sub(a);
    const w = b.cross(c).length() / (pitch * pitch);
    area[t / 3] = w;
    sum[i] += w;
    sum[j] += w;
    sum[k] += w;
  }
  const du = new Float32Array(position.count), dv = new Float32Array(position.count);
  for (let pass = 0; pass < 6; pass++) {
    if (pass % 2 === 0) yield;
    du.fill(0); dv.fill(0);
    for (let t = 0; t < ids.length; t += 3) {
      const i = ids[t], j = ids[t + 1], k = ids[t + 2];
      const u = uv.getX(j) - uv.getX(i), v = uv.getY(j) - uv.getY(i);
      const x = uv.getX(k) - uv.getX(i), y = uv.getY(k) - uv.getY(i);
      const det = u * y - v * x, w = area[t / 3];
      // The gradient of twice the signed area is the perpendicular to
      // the opposite edge. Limit the step on nearly collapsed triangles.
      const norm = u * u + v * v + x * x + y * y + (u - x) ** 2 + (v - y) ** 2;
      const step = w * ((det < 0 ? -w : w) - det) / max(.05 * w, norm, 1e-12);
      du[i] += (v - y) * step;
      dv[i] += (x - u) * step;
      du[j] += y * step;
      dv[j] -= x * step;
      du[k] -= v * step;
      dv[k] += u * step;
    }
    for (let i = 0; i < position.count; i++) {
      if (sum[i] > 0) uv.setXY(i, uv.getX(i) + du[i] / sum[i], uv.getY(i) + dv[i] / sum[i]);
    }
  }
}

// Lay the grain once on the bind pattern. Printed colour (uv1) and the
// optional hardware mask (uv2) retain their own coordinates.
export const garmentGrain = (figure, mesh, kind) => finish(layGrain(figure, mesh, kind));
export function* layGrain(figure, mesh, kind) {
  if (figure.detail?.cloth === 'plain') return;
  const { attributes } = mesh.geometry, { position, uv } = attributes;
  const arms = kind === 'bodice' ? armWeights(figure, attributes) : null;
  const sleeves = arms && ['l', 'r'].map(s => sleeve(figure.bones, s));
  const shoulder = arms && worldPoint(figure.bones.upperarm_l);
  const arc = profile(position, arms), p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    let u = arc(p), v = p.y;
    if (arms) {
      // The chest opens into a flat yoke above the armscye. Continue
      // the vertical grain up and over the shoulder to the back seam.
      const h = p.y - shoulder.y;
      u = lerp(u, p.x, smoothstep(h, -.11, .01));
      v += .55 * smoothstep(h, -.08, .08) * (.1 - abs(p.z - shoulder.z));
      if (arms[i]) {
        sleeves[Number(p.x < 0)](p, arms[i], u, v);
        u = p.x;
        v = p.y;
      }
    }
    uv.setXY(i, u / pitch, v / pitch);
  }
  yield* easeSeams(mesh.geometry);
  uv.needsUpdate = true;
}
