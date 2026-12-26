// A straight cut for the foundation pieces, which are cut on the skin and so
// follow the body closely by themselves. Fitted is what they are.
import { MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { armTest, waist } from './patterns.mjs';

const { abs, floor, hypot, max, min } = Math;
const { lerp, smoothstep } = MathUtils;
const step = .012;

// How far the trunk reaches at each height above the belt, evened out.
function reach(points, use, belt) {
  const rows = Array.from({ length: 26 }, () => ({ side: 0, front: 0, back: 0 }));
  points.forEach((p, i) => {
    const row = rows[Math.round((p.y - belt) / step)];
    if (!row || !use(i)) return;
    row.side = max(row.side, abs(p.x));
    row.front = max(row.front, p.z);
    row.back = max(row.back, -p.z);
  });
  return (key, h) => {
    const t = min(max(h / step, 0), rows.length - 1.001), k = floor(t), at = j => rows[min(max(j, 0), rows.length - 1)][key];
    return lerp((at(k - 1) + at(k) + at(k + 1)) / 3, (at(k) + at(k + 1) + at(k + 2)) / 3, t - k);
  };
}

// From the ribs the sides and the back go straight to the hem, which stays put.
function trunk(figure, geometry, points, inset) {
  const belt = waist(figure), sleeve = armTest(figure, { geometry }), chest = .215;
  const at = reach(points, i => !sleeve(i), belt);
  const line = (key, h) => max(at(key, h), lerp(at(key, 0) + .006, at(key, chest), min(1, h / chest)));
  points.forEach((p, i) => {
    const h = p.y - belt, share = sleeve(i) ? 0 : smoothstep(inset[i], .002, .045) * (1 - smoothstep(h, chest - .06, chest));
    if (!share) return;
    p.x *= lerp(1, line('side', h) / at('side', h), share);
    const key = p.z > 0 ? 'front' : 'back';
    p.z *= lerp(1, line(key, h) / at(key, h), share);
  });
}

// Each leg keeps the width of the middle of the thigh, down to its hem.
function legs(figure, points) {
  const p = new Vector3(), out = new Vector3();
  for (const side of ['l', 'r']) {
    const [hip, knee, ankle] = ['thigh_', 'calf_', 'foot_'].map(name => worldPoint(figure.bones[name + side])), sign = Math.sign(hip.x);
    const axis = y => y > knee.y ? out.lerpVectors(hip, knee, (hip.y - y) / (hip.y - knee.y)) : out.lerpVectors(knee, ankle, (knee.y - y) / (knee.y - ankle.y));
    const own = points.filter(q => q.x * sign > 0 && q.y < lerp(hip.y, knee.y, .3));
    let thigh = 0;
    for (const q of own) if (abs(q.y - lerp(hip.y, knee.y, .45)) < .02) thigh = max(thigh, (q.x - axis(q.y).x) * sign);
    // Not past the middle, where the other leg is.
    const width = min(thigh + .004, abs(knee.x) - .008);
    for (const q of own) {
      const c = axis(q.y), dx = q.x - c.x, dz = q.z - c.z, r = hypot(dx, dz) || 1;
      const free = smoothstep(lerp(hip.y, knee.y, .3) - q.y, 0, .16), k = lerp(1, max(1, width / r), free);
      p.set(c.x + dx * k, q.y, c.z + dz * k);
      q.copy(p);
    }
  }
}

export function straighten(figure, geometry, inset, slot) {
  const { position } = geometry.attributes, points = inset.map((_, i) => new Vector3().fromBufferAttribute(position, i));
  if (slot === 'bottom') legs(figure, points);
  else trunk(figure, geometry, points, inset);
  points.forEach((p, i) => position.setXYZ(i, p.x, p.y, p.z));
  geometry.computeVertexNormals();
}
