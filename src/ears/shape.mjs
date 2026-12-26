// Where the parts of an ear lie, and how each trait moves them. Everything is in
// millimetres from the landmark at the front of the lobe's lower edge, with X out
// from the head, Y up and Z forwards, drawn for the left ear. Displacements are
// smooth in space, so the front and the back of the ear go along with each other.
import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';

const { smoothstep, lerp } = MathUtils, { abs, cos, exp, hypot, max, min, sin, sqrt } = Math;
const bell = (d, size) => exp(-.5 * (d / size) ** 2);
// Between two heights, or two depths, with soft ends.
const span = (v, from, to, soft) => smoothstep(v, from - soft, from) * (1 - smoothstep(v, to, to + soft));

const curve = points => new CatmullRomCurve3(points.map(p => new Vector3(...p)), false, 'centripetal').getPoints(36).map(p => p.toArray());

// The middle of the rolled rim, from the crus in front over the top down to the
// lobe, as [x, y, z].
const RIM = curve([[1, 35, 5], [3, 41, 3.2], [6, 46.5, -.8], [8.6, 49.8, -8], [9, 48.4, -14], [8.5, 44, -18.6], [7.6, 38, -20.9], [7, 32, -21.6], [6.7, 26, -20.8], [6.3, 20, -18.4], [5.4, 14, -14.6], [4.4, 9, -10.4]]);
// The fold inside the rim, and the two crura that it divides into at the top.
const FOLD = curve([[6, 15.5, -5.5], [8, 19, -10.5], [9, 24, -14], [9, 30, -14.6], [8, 35, -13.4], [6.7, 40, -11.8], [5.6, 43.6, -9.2]]);
const CRUS = curve([[8.4, 33.4, -13.4], [6.4, 35.2, -9.5], [4.4, 35, -5], [2, 33.8, -.6]]);
// The furrow between the two, and the hollow between the crura.
const FURROW = curve([[7, 17, -14.6], [7.6, 24, -17.6], [7.6, 31, -18.2], [7.2, 37, -17.4], [6.6, 42.4, -14.2]]);
const HOLLOW = curve([[4.6, 39.4, -7.2], [3, 38, -2.4]]);
// Radians that ears turn out at most, about a line in front of the canal.
const TURN = .56, HINGE = [-4, 3], PULL = .55;

// The nearest point of a curve to a place, by a share of the depth of each axis.
function near(curve, x, y, z, across, out) {
  let best = Infinity;
  for (let i = 0; i + 1 < curve.length; i++) {
    const [a, b, c] = curve[i], [d, e, f] = curve[i + 1], u = (d - a) * across, v = e - b, w = f - c;
    const s = max(0, min(1, ((x - a) * across * u + (y - b) * v + (z - c) * w) / (u * u + v * v + w * w)));
    const far = hypot((x - a) * across - s * u, y - b - s * v, z - c - s * w);
    if (far >= best) continue;
    best = far;
    out[0] = a + s * (d - a); out[1] = b + s * v; out[2] = c + s * w;
    // How far the place is along the whole curve, from 0 to 1.
    out[3] = (i + s) / (curve.length - 1);
  }
  return best;
}

// The front of the lobe as a plane: a point on it, and the way out of it as an angle
// from the side of the head.
export const LEVEL = { at: [2.6, 9, -2], slope: .5 };

// How much narrower or flatter than the drawing this ear is, and how far the front
// of its lobe is from the plane. `points` are those of one ear as `{ p, n }`, the
// place in millimetres from its landmark and the normal.
export function measureEar(points) {
  let back = 0, out = 0, level = 0, count = 0, head = 0, behind = 0, flap = 9;
  const { at, slope } = LEVEL;
  for (const { p: [x, y, z], n } of points) {
    if (z < -28 && y > 14 && y < 40) {
      head += x - skull(y, z);
      behind++;
    }
    // The corner of the flap before the canal.
    if (y > 20.5 && y < 23.5 && z > -2 && x > -5 && n[0] > .5) flap = min(flap, z);
    if (x > -1 && z < 5 && y > 28 && y < 36) back = min(back, z);
    if (x > -1 && z < 5 && y > 34 && y < 46) out = max(out, x);
    if (y < 7 || y > 12 || abs(z - at[2]) > 5 || n[0] * cos(slope) + n[2] * sin(slope) < .75) continue;
    level += (x - at[0]) * cos(slope) + (z - at[2]) * sin(slope);
    count++;
  }
  if (back > -14 || out < 4 || !count) throw new Error('This base has no ears to shape');
  return { back: back + 24, out: out - 13.2, level: level / count, head: behind ? head / behind : 0, flap: flap < 9 ? flap - .5 : 0 };
}

