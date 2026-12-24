// A drive as a short list of hand movements on a joystick or a tiller, and the
// motion of the vehicle that they cause. No Three.js. Metres, seconds, radians;
// positive yaw turns right. Method and sources: docs/driving.md.
import { table } from './rolling.mjs';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const degree = Math.PI / 180, HZ = 120;
// A quick hand movement (minimum jerk), the answer of a motor, and the way that
// the answer covers.
const reach = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 - 15 * u + 6 * u * u);
const ramp = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
const covered = u => u <= 0 ? 0 : u >= 1 ? u - .5 : u * u * u * (1 - u / 2);

// Seconds between the control and the motor, and the shortest answer. Radians
// per second squared of a chair that starts to turn.
export const MACHINE = { delay: .12, shortest: .45, turning: 2.6 };
// What a practised driver does. Speeds in m/s and rad/s, m/s² across a bend and
// to start and stop.
export const DRIVER = { across: .65, reverse: .55, pivot: 42 * degree, tiller: 75 * degree, bend: 56 * degree, ease: .85, look: .95, change: .45 };

const rampTime = (change, limit) => Math.max(MACHINE.shortest, 1.5 * Math.abs(change) / limit);

// Speeds for pieces that follow each other without a stop. The speed changes
// inside the faster of two pieces: braking ends where a bend begins, speeding up
// begins where it ends.
function paces(lengths, wanted, up, down) {
  const v = wanted.slice(), n = v.length, time = (a, b) => rampTime(b - a, b > a ? up : down), way = (a, b) => (a + b) / 2 * time(a, b);
  const left = i => lengths[i] - [v[i - 1] ?? 0, v[i + 1] ?? 0].reduce((sum, u, k) => sum + (u < v[i] ? k ? way(v[i], u) : way(u, v[i]) : 0), 0);
  const highest = (lo, hi, fits) => { for (let j = 0; j < 40; j++) { const u = (lo + hi) / 2; if (fits(u)) lo = u; else hi = u; } return lo; };
  for (let round = 0; round < 80; round++) {
    const i = v.findIndex((_, k) => left(k) < -1e-9);
    if (i < 0) break;
    const [a, b] = [v[i - 1] ?? 0, v[i + 1] ?? 0], base = Math.max(a, b), low = Math.min(a, b), top = v[i];
    v[i] = base;
    if (top > base && left(i) >= 0) v[i] = highest(base, top, u => { v[i] = u; return left(i) >= 0; });
    // Too short even at the speed of its neighbours: the faster one gives way
    // where that costs little, or else changes its own speed.
    else {
      v[i] = highest(low, base, u => (a > b ? way(u, low) : way(low, u)) <= lengths[i]);
      if (v[i] > .7 * base) v[a > b ? i - 1 : i + 1] = v[i];
    }
  }
  return { v, left };
}

