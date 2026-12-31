// The last hand's breadths of a trouser leg, simulated as a shell of
// cloth. Its length is fixed by the cut. When the shoe stands in the way
// the surplus buckles, and weight, stiffness and friction decide where.
//
// Everything is measured from the ankle in the frame of the straight
// shin, so the panel skins as before and only inherits a displacement.
import { resolveGravity } from '../math.mjs';
import { MathUtils, Quaternion, Vector3 } from 'three';

const { clamp, lerp, smoothstep } = MathUtils;
const { cos, floor, hypot, max, min, sin, sqrt, PI } = Math;

// Areal density kg/m², bending rigidity N m, weft and diagonal compliance
// m/N, friction against leather, seams and laces. A felled denim hem is
// thicker than a blind one.
const cloths = {
  denim: { density: .41, bend: 2.7e-4, weft: 2e-5, bias: 5e-4, grip: .75, hem: .0102 },
  wool: { density: .27, bend: 8e-5, weft: 6e-5, bias: 1.4e-3, grip: .62 },
  hopsack: { density: .25, bend: 7e-5, weft: 6e-5, bias: 1.6e-3, grip: .58 },
  twill: { density: .28, bend: 1.4e-4, weft: 3e-5, bias: 8e-4, grip: .68 },
  linen: { density: .21, bend: 1e-4, weft: 3e-5, bias: 1.1e-3, grip: .66 },
  canvas: { density: .33, bend: 2.2e-4, weft: 2e-5, bias: 5e-4, grip: .75 },
};

export const cols = 32, rows = 28, count = cols * rows;
export const fine = 2 * cols, layers = 2 * rows - 1;
export const span = .28;
const dt = 1 / 120, dressing = 110, standing = 11, turning = 16;
const thick = .0066, close = .006;
// From the simulated part up to where the cloth hangs from the knee.
export const drop = .13;
// A shin lies down only while the leg swings. The cloth goes along with it and
// has no time to drop all the way, so its weight counts this much across. The
// hem has nothing below to hold it out and drops on the shoe in full.
const swing = .05;
// Trousers that have been worn are creased where they break, at the front above
// the hem. Without the crease a millimetre of the shoe decides whether the
// surplus folds or slides down the vamp. How high it is and how far it reaches,
// and how far the cloth is bent there from knot to knot, in metres.
const crease = { at: .055, wide: .012, half: .003, single: .006 };
// How often cloth on the shoe is evened out.
const EVEN = 6;
// Metres that a tooth stands out: none, and surely one.
const teeth = [.0016, .0032];

// Rows of the rotation, to turn points back and normals forth.
function basis({ x, y, z, w }, out) {
  out[0] = 1 - 2 * (y * y + z * z); out[1] = 2 * (x * y - w * z); out[2] = 2 * (x * z + w * y);
  out[3] = 2 * (x * y + w * z); out[4] = 1 - 2 * (x * x + z * z); out[5] = 2 * (y * z - w * x);
  out[6] = 2 * (x * z - w * y); out[7] = 2 * (y * z + w * x); out[8] = 1 - 2 * (x * x + y * y);
  return out;
}

// Work done a few steps at a time, which comes out the same. Hands back nothing
// until it has been told to take enough of them.
function inSteps(work) {
  const steps = work();
  return many => {
    for (let n = 0; n < many; n++) {
      const { done, value } = steps.next();
      if (done) return value;
    }
  };
}

