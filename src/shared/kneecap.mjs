import { MathUtils } from 'three';

const { smoothstep, clamp, lerp } = MathUtils;
const { abs, sin, cos, hypot, max, min } = Math;
const bell = x => Math.exp(-x * x);

// Profile in the plane of the bend, in mm down the leg and forwards.
// Measure the cover over each landmark on the fitted, straight knee.
function cover(points) {
  function sample(at, width, fallback) {
    let high = 0;
    for (const { across, along, back } of points) {
      if (abs(across) < 20 && abs(along - at) < width) high = max(high, -back);
    }
    return high || fallback;
  }
  return { cap: sample(23.6, 20, 54.6), shin: sample(-50.5, 15, 27.7), thigh: sample(85, 12, 66) };
}

function face(a, b) {
  const x = a[1] - b[1], y = b[0] - a[0];
  return { x, y, d: x * a[0] + y * a[1], length: hypot(x, y) };
}

// The kneecap follows two thirds of the turn, the tibial tuberosity all
// of it. Meet the three tangents with a rounded transition over the tendon.
function profile({ cap, shin, thigh }, half, pressure) {
  const turn = half / 3, angle = Math.atan2(-23.6, 54.6) + turn + .10 * smoothstep(half, .60, 1.10);
  const radius = 45 + clamp(cap - 54.6, -30, 10);
  const at = d => [radius * sin(angle) + d * cos(turn), radius * cos(angle) - d * sin(turn)];
  const base = at(-22.5), apex = at(22.5);
  const upper = [-85 * cos(half) - thigh * sin(half), thigh * cos(half) - 85 * sin(half)];
  const lower = [50.5 * cos(half) + shin * sin(half), shin * cos(half) - 50.5 * sin(half)];
  const dx = lower[0] - apex[0], dy = lower[1] - apex[1];
  const faces = [face(upper, base), face(base, apex), face(apex, lower)];
  const corner = 40 * (1 / cos(half) - 1), tangent = 40 * Math.tan(half);
  return p => {
    const front = -p.back, width = abs(p.x), down = -p.along;
    const weight = pressure * smoothstep(-p.facing, .10, .56) * smoothstep(down, -125, -55) * (1 - smoothstep(down, 61, 128));
    p.lift = p.slide = 0;
    if (!weight) return;
    // Sweep the front over a round corner tangent to the two bones.
    const u = clamp(down, -tangent, tangent), a = half * u / tangent;
    const r = 40 + front + .87 * corner * (1 - smoothstep(abs(u), 0, tangent));
    const slide = r * sin(a) + (down - u) * cos(a) + p.z;
    const depth = r * cos(a) - 40 - corner - (down - u) * sin(a) + p.y;
    const along = -p.z + 24 * Math.tanh(slide / 24), ahead = -p.y + 14 * Math.tanh(depth / 14);
    const length = hypot(along, ahead);
    if (length < 15) return;
    let goal = Infinity;
    for (const face of faces) {
      const by = (face.x * along + face.y * ahead) / length;
      if (by <= .12 * face.length) continue;
      const to = face.d / by, near = max(0, 1 - abs(goal - to) / 17);
      goal = min(goal, to) - near * near * 17 / 4;
    }
    if (goal === Infinity) return;
    const t = ((along - apex[0]) * dx + (ahead - apex[1]) * dy) / (dx * dx + dy * dy);
    const below = smoothstep(t, -.1, .32), side = lerp(22, 14, below);
    goal -= width * width / lerp(108, 91, below) + lerp(2, 3.8, below) * smoothstep(width, side - 5, side + 10);
    goal += 3.5 * bell((t - 1) / .31) * bell(width / 17);
    const above = (base[0] - along) * cos(turn) - (base[1] - ahead) * sin(turn) + max(0, width - 8);
    const share = smoothstep(-p.facing, .42, .80) * (1 - smoothstep(t, 1.10, 2.1))
      * (1 - smoothstep(above, -4, 33)) * (1 - smoothstep(width, side, side + 24));
    const lift = 19 * Math.tanh((goal - length) / 19) * share / length;
    p.lift = (-ahead * (1 + lift) - p.y) * weight;
    p.slide = (-along * (1 + lift) - p.z) * weight;
  };
}

// Spread the pressure of the three landmarks across their soft cover.
// A single interpolation of displacement from the fine skin keeps the
// front of the cap rounded on both levels.
export function kneecap(levels) {
  const landmarks = cover(levels[0]);
  const close = p => p.facing < -.05 && abs(p.along) < 155;
  // Walk the fine samples in order along the leg. The kernel below
  // has a reach of 12 * sqrt(6) mm, less than 30 mm in either direction.
  const order = (a, b) => a.along - b.along;
  const source = levels[0].filter(close).sort(order), samples = [];
  let start = 0;
  for (const p of levels.flat().filter(close).sort(order)) {
    while (start < source.length && source[start].along < p.along - 30) start++;
    const near = [];
    let sum = 0;
    for (let i = start; i < source.length && source[i].along < p.along + 30; i++) {
      const q = source[i];
      if (abs(p.across - q.across) > 23) continue;
      const d = ((p.along - q.along) / 12) ** 2 + ((p.across - q.across) / 9) ** 2;
      if (d > 6) continue;
      const weight = Math.exp(-d / 2);
      sum += weight;
      near.push({ q, weight });
    }
    if (sum) samples.push({ p, near, sum });
  }
  return (half, pressure) => {
    const shape = profile(landmarks, half, pressure);
    for (const q of source) shape(q);
    for (const { p, near, sum } of samples) {
      let lift = 0, slide = 0;
      for (const { q, weight } of near) {
        lift += weight * q.lift;
        slide += weight * q.slide;
      }
      p.y += lift / sum;
      p.z += slide / sum;
    }
  };
}
