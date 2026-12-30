// The shape that a seat gives trousers, before any folds: the front settles on the
// thighs, the side seams turn round the hip joints and the fork stays between the legs.
import { MathUtils, Matrix4, Vector3 } from 'three';
import { sitterOf } from '../body-fat/sitting.mjs';
import { legsOf } from '../shared/seated.mjs';

const { abs, ceil, floor, max, min } = Math;
const { clamp, lerp, smoothstep } = MathUtils;

// The height of skin over a flat chart: `at` holds the place of each of its points, across
// and along the chart in steps and then upwards. What is higher counts. Cloth that lies on
// this spans what is steeper than it hangs, `across` and `along`, by step.
function reliefOf(at, index, skip, wide, long, across, along) {
  const top = new Float32Array(wide * long).fill(-1);
  for (let f = 0; f < index.length; f += 3) {
    const a = 3 * index[f], b = 3 * index[f + 1], c = 3 * index[f + 2];
    const ua = at[a], ub = at[b], uc = at[c], va = at[a + 1], vb = at[b + 1], vc = at[c + 1];
    const j0 = max(0, ceil(min(va, vb, vc))), j1 = min(long - 1, floor(max(va, vb, vc)));
    const i0 = max(0, ceil(min(ua, ub, uc))), i1 = min(wide - 1, floor(max(ua, ub, uc)));
    if (!(j1 >= j0 && i1 >= i0) || max(at[a + 2], at[b + 2], at[c + 2]) < 0 || skip(index[f])) continue;
    const det = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
    if (abs(det) < 1e-9) continue;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const s = ((i - ua) * (vc - va) - (uc - ua) * (j - va)) / det, t = ((ub - ua) * (j - va) - (i - ua) * (vb - va)) / det;
      if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
      const z = at[a + 2] + s * (at[b + 2] - at[a + 2]) + t * (at[c + 2] - at[a + 2]), k = j * wide + i;
      if (z > top[k]) top[k] = z;
    }
  }
  const spread = (k, from, fall) => { if (top[from] - fall > top[k]) top[k] = top[from] - fall; };
  for (let k = 0; k < wide * long; k++) { if (k % wide) spread(k, k - 1, across); if (k >= wide) spread(k, k - wide, along); }
  for (let k = wide * long - 1; k >= 0; k--) { if (k % wide < wide - 1) spread(k, k + 1, across); if (k < wide * (long - 1)) spread(k, k + wide, along); }
  // Cloth goes over the edges between these slopes in a round line.
  const round = (step, inside) => {
    const from = top.slice();
    for (let k = 0; k < wide * long; k++) if (inside(k)) top[k] = .5 * from[k] + .25 * (from[k - step] + from[k + step]);
  };
  for (let pass = 0; pass < 2; pass++) {
    round(1, k => k % wide && k % wide < wide - 1);
    round(wide, k => k >= wide && k < wide * (long - 1));
  }
  return (a, b) => {
    const u = clamp(a, 0, wide - 1.001), v = clamp(b, 0, long - 1.001), i = floor(u), j = floor(v), k = j * wide + i;
    return lerp(lerp(top[k], top[k + 1], u - i), lerp(top[k + wide], top[k + wide + 1], u - i), v - j);
  };
}

// How far the skin in front of each leg reaches forward from the hip joint, by its place
// across the leg, outwards from the joint, and down along the thigh. With `sides`, how far
// it reaches outwards, by its place forward from the joint.
const STEP = .012;
export function thighTops(points, index, arm, legs, drape, sides) {
  const p = new Vector3(), at = new Float32Array(points.length);
  return legs.map(({ hip, sign, upper }) => {
    const back = upper.clone().invert();
    for (let i = 0; i < points.length; i += 3) {
      p.fromArray(points, i).sub(hip);
      p.z -= drape(points[i], p.y);
      if (p.y < 0) p.applyQuaternion(back);
      at[i] = (sides ? p.z : sign * p.x) / STEP + 12; at[i + 1] = -p.y / STEP; at[i + 2] = sides ? sign * p.x : p.z;
    }
    const top = reliefOf(at, index, arm, 24, 48, 1.05 * STEP, .5 * STEP);
    return (out, down) => top(out / STEP + 12, down / STEP);
  });
}