// One leg's shell. The draft supplies its rest shape in metres.
export function legShell({ draft, lower, sign, ball }, colliders, spec, gravity, cut) {
  const { vector, earth, magnitude } = resolveGravity(gravity);
  const { density, bend, weft, bias, grip, hem = .0076 } = cloths[spec.weave];
  const rest = Float64Array.from(draft);
  let x = rest.slice(), v = new Float64Array(rest.length);
  const id = (i, j) => (i + cols) % cols + cols * j;
  const length = (a, b) => hypot(rest[3 * a] - rest[3 * b], rest[3 * a + 1] - rest[3 * b + 1], rest[3 * a + 2] - rest[3 * b + 2]);
  const inverse = new Float32Array(count), tether = new Float32Array(count);
  const top = rows - 1, hemmed = max(.032, spec.cuff + .004);
  // Rows count up from the turned edge. Start each sweep at the seam.
  for (let j = 0; j < top; j++) for (let i = 0; i < cols; i++) {
    const w = .5 * (length(id(i, j), id(i + 1, j)) + length(id(i, j), id(i - 1, j)));
    const h = length(id(i, j), id(i, j + 1)) * (j ? 1 : .5);
    // The turned hem holds two or three plies.
    inverse[id(i, j)] = 1 / (density * w * h * (j * span / top < hemmed ? 2 : 1));
  }
  for (let j = top - 1; j >= 0; j--) for (let i = 0; i < cols; i++) {
    tether[id(i, j)] = tether[id(i, j + 1)] + length(id(i, j), id(i, j + 1));
  }
  const pairs = [], reach = [];
  function edge(a, b, compliance) {
    const u = inverse[a], w = inverse[b], s = 1 / (u + w + compliance / (dt * dt));
    pairs.push(3 * a, 3 * b);
    reach.push(length(a, b), u * s, w * s);
  }
  for (let j = top - 1; j >= 0; j--) for (let i = 0; i < cols; i++) {
    edge(id(i, j), id(i, j + 1), 0);
    edge(id(i, j), id(i + 1, j), weft);
    // Alternate the bias so that shear cannot wind the leg into a spiral.
    const lean = (i + j) % 2 ? 1 : -1;
    edge(id(i, j), id(i + lean, j + 1), .5 * bias);
  }
  // Second differences along both yarns. A finite rest curvature keeps
  // the leg a tube instead of letting the seams collapse on the shin.
  const triples = [], curve = [];
  function hinge(a, b, c, stiffness, memory, ahead = 0) {
    const s = .5 * (length(a, b) + length(b, c)), area = s * s;
    triples.push(3 * a, 3 * b, 3 * c);
    for (let k = 0; k < 3; k++) curve.push(memory * (rest[3 * a + k] - 2 * rest[3 * b + k] + rest[3 * c + k]) + (k > 1 ? ahead : 0));
    const u = inverse[a], v = inverse[b], w = inverse[c];
    const give = 1 / (u + 4 * v + w + s ** 4 / (bend * stiffness * area * dt * dt));
    curve.push(u * give, 2 * v * give, w * give);
  }
  for (let j = 1; j < top; j++) for (let i = 0; i < cols; i++) {
    // Pressed cloth is folded along the grain and set there. It takes
    // several times the moment to buckle, and kinks when it does.
    const edge = 5 * (spec.pressed && i % (cols / 2) === cols / 4 ? 2 : 1);
    const h = j * span / top, worn = max(0, sin(2 * PI * i / cols)) * Math.exp(-(((h - crease.at) / crease.wide) ** 2));
    hinge(id(i, j - 1), id(i, j), id(i, j + 1), h < hemmed ? 40 : edge, 1, (crease[cut] ?? 0) * worn);
  }
  const band = 3 * cols * floor(hemmed * top / span);
  for (let j = 0; j < top; j++) for (let i = 0; i < cols; i++) {
    const sewn = j * span / top < hemmed;
    hinge(id(i - 1, j), id(i, j), id(i + 1, j), sewn ? 6 : 1, sewn ? 1 : .5);
  }
  // A fold keeps a radius. Plies cannot lie closer than their own bulk,
  // so knots two and three courses apart hold a minimum distance.
  const folds = [], room = [];
  for (let j = 0; j < 15; j++) for (let i = 0; i < cols; i++) for (const [step, part] of [[2, .72], [3, .6]]) {
    const a = id(i, j), b = id(i, j + step), sum = inverse[a] + inverse[b];
    folds.push(3 * a, 3 * b);
    room.push(part * (tether[a] - tether[b]), inverse[a] / sum, inverse[b] / sum);
  }
  const F = Uint16Array.from(folds), M = Float64Array.from(room);
  const A = Uint16Array.from(pairs), E = Float64Array.from(reach);
  const T = Uint16Array.from(triples), C = Float64Array.from(curve);
  const n = [0, 0, 0], bent = new Quaternion();
  const foot = new Float64Array(9), still = basis(lower, new Float64Array(9)), fold = new Float64Array(9);
  let flexed = false;
  // Turn the foot under the shin and bend the shoe at the ball.
  function aim(turn, toe) {
    basis(turn, foot);
    basis(toe, fold);
    flexed = toe.w < .9999;
  }

  function constrain() {
    for (let e = 0, c = 0; c < E.length; e += 2, c += 3) {
      const a = A[e], b = A[e + 1];
      const dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2];
      const s = E[c] / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9) - 1, u = s * E[c + 1], w = s * E[c + 2];
      x[a] += u * dx; x[a + 1] += u * dy; x[a + 2] += u * dz;
      x[b] -= w * dx; x[b + 1] -= w * dy; x[b + 2] -= w * dz;
    }
    flex(T.length);
    for (let e = 0, c = 0; c < M.length; e += 2, c += 3) {
      const a = F[e], b = F[e + 1];
      const dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2];
      const square = dx * dx + dy * dy + dz * dz;
      if (square >= M[c] * M[c]) continue;
      const s = M[c] / (sqrt(square) + 1e-9) - 1, u = s * M[c + 1], w = s * M[c + 2];
      x[a] += u * dx; x[a + 1] += u * dy; x[a + 2] += u * dz;
      x[b] -= w * dx; x[b + 1] -= w * dy; x[b + 2] -= w * dz;
    }
  }
  function flex(end) {
    for (let e = 0, c = 0; e < end; e += 3, c += 6) {
      const a = T[e], b = T[e + 1], d = T[e + 2], u = C[c + 3], v = C[c + 4], w = C[c + 5];
      const fx = C[c] - x[a] + 2 * x[b] - x[d], fy = C[c + 1] - x[a + 1] + 2 * x[b + 1] - x[d + 1];
      const fz = C[c + 2] - x[a + 2] + 2 * x[b + 2] - x[d + 2];
      x[a] += u * fx; x[a + 1] += u * fy; x[a + 2] += u * fz;
      x[b] -= v * fx; x[b + 1] -= v * fy; x[b + 2] -= v * fz;
      x[d] += w * fx; x[d + 1] += w * fy; x[d + 2] += w * fz;
    }
  }
  // Cloth hangs from the seam, however few sweeps there have been.
  function hang() {
    for (let i = 0; i < top * cols; i++) {
      const k = 3 * i, a = 3 * (top * cols + i % cols);
      const dx = x[k] - x[a], dy = x[k + 1] - x[a + 1], dz = x[k + 2] - x[a + 2];
      const s = tether[i] / sqrt(dx * dx + dy * dy + dz * dz);
      if (s < 1) { x[k] = x[a] + s * dx; x[k + 1] = x[a + 1] + s * dy; x[k + 2] = x[a + 2] + s * dz; }
    }
  }
  // Leather pushes the cloth out along the field's gradient. Cancel the
  // tangential travel within the friction cone.
  function touch(k, distance, px, py, pz, nx, ny, nz) {
    const push = thick - distance;
    if (!(push > 0)) return;
    x[k] += nx * push; x[k + 1] += ny * push; x[k + 2] += nz * push;
    let dx = x[k] - px, dy = x[k + 1] - py, dz = x[k + 2] - pz;
    const along = dx * nx + dy * ny + dz * nz;
    dx -= along * nx; dy -= along * ny; dz -= along * nz;
    const slip = sqrt(dx * dx + dy * dy + dz * dz);
    if (!slip) return;
    const hold = min(1, stick * push / slip);
    x[k] -= hold * dx; x[k + 1] -= hold * dy; x[k + 2] -= hold * dz;
  }
  // Distance to the shoe and, closer than `reach`, its outward normal, both
  // seen from the shin. Leather near the ankle turns with the foot only in
  // part. At the ball the sole hinges and lifts the vamp, so look for that
  // leather too where it lay before the bend.
  function leather(px, py, pz, reach, exact) {
    const { contact, weight } = colliders.foot, f = foot, s = still, h = fold;
    let x = f[0] * px + f[3] * py + f[6] * pz, y = f[1] * px + f[4] * py + f[7] * pz, z = f[2] * px + f[5] * py + f[8] * pz;
    const w = weight(x, y, z), hinged = flexed && z > ball.z - .06;
    let u = 0, v = 0, t = 0, bends = false;
    if (hinged) {
      const a = x - ball.x, b = y - ball.y, c = z - ball.z;
      u = h[0] * a + h[3] * b + h[6] * c + ball.x; v = h[1] * a + h[4] * b + h[7] * c + ball.y; t = h[2] * a + h[5] * b + h[8] * c + ball.z;
    }
    if (w > 0) {
      x += w * (s[0] * px + s[1] * py + s[2] * pz - x);
      y += w * (s[3] * px + s[4] * py + s[5] * pz - y);
      z += w * (s[6] * px + s[7] * py + s[8] * pz - z);
    } else if (w < 0 && hinged) {
      x -= w * (u - x); y -= w * (v - y); z -= w * (t - z);
    }
    let d = contact(x, y, z, n, exact);
    if (hinged && weight(u, v, t) < -.5) {
      const [a, b, c] = n, near = contact(u, v, t, n, exact);
      bends = near < d;
      if (bends) d = near;
      else { n[0] = a; n[1] = b; n[2] = c; }
    }
    if (d >= reach) return d;
    let [a, b, c] = n;
    if (bends) [a, b, c] = [h[0] * a + h[1] * b + h[2] * c, h[3] * a + h[4] * b + h[5] * c, h[6] * a + h[7] * b + h[8] * c];
    n[0] = f[0] * a + f[1] * b + f[2] * c; n[1] = f[3] * a + f[4] * b + f[5] * c; n[2] = f[6] * a + f[7] * b + f[8] * c;
    return d;
  }
  // A knot well clear of the leather is safe until it could have
  // travelled there. Most of the leg never needs a second look.
  let clearance = new Float32Array(top * cols);
  const stride = .004;
  function collide(old) {
    for (let i = 0; i < top * cols; i++) {
      if ((clearance[i] -= stride) > 0) continue;
      const k = 3 * i;
      let near = Infinity;
      if (colliders.shin) {
        near = colliders.shin.contact(x[k], x[k + 1], x[k + 2], n);
        if (near < thick) touch(k, near, old[k], old[k + 1], old[k + 2], n[0], n[1], n[2]);
      }
      const d = leather(x[k], x[k + 1], x[k + 2], thick);
      clearance[i] = min(near, d) - thick;
      if (d < thick) touch(k, d, old[k], old[k + 1], old[k + 2], n[0], n[1], n[2]);
    }
  }
  let stick = grip;
  // The kneecap pulls the front of the leg up. Behind the knee there is slack.
  const rise = Array.from({ length: cols }, (_, i) => lerp(.1, 1, smoothstep(sin(2 * PI * i / cols), -.8, .5)));
  const old = x.slice(), turned = new Quaternion(), turnLoad = new Quaternion(), direction = new Vector3(), vertical = new Vector3(0, -1, 0);
  function run(steps, sweeps, from, to, loose, first = 1, last = steps) {
    const { down } = to;
    const load = earth ? down : vector.clone().applyQuaternion(turnLoad.setFromUnitVectors(vertical, direction.fromArray(down))).divideScalar(magnitude || 1).toArray();
    const keep = .90;
    for (let step = first; step <= last; step++) {
      const ramp = smoothstep(step / steps, 0, .5);
      aim(turned.slerpQuaternions(from.turn, to.turn, ramp), bent.slerpQuaternions(from.toe, to.toe, ramp));
      old.set(x);
      for (let i = 0; i < count; i++) {
        const k = 3 * i;
        if (i >= top * cols) {
          x[k] = rest[k] + lerp(from.hang[0], to.hang[0], ramp);
          x[k + 1] = rest[k + 1] + rise[i - top * cols] * lerp(from.lift, to.lift, ramp);
          x[k + 2] = rest[k + 2] + lerp(from.hang[1], to.hang[1], ramp);
          continue;
        }
        const across = lerp(1, swing, smoothstep(i / count, 0, .3));
        for (let m = 0; m < 3; m++) {
          v[k + m] = clamp(keep * v[k + m] + magnitude * dt * load[m] * (m === 1 && load[1] < 0 ? 1 : across), -.8, .8);
          x[k + m] += v[k + m] * dt;
        }
      }
      stick = step < loose * steps ? 0 : grip;
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 0; k < sweeps; k++) constrain();
        hang();
        // The turned hem tilts as one piece where the leather flares.
        for (let k = 0; k < 2; k++) flex(band);
        collide(old);
      }
      for (let k = 0; k < x.length; k++) v[k] = (x[k] - old[k]) / dt;
    }
  }
  // From the knee down the cloth of a leaning shin hangs plumb until it lies on
  // the calf. This far the top row of the shell goes along, sideways.
  function hangs({ down: [x, y, z] }) {
    const across = hypot(x, z);
    if (!colliders.shin || across < 1e-6) return [0, 0];
    const u = x / across, w = z / across, plumb = y < 0 ? min(1, -drop * across / y) : 1;
    const nearest = t => {
      let least = thick;
      for (let k = 3 * top * cols; k < rest.length; k += 3) least = min(least, colliders.shin.contact(rest[k] + t * u, rest[k + 1], rest[k + 2] + t * w, n));
      return least;
    };
    const start = nearest(0) - 1e-4;
    let room = 0;
    while (room < .05 && nearest(room + .001) > start) room += .001;
    const way = room * plumb / (room + plumb);
    return [way * u, way * w];
  }
  // Straight out from the shin at each angle around it, and up the vamp in
  // front. Cloth goes on over the outside of the shoe this way.
  const way = Array.from({ length: fine }, (_, i) => {
    const a = 2 * PI * i / fine, v = sin(a), rise = .6 * max(0, v), s = 1 / hypot(1, rise);
    return [s * sign * -cos(a), s * rise, s * v];
  });
  // How far each knot ends up from the shoe, then from the lower leg.
  function clearances() {
    const out = new Float32Array(2 * count).fill(1);
    for (let i = 0; i < top * cols; i++) {
      const k = 3 * i;
      out[i] = leather(x[k], x[k + 1], x[k + 2], 0, true);
      if (colliders.shin) out[count + i] = colliders.shin.contact(x[k], x[k + 1], x[k + 2], n, true);
    }
    return out;
  }
  const finish = pose => ({ pose, x: Float32Array.from(x), room: clearances() });
  return {
    // Lay every knot on the outside of the shoe, straight out from the
    // shin and up the vamp in front, and let the yarns draw the leg snug.
    // The cloth slips into place before it grips. Both sides carry small
    // creases of their own from being worn. The leg then takes up the pose.
    // Nothing else is done with the shell before this is.
    dress: (made, pose) => inSteps(function* () {
      for (const p of [made, pose]) p.hang = hangs(p);
      aim(made.turn, made.toe);
      for (let j = 0; j < top; j++, yield) for (let i = 0; i < cols; i++) {
        const k = 3 * id(i, j), a = 2 * PI * i / cols, h = j / top, u = sign * -cos(a), v = sin(a);
        const crease = .0016 * sin(PI * h) * (sin(a + (sign > 0 ? 7.1 : 8.3) * h + sign) + .7 * sin(2 * a - 9.7 * h + 2.1 * sign));
        const roll = .012 * max(0, v) * Math.exp(-(((h * span - .085) / .03) ** 2));
        x[k] += crease * u;
        x[k + 2] += roll;
        x[k + 2] += crease * v;
        const rise = .6 * max(0, v);
        let out = 0;
        for (let t = 0; t < .16; t += .004) {
          const px = x[k] + t * u, py = x[k + 1] + t * rise, pz = x[k + 2] + t * v;
          if (leather(px, py, pz, 0) < thick || colliders.shin?.contact(px, py, pz, n) < thick) out = t + .004;
        }
        x[k] += out * u; x[k + 1] += out * rise; x[k + 2] += out * v;
      }
      for (let step = 1; step <= dressing; step++, yield) run(dressing, 2, made, made, .7, step, step);
      v.fill(0);
      clearance.fill(0);
      for (let step = 1; step <= standing; step++, yield) run(standing, 1, made, pose, 0, step, step);
      return finish(pose);
    }),
    // Move the leg from a shape already solved to a new pose. The folds stay
    // where they formed, so neighbouring shapes blend without a jump.
    move(from, pose) {
      const own = [Float64Array.from(from.x), new Float64Array(v.length), new Float32Array(clearance.length)];
      let done = 0;
      pose.hang = hangs(pose);
      return steps => {
        const last = min(turning, done + steps);
        [x, v, clearance] = own;
        run(turning, 1, from.pose, pose, 0, done + 1, last);
        done = last;
        return done === turning && finish(pose);
      };
    },
    // A heel loop or a knot can fit between two knots of the lattice.
    // Lift the refined cloth over it, allowing for the plies at the hem.
    // Only cloth whose surrounding knots come close to the shoe or the leg
    // needs a look. The blended distances may be out by `spare`, so measure
    // again at any knot that could be close.
    * clear(base, moving, near, spare, turn, toe) {
      aim(turn, toe);
      for (let i = 0; spare && i < top * cols; i++) {
        if (near[i] > hem + close + spare) continue;
        const k = 6 * (i % cols) + 6 * fine * floor(i / cols);
        near[i] = leather(base[k] + moving[k], base[k + 1] + moving[k + 1], base[k + 2] + moving[k + 2], 0);
      }
      const seam = 3 * fine;
      const marginAt = j => hem - .0020 * smoothstep(j * span / (layers - 1), .014, .06);
      // Visit the cloth that comes close to the shoe or to the leg.
      function touching(visit) {
        for (let j = 0; j < layers - 2; j++) {
          const margin = marginAt(j), low = cols * (j >> 1), high = cols * (j + 1 >> 1);
          for (let i = 0; i < fine; i++) {
            const a = low + (i >> 1), b = low + (i + 1 >> 1) % cols, c = a - low + high, d = b - low + high;
            const shoe = min(near[a], near[b], near[c], near[d]) < margin + close;
            const leg = min(near[count + a], near[count + b], near[count + c], near[count + d]) < margin + .003;
            if (shoe || leg) visit(i, j, margin, shoe, leg);
          }
        }
      }
      function lift(i, j, margin, shoe, leg) {
        const k = seam * j + 3 * i;
        let px = base[k] + moving[k], py = base[k + 1] + moving[k + 1], pz = base[k + 2] + moving[k + 2];
        const shaft = leg && colliders.shin ? margin - colliders.shin.contact(px, py, pz, n) : 0;
        if (shaft > 0) { px += n[0] * shaft; py += n[1] * shaft; pz += n[2] * shaft; }
        let push = shoe || shaft > 0 ? margin - leather(px, py, pz, margin) : 0;
        if (!(push > 0 || shaft > 0)) return;
        // Inside a tongue or a heel the field may point either way. There,
        // go the way the cloth went on.
        for (let step = 0; push > .0005 && step < 6; step++) {
          const inside = smoothstep(push - margin, -.0035, 0), out = way[i];
          let sum = 0;
          for (let m = 0; m < 3; m++) sum += (n[m] += inside * (out[m] - n[m])) ** 2;
          const s = push / sqrt(sum || 1);
          px += n[0] * s; py += n[1] * s; pz += n[2] * s;
          push = margin - leather(px, py, pz, margin);
        }
        moving[k] = px - base[k]; moving[k + 1] = py - base[k + 1]; moving[k + 2] = pz - base[k + 2];
      }
      touching(lift);
      yield;
      // Every knot was lifted by itself, which can leave teeth in the hem of a leg
      // that leans over the shoe. Find them: a knot that stands out of the curve
      // through its neighbours round the leg.
      const loose = new Float32Array(fine * layers);
      let high = 0;
      touching((i, j, margin, shoe) => {
        if (!shoe) return;
        const at = k => seam * j + 3 * ((i + k + fine) % fine);
        let sum = 0;
        for (let m = 0; m < 3; m++) {
          const p = k => base[at(k) + m] + moving[at(k) + m];
          sum += (p(0) - (4 * (p(-1) + p(1)) - p(-2) - p(2)) / 6) ** 2;
        }
        const tooth = smoothstep(sqrt(sum), ...teeth) * (1 - smoothstep(j * span / (layers - 1), .015, .045));
        if (tooth) { loose[j * fine + i] = tooth; high = max(high, j); }
      });
      if (!loose.some(v => v > 0)) return;
      yield;
      // Even the cloth out there, then lift it off again and take the cloth round
      // about along, so that no knot stands out alone.
      high = min(high + 4, layers - 2);
      for (let pass = 0; pass < 3; pass++) grow(loose, high);
      for (let pass = 0; pass < 4; pass++) blur(loose, 1, high);
      for (let k = 0; k < seam * (high + 1); k++) moving[k] += base[k];
      for (let pass = 0; pass < EVEN; pass++) blur(moving, 3, high, loose);
      for (let k = 0; k < seam * (high + 1); k++) moving[k] -= base[k];
      const start = moving.slice(0, seam * (high + 1));
      yield;
      // What was clear of the shoe may have been moved, too.
      function liftAll() {
        touching(lift);
        for (let j = 0; j <= high; j++) for (let i = 0; i < fine; i++) if (loose[j * fine + i]) lift(i, j, marginAt(j), true, false);
      }
      liftAll();
      yield;
      const push = start.map((v, k) => moving[k] - v), far = new Float32Array(fine * (high + 1));
      for (let o = 0; o < far.length; o++) far[o] = hypot(push[3 * o], push[3 * o + 1], push[3 * o + 2]);
      if (!far.some(v => v > 0)) return;
      grow(far, high);
      for (let pass = 0; pass < 2; pass++) { blur(far, 1, high); blur(push, 3, high); }
      for (let o = 0; o < far.length; o++) {
        const k = 3 * o, long = hypot(push[k], push[k + 1], push[k + 2]);
        if (long > 1e-6) for (let m = 0; m < 3; m++) moving[k + m] = start[k + m] + push[k + m] * far[o] / long;
        if (long > 1e-6 && far[o] > 1e-5) loose[o] = 1;
      }
      yield;
      liftAll();
    },
  };
}

