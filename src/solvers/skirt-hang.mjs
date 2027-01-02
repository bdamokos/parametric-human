// How a skirt hangs over two legs that go their own ways. Every thread falls from
// the hips over whatever sticks out farthest below it, a thigh, a knee or a calf,
// and straight down from there. Around, the cloth goes from one leg to the other
// by the shortest way, and gives at the sides what it needs in front and behind.
// The shape depends on the pose alone.
import { MathUtils } from 'three';

const { clamp, lerp, smoothstep } = MathUtils;
const { asin, atan2, cos, hypot, max, min, sin, sqrt, PI } = Math;
const meet = .04, ease = .01, stiff = 100, around = 48, angle = 2 * PI / around, C = cos(angle), T = sin(angle);
const out = Array.from({ length: around }, (_, k) => [sin(k * angle - PI), cos(k * angle - PI)]);

// A thigh gets thinner toward the knee, with the quads ahead of the bone. A calf
// has its belly behind the shin.
const upper = [.42, .6, .8, 1], lower = [.12, .3, .55, .8, 1];
// A foot in its shoe goes on from the ankle to the toes and to the heel. The net has a column every 6 cm or so
// around a wide hem and cuts the corner over the toes, so these get a centimetre more.
const feet = [{ t: .45, r: .046 }, { t: 1, r: .056 }, { t: 1, r: .055, heel: true }];
function limbs({ thick, cap, calf }) {
  return [
    ...upper.map(t => {
      const belly = 1 - smoothstep(t, .51, .95);
      return { t, r: lerp(cap, thick, belly), ahead: .021 * belly };
    }),
    ...lower.map(t => {
      const belly = smoothstep(t, 0, .24), taper = smoothstep(t, .38, 1);
      return { t: 1 + t, r: lerp(cap, calf, belly) - .025 * taper, ahead: -.026 * belly + .015 * taper };
    }),
    ...feet.map(({ t, r, heel }) => ({ t: 2 + t, r, heel, ahead: 0 })),
  ];
}