// Everything that happens on the way, as changes of speed and of steering, each
// with the hand movement in front of it. `pieces` are { length, turn, wait }:
// straights, arcs of signed length, and pivots with a length of 0.
function schedule(pieces, { machine, cruise, start, stopLook }) {
  const speed = [], steer = [], stops = [], marks = [];
  const { up, down, base, omega } = machine;
  const legs = [];
  for (const p of pieces) {
    const way = Math.sign(p.length), last = legs.at(-1);
    if (!last || last.way !== way || way === 0 || last.pieces.at(-1).wait !== undefined) legs.push({ way, pieces: [p] });
    else last.pieces.push(p);
  }
  let t = start, angle = 0;
  const turnTo = (at, to, seconds) => { if (Math.abs(to - angle) > 1e-9) steer.push({ t: at, seconds, by: to - angle }); angle = to; };
  legs.forEach((leg, l) => {
    const { way } = leg, began = t;
    if (l) {
      const { wait: waited = 0, press } = legs[l - 1].pieces.at(-1);
      // Before reversing people look round first.
      t += Math.max(waited, way < 0 ? stopLook : way !== legs[l - 1].way ? DRIVER.change : .15);
      stops.push({ from: began, to: t, wait: waited, ...press && { press } });
    }
    if (!way) {
      const [{ turn }] = leg.pieces, most = Math.min(DRIVER.pivot, omega * .9), size = Math.abs(turn), limit = MACHINE.turning * .55;
      let rate = most;
      if (rate * rampTime(rate, limit) > size) { let lo = 0, hi = most; for (let j = 0; j < 40; j++) { rate = (lo + hi) / 2; if (rate * rampTime(rate, limit) > size) hi = rate; else lo = rate; } }
      const w = rampTime(rate, limit), hold = size / rate - w, by = Math.sign(turn) * rate;
      steer.push({ t, seconds: w, by, pivot: true }, { t: t + w + hold, seconds: w, by: -by, pivot: true });
      marks.push({ kind: 'pivot', from: t, to: t += 2 * w + hold, way, turn });
      return;
    }
    const lengths = leg.pieces.map(p => Math.abs(p.length)), bends = leg.pieces.map(p => p.turn / p.length);
    const top = way < 0 ? Math.min(cruise, DRIVER.reverse) : cruise;
    // A bend sets the speed. Small differences are not worth a movement.
    const wanted = bends.map((k, i) => { const v = Math.min(leg.pieces[i].speed ?? top, top, k ? Math.sqrt(DRIVER.across / Math.abs(k)) : top, k && !base ? Math.min(.8 * omega, DRIVER.bend) / Math.abs(k) : top); return v > .88 * top ? top : v; });
    const { v, left } = paces(lengths, wanted, up, down), seconds = (a, b) => rampTime(b - a, b > a ? up : down);
    const angles = bends.map(k => base ? Math.atan(k * base) : k);
    // A tiller turns while the scooter stands, most of the way.
    if (base) {
      const s = tillerTime(angles[0] - angle);
      if (s) { turnTo(t, angles[0], s); t += .75 * s; }
    }
    let now = 0;
    v.forEach((to, i) => {
      const from = t, before = now, after = v[i + 1] ?? 0;
      // A bend that is faster than what lies next to it: the bar turns first,
      // then the scooter speeds up, and it brakes before the bar goes back.
      const slow = (u, k) => base && bends[i] && u > 0 && u < to ? Math.min(tillerTime(k - angles[i]) / 2, .5 * left(i) / u) : 0;
      const lead = slow(before, angles[i - 1]), trail = slow(after, angles[i + 1]);
      t += lead;
      // A chair turns by the difference of its wheels: across the seam between
      // two pieces, and in step with every change of speed inside a bend.
      const change = way * before * (bends[i] - (bends[i - 1] ?? 0)), inStep = (at, seconds, by) => { if (!base && bends[i]) steer.push({ t: at, seconds, by: by * bends[i] }); };
      if (!base && Math.abs(change) > 1e-9) { const s = rampTime(change, MACHINE.turning); steer.push({ t: from - s / 2, seconds: s, by: change }); }
      if (to > now) { const s = seconds(now, to), by = way * (to - now); speed.push({ t, seconds: s, by }); inStep(t, s, by); t += s; now = to; }
      if (base && i) { const s = tillerTime(angles[i] - angles[i - 1]); turnTo(from - s / 2, angles[i], s); }
      marks.push({ kind: bends[i] ? 'arc' : 'straight', from, way, turn: leg.pieces[i].turn, speed: way * to });
      t += Math.max(0, left(i) - before * lead - after * trail) / to;
      if (after < now) {
        const s = seconds(now, after), by = way * (after - now);
        speed.push({ t, seconds: s, by });
        inStep(t, s, by);
        t += s;
        now = after;
      }
      t += trail;
      marks.at(-1).to = t;
    });
    angle = base ? angles.at(-1) : 0;
  });
  // Let the bar come back to the middle at the end.
  let end = t;
  if (base && Math.abs(angle) > 1e-9) { const s = tillerTime(angle); turnTo(t + .15, 0, s); end += .15 + s; }
  return { speed, steer, stops, marks, end };
}
const tillerTime = by => Math.abs(by) < 1e-9 ? 0 : Math.max(.6, 1.6 * Math.abs(by) / DRIVER.tiller);

const sum = (list, t, shape = ramp) => { let v = 0; for (const e of list) v += e.by * shape((t - e.t) / e.seconds); return v; };
const way = (list, t) => { let v = 0; for (const e of list) v += e.by * e.seconds * covered((t - e.t) / e.seconds); return v; };

// A small correction leaves the line by `size` metres and comes back to it.
// Second derivative of 256 (u (1 - u))^4.
const bend = u => { if (u <= 0 || u >= 1) return 0; const a = u * (1 - u); return 1024 * a * a * (3 * (1 - 2 * u) ** 2 - 2 * a); };