// Halfway to the mean of the neighbours on the refined lattice, round the leg
// more than along it, on the lowest rows and as far as `share` says.
function blur(field, size, high, share) {
  const was = field.slice(0, size * fine * (high + 2)), row = size * fine;
  for (let j = 0; j <= high; j++) for (let i = 0; i < fine; i++) {
    const w = share ? .5 * share[j * fine + i] : .5;
    if (w) for (let m = 0; m < size; m++) {
      const k = row * j + size * i + m, side = (was[row * j + size * ((i + 1) % fine) + m] + was[row * j + size * ((i || fine) - 1) + m]) / 2;
      const along = j && k + row < was.length ? (was[k - row] + was[k + row]) / 2 : side;
      field[k] += w * ((2 * side + along) / 3 - was[k]);
    }
  }
}
// The largest value round about.
function grow(field, high) {
  const was = field.slice();
  for (let j = 0; j <= high; j++) for (let i = 0; i < fine; i++) {
    const o = j * fine + i, row = j * fine;
    field[o] = max(was[o], was[row + (i + 1) % fine], was[row + (i || fine) - 1], was[max(0, j - 1) * fine + i], was[min(high, j + 1) * fine + i]);
  }
}

// Double the lattice with a cubic through the knots. Cloth has no corner
// where the knots of the simulation happen to be.
export function refine(coarse, out) {
  const wide = 3 * cols, last = wide * (rows - 1), row = 3 * fine;
  for (let j = 0; j < layers; j++) {
    const b = wide * (j >> 1), c = min(b + wide, last), d = min(c + wide, last), start = row * j;
    for (let i = 0; i < cols; i++) for (let m = 0; m < 3; m++) {
      const k = 3 * i + m, p = coarse[b + k];
      if (j % 2 === 0) { out[start + 6 * i + m] = p; continue; }
      const q = coarse[c + k], before = b ? coarse[b - wide + k] : 2 * p - q;
      out[start + 6 * i + m] = (9 * (p + q) - before - coarse[d + k]) / 16;
    }
    for (let i = 0; i < row; i += 6) {
      const a = start + (i || row) - 6, b = start + i, c = start + (i + 6) % row, d = start + (i + 12) % row;
      for (let m = 0; m < 3; m++) out[b + 3 + m] = (9 * (out[b + m] + out[c + m]) - out[a + m] - out[d + m]) / 16;
    }
  }
  return out;
}
