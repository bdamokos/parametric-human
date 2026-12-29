// The facing skin in the bisector of a bent leg, in millimetres. x goes
// outwards, y into the fold from the joint, z from calf to thigh. The
// height of a pad is positive towards its neighbour, so the two heights
// add up to the overlap. Which pad a triangle belongs to is fixed at rest.
import { MathUtils } from 'three';

const { min, max, abs, exp, tanh, log1p } = Math, { smoothstep, lerp } = MathUtils;
const STEP = 3, HALF = 35, WIDTH = 2 * HALF + 1, LENGTH = 86;
const KEEP = .415; // Two fifths of the pad depth plus a margin for the rig's bow.
const bell = x => exp(-.5 * x * x);
const kernel = Float64Array.from({ length: LENGTH }, (_, i) => bell(i * STEP / 33));

function heights(pad, points, triangles) {
  pad.fill(-Infinity);
  for (let k = 0; k < triangles.length; k += 3) {
    const a = points[triangles[k]], b = points[triangles[k + 1]], c = points[triangles[k + 2]];
    if (max(a.y, b.y, c.y) < 35 || max(a.back, b.back, c.back) < 0) continue;
    const sign = a.along + b.along + c.along > 0 ? 1 : -1;
    const px = b.x - a.x, py = b.y - a.y, qx = c.x - a.x, qy = c.y - a.y;
    const det = px * qy - py * qx;
    if (sign * det >= -1e-6) continue;
    const left = max(-HALF, Math.ceil(min(a.x, b.x, c.x) / STEP)), right = min(HALF, Math.floor(max(a.x, b.x, c.x) / STEP));
    const near = max(0, Math.ceil(min(a.y, b.y, c.y) / STEP)), far = min(LENGTH - 1, Math.floor(max(a.y, b.y, c.y) / STEP));
    const base = (sign > 0 ? 0 : LENGTH * WIDTH) + HALF;
    for (let j = near; j <= far; j++) for (let i = left; i <= right; i++) {
      const x = i * STEP - a.x, y = j * STEP - a.y;
      const s = (x * qy - y * qx) / det, t = (y * px - x * py) / det;
      if (s < -1e-7 || t < -1e-7 || s + t > 1.0000001) continue;
      const at = base + j * WIDTH + i;
      pad[at] = max(pad[at], -sign * (a.z + s * (b.z - a.z) + t * (c.z - a.z)));
    }
  }
}

// Average the displaced cross-section over the length of a shoulder.
function press(pad, area, load) {
  let total = 0;
  for (let j = 0, k = 0; j < LENGTH; j++) {
    let sum = 0;
    for (let i = 0; i < WIDTH; i++, k++) sum += max(0, pad[k] + pad[k + WIDTH * LENGTH]);
    total += area[j] = sum * STEP;
  }
  // A triangle grazing one or two samples can change sides as the
  // grid turns. Wait for a grid cell's worth of displaced volume.
  if (total * STEP < STEP ** 3) return false;
  for (let j = 0; j < LENGTH; j++) {
    let sum = 0, weight = 0;
    for (let i = 0; i < LENGTH; i++) {
      const by = kernel[abs(j - i)];
      sum += area[i] * by;
      weight += by;
    }
    // 20 cm² displaced in a section fills a shoulder. Wider sections
    // still contribute, but the free edge can only stretch so far.
    const by = sum / (weight * 2000);
    load[j] = by < 1 ? by : 1 + .26 * tanh((by - 1) / .26);
  }
  return smoothstep(total * STEP, 0, 90000);
}