// The path of the axle for a schedule.
function integrate(plan, base, sway, begin) {
  const n = Math.max(2, Math.ceil(plan.end * HZ) + 1), x = [begin.x], z = [begin.z], yaw = [begin.yaw], distance = [0];
  const at = t => {
    const v = sum(plan.speed, t);
    if (base) { let a = sum(plan.steer, t, reach); for (const c of sway) if (v) a += Math.atan(base * c.size * bend((t - c.t) / c.seconds) / c.seconds ** 2 / (v * v)); return { v, w: v * Math.tan(a) / base }; }
    let w = sum(plan.steer, t);
    for (const c of sway) if (v) w += c.size * bend((t - c.t) / c.seconds) / c.seconds ** 2 / v;
    return { v, w };
  };
  let a = at(0);
  for (let i = 1; i < n; i++) {
    const t = i / HZ, m = at(t - .5 / HZ), b = at(t), dt = 1 / HZ;
    const h0 = yaw[i - 1], h1 = h0 + dt * (a.w + 4 * m.w + b.w) / 6, h = h0 + dt * (5 * a.w + 8 * m.w - b.w) / 24, s = [a.v * Math.sin(h0), 4 * m.v * Math.sin(h), b.v * Math.sin(h1)], c = [a.v * Math.cos(h0), 4 * m.v * Math.cos(h), b.v * Math.cos(h1)];
    x.push(x[i - 1] - dt * (s[0] + s[1] + s[2]) / 6);
    z.push(z[i - 1] + dt * (c[0] + c[1] + c[2]) / 6);
    yaw.push(h1);
    distance.push(way(plan.speed, t));
    a = b;
  }
  return { x, z, yaw, distance, n };
}

function solveLinear(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c]; b[i] /= A[i][i]; }
  return b;
}

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
// Rounded corners take a moment to steer into, so the lengths of the pieces are
// solved until every straight lies on its line and the end on the goal.
function solveLengths(pieces, run, begin) {
  // The way as drawn: where each piece ends if the steering could jump.
  const ends = [];
  let p = { ...begin };
  for (const q of pieces) {
    const h = p.yaw + q.turn / 2, k = q.length * (Math.abs(q.turn) < 1e-6 ? 1 : Math.sin(q.turn / 2) / (q.turn / 2));
    ends.push(p = { x: p.x - k * Math.sin(h), z: p.z + k * Math.cos(h), yaw: p.yaw + q.turn });
  }
  const free = pieces.flatMap((q, i) => q.fixed ? [] : [i]), size = i => pieces[i].length || pieces[i].turn;
  const values = free.map(size), last = pieces.length - 1;
  const build = v => pieces.map((q, i) => { const k = free.indexOf(i); if (k < 0) return q; const f = v[k] / size(i); return { ...q, length: q.length * f, turn: q.turn * f }; });
  const miss = v => {
    if (v.some((x, k) => x * values[k] <= 0 && Math.abs(x) > 1e-9)) return null;
    const { path, plan } = run(build(v)), out = [];
    pieces.forEach((q, i) => {
      const goal = ends[i];
      if (i === last) {
        const k = path.n - 1, dx = path.x[k] - goal.x, dz = path.z[k] - goal.z;
        out.push(dx * Math.cos(goal.yaw) + dz * Math.sin(goal.yaw), .5 * wrap(path.yaw[k] - goal.yaw), -dx * Math.sin(goal.yaw) + dz * Math.cos(goal.yaw));
      } else if (!q.turn && i && pieces[i - 1].turn) {
        const m = plan.marks[i], k = clamp(Math.round((m.from + m.to) / 2 * HZ), 0, path.n - 1), dx = path.x[k] - goal.x, dz = path.z[k] - goal.z;
        out.push(dx * Math.cos(goal.yaw) + dz * Math.sin(goal.yaw), .5 * wrap(path.yaw[k] - goal.yaw));
      }
      // The axle comes to rest where a stop is asked for.
      if (i < last && q.wait !== undefined && !q.turn) { const m = plan.marks[i], k = clamp(Math.round(m.to * HZ), 0, path.n - 1); out.push(-(path.x[k] - goal.x) * Math.sin(goal.yaw) + (path.z[k] - goal.z) * Math.cos(goal.yaw)); }
    });
    return out;
  };
  let v = values.slice(), e = miss(v);
  for (let round = 0; round < 14 && Math.hypot(...e) > 1e-7; round++) {
    const J = v.map((x, k) => { const h = 1e-4 * Math.sign(values[k]), u = v.slice(); u[k] += h; return miss(u).map((y, i) => (y - e[i]) / h); });
    const m = e.length, A = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => J.reduce((s, c) => s + c[i] * c[j], i === j ? 1e-9 : 0)));
    const y = solveLinear(A, e.slice()), step = J.map(c => c.reduce((s, q, i) => s + q * y[i], 0));
    let scale = 1, next, f;
    do { next = v.map((x, k) => x - scale * step[k]); f = miss(next); scale /= 2; } while ((!f || Math.hypot(...f) > Math.hypot(...e)) && scale > 1e-3);
    if (!f || !(Math.hypot(...f) < Math.hypot(...e))) break;
    v = next; e = f;
  }
  return { pieces: build(v), miss: Math.hypot(...e) };
}