// A knee bent to a right angle: along the top of the thigh, round the kneecap and down the
// shin runs one line, and the skin lies this far out from the joint along it. The line
// counts from the joint, in metres.
export const ROUND = .06 * Math.PI / 2;
export function kneeLine(y, z, out) {
  if (z >= 0 && y >= 0) return out.set(Math.atan2(z, y) * .06, Math.sqrt(y * y + z * z), 0);
  return z < 0 ? out.set(z, y, 0) : out.set(ROUND - y, z, 0);
}
export function kneesOf(figure, body, points, index, arm, legs, palette) {
  const { rest, frames } = legsOf(figure, 0), set = frames(90, 90), { skinIndex, skinWeight } = body.geometry.attributes;
  const bent = new Float32Array(points.length), at = new Float32Array(points.length), line = new Vector3();
  for (let i = 0; i < points.length; i += 3) for (let k = 0; k < 4; k++) {
    const w = skinWeight.getComponent(i / 3, k), m = 12 * skinIndex.getComponent(i / 3, k);
    if (w) for (let r = 0; r < 3; r++) bent[i + r] += w * (palette[m + r] * points[i] + palette[m + 3 + r] * points[i + 1] + palette[m + 6 + r] * points[i + 2] + palette[m + 9 + r]);
  }
  return legs.map(({ side, sign }) => {
    const knee = rest['calf_' + side].clone().applyMatrix4(set['thigh_' + side]);
    for (let i = 0; i < points.length; i += 3) {
      const y = bent[i + 1] - knee.y, z = bent[i + 2] - knee.z;
      kneeLine(y, z, line);
      at[i] = sign * (bent[i] - knee.x) / STEP + 9; at[i + 1] = (line.x + .24) / STEP; at[i + 2] = line.y;
    }
    // The cloth hangs from the kneecap to both sides, off the skin beside it.
    const top = reliefOf(at, index, arm, 19, 50, .65 * STEP, .35 * STEP);
    return { knee, top: (out, down) => top(out / STEP + 9, (down + .24) / STEP) };
  });
}

// Hips and knees at right angles, as the blend of every joint.
export function uprightSeat(figure) {
  const { frames, joints } = legsOf(figure, 0);
  return sitterOf(figure)?.palette ?? joints(frames(90, 90));
}

// The skin under a waistband goes with four joints at most, and which ones changes from
// place to place. On a sitter the band would show that as notches in its edge. The way of
// each stitch from the standing to the seated band, made even along it. `way` holds these.
const WALES = 48;
export function evenBand(near, way) {
  const sums = [0, 1].map(() => new Float64Array(4 * (WALES + 1))), at = t => clamp((t + .5) / 3, 0, 1) * WALES;
  near.forEach(({ x, t }, i) => {
    const row = sums[x < 0 ? 1 : 0], k = 4 * Math.round(at(t));
    row[k]++;
    for (let c = 0; c < 3; c++) row[k + 1 + c] += way[3 * i + c];
  });
  // A straight line through what lies near, as the band has ends at the fly and at the back.
  const even = sums.map(row => Array.from({ length: WALES + 1 }, (_, k) => {
    let n = 0, u = 0, uu = 0;
    const v = [0, 0, 0], uv = [0, 0, 0];
    for (let j = max(0, k - 12); j <= min(WALES, k + 12); j++) {
      if (!row[4 * j]) continue;
      const w = Math.exp(-(((j - k) / 4.5) ** 2)), d = j - k;
      n += w; u += w * d; uu += w * d * d;
      for (let c = 0; c < 3; c++) { const m = row[4 * j + 1 + c] / row[4 * j]; v[c] += w * m; uv[c] += w * d * m; }
    }
    const det = n * uu - u * u;
    return v.map((sum, c) => det > 1e-9 ? (uu * sum - u * uv[c]) / det : n ? sum / n : 0);
  }));
  return near.map(({ x, t }, i) => {
    const line = even[x < 0 ? 1 : 0], u = at(t), k = min(WALES - 1, floor(u));
    return [0, 1, 2].map(c => lerp(line[k][c], line[k + 1][c], u - k) - way[3 * i + c]);
  });
}