// `cloth` lists the stitches with their place on the hanging skirt.
export function skirtHang(fit, cloth, legs) {
  const { hip, length, rise, thigh, shin } = fit, yoke = fit.yoke - .045, belt = hip.y + rise, top = belt - yoke;
  const rows = Math.ceil((length - yoke) / .04), step = (length - yoke) / rows;
  const size = (rows + 1) * around, along = Float64Array.from({ length: rows + 1 }, (_, j) => yoke + j * step);
  // The outline of the hanging skirt at each row, as the distance of its tangents
  // from the middle. A few waves are enough: folds stay with the stitches.
  const still = new Float64Array(size), extra = new Float64Array(size), reach = new Float64Array(size);
  const far = still.slice().fill(-Infinity);
  for (const { d, rest } of cloth) {
    const v = (d - yoke) / step, from = max(0, Math.round(v) - 1), to = min(rows, Math.round(v) + 1);
    for (let j = from; j <= to; j++) if (Math.abs(v - j) < .8) for (let k = 0; k < around; k++) {
      const e = rest[0] * out[k][0] + (rest[2] - hip.z) * out[k][1];
      if (e > far[j * around + k]) far[j * around + k] = e;
    }
  }
  const waves = 5;
  for (let j = 0; j <= rows; j++) for (let n = 0; n <= waves; n++) {
    let a = 0, b = 0;
    for (let k = 0; k < around; k++) { a += far[j * around + k] * cos(n * k * angle); b += far[j * around + k] * sin(n * k * angle); }
    for (let k = 0; k < around; k++) still[j * around + k] += (a * cos(n * k * angle) + b * sin(n * k * angle)) * (n ? 2 : 1) / around;
  }
  const spheres = limbs(legs), count = 2 * spheres.length;
  const X = new Float64Array(count), Y = X.slice(), Z = X.slice(), R = X.slice(), E = X.slice(), W = X.slice(), past = new Uint8Array(count);
  const whole = length - yoke + .06, lean = { x: 0, z: 0 };

  // The limbs as spheres, up to where the cloth is too short to reach: it ends there on the
  // limb, a straight way from the yoke.
  function place(places) {
    let n = 0;
    for (const { a, b, f, toe, heel } of places) {
      const to = atan2(f.x, f.z - hip.z), k = (to + PI) / angle, i = Math.floor(k), from = lerp(still[i % around], still[(i + 1) % around], k - i);
      const sx = from * sin(to), sz = hip.z + from * cos(to), joints = [a, b, f, toe];
      const span = (p, q) => {
        const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, px = p.x - sx, py = p.y - top, pz = p.z - sz;
        const A = dx * dx + dy * dy + dz * dz, B = px * dx + py * dy + pz * dz, D = px * px + py * py + pz * pz - whole * whole;
        return D > 0 ? 0 : min(1, (sqrt(max(0, B * B - A * D)) - B) / A);
      };
      // A kneecap stands out further from a bent knee.
      const bent = 1 - smoothstep(((b.x - a.x) * (f.x - b.x) + (b.y - a.y) * (f.y - b.y) + (b.z - a.z) * (f.z - b.z)) / (thigh * shin), .2, .85);
      // A calf that swings up behind slips out under a hem that is hardly past the knee.
      let end = span(a, b);
      if (end === 1) end += min(span(b, f), 2.5 * (whole - hypot(b.x - sx, b.y - top, b.z - sz)) / shin);
      // Toes and a heel that come up into the skirt take the hem along. Under it they go free.
      const up = (p, from, to) => smoothstep(p.y - belt + length, from, to);
      const near = smoothstep(end, 1.4, 2), on = near * min(span(f, toe), up(toe, -.15, 0)), back = near * up(heel, -.1, .1);
      // Well up in the skirt the toes meet the pleats, which reach further in.
      const deep = up(toe, .1, .3);
      for (const { t: at, r, ahead, heel: behind } of spheres) {
        const t = at <= 1 ? at * min(1, end) : at <= 2 ? 1 + (at - 1) * max(0, end - 1) : min(2, end) + (at - 2) * (behind ? back : on);
        const i = t > 2 ? 2 : t > 1 ? 1 : 0, u = t - i;
        const p = joints[i], q = i === 2 && behind ? heel : joints[i + 1], long = hypot(q.y - p.y, q.z - p.z) || 1;
        X[n] = lerp(p.x, q.x, u);
        Y[n] = lerp(p.y, q.y, u) + ahead * (q.z - p.z) / long;
        Z[n] = lerp(p.z, q.z, u) - ahead * (q.y - p.y) / long - hip.z;
        R[n++] = r + .007 + (at === 1 ? .02 * bent : at > 2 && !behind ? .035 * deep : 0);
      }
    }
  }
  // The way of one thread in the upright plane of direction k: a taut string from the
  // yoke around the limbs until it hangs free.
  function thread(k, target) {
    const [s, c] = out[k], start = still[k];
    // Cloth that hangs aslant in the frame of the pattern passes a limb closer than one that hangs straight.
    const aslant = hypot(1, lean.x * s + lean.z * c);
    for (let n = 0; n < count; n++) { E[n] = X[n] * s + Z[n] * c; W[n] = R[n] * aslant; }
    let e = start, y = top, r = 0, turn = PI, j = 1;
    past.fill(0);
    // A thigh that comes up beside the yoke has the cloth outside it from the start.
    for (let n = 0; n < count; n++) {
      const wide = W[n] ** 2 - (Y[n] - top) ** 2;
      if (wide > (E[n] - e) ** 2) e = E[n] + sqrt(wide);
    }
    target[k] = start;
    const put = (until, place) => { while (j <= rows && top - j * step >= until - 1e-9) { target[j * around + k] = place(top - j * step); j++; } };
    while (j <= rows) {
      let next = -1, best = 0;
      for (let n = 0; n < count; n++) {
        if (past[n]) continue;
        const de = E[n] - e, dy = y - Y[n], apart = hypot(de, dy);
        if (apart < 1e-6 || apart <= r - W[n]) continue;
        // What would turn it back lies behind.
        const to = atan2(de, dy) + asin(clamp((W[n] - r) / apart, -1, 1));
        if (to > best && (!r || to < turn + 1e-6)) { best = min(turn, to); next = n; }
      }
      // Around the limb where it lies, then straight on to the next, or down.
      const e0 = e, y0 = y, r0 = r, from = e + r * cos(best), high = y + r * sin(best);
      if (r) put(high, y => e0 + sqrt(max(0, r0 * r0 - (y - y0) ** 2)));
      if (next < 0) { put(-Infinity, () => from); break; }
      e = E[next]; y = Y[next]; r = W[next]; turn = best; past[next] = 1;
      const to = e + r * cos(best), low = y + r * sin(best);
      if (low < high - 1e-9) put(low, y => lerp(from, to, (high - y) / (high - low)));
    }
  }

  // A ring from its tangents: corners, and how far each lies along it.
  const corner = new Float64Array(2 * around), sofar = new Float64Array(around + 1);
  function ring(tangents, j) {
    const at = j * around;
    for (let k = 0; k < around; k++) {
      const a = tangents[at + k], t = (tangents[at + (k + 1) % around] - C * a) / T, [s, c] = out[k];
      corner[2 * k] = a * s + t * c;
      corner[2 * k + 1] = a * c - t * s;
    }
    for (let k = 0; k < around; k++) {
      const b = k ? k - 1 : around - 1;
      sofar[k + 1] = sofar[k] + hypot(corner[2 * k] - corner[2 * b], corner[2 * k + 1] - corner[2 * b + 1]);
    }
    return sofar[around];
  }
  // Edge k runs from corner k - 1 to corner k. The stitches of column k sit in its middle.
  const share = new Float64Array(size), column = new Float64Array(3 * size), falls = new Float64Array(size);
  for (let j = 0; j <= rows; j++) {
    const whole = ring(still, j);
    for (let k = 0; k < around; k++) {
      const b = k ? k - 1 : around - 1, i = j * around + k;
      share[i] = (sofar[k] + sofar[k + 1]) / 2 / whole;
      column[3 * i] = (corner[2 * b] + corner[2 * k]) / 2;
      column[3 * i + 1] = belt - along[j];
      column[3 * i + 2] = (corner[2 * b + 1] + corner[2 * k + 1]) / 2;
      if (j) falls[i] = falls[i - around] + hypot(step, column[3 * i] - column[3 * (i - around)], column[3 * i + 2] - column[3 * (i - around) + 2]);
    }
  }
  // What the limbs of someone who stands straight already stick out is in the pattern.
  place([-1, 1].map(side => {
    const down = by => ({ x: side * hip.x, y: hip.y - by, z: hip.z });
    const f = down(thigh + shin), from = ([x, y, z]) => ({ x: f.x + side * x, y: f.y + y, z: f.z + z });
    return { a: down(0), b: down(thigh), f, toe: from(legs.toe), heel: from(legs.heel) };
  }));
  for (let k = 0; k < around; k++) thread(k, extra);
  for (let i = 0; i < size; i++) extra[i] = max(0, extra[i] - still[i]);

  const moved = new Float64Array(3 * size), now = new Float64Array(size), buffer = moved.slice(), level = column.slice();
  // How far the folds are drawn flat, where the cloth lies on a limb or goes taut from one to the other.
  const taut = new Float64Array(size), flat = new Float64Array(size), drawn = new Float64Array(around);
  const upright = ({ x, y, z }) => ({ x: x - lean.x * (top - y), y, z: z - lean.z * (top - y) });
  function soften(values, width, amount) {
    const before = width > 1 ? buffer : taut;
    before.set(values);
    for (let j = 1; j <= rows; j++) for (let k = 0; k < around; k++) {
      const at = j * around, i = width * (at + k), l = width * (at + (k || around) - 1), r = width * (at + (k + 1) % around);
      const up = i - width * around, down = j < rows ? i + width * around : i;
      for (let c = 0; c < width; c++) values[i + c] += amount * (before[l + c] + before[r + c] + before[up + c] + before[down + c] - 4 * before[i + c]);
    }
  }
  // A thigh that comes up above the hips carries the cloth on its top.
  function ride() {
    for (let n = 0; n < count; n++) {
      const high = n % spheres.length < upper.length - 1 ? smoothstep(Y[n + 1] + R[n + 1], top - .06, top) : 0;
      if (!high) continue;
      const dx = X[n + 1] - X[n], dz = Z[n + 1] - Z[n], long = dx * dx + dz * dz || 1;
      for (let i = around; i < size; i++) {
        const x = column[3 * i] + moved[3 * i], z = column[3 * i + 2] + moved[3 * i + 2];
        const t = clamp(((x - X[n]) * dx + (z - Z[n]) * dz) / long, 0, 1), r = lerp(R[n], R[n + 1], t);
        const aside = (x - X[n] - t * dx) ** 2 + (z - Z[n] - t * dz) ** 2;
        if (aside >= r * r) continue;
        const y = column[3 * i + 1] + moved[3 * i + 1], above = y - lerp(Y[n], Y[n + 1], t), up = sqrt(r * r - aside) - above;
        const lies = max(smoothstep(above, -.03, .03), smoothstep(y, top - .08, top - .04) * (1 - smoothstep(aside / (r * r), .75, 1)));
        if (up > -ease) moved[3 * i + 1] += high * lies * (up > ease ? up : (up + ease) ** 2 / (4 * ease));
      }
    }
  }
  // How far each column of the net moves from where it hangs, for two legs with
  // their joints in the frame of the pattern. A pelvis that tips over leaves the
  // cloth hanging plumb, as `x` and `z` for each metre down.
  function pose(joints, x, z) {
    Object.assign(lean, { x, z });
    place(joints.map(({ a, b, f, toe, heel }) => ({ a: upright(a), b: upright(b), f: upright(f), toe: upright(toe), heel: upright(heel) })));
    for (let k = 0; k < around; k++) thread(k, reach);
    now.set(still.subarray(0, around));
    for (let j = 1; j <= rows; j++) {
      const at = j * around, give = smoothstep(along[j] - fit.lift, .16, .42);
      let need = 0, slack = 0;
      for (let k = 0; k < around; k++) { reach[at + k] -= extra[at + k]; need += still[at + k]; }
      // The less of the ring hangs free, the less of the rest it takes up.
      for (let n = 0; n < 8; n++) {
        let sum = -need - stiff * slack * slack, free = 2 * stiff * slack + 1e-6;
        for (let k = 0; k < around; k++) {
          const own = still[at + k] - slack * give;
          if (own > reach[at + k]) { sum += own; free += give; } else sum += reach[at + k];
        }
        slack = max(0, slack + sum / free);
      }
      slack = min(slack, .12);
      for (let k = 0; k < around; k++) {
        // A limb takes the cloth along over a few centimetres, not at one blow.
        const own = still[at + k] - slack * give, past = reach[at + k] - own;
        now[at + k] = own + max(0, past) + max(0, meet - Math.abs(past)) ** 2 / (4 * meet);
        drawn[k] = smoothstep(past, -meet, meet / 2);
      }
      // A tangent that touches nothing comes in to its neighbours.
      for (let n = 0; n < 2; n++) for (let k = 0; k < around; k++) {
        const most = (now[at + (k || around) - 1] + now[at + (k + 1) % around]) / (2 * C);
        if (now[at + k] > most) now[at + k] = most;
      }
      const whole = ring(now, j);
      let turn = 0;
      for (let k = 0; k < around; k++) turn += (sofar[k] + sofar[k + 1]) / 2 / whole - share[at + k];
      turn /= around;
      let edge = 0;
      for (let k = 0; k < around; k++) {
        let to = (share[at + k] + turn) * whole, lap = 0;
        if (to < 0) { to += whole; lap = -1; } else if (to >= whole) { to -= whole; lap = 1; }
        if (lap || !k || sofar[edge] > to) edge = 0;
        while (edge < around - 1 && sofar[edge + 1] < to) edge++;
        const b = edge ? edge - 1 : around - 1, t = (to - sofar[edge]) / (sofar[edge + 1] - sofar[edge] || 1), i = 3 * (at + k);
        level[i] = lerp(corner[2 * b], corner[2 * edge], t);
        level[i + 2] = lerp(corner[2 * b + 1], corner[2 * edge + 1], t);
        taut[at + k] = t < .5 ? lerp(drawn[b], drawn[edge], .5 + t) : lerp(drawn[edge], drawn[(edge + 1) % around], t - .5);
      }
    }
    // Along each column the cloth keeps its length.
    for (let k = 0; k < around; k++) {
      let j = 1, sofar = 0;
      for (let m = 1; m <= rows && j <= rows; m++) {
        const i = 3 * (m * around + k), up = i - 3 * around, long = hypot(step, level[i] - level[up], level[i + 2] - level[up + 2]);
        while (j <= rows && (m === rows || falls[j * around + k] <= sofar + long)) {
          const t = (falls[j * around + k] - sofar) / long, at = 3 * (j * around + k);
          moved[at] = lerp(level[up], level[i], t) - column[at];
          moved[at + 1] = top - (m - 1 + t) * step - column[at + 1];
          moved[at + 2] = lerp(level[up + 2], level[i + 2], t) - column[at + 2];
          flat[j * around + k] = lerp(taut[up / 3], taut[i / 3], t);
          j++;
        }
        sofar += long;
      }
    }
    ride();
    // Soften the corners where the cloth leaves a limb. The second pass gives back
    // the girth that the first one takes.
    soften(moved, 3, .15);
    soften(moved, 3, -.155);
    soften(flat, 1, .15);
    soften(flat, 1, .15);
    for (let j = 1; j <= rows; j++) for (let k = 0; k < around; k++) {
      const i = 3 * (j * around + k), down = top - column[i + 1] - moved[i + 1];
      moved[i] += lean.x * down;
      moved[i + 2] += lean.z * down;
    }
  }

  // Where each stitch sits on the net, with the weights of the 4 by 4 columns and rows around it.
  const curve = t => [-.5 * t + t * t - .5 * t ** 3, 1 - 2.5 * t * t + 1.5 * t ** 3, .5 * t + 2 * t * t - 1.5 * t ** 3, -.5 * t * t + .5 * t ** 3];
  function seat({ d, rest }) {
    const v = clamp((d - yoke) / step, 0, rows), j = min(rows - 1, Math.floor(v)), to = atan2(rest[0], rest[2] - hip.z);
    const at = row => {
      const beside = k => {
        const i = 3 * (row * around + (k + around) % around), a = atan2(column[i], column[i + 2]) - to;
        return a - 2 * PI * Math.round(a / (2 * PI));
      };
      for (let k = 0; k < around; k++) {
        const a = beside(k), b = beside(k + 1);
        if (a <= 0 && b > 0 && b - a < 1) return k + a / (a - b);
      }
      return 0;
    };
    let u = at(j), w = at(j + 1);
    if (w - u > around / 2) w -= around; else if (u - w > around / 2) w += around;
    u = lerp(u, w, v - j);
    const k = Math.floor(u), fu = curve(u - k), fv = curve(v - j), ids = new Uint16Array(16), weights = new Float32Array(16);
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) {
      ids[4 * b + a] = 3 * (clamp(j - 1 + b, 0, rows) * around + (k - 1 + a + 2 * around) % around);
      weights[4 * b + a] = fu[a] * fv[b];
    }
    // What the fold it lies in adds to the smooth outline.
    const fold = rest.slice();
    for (let n = 0; n < 16; n++) for (let c = 0; c < 3; c++) fold[c] -= weights[n] * column[ids[n] + c];
    return { ids, weights, rest, fold };
  }
  // The place of a stitch in the last pose.
  function at({ ids, weights, rest, fold }, to) {
    let x = 0, y = 0, z = 0, less = 0;
    for (let n = 0; n < 16; n++) { const w = weights[n], i = ids[n]; x += w * moved[i]; y += w * moved[i + 1]; z += w * moved[i + 2]; less += w * flat[i / 3]; }
    less *= .8;
    return to.set(rest[0] + x - less * fold[0], rest[1] + y, rest[2] + z - less * fold[2]);
  }
  return { pose, seat, at, from: yoke };
}