const noise = (i, seed) => { const x = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); };

// Nobody holds a line without small corrections. They come every few seconds on
// a straight, and each leads back onto the line.
function corrections(marks, amount, seed) {
  const out = [];
  marks.forEach((m, k) => {
    if (m.kind !== 'straight' || m.way < 0 || !(Math.abs(m.speed) > .3)) return;
    let t = m.from + .9;
    for (let i = 0; ; i++) {
      const [a, b, c] = [0, 1, 2].map(j => noise(31 * k + 3 * i + j, seed)), seconds = 2.1 + 1.1 * a;
      t += .2 + 1.1 * b;
      if (t + seconds > m.to - .7) break;
      out.push({ t, seconds, size: amount * (.006 + .009 * c) * (i % 2 ? -1 : 1) });
      t += seconds;
    }
  });
  return out;
}

// The hand moves first. A stick waits for the motor, a tiller turns the wheels
// at once, and the spring brings either back faster than a hand moves it out.
function handMoves(plan, { gain, base }) {
  const moves = [];
  const add = (control, list, scale, direct) => list.forEach(e => {
    const seconds = direct ? e.seconds : clamp(.24 + .3 * Math.abs(e.by * scale), .22, e.seconds + .05);
    moves.push({ control, t: direct ? e.t : e.t - MACHINE.delay, seconds, by: e.by * scale });
  });
  add(base ? 'lever' : 'forward', plan.speed, 1 / gain.speed);
  add(base ? 'tiller' : 'right', plan.steer, base ? 1 : 1 / gain.turn, base);
  return moves.sort((a, b) => a.t - b.t);
}

export function planMotion({ pieces, begin, machine, cruise, seed, steadiness, start, exact = true, stopLook = DRIVER.look }) {
  const { base } = machine, options = { machine, cruise, start, stopLook };
  const run = list => { const plan = schedule(list, options); return { plan, path: integrate(plan, base, [], begin) }; };
  const solved = exact ? solveLengths(pieces, run, begin) : { pieces, miss: 0 };
  const plan = schedule(solved.pieces, options), sway = steadiness > 0 ? corrections(plan.marks, steadiness, seed) : [];
  const path = integrate(plan, base, sway, begin);
  // The speed knob is set so that the drive takes most of the stick.
  const most = Math.max(...plan.marks.map(m => Math.abs(m.speed ?? 0)), .1), spin = Math.max(...Array.from({ length: Math.ceil(plan.end * 20) }, (_, i) => Math.abs(base ? 0 : sum(plan.steer, i / 20))), .1);
  const gain = { speed: Math.max(most / .82, Math.min(cruise / .82, machine.top)), turn: Math.max(spin / .72, machine.omega) };
  const reads = Object.fromEntries(['x', 'z', 'yaw', 'distance'].map(k => [k, table(path[k], 1 / HZ)]));
  const moves = handMoves(plan, { gain, base }), of = Object.fromEntries(['forward', 'right', 'lever', 'tiller'].map(k => [k, moves.filter(m => m.control === k)]));
  const early = MACHINE.delay + .1;
  const wiggle = t => { let w = 0; const v = sum(plan.speed, t); if (v > .05) for (const c of sway) w += c.size * bend((t - c.t) / c.seconds) / c.seconds ** 2 / v; return w; };
  const angleAt = t => { const v = sum(plan.speed, t); let a = sum(plan.steer, t, reach); if (base && v > .05) for (const c of sway) a += Math.atan(base * c.size * bend((t - c.t) / c.seconds) / c.seconds ** 2 / (v * v)); return a; };
  return {
    duration: plan.end, marks: plan.marks, stops: plan.stops, moves, sway, miss: solved.miss, pieces: solved.pieces, gain, path, step: 1 / HZ,
    at: t => ({ x: reads.x(t), z: reads.z(t), yaw: reads.yaw(t), distance: reads.distance(t) }),
    speed: t => sum(plan.speed, t),
    // Radians per second, right positive.
    turning: t => base ? sum(plan.speed, t) * Math.tan(angleAt(t)) / base : sum(plan.steer, t) + wiggle(t),
    steering: angleAt,
    // Where the hand holds the control: shares of its full travel, and the
    // angle of a tiller.
    control(t) {
      if (base) return { tiller: angleAt(t), lever: sum(of.lever, t, reach) };
      let forward = sum(of.forward, t, reach), right = sum(of.right, t, reach) + wiggle(t + early) / gain.turn;
      const size = Math.hypot(forward, right);
      if (size > 1) { forward /= size; right /= size; }
      return { forward, right };
    },
  };
}
