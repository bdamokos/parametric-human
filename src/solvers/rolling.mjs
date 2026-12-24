// How a thing on wheels follows a route. No Three.js. The fixed wheels cannot
// slide sideways, so their axle always points along its own path. Casters
// trail behind their kingpins. Metres, radians; positive yaw turns right.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// Uniform table over [0, length], read with a cubic (C1) or a line.
export function table(values, step, { smooth = true } = {}) {
  const n = values.length - 1;
  return x => {
    const u = clamp(x / step, 0, n), i = Math.min(n - 1, Math.floor(u)), t = u - i;
    if (n < 1) return values[0];
    const a = values[i], b = values[i + 1];
    if (!smooth) return a + (b - a) * t;
    const p = i ? (b - values[i - 1]) / 2 : b - a, q = i + 1 < n ? (values[i + 2] - a) / 2 : b - a;
    return a + t * (p + t * (3 * (b - a) - 2 * p - q + t * (p + q - 2 * (b - a))));
  };
}

// Points the axle passes through. Corners are rounded to `radius`, so that the
// thing really can take them.
function rounded(points, radius) {
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
    const turn = wrap(Math.atan2(v[1], v[0]) - Math.atan2(u[1], u[0]));
    if (Math.abs(turn) < 1e-4) continue;
    // Curvature rises and falls as a bell, twice as sharp at the peak as a
    // circular arc of the same length.
    const span = 2 * radius * Math.abs(turn);
    const n = Math.max(8, Math.ceil(span / .02)), heading = Math.atan2(u[1], u[0]);
    let x = 0, y = 0;
    const local = [[0, 0]];
    for (let k = 0; k < n; k++) {
      const t = (k + .5) / n, h = heading + turn * (t - Math.sin(2 * Math.PI * t) / (2 * Math.PI));
      x += Math.cos(h) * span / n; y += Math.sin(h) * span / n;
      local.push([x, y]);
    }
    // Slide the bend so that both ends lie on the two legs.
    const [du, dv] = [[u[0] / lu, u[1] / lu], [v[0] / lv, v[1] / lv]], det = du[0] * dv[1] - du[1] * dv[0];
    const tangent = Math.abs(det) > 1e-3 ? (x * dv[1] - y * dv[0]) / det : span / 2;
    if (tangent > Math.min(i === 1 ? lu : lu / 2, i === points.length - 2 ? lv : lv / 2) + 1e-6)
      throw RangeError('Not enough room to turn at ' + b.map(q => q.toFixed(2)) + ': move the points apart or pass a smaller turnRadius');
    for (const [p, q] of local) out.push([b[0] - du[0] * tangent + p, b[1] - du[1] * tangent + q]);
  }
  out.push(points.at(-1));
  return out;
}

// Straight legs joined by bends. Reads position, heading and curvature at any
// distance s of the fixed axle.
export function rollingRoute(points, { turnRadius = .9 } = {}) {
  const list = points.map(p => Array.isArray(p) ? [p[0], p.at(-1)] : [p.x, p.z]);
  if (list.length < 2 || !list.flat().every(Number.isFinite)) throw TypeError('Expected at least two finite route points');
  const line = rounded(list, positiveRadius(turnRadius)), s = [0];
  for (let i = 1; i < line.length; i++) s.push(s[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const length = s.at(-1);
  if (!(length > .05)) throw RangeError('Expected a route longer than 5 cm');
  const n = Math.max(8, Math.ceil(length / .02)), ds = length / n, yaw = [];
  let k = 0, before = null;
  for (let i = 0; i <= n; i++) {
    const at = Math.min(length - 1e-9, i * ds);
    while (k < s.length - 2 && s[k + 1] <= at) k++;
    let a = Math.atan2(-(line[k + 1][0] - line[k][0]), line[k + 1][1] - line[k][1]);
    if (before !== null) a = before + wrap(a - before);
    yaw.push(before = a);
  }
  // Average out the corners of the polyline, then rebuild the position from
  // the heading. That keeps the axle free of sideways slip by construction.
  const w = Math.max(1, Math.round(.06 / ds)), sum = [0];
  for (const a of yaw) sum.push(sum.at(-1) + a);
  const even = yaw.map((_, i) => { const r = Math.min(w, i, n - i); return (sum[i + r + 1] - sum[i - r]) / (2 * r + 1); });
  const x = [list[0][0]], z = [list[0][1]], turn = [];
  for (let i = 0; i < n; i++) {
    const h = (even[i] + even[i + 1]) / 2;
    x.push(x[i] - Math.sin(h) * ds); z.push(z[i] + Math.cos(h) * ds);
  }
  for (let i = 0; i <= n; i++) turn.push((even[Math.min(n, i + 1)] - even[Math.max(0, i - 1)]) / ((Math.min(n, i + 1) - Math.max(0, i - 1)) * ds));
  const [X, Z, H, K] = [x, z, even, turn].map(v => table(v, ds));
  return { length, step: ds, at(d) {
    // Straight on beyond either end.
    const over = d < 0 ? d : Math.max(0, d - length), h = H(d);
    return { x: X(d) - Math.sin(h) * over, z: Z(d) + Math.cos(h) * over, yaw: h, curvature: over ? 0 : K(d) };
  } };
}

function positiveRadius(r) {
  if (!(Number.isFinite(r) && r > 0)) throw RangeError('Expected a positive turnRadius');
  return r;
}

// Trailing angle of both casters along the route, from the motion of the
// kingpin: the wheel swings until it rolls the way the kingpin moves.
export function trailCasters(route, thing) {
  if (!thing.wheels.casters) return null;
  const { x, z, trail } = thing.wheels.casters, arm = z - thing.wheels.fixed.z, n = Math.ceil(route.length / .005), ds = route.length / n;
  const side = sign => {
    const list = [];
    let angle = 0;
    for (let i = 0; i <= n; i++) {
      list.push(angle);
      const k = route.at((i + .5) * ds).curvature;
      // Kingpin motion per metre in the frame of the thing, x to the left.
      const vx = -k * arm, vz = 1 + k * sign * x;
      const f = a => (vz * Math.sin(a) * -1 - vx * Math.cos(a)) / trail - k;
      const half = angle + f(angle) * ds / 2;
      angle = clamp(angle + f(half) * ds, -Math.PI, Math.PI);
    }
    return table(list, ds);
  };
  return { left: side(1), right: side(-1) };
}