// The side of the head under an ear.
const skull = (y, z) => lerp(-5.5, 0, smoothstep(y, 24, 44)) + lerp(.62, .3, smoothstep(y, 6, 22)) * min(0, z + lerp(5, 18, smoothstep(y, 2, 24)));

// How far back the rim reaches at a height.
const BACK = [[-4, -4], [2, -8], [8, -14], [14, -18.4], [20, -20.8], [32, -24], [44, -21.8], [50, -19], [54, -13]];
const straight = y => {
  const i = max(1, min(BACK.length - 1, BACK.findIndex(([h]) => h > y))), at = y > BACK.at(-1)[0] ? BACK.length - 1 : i, [a, b] = BACK[at - 1], [c, d] = BACK[at];
  return lerp(b, d, max(0, min(1, (y - a) / (c - a))));
};
// Even all the way, or the back of the ear would get dents across.
const rear = y => .1 * (straight(y - 6) + straight(y + 6)) + .2 * (straight(y - 4) + straight(y - 2) + straight(y + 2) + straight(y + 4));

// The share of a point that belongs to the ear and not to the head.
const belongs = (x, y, z, from, to) => smoothstep(x - skull(y, z), from, to) * smoothstep(y, -12, -3) * (1 - smoothstep(y, 55, 61)) * (1 - smoothstep(z, 4, 10)) * (1 - smoothstep(rear(y) - z, 1, 6));

// The free edge of the flap before the canal (the tragus) as it is at rest and as a
// soft knob: how far to the front it lies at each height.
const FLAP = [[12, 4.8], [14, 4], [16, 3.1], [18, 2.2], [20, 1.35], [22, .5], [23, 1.4], [24, 2.2], [26, 3.4], [29, 4.4]];
function flapAt(y) {
  const i = max(1, min(FLAP.length - 1, FLAP.findIndex(([h]) => h > y))), at = y > FLAP.at(-1)[0] ? FLAP.length - 1 : i, [a, b] = FLAP[at - 1], [c, d] = FLAP[at];
  return lerp(b, d, max(0, min(1, (y - a) / (c - a))));
}
const knobAt = y => 3.9 - 5 * exp(-(abs((y - 20) / 4.2) ** 3));

// The knob before the canal, the smaller one across from it on the edge of the lobe
// (the antitragus), the notch between them, and the canal itself, which goes in.
function front(x, y, z, flap, to) {
  if (y < 9 || y > 31 || z > flap + 14 || z < -12) return;
  const at = z - flap, edge = flapAt(y), high = smoothstep(y, 11, 14.5) * (1 - smoothstep(y, 25.5, 29.5));
  const wall = smoothstep(x, -8, -4) * high * smoothstep(at - edge, -2.2, -.4) * (1 - smoothstep(at - edge, 1, 9));
  to[2] += wall * (knobAt(y) - edge);
  // It is fullest a little before its edge, and rolls over there.
  const knob = high * bell(y - 20.3, 3) * smoothstep(x, -6, -2);
  to[0] += knob * (1.5 * bell(at - edge - 3.2, 2) - 1.1 * bell(at - edge, .9));
  // Heights along the lower edge of the bowl.
  const rim = 13.6 + .62 * max(0, 1 - z), up = smoothstep(x, -5, 0) * smoothstep(y - rim, -5, -.4) * (1 - smoothstep(y - rim, 1, 3.5));
  const small = up * bell(z + 3.8, 2.2), notch = up * bell(at - 1.6, 1.5);
  to[1] += 1.9 * small - .9 * notch;
  to[2] += .5 * small;
  to[0] += 1.1 * small * smoothstep(x, 0, 3);
  const deep = canal(x, y, z, flap);
  to[0] -= 8 * deep; to[2] += 1.2 * deep;
}
// How deep in the canal a point of the resting ear is, from 0 to 1.
export const canal = (x, y, z, flap) => (1 - smoothstep(x, -7, -4)) * (1 - smoothstep(hypot((y - 20.6) / 1.35, z - flap + 1.9), 1.8, 4.8)) * smoothstep(x, -18, -12);

// The same for a base of these measures, and the share of the outer rim.
export const earShare = (x, y, z, { out }) => belongs(x - out * smoothstep(y, -8, 20), y, z, -3, 1);
export function rimShare(x, y, z, { back, out }) {
  const q = [0, 0, 0, 0], far = near(RIM, x - out * smoothstep(y, -8, 20), y, z - back * smoothstep(y, 0, 24), 1, q);
  // And of the back edge of the lobe that it runs into.
  const lobe = span(y, -1, 11, 3) * smoothstep(-z, 5, 8) * earShare(x, y, z, { out });
  return max(lobe, (1 - smoothstep(far, 4, 6)) * smoothstep(q[3], .06, .2) * (1 - smoothstep(q[3], .86, 1)));
}

