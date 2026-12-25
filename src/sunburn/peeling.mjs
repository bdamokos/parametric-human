// Where burnt skin peels, and how far it has come on a given day. Dead skin tears open in
// many small round holes. They grow, run into each other and leave outlines like those of
// islands on a map, with a loose edge that curls outwards.
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, Vector3 } from 'three';
import { random, smooth } from '../skin/chart.mjs';
import { layering } from '../skin/layers.mjs';
import { finish } from '../shared/pose-grid.mjs';

const { abs, atan2, cos, exp, floor, hypot, max, min, PI, round, sin } = Math;
const TURN = 2 * PI, STEPS = 96;
export const REACH = 8; // millimetres on either side of an edge that a texel can tell

// An outline as a table of radii round a circle, about 1 on average.
function outline(next, long, lobes) {
  const waves = [2, 3, 4, 5, 7, 9, 13, 19, 27].map(k => [k, (k < 3 ? long : k < 6 ? lobes : .3 * lobes) * (next() - .5) * 2 / k ** .55, TURN * next()]);
  const table = new Float32Array(STEPS), fray = lobes > .3 ? .05 : .01;
  for (let i = 0; i < STEPS; i++) table[i] = max(.35, waves.reduce((sum, [k, a, turn]) => sum + a * cos(k * TURN * i / STEPS + turn), 1) + fray * (next() - .5));
  return table;
}
export const radiusAt = (table, angle) => {
  const x = (angle / TURN + 1) % 1 * STEPS, i = floor(x) % STEPS, t = x - floor(x);
  return table[i] + t * (table[(i + 1) % STEPS] - table[i]);
};

/**
 * Holes in the dead skin of a surface: `at` in metres, axes `x`, `y` and `n`, the full
 * `size` in millimetres, the day it opens after the burn began to peel, `from`, and an
 * outline. `prone(i)` tells how readily a vertex peels, `fine(i)` how small its holes stay.
 */
export function holesIn({ points, normals, index }, prone, fine, seed) {
  const next = random(seed), holes = [], p = [new Vector3(), new Vector3(), new Vector3()], n = new Vector3(), e = new Vector3();
  const beside = normal => {
    const x = abs(normal.z) > .95 ? new Vector3(1, 0, 0) : new Vector3(normal.y, -normal.x, 0);
    return x.addScaledVector(normal, -x.dot(normal)).normalize();
  };
  const add = (at, normal, size, from, kind) => {
    const x = beside(normal);
    holes.push({ at, n: normal, x, y: normal.clone().cross(x), size, from, kind, table: kind === 'large' ? outline(next, .34, .34) : outline(next, .3 + .3 * next(), .12), lip: next(), turn: TURN * next() });
  };
  // Large ones about 5 cm apart and small ones about 1 cm apart, on skin that is sure to peel.
  const kinds = [['large', 1000], ['small', 26000]], owed = [.5, .5];
  for (let f = 0; f < index.count; f += 3) {
    const t = [0, 1, 2].map(k => index.getX(f + k)), share = (prone(t[0]) + prone(t[1]) + prone(t[2])) / 3;
    if (share < .06) continue;
    t.forEach((i, k) => p[k].fromArray(points, 3 * i));
    const area = .5 * n.copy(p[1]).sub(p[0]).cross(e.copy(p[2]).sub(p[0])).length(), small = (fine(t[0]) + fine(t[1]) + fine(t[2])) / 3;
    kinds.forEach(([kind, density], k) => {
      owed[k] += area * density * share ** 1.5 * (1 + 1.6 * small);
      while (owed[k] > next() + .5) {
        owed[k]--;
        let a = next(), b = next();
        if (a + b > 1) [a, b] = [1 - a, 1 - b];
        const at = p[0].clone().multiplyScalar(1 - a - b).addScaledVector(p[1], a).addScaledVector(p[2], b);
        const normal = new Vector3();
        t.forEach((i, j) => normal.addScaledVector(e.fromArray(normals, 3 * i), [1 - a - b, a, b][j]));
        normal.normalize();
        const from = 4.2 * next() ** 1.2 * (1.25 - .5 * share);
        if (kind === 'small') add(at, normal, (.6 + 3.6 * next() ** 2.6) * (1 - .35 * small), from, kind);
        else {
          // Three or four that meet make an outline no circle has.
          const size = (5 + 14 * next() ** 1.5) * (.5 + .5 * share) * (1 - .62 * small), more = floor(1 + 3.4 * next());
          for (let m = 0; m < more; m++) {
            const turn = TURN * next(), far = m ? .001 * size * (.7 + .5 * next()) : 0, x = beside(normal);
            const place = at.clone().addScaledVector(x, far * cos(turn)).addScaledVector(e.copy(normal).cross(x), far * sin(turn));
            add(place, normal.clone(), size * (m ? .45 + .5 * next() : 1), from + (m ? .8 * next() : 0), kind);
          }
        }
      }
    });
  }
  return holes;
}