// The two thighs as they stand, seen from the pelvis: where a step outwards, down and
// forward on the plain leg goes. Three columns for each.
export function thighFrames(skeleton, legs) {
  const own = legs.map(({ side, upper }) => ({ bone: skeleton.bones.findIndex(({ name }) => name === 'thigh_' + side), lay: new Matrix4().makeRotationFromQuaternion(upper) }));
  const out = legs.map(() => new Float64Array(9)), turned = new Matrix4();
  return (toPelvis, blends) => {
    own.forEach(({ bone, lay }, i) => {
      if (blends) {
        const [a, b, c, d, e, f, g, h, l] = blends.subarray(12 * bone, 12 * bone + 9);
        turned.set(a, d, g, 0, b, e, h, 0, c, f, l, 0, 0, 0, 0, 1);
      } else turned.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone]).premultiply(toPelvis);
      const { elements: m } = turned.multiply(lay);
      for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) out[i][3 * c + r] = m[4 * c + r];
    });
    return out;
  };
}

// The place on top of a thigh that a point of the lap slides to, `far` down along it at most.
export function onThigh(m, hip, { base, start, slide, lies }, far, share, out) {
  // Past a right angle the thigh meets the belly ever further from the hip.
  const meets = max(0, (start - lies * m[8]) / max(-m[5], .3)), from = meets < .2 ? meets : .2 + .16 * (1 - Math.exp((.2 - meets) / .16));
  const along = lerp(from, far + max(0, from + .06 - far), slide), aside = base - hip.x;
  out.x += share * (hip.x + aside * m[0] - along * m[3] + lies * m[6]);
  out.y += share * (hip.y + aside * m[1] - along * m[4] + lies * m[7]);
  out.z += share * (hip.z + aside * m[2] - along * m[5] + lies * m[8]);
}

// The fork hangs between the legs. The thighs would swing it forward and up onto the lap.
// On a sitter it stays in front of the body: the fly runs down to it from the waistband,
// and from there the seam between the legs goes back to the seat. `along` and `up` say where
// each point of that seam comes to lie from between the hip joints, by the way of the thighs.
// `behind` is how far forward the end at the seat stays: further back, the seam would dip in
// under the fly and the cloth of the seat bulge out below it.
export function groinOf({ fork, behind = .165 }, waist, { t, x, d, z }) {
  // How deep the seam between the legs is cut below the end of the fly at this wale.
  const inside = Math.sin(((t + 5) % 4 - 1) * Math.PI / 2), saddle = .032 * smoothstep(-inside * Math.SQRT2, .42, 1) + .019 * smoothstep(-inside, .71, 1);
  const share = (1 - smoothstep(abs(x), .006, .056)) * smoothstep(z, -.080, -.030) * smoothstep(d, waist, waist + .03) * (z < .08 ? smoothstep(d, fork - .05, fork) : 1) * (1 - smoothstep(d - fork - saddle, -.005, .095));
  const down = clamp((d - waist) / (fork - waist), 0, 1), front = clamp(z / .115, -.7, 1.2);
  return { share, down: down ** 1.15, out: .014 * Math.sin(Math.PI * down), along: lerp(behind, .169, front), up: -.048 + .054 * max(0, front) ** 1.5 };
}

// The side seam. A blend of joints swings what lies above the hip joint back, and the seam
// would run back, down and forward again. On a sitter it comes down from the waistband and
// turns forward round the joint in one bend, with the pockets on either side of it.
const AHEAD = .14;
export function sideOf({ rise, fork }, waist, { t, d }) {
  const share = smoothstep(t, .3, .9) * (1 - smoothstep(t, 1.15, 1.75)) * smoothstep(d, waist - .004, waist + .03) * (1 - smoothstep(d, fork + .03, fork + .16));
  const above = max(.03, rise - waist), u = clamp((d - rise + above) / (above + AHEAD), 0, 1);
  return { share, above: above * (1 - u) ** 2, along: u * u * AHEAD + max(0, d - rise - AHEAD), turn: u * AHEAD / ((1 - u) * above + u * AHEAD) };
}
export function roundHip(m, hip, { x, z, bend: { above, along, turn } }, out) {
  const nx = turn * m[6], ny = turn * m[7], nz = lerp(1, m[8], turn), out3 = z / Math.sqrt(nx * nx + ny * ny + nz * nz), aside = x - hip.x;
  return out.set(hip.x + aside * lerp(1, m[0], turn) - along * m[3] + out3 * nx,
    hip.y + aside * turn * m[1] + above - along * m[4] + out3 * ny,
    hip.z + aside * turn * m[2] - along * m[5] + out3 * nz);
}
