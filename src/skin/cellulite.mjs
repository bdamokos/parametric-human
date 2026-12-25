// The dimpled skin of cellulite: strands that tie the skin down pull it in while
// the fat between them pushes out. It lies on the back and side of the thighs, on
// the hips and the lower buttocks (Friedmann et al. 2017, Clin Cosmet Investig
// Dermatol 10:17). No source gives dimples in millimetres, so their size is an
// estimate. One field in space for each leg, so it runs over seams and fades out
// instead of ending. It has no colour of its own.
import { Vector3 } from 'three';
import { random, smooth } from './chart.mjs';
import { cloud, hash } from './noise.mjs';

const { floor, hypot, max, min } = Math;

/** Items of paint for `skinLayers`, one for each leg. They only have height. */
export function cellulite(surface, strength, { seed }) {
  const next = random(seed), items = [], { points, joints } = surface;
  for (const [side, way] of [['l', 1], ['r', -1]]) {
    const own = floor(1e6 * next()), hip = joints.get('thigh_' + side), knee = joints.get('calf_' + side);
    if (!hip || !knee) continue;
    const down = knee.clone().sub(hip), long = down.length(), back = new Vector3(0, 0, -1), mm = (x, y, z, size, tall, more) => cloud(1000 * x / size, 1000 * y / tall, 1000 * z / size, own + more);
    down.divideScalar(long);
    back.addScaledVector(down, -back.dot(down)).normalize();
    const out = new Vector3().crossVectors(back, down);
    if (out.x * way < 0) out.negate();
    // The middle of the site looks backwards and a little outwards.
    const to = back.clone().multiplyScalar(.74).addScaledVector(out, .67);
    /** How much of it a point carries, from 0 to 1, given from the hip joint in metres. */
    const site = (x, y, z) => {
      const along = x * down.x + y * down.y + z * down.z, rx = x - along * down.x, ry = y - along * down.y, rz = z - along * down.z, far = hypot(rx, ry, rz) || 1;
      const uneven = mm(x, y, z, 45, 45, 0), t = along / long + .12 * uneven, middle = way * (x + hip.x);
      // Nothing in the middle between the buttocks, or on a hand that hangs beside the hip.
      if (t < -.42 || t > 1 || middle < .02 || far > .24) return 0;
      return smooth(-.12, .55, (rx * to.x + ry * to.y + rz * to.z) / far + .3 * uneven) * smooth(-.42, -.1, t) * smooth(1, .6, t) * smooth(.02, .055, middle);
    };
    const spots = new Map();
    for (let i = 0; i < points.length; i += 3) {
      const key = [0, 1, 2].map(k => floor(points[i + k] / .025)).join();
      if (!spots.has(key) && site(points[i] - hip.x, points[i + 1] - hip.y, points[i + 2] - hip.z)) spots.set(key, [points[i], points[i + 1], points[i + 2], .045]);
    }
    if (spots.size) items.push({ point: hip, n: back, wide: true, spots: [...spots.values()], paint(p, n, sum) {
      const x = p[0] - hip.x, y = p[1] - hip.y, z = p[2] - hip.z, here = site(x, y, z);
      if (!here) return;
      // Soft dents and low bumps strewn through space, which melt into each other: noise
      // on a grid has flat tops with steep edges, and skin has neither.
      const row = mm(x, y, z, 70, 24, 200), much = here * (.15 + .95 * strength ** 1.3), gather = min(1.15, .8 + .6 * row + .35 * strength) * (.35 + .65 * smooth(.35, .95, here));
      // Towards the end of the site the hollows get shallow, or a lone one would look like a scar.
      const strewn = (cell, least, bumps, more) => {
        const a = 1000 * x / cell, b = 1000 * y / cell, c = 1000 * z / cell;
        let low = 0;
        for (let k = floor(c) - 1; k <= floor(c) + 1; k++) for (let j = floor(b) - 1; j <= floor(b) + 1; j++) for (let i = floor(a) - 1; i <= floor(a) + 1; i++) {
          const some = n => .5 + .5 * hash(i + 157 * k, j, own + more + n), size = least + (1 - least) * some(0), u = a - i - some(1), w = c - k - some(3);
          // A little longer round the limb than along it, each with a slight tilt of its own.
          const v = (1.15 + .4 * some(6)) * (b - j - some(2) + .5 * (some(7) - .5) * (u + w)), far = (u * u + v * v + w * w) / (size * size);
          if (far < 1) low += (1 - far) ** 3 * (some(4) < bumps ? -.7 * some(5) : max(0, gather) * (.6 + 1.1 * some(5)) * size * size);
        }
        return low;
      };
      // Hollows of 8 to 18 mm, with small sharper ones between them.
      const low = much * (1.8 * strewn(21, .55, .45, 400) + .3 * strewn(11, .6, .5, 500) + .25 * row);
      sum[3] -= .001 * (low > 0 ? low / hypot(1, low / 1.7) : low);
    } });
  }
  return items;
}