/** The holes as they are `days` after the skin began to peel. */
export const grown = (holes, days) => holes.flatMap(hole => {
  const age = days - hole.from;
  if (age <= 0) return [];
  const radius = hole.size * (1 - exp(-age / 1.3));
  // The loose edge is rubbed off in time, and new dead skin grows over the rest.
  const loose = (1 - smooth(3.5, 7.5, age)) * smooth(0, .3, age), fresh = 1 - smooth(5, 12, age);
  return radius < .35 || !fresh ? [] : [{ ...hole, radius, loose, fresh: fresh * (.15 + .85 * smooth(1.5, 7, radius)) }];
});

/** How loose the edge of a hole is at an angle: whole stretches lie flat, others stand up. */
export const looseAt = (hole, angle) => hole.loose * (.3 + .7 * smooth(-.35, .75, .75 * cos(angle - hole.turn) + .55 * cos(3 * angle + 7 * hole.lip) + .35 * cos(5 * angle + 19 * hole.lip) + .5 * (hole.lip - .3))) * smooth(hole.kind === 'large' ? -1.3 : -.7, hole.kind === 'large' ? -.5 : .4, cos(2 * angle + 11 * hole.lip) + .6 * cos(angle + 5 * hole.lip));

/** Millimetres from a point to the edge of a hole, above zero inside. */
export function inside(hole, p, turn) {
  const x = 1000 * (p[0] - hole.at.x), y = 1000 * (p[1] - hole.at.y), z = 1000 * (p[2] - hole.at.z);
  const h = x * hole.n.x + y * hole.n.y + z * hole.n.z;
  if (abs(h) > 6 + .5 * hole.radius) return -Infinity;
  const u = x * hole.x.x + y * hole.x.y + z * hole.x.z, v = x * hole.y.x + y * hole.y.y + z * hole.y.z, angle = atan2(v, u);
  if (turn) turn.angle = angle;
  return hole.radius * radiusAt(hole.table, angle) - hypot(u, v);
}

/**
 * A picture of the holes for the shader, in parts of the UV map. Red is the distance to
 * the nearest edge, green how loose that edge is, blue how fresh the skin inside is.
 */
export function peelPicture(surface, holes, width) {
  const spot = {}, items = holes.map(hole => {
    const reach = .001 * (1.6 * hole.radius + 5);
    return { spots: [[hole.at.x, hole.at.y, hole.at.z, reach]], paint(p, n, out) {
      if (n[0] * hole.n.x + n[1] * hole.n.y + n[2] * hole.n.z < .15 * hypot(n[0], n[1], n[2])) return;
      const d = inside(hole, p, spot) + REACH;
      if (d <= 0) return;
      if (d > out[1]) {
        out[1] = d;
        out[4] = looseAt(hole, spot.angle);
      }
      if (d > REACH - .6) out[5] = max(out[5], hole.fresh);
    } };
  });
  const layers = finish(layering(surface, items));
  if (!layers) return null;
  const { windows, scan } = layers, texels = width * width, data = new Uint8Array(4 * texels * windows.length);
  windows.forEach((window, part) => scan(window, width, (i, out, bare) => {
    const o = 4 * (texels * part + i);
    if (bare) return data.fill(0, o, o + 4);
    data[o] = round(255 * min(1, out[1] / (2 * REACH)));
    data[o + 1] = round(255 * out[4]);
    data[o + 2] = round(255 * out[5]);
    data[o + 3] = 255;
  }));
  const texture = Object.assign(new DataArrayTexture(data, width, width, windows.length), { format: RGBAFormat, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return { texture, windows };
}