// The narrow fold behind the ear, where it joins the head.
const crease = (x, y, z) => bell(x - skull(y, z) - 1, 1.6) * smoothstep(y, 0, 26) * (1 - smoothstep(y, 44, 54)) * smoothstep(rear(y) + 14 - z, 0, 4) * smoothstep(z - rear(y), -3, 1);
export const creaseShare = (x, y, z, { back, out, head }) => crease(x - lerp(out * smoothstep(y, -8, 20), head, smoothstep(-z, 12, 28)), y, z - back * smoothstep(y, 0, 24));

// The displacement of a point of the resting ear by the traits `v`.
export function earField(v, { back, out, head, flap }) {
  const q = [0, 0, 0, 0];
  return (x0, y0, z0, to) => {
    // Lay the drawing over this ear.
    const flatter = out * smoothstep(y0, -8, 20), x = x0 - flatter, y = y0, z = z0 - back * smoothstep(y0, 0, 24);
    // The same by the side of the head, which has a slope of its own.
    const over = x0 - lerp(flatter, head, smoothstep(-z0, 12, 28));
    to[0] = to[1] = to[2] = 0;
    if (y < -24 || y > 66 || z > 24 || z < -42 || x < -20) return to;
    front(x0, y0, z0, flap, to);
    let [dx, dy, dz] = to;
    const own = belongs(over, y, z, .4, 5);

    if (v.helix) {
      const far = near(RIM, x, y, z, 1, q), ends = smoothstep(q[3], 0, .2) * (1 - smoothstep(q[3], .72, 1)), h = v.helix;
      // A thick rim grows round its middle and rolls inwards. A thin one lies flat.
      // Each part fades over several millimetres, so that the skin does not fold.
      const swell = (h > 0 ? .95 : .8) * h * ends * bell(max(0, far - 1), 3) / sqrt(far * far + 1.5);
      dx += swell * (x - q[0]); dy += swell * (y - q[1]); dz += swell * (z - q[2]);
      const inside = [27 - q[1], -6 - q[2]], long = hypot(...inside), over = ((y - q[1]) * inside[0] + (z - q[2]) * inside[1]) / long;
      const lip = h * ends * bell(over - 1, 3) * smoothstep(x - q[0], -4, 4), roll = h > 0 ? .6 : .3;
      dy += roll * lip * inside[0] / long; dz += roll * lip * inside[1] / long; dx += (h > 0 ? .7 : 1.5) * lip;
      // The furrow beside the raised edge.
      const deep = near(FURROW, x, y, z, 0, q);
      dx -= 1.1 * h * (1 - .4 * v.antihelix) * bell(deep, 2) * span(q[3], .4, .6, .4) * smoothstep(x - q[0], -5, 0);
    }
    // The rim starts with a clear edge on the cheek.
    const start = z0 - flap + 2.4 - .1 * (y - 30), before = span(y, 29, 42, 6) * smoothstep(x, -9, -4);
    dx += before * (.7 * bell(start + 1, 1.8) - 1.2 * bell(start - 2.8, 2.2));
    // Every ear has the fold and its two branches, some more than others. On one that
    // stands out it stays behind the rim.
    const fold = (.65 + .35 * v.antihelix) * (1 - .6 * v.prominence * span(y, 14, 32, 6));
    {
      const front = () => smoothstep(x - q[0], -4, -1.2);
      let d = near(FOLD, x, y, z, 0, q);
      const ridge = 2.3 * bell(d, 1.9) * front() * smoothstep(q[3], 0, .2) * (1 - .15 * smoothstep(q[3], .8, 1));
      d = near(CRUS, x, y, z, 0, q);
      const lower = 2.4 * bell(d, 1.5) * front() * (1 - smoothstep(q[3], .75, 1));
      d = near(FURROW, x, y, z, 0, q);
      const furrow = 1.5 * (1 - .5 * max(0, v.helix)) * bell(d, 1.5) * front();
      d = near(HOLLOW, x, y, z, 0, q);
      dx += fold * (max(ridge, lower) - furrow - 3.2 * bell(d, 2.1) * front());
    }
    if (v.point) {
      // Darwin's tubercle, a knot on the rim behind the top, that also leans forwards.
      const knot = bell(hypot(y - 43.6, z + 21), 2.7), corner = bell(hypot(y - 45, z + 20), 6.5) * smoothstep(x - skull(y, z), 2, 6);
      dy += v.point * (1.2 * knot + 1.6 * corner); dz -= v.point * (1.6 * knot + 1.1 * corner);
      dx += .8 * v.point * knot;
    }
    const lobe = own * (1 - smoothstep(y, 6, 15));
    if (v.lobe < 0) {
      // The lower edge climbs straight from the cheek to the rim, and the fold in
      // front of the lobe and under it fills up.
      const a = -v.lobe, low = 1 - smoothstep(y, -1, 14);
      dy += a * own * (1 - smoothstep(y, -2, 17)) * 4.6 * smoothstep(-z, -5, 8);
      // The edge above it runs down to that in one soft curve.
      dz += a * own * 1.5 * bell(y - 15, 7) * smoothstep(-z, 3, 9);
      dx -= a * low * lobe * 1.6 * smoothstep(z, -4, 5);
      const under = a * bell(y + 3, 4.5) * bell(z - 7, 5);
      dx += 2.4 * under * (1 - smoothstep(x, -9, -2));
      dy -= 1.2 * under * smoothstep(x, -14, -6);
    }
    if (v.lobe > 0) {
      // A free lobe is drawn down and gets fuller, and its front corner goes up, for a
      // narrow notch before the cheek.
      const a = v.lobe, soft = belongs(over, y, z, -1, 4) * (1 - smoothstep(y, -2, 17));
      dy += a * soft * (1.6 * smoothstep(z, 1, 6) - 5.6 * bell(z + 9, z > -9 ? 6 : 3.5));
      dz -= a * belongs(over, y, z, -1, 4) * 3 * bell(y - 4, 5) * smoothstep(-z, 1, 8);
      const ahead = (x - LEVEL.at[0]) * cos(LEVEL.slope) + (z - LEVEL.at[2]) * sin(LEVEL.slope);
      dx += a * soft * 1.4 * bell(y - 4, 5) * smoothstep(ahead, -3, 0) * smoothstep(-z, -5, 3);
    }
    const made = v.hole ? 1 : 0;
    if (made) {
      // A lobe round a hole is a part of its own, in lobe.mjs. What was in its place
      // goes up and flattens, to lie inside the new one.
      const ahead = .88 * v.hole / 2 - 3, near = lerp(-8, -1, max(smoothstep(-z, 4, 11), smoothstep(z, 3, 9)));
      const room = belongs(over, y, z, near, near + 7) * (1 - smoothstep(z, ahead + 2, ahead + 8));
      const flat = .8 * room * (1 - smoothstep(y, 6, 13)) * (-2.4 - (x - LEVEL.at[0]) * cos(LEVEL.slope) - (z - LEVEL.at[2]) * sin(LEVEL.slope));
      dx += cos(LEVEL.slope) * flat; dz += sin(LEVEL.slope) * flat;
      dy += 8.8 * room * (1 - smoothstep(y, -2.5, 15.5)) * smoothstep(z, -15, -7);
      // The cheek under its root fills up, with no step where the old lobe was.
      const under = bell(y + 3, 4.5) * bell(z - 7, 5);
      dx += 2.2 * under * (1 - smoothstep(x, -9, -2));
      dy -= under * smoothstep(x, -14, -6);
    }
    if (v.size) {
      const k = .2 * v.size * own * smoothstep(y, -10, 2);
      dx += .6 * k * max(0, x - skull(y, z)); dy += k * (y - 14); dz += k * (z - 5);
    }
    if (v.prominence) {
      // The upper part turns out further than the lobe, and a lobe that hangs stays nearly as it is.
      const turn = v.prominence * TURN * belongs(over, y, z, -1, 9) * lerp(.5, 1, smoothstep(y, 2, 26)) * smoothstep(-z, -6, 9) * (1 - .75 * made * (1 - smoothstep(y, 6, 22))), a = x + dx - HINGE[0], b = z + dz - HINGE[1];
      dx += a * (cos(turn) - 1) - b * sin(turn);
      dz += b * (cos(turn) - 1) + PULL * a * sin(turn);
      // Its back is round over the bowl, with a hollow between that and the rim.
      const round = 7.4 * v.prominence * belongs(over, y, z, .5, 4) * bell(y - 25, y < 25 ? 14 : 13) * smoothstep(rear(y) + 8 - z, 0, 3.5) * bell(x - 2 - .12 * (y - 22), 2.5);
      dx += .32 * round; dz -= .95 * round;
      // The groove between it and the head goes on up to the top.
      const root = v.prominence * crease(over, y, z);
      dx -= 2.6 * root; dz += 3.4 * root;
      // The rim is one curve from the top to the lobe.
      dx += 2.3 * v.prominence * bell(near(RIM, x, y, z, 1, q), 3) * span(y, 19, 32, 7);
      // Seen from behind the top is an arch, not a corner.
      const top = v.prominence * own * smoothstep(y, 40, 48);
      dy += top * (3 * bell(x - 3.5, 2.4) - 1.5 * smoothstep(x, 6, 9));
    }
    to[0] = dx; to[1] = dy; to[2] = dz;
    return to;
  };
}

// How far an ear with these traits turns out at its lobe, in radians.
export const lobeTurn = v => .12 * TURN * v.prominence;