function spread(p, load) {
  const { x, y, z, along, back, facing } = p;
  if (y <= 0 || y >= (LENGTH - 1) * STEP || abs(along) >= 236) return;
  const j = y / STEP, i = Math.floor(j), pressure = lerp(load[i], load[i + 1], j - i);
  const thigh = along > 0;
  const reach = smoothstep(facing, thigh ? -.62 : -.44, .39) * (1 - smoothstep(abs(along), 156, 236));
  if (reach) {
    const shoulder = thigh ? 14 * bell((z - 26) / 50) : 11 * bell((z + 8) / 30);
    p.x += reach * tanh((x + (thigh ? 8 : -8)) / 32) * pressure * smoothstep(y, 2, 56) * shoulder;
  }
  if (back <= -4) return;
  // The skin at the end of the crease is continuous round the hinge.
  p.x += pressure * 2 * tanh(x / 30) * bell((y - 39) / 19) * bell((z - 9) / 20) * smoothstep(back, 8, 29);
  // Round the hollow on each side of the joint. On the medial side
  // it lies a little closer to the calf.
  const side = Math.sign(x), radius = x < 0 ? 66 : 61;
  const tip = bell((y - 44) / 24) * bell((z - 8 * side) / 25) * smoothstep(back, 8, 22) * smoothstep(abs(x), 21, 40);
  if (tip) p.x += side * tip * min(1, pressure * 1.35) * log1p(exp((radius - abs(p.x)) / 4)) * 3.1;
  const roll = smoothstep(-along, 0, 43) * smoothstep(abs(x), 10, 48) * smoothstep(back, -4, 39);
  if (roll) p.z -= roll * bell((y - 69) / 42) * pressure ** .59 * bell((z - 20) / 31) * (5 + 5.8 * smoothstep(x, -32, 24));
  const edge = bell((y - 44) / 18) * smoothstep(back, 6, 24) * smoothstep(abs(x), 20, 40);
  if (!edge) return;
  const mid = side * (2.5 + .165 * (y - 38));
  const from = p.z - mid;
  const soften = edge * min(1, pressure * 1.5) * bell(from / 20);
  // Round the lip of the bulge. Limit the turn by its outward motion
  // so a free point never moves in towards a crease on its own.
  p.x += side * soften * (1.6 * bell(from / 7) + log1p(exp((radius - 4 - abs(p.x)) / 3)) * 2);
  const out = max(0, (p.x - x) * side);
  const turn = p.z - z - soften * .8 * from;
  p.z = z + (thigh ? max(-out, turn) : min(out, turn));
}

// Sample the penetration. A missing grid corner contributes no force.
function penetration({ x, y, z, along }, pad) {
  if (y <= 0 || y >= STEP * (LENGTH - 1) || abs(x) >= HALF * STEP) return 0;
  const s = along > 0 ? 1 : -1, u = x / STEP + HALF, v = y / STEP, i = Math.floor(u), j = Math.floor(v);
  const k = (s > 0 ? WIDTH * LENGTH : 0) + j * WIDTH + i, a = u - i, b = v - j;
  return lerp(lerp(max(0, pad[k] - s * z), max(0, pad[k + 1] - s * z), a),
    lerp(max(0, pad[k + WIDTH] - s * z), max(0, pad[k + WIDTH + 1] - s * z), a), b);
}

// Coarser triangles bridge the convex rim. Leave room for the error of
// the chord between vertices when both levels sample the fine field.
function compress(p, pad, sin, cos, allowance) {
  const { y, z, along, back } = p;
  const reach = smoothstep(abs(along), 2, 20) * smoothstep(back, -2, 10) * smoothstep(y, 37, 71);
  if (!reach) return;
  const d = penetration(p, pad), s = along > 0 ? 1 : -1;
  if (!d) return;
  // Measure pad thickness perpendicular to the corresponding bone.
  const share = s > 0 ? .47 : .53;
  const limit = (y * cos - KEEP * back) / sin - s * z;
  p.z += s * min(max(0, limit), (d + allowance * Math.expm1(-d / allowance)) * reach * share);
}

export function kneePads() {
  const pad = new Float64Array(2 * WIDTH * LENGTH), area = new Float64Array(LENGTH), load = new Float64Array(LENGTH);
  return (levels, triangles, sin, cos) => {
    heights(pad, levels[0], triangles);
    const pressure = press(pad, area, load);
    if (!pressure) return false;
    const brace = smoothstep(pressure, 0, .015);
    for (const points of levels) for (const p of points) {
      spread(p, load);
      // Bone blending alone can flatten the underside of the thigh.
      // Let the rim spread back instead of pulling clear skin down.
      if (p.along > 20 && p.back > 0) {
        const thickness = p.y * cos - p.z * sin;
        const short = max(0, KEEP * p.back - thickness);
        const support = smoothstep(p.along, 37, 46) * smoothstep(p.back, 8, 24)
          * smoothstep(p.y, 34, 54) * smoothstep(thickness, 0, 9);
        p.y += brace * support * short / cos;
      }
    }
    heights(pad, levels[0], triangles);
    for (const points of levels) for (const p of points) {
      compress(p, pad, sin, cos, points === levels[0] ? 6.5 : 20);
    }
    return pressure;
  };
}
