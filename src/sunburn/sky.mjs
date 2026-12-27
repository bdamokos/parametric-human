// The share of the ultraviolet light on flat ground that reaches each point of a person
// who stands and walks about outdoors and sits down now and then. Light comes from the sun at three heights and from
// the whole sky, half and half, as it does in UVB. The body shades itself: drawn from
// each direction as a map of depths, it shows which points the light reaches.
//
// Dosimeters on manikins found a median of 26 to 39 % on the face, 23 to 36 % on the
// neck, 30 to 35 % on the hand, 13 to 17 % on the forearm and 12 to 23 % on the leg under
// a high sun (Downs and Parisi 2009, Photochem Photobiol Sci 8:1195).
import { Quaternion, Vector3 } from 'three';

const { cos, floor, max, min, PI, sin } = Math, WIDTH = 448, BIAS = .006;

const LIGHT = [];
for (const [up, turns, weight] of [[38, 8, .5], [58, 8, 1], [74, 6, .8]]) LIGHT.push([up, turns, weight * sin(up * PI / 180), true]);
for (const [up, turns] of [[12, 6], [32, 6], [58, 5], [90, 1]]) LIGHT.push([up, turns, cos(min(up, 86) * PI / 180) + (up === 90 ? .25 : 0), false]);
const directions = LIGHT.flatMap(([up, turns, weight, sun], ring) => Array.from({ length: turns }, (_, i) => {
  const e = up * PI / 180, a = 2 * PI * (i + .5 * (ring % 2)) / turns;
  return { way: [cos(e) * sin(a), sin(e), cos(e) * cos(a)], weight: weight / turns, sun };
}));
// On flat ground each half adds up to a half.
for (const sun of [true, false]) {
  const own = directions.filter(d => d.sun === sun), sum = own.reduce((all, { way, weight }) => all + way[1] * weight, 0);
  for (const d of own) d.weight *= .5 / sum;
}

/**
 * A quarter of the day the legs are stretched out on a chair or a towel, with their front
 * towards the sky: adds that to the `share` of points that belong to a leg by `leg`.
 */
export function layLegs(share, normals, leg) {
  const s = sin(1.2), c = cos(1.2);
  for (let i = 0; i < share.length; i++) if (leg[i] > 0) {
    const x = normals[3 * i], y = c * normals[3 * i + 1] + s * normals[3 * i + 2], z = c * normals[3 * i + 2] - s * normals[3 * i + 1];
    const open = directions.reduce((sum, { way, weight }) => sum + weight * max(0, x * way[0] + y * way[1] + z * way[2]), 0);
    share[i] += .25 * leg[i] * (open - share[i]);
  }
}

/** Let the arms of a body in its bind pose hang: turns `points` and `normals` in place. */
export function lowerArms(points, normals, share, joints) {
  const p = new Vector3(), still = new Quaternion();
  const sides = ['l', 'r'].map(s => {
    const from = joints.get('upperarm_' + s), way = joints.get('hand_' + s).clone().sub(from).normalize();
    return { from, turn: new Quaternion().setFromUnitVectors(way, new Vector3(s === 'l' ? .16 : -.16, -1, .04).normalize()) };
  });
  for (let i = 0; i < points.length / 3; i++) if (share[i] > 0) {
    const { from, turn } = sides[points[3 * i] > 0 ? 0 : 1];
    const own = still.clone().slerp(turn, share[i]);
    p.fromArray(points, 3 * i).sub(from).applyQuaternion(own).add(from).toArray(points, 3 * i);
    if (normals) p.fromArray(normals, 3 * i).applyQuaternion(own).toArray(normals, 3 * i);
  }
}

// Nearest surface along one direction, on a square map.
function depths(points, index, right, up, way, middle, reach) {
  const map = new Float32Array(WIDTH * WIDTH).fill(-Infinity), scale = WIDTH / (2 * reach), n = points.length / 3, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = points[3 * i] - middle[0], y = points[3 * i + 1] - middle[1], z = points[3 * i + 2] - middle[2];
    X[i] = (x * right[0] + y * right[1] + z * right[2] + reach) * scale;
    Y[i] = (x * up[0] + y * up[1] + z * up[2] + reach) * scale;
    Z[i] = x * way[0] + y * way[1] + z * way[2];
  }
  for (let f = 0; f < index.length; f += 3) {
    const a = index[f], b = index[f + 1], c = index[f + 2], area = (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);
    if (area < 1e-6) continue; // faces away
    const left = max(0, floor(min(X[a], X[b], X[c]))), last = min(WIDTH - 1, floor(max(X[a], X[b], X[c])));
    const low = max(0, floor(min(Y[a], Y[b], Y[c]))), high = min(WIDTH - 1, floor(max(Y[a], Y[b], Y[c])));
    for (let j = low; j <= high; j++) for (let i = left; i <= last; i++) {
      const x = i + .5 - X[a], y = j + .5 - Y[a], v = (x * (Y[c] - Y[a]) - y * (X[c] - X[a])) / area, w = (y * (X[b] - X[a]) - x * (Y[b] - Y[a])) / area;
      if (v < 0 || w < 0 || v + w > 1) continue;
      const z = Z[a] + v * (Z[b] - Z[a]) + w * (Z[c] - Z[a]), at = j * WIDTH + i;
      if (z > map[at]) map[at] = z;
    }
  }
  return { map, scale };
}

/** The share for each point with its normal. `body` holds the `points` and the `index` that throw the shade. */
export function sunShare(points, normals, body) {
  const n = points.length / 3, out = new Float32Array(n), low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < body.points.length; i++) {
    low[i % 3] = min(low[i % 3], body.points[i]);
    high[i % 3] = max(high[i % 3], body.points[i]);
  }
  const middle = low.map((x, k) => (x + high[k]) / 2), reach = .5 * Math.hypot(...low.map((x, k) => high[k] - x)) + .02;
  const right = new Vector3(), up = new Vector3(), to = new Vector3();
  for (const { way, weight } of directions) {
    to.fromArray(way);
    right.set(way[1] > .99 ? 1 : way[2], 0, way[1] > .99 ? 0 : -way[0]).normalize();
    up.crossVectors(to, right);
    const { map, scale } = depths(body.points, body.index, right.toArray(), up.toArray(), way, middle, reach);
    for (let i = 0; i < n; i++) {
      const o = 3 * i, facing = normals[o] * way[0] + normals[o + 1] * way[1] + normals[o + 2] * way[2];
      if (facing <= 0) continue;
      const x = points[o] + BIAS * normals[o] - middle[0], y = points[o + 1] + BIAS * normals[o + 1] - middle[1], z = points[o + 2] + BIAS * normals[o + 2] - middle[2];
      const u = (x * right.x + y * right.y + z * right.z + reach) * scale - .5, v = (x * up.x + y * up.y + z * up.z + reach) * scale - .5, d = x * way[0] + y * way[1] + z * way[2] + .002;
      const a = floor(u), b = floor(v), s = u - a, t = v - b;
      if (a < 0 || b < 0 || a > WIDTH - 2 || b > WIDTH - 2) continue;
      const k = b * WIDTH + a, open = (map[k] < d ? (1 - s) * (1 - t) : 0) + (map[k + 1] < d ? s * (1 - t) : 0) + (map[k + WIDTH] < d ? (1 - s) * t : 0) + (map[k + WIDTH + 1] < d ? s * t : 0);
      out[i] += weight * facing * open;
    }
  }
  return out;
}
