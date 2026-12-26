// Time law of propelling a manual wheelchair by its handrims, without a body or
// a renderer. Method and sources: docs/wheelchair.md.
//
// pushCycle(chair, segment, options) turns one stretch of road, straight or a
// pivot on the spot, into real strokes: grasp, push, release, a recovery that
// catches up with the rim, coasting, a braking contact, and a return of both
// hands to rest on top of the rims (angle 0). sample(u) is a closed-form lookup
// for u from 0 to 1, so any order of frames gives the same result.
//
// Frame of the chair: metres, +Y up, +Z forward, +X the rider's left. A wheel
// turns by (signedLength - x*dyaw)/R over the segment. A hand angle is measured
// at the hub from the top of the handrim towards +Z, so the angle of a gripping
// hand advances by exactly the rotation of the wheel.
import { readAid } from '../shared/aids.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';

const DEG = Math.PI / 180;
const EPS = 1e-9;

// Wheels and rims of the manual wheelchair in shared/aids.mjs.
export const MANUAL_RIM = Object.freeze({
  wheelRadius: 0.305,  // tyre rolling radius
  wheelX: 0.269,       // hub |x|, which sets how far each wheel rolls in a turn
  rimRadius: 0.2595,   // handrim centre-line radius
  rimX: 0.3045,        // handrim plane |x|
  hubY: 0.305,         // hub height
  tube: 0.0105,        // handrim tube radius
});

export const PUSH_DEFAULTS = Object.freeze({
  back: -25 * DEG,        // contact may start this far behind top (forward push)
  front: 55 * DEG,        // and end this far ahead of top
  speed: 0.8,             // m/s tyre speed cruise for straights
  pivotSpeed: 0.5,        // m/s tyre speed cruise for pivots
  reverseSpeed: 0.45,     // m/s tyre speed cruise when rolling backwards
  recovery: 0.5,          // s, hand off the rim between pushes
  maxGlide: 1.2,          // s, longest coast before the braking contact
  brakeArc: 50 * DEG,     // preferred braking contact arc when the speed allows it
  coastDecel: 0.15,       // m/s^2 rolling-resistance deceleration while coasting
  pivotCoastDecel: 2,     // m/s^2 tyre deceleration coasting in a pivot (castors scrub)
  pivotRecovery: 0.38,    // s, hand off the rim between two grips of a pivot
  pushAccel: 1.2,         // m/s^2 peak tyre acceleration during a push
  brakeDecel: 1.2,        // m/s^2 peak tyre deceleration during braking contact
  grasp: 0.15,            // s, closing the grip at rest before the first push
  settle: 0.12,           // s, holding the stopped rim before letting go
  restGrip: 0.35,         // grip while resting on the anchor
  style: 'semicircular',  // the way back of the hands, see RECOVERY
  drop: 0.07,             // m, depth below the rim of 'semicircular' and 'double-loop'
  skim: 0.02,             // m, height of an 'arc' over the rim
  rise: 0.12,             // m, height of a loop over the rim
  outboard: 0.045,        // m, scale of the lateral clearance on recovery
  hop: 0.015,             // m, clearance when re-placing a hand on a stopped wheel
  hold: false,            // re-place one hand at a time, as on a slope
  follows: false,         // the hands are already where the first push begins
  leads: null,            // `begins` of the stretch that goes on from this one: the hands go there at the end
  seed: null,             // makes every stroke a little different, null keeps them alike
});

// The four ways back described by Boninger et al. 2002, as metres from the rim
// centre-line, outwards positive, at the share t of the recovery.
export const RECOVERY = Object.freeze({
  // Below the rim.
  semicircular: (t, o) => -o.drop * bump(t),
  // Back along the rim, just over it.
  arc: (t, o) => o.skim * bump(t),
  // High over the rim.
  'single-loop': (t, o) => o.rise * bump(t),
  // Up over the rim first, then down below it to the next catch.
  'double-loop': (t, o) => o.rise * bump(clamp(t / 0.62, 0, 1)) - o.drop * bump(clamp((t - 0.38) / 0.62, 0, 1)),
});

const SIDES = ['L', 'R'];
const S3 = t => t * t * (3 - 2 * t);                       // velocity blend, zero accel at ends
const S3int = t => t * t * t - t * t * t * t / 2;           // integral of S3 from 0
const S5 = t => t * t * t * (t * (6 * t - 15) + 10);        // smootherstep
const dS5 = t => 30 * t * t * (t - 1) * (t - 1);
// 0 -> 1 -> 0 with zero slope and curvature at both ends (no acceleration step at release or catch).
const bump = t => 64 * (t * (1 - t)) ** 3;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
// Clear the sidewall early and stay outside it as the fingers close again.
// The lateral path has zero speed and acceleration at both contacts.
export const recoveryOut = (t, outboard) => {
  const clear = S5(clamp(t / .31, 0, 1)) * S5(clamp((1 - t) / .31, 0, 1));
  return outboard * (.35 * bump(t) + .85 * clear);
};

function finite(x, name) {
  if (!Number.isFinite(x)) throw new TypeError(`${name} must be a finite number`);
  return x;
}

// Quintic Hermite on [0,1] with end values, end rates (per unit tau) and zero end accelerations.
function hermite5(p0, v0, p1, v1, t) {
  const t2 = t * t, t3 = t2 * t, t4 = t3 * t, t5 = t4 * t;
  const h0 = 1 - 10 * t3 + 15 * t4 - 6 * t5, h1 = t - 6 * t3 + 8 * t4 - 3 * t5;
  const h4 = -4 * t3 + 7 * t4 - 3 * t5, h5 = 10 * t3 - 15 * t4 + 6 * t5;
  return p0 * h0 + v0 * h1 + v1 * h4 + p1 * h5;
}
function hermite5d(p0, v0, p1, v1, t) {
  const t2 = t * t, t3 = t2 * t, t4 = t3 * t;
  const d0 = -30 * t2 + 60 * t3 - 30 * t4, d1 = 1 - 18 * t2 + 32 * t3 - 15 * t4;
  const d4 = -12 * t2 + 28 * t3 - 15 * t4, d5 = 30 * t2 - 60 * t3 + 30 * t4;
  return p0 * d0 + v0 * d1 + v1 * d4 + p1 * d5;
}

// The way back during a longer coast: the hand lets the rim run on, goes back
// and waits for the catch, instead of being carried far ahead. Angle and rate.
const FOLLOW = 0.2; // s
function waitingPath(from, v0, to, v1, T, t) {
  // Time that a hand keeps up with the rim while it slows down to a stop.
  const run = x => FOLLOW * (x >= 1 ? 0.5 : x - x ** 4 * (x * (x - 3) + 2.5)), held = x => 1 - S5(clamp(x, 0, 1));
  const a = t / FOLLOW, b = (T - t) / FOLLOW, w = S5(t / T), dw = dS5(t / T) / T;
  const start = from + v0 * run(a), end = to - v1 * run(b);
  return { m: start * (1 - w) + end * w, dm: v0 * held(a) * (1 - w) + v1 * held(b) * w + (end - start) * dw };
}

// `chair` is a record with `rims`, or nothing for the standard chair.
function rimOf(chair, options) {
  const g = { ...MANUAL_RIM, hubZ: -0.175 };
  if (chair) {
    const { rims, wheels: { fixed } } = readAid(chair, 'rims');
    Object.assign(g, { wheelRadius: fixed.r, wheelX: fixed.x, hubY: fixed.r, hubZ: fixed.z, rimRadius: rims.r, rimX: rims.x, tube: rims.tube });
  }
  Object.assign(g, options.rim);
  for (const k of ['wheelRadius', 'wheelX', 'rimRadius', 'rimX', 'hubY', 'hubZ']) finite(g[k], `rim.${k}`);
  return g;
}

// ---------------------------------------------------------------- planning
// Everything is planned in a magnitude frame: psi is the larger wheel's
// rotation in the direction of travel (0..Theta) and m is the hand's rim
// angle in that frame. Side s shows angle = dir_s * gain_s * m.

function velocityPhase(kind, omega0, omega1, dpsi, extra = {}) {
  const T = (2 * dpsi) / (omega0 + omega1);
  return { ...extra, kind, omega0, omega1, dpsi, T };
}

const ALIKE = { late: 0, early: 0, pace: 1, rest: 1, glide: 0, deep: 1, apart: 0 };
// What stroke i does differently: it takes hold `late` and lets go `early` by a
// part of the contact, goes for another speed, rests the hands for longer or
// shorter, lets the chair glide after every few strokes, brings the hands back
// less deep, and one hand is ahead of the other.
// On a slope they differ more, and before each of the strokes `pauses` a tired
// rider stops the chair with both hands and rests.
function strokeOf(i, { seed, A, slope, pauses = [] }) {
  if (seed === null) return ALIKE;
  const key = keyOf(seed, i), r = slot => draw(key, slot), late = .07 * A * r(0), early = .12 * A * r(1), lazy = j => draw(keyOf(seed, j), 6);
  return { late, early, pace: slope ? .76 + .34 * r(2) : .84 + .21 * r(2), rest: slope ? .8 + .5 * r(3) : .9 + .3 * r(3), glide: i && [-1, 1, 2].every(j => lazy(i) > lazy(i + j)) ? .3 + .4 * r(7) : 0, deep: .8 + .2 * r(4), apart: i && !pauses.includes(i) ? Math.min(late, early) * (2 * r(5) - 1) : 0 };
}

// After so many strokes uphill, 20 to 30 seconds, a rider needs a rest.
const tires = (seed, i) => Math.round(27 + 8 * draw(keyOf(seed, i), 8));

function buildStrokes(n, s, Tf, c0, q1 = c0.q1) {
  const c = { ...c0, q1, pauses: [] };
  // Nobody rests just before the top.
  if (c.slope && c.seed !== null) for (let i = tires(c.seed, 0); i < n - 6; i += tires(c.seed, i)) c.pauses.push(i);
  // Returns the phase list without the braking contact plus the entry speed.
  const phases = [];
  const wc = s * c.cruise;
  const cap = (wa, arc) => Math.sqrt(wa * wa + (c.pushAccel * arc) / 0.75);
  let w = 0;
  for (let i = 0; i < n; i++) {
    const own = strokeOf(i, c), next = i === n - 1 ? ALIKE : strokeOf(i + 1, c);
    let arc = i === 0 ? c.q1 : c.A - own.late - own.early, m0 = i === 0 ? Math.min(0, c.q - c.q1) : own.late - c.p;
    if (c.pauses.includes(i)) {
      const stop = Math.min(.5 * arc, 0.75 * w * w / c.brakeDecel);
      phases.push(velocityPhase('brake', w, 0, stop, { m0 }), { kind: 'settle', omega0: 0, omega1: 0, dpsi: 0, T: 2 + 1.5 * draw(keyOf(c.seed, i), 9) });
      arc -= stop; m0 += stop; w = 0;
    }
    const target = Math.min(own.pace * wc + 0.5 * c.coast * c.recovery, cap(w, arc));
    // Even the laziest push makes up for some of what the coasting took.
    const w1 = Math.max(target, Math.min(1.04 * w, wc));
    phases.push(velocityPhase('push', w, w1, arc, { m0, first: w === 0, apart: own.apart }));
    const Tr = i === n - 1 ? Tf : c.recovery * own.rest + own.glide * (c.maxGlide - c.recovery);
    const w2 = Math.max(w1 - c.coast * Tr, 0.25 * w1);
    phases.push({ ...velocityPhase('recovery', w1, w2, (Tr * (w1 + w2)) / 2), T: Tr,
      m1: next.late - c.p, final: i === n - 1, apart: own.apart, nextApart: next.apart, deep: own.deep });
    w = w2;
  }
  let fixed = 0;
  for (const ph of phases) fixed += ph.dpsi;
  return { phases, fixed, entry: w };
}

function brakeMin(we, c) {
  // Long enough to stop inside the deceleration limit, and a deliberate grasp (>= 20 deg).
  return Math.min(c.A, Math.max(20 * DEG, (0.75 * we * we) / c.brakeDecel));
}

function planStrokes(Theta, c) {
  if (Theta <= EPS) return { mode: 'still', phases: [] };
  if (Theta <= c.A + EPS) return { mode: 'single', ...single(Theta, c) };
  if (c.pivot) return turnOnSpot(Theta, c);
  const r = fitStrokes(Theta, c);
  if (r) return r;
  // Just past one contact window, where even a very slow push-coast-brake does
  // not fit: one contact that overruns the window by a few degrees, reported.
  return { mode: 'single', overrun: Theta - c.A, ...single(Theta, c) };
}

function fitStrokes(Theta, c) {
  for (let n = 1; n <= 2000; n++) {
    const at = (s, Tf, q1 = c.q1) => {
      const b = buildStrokes(n, s, Tf, c, q1);
      return { ...b, R: Theta - b.fixed, Bmin: brakeMin(b.entry, c), s, Tf, q1 };
    };
    let r = at(1, c.recovery);
    const over = x => x.R - Math.max(x.Bmin, c.Bpref);
    if (over(r) > 0) {
      // Longer than a comfortable stop after n pushes at cruise: glide longer
      // before the braking contact if that is enough, otherwise push again.
      const far = at(1, c.maxGlide);
      if (over(far) > 0) continue;
      let lo = c.recovery, hi = c.maxGlide;
      for (let k = 0; k < 60; k++) {
        const mid = (lo + hi) / 2;
        if (over(at(1, mid)) > 0) lo = mid; else hi = mid;
      }
      const f = finish(at(1, hi), n, c);
      if (f) return f;
      continue;
    }
    if (r.R >= r.Bmin) { const f = finish(r, n, c); if (f) return f; continue; }
    // Too short at cruise: first shorten the start-up push (from the anchor),
    // then slow down until the braking arc fits.
    const fits = x => x.R >= x.Bmin;
    const q1min = Math.min(c.q1, 0.5 * c.q);
    if (fits(at(1, c.recovery, q1min))) {
      let lo = q1min, hi = c.q1;
      for (let k = 0; k < 60; k++) {
        const mid = (lo + hi) / 2;
        if (fits(at(1, c.recovery, mid))) lo = mid; else hi = mid;
      }
      const f = finish(at(1, c.recovery, lo), n, c);
      if (f) return f;
      continue;
    }
    let lo = 0.05, hi = 1;
    if (!fits(at(lo, c.recovery, q1min))) return null;
    for (let k = 0; k < 60; k++) {
      const mid = (lo + hi) / 2;
      if (fits(at(mid, c.recovery, q1min))) lo = mid; else hi = mid;
    }
    const f = finish(at(lo, c.recovery, q1min), n, c);
    if (f) return f;
  }
  return null;
}

// A longer turn on the spot: grip after grip, each speeds the chair up and slows
// it down again, so that it hardly rolls on while the hands go back.
const EASE = 0.25; // Share of its speed that the chair keeps when a hand lets go.
function turnOnSpot(Theta, c) {
  for (let n = 2; ; n++) {
    const own = Array.from({ length: n }, (_, i) => strokeOf(i, c)), grips = most => {
      const phases = [];
      let w = 0;
      own.forEach(({ late, early, rest, deep }, i) => {
        const arc = most - (late + early) * most / c.A, up = 0.55 * arc, m0 = -c.p + (c.A - arc) / 2, last = i === n - 1;
        const top = Math.max(w, Math.min(c.cruise, Math.sqrt(w * w + (Math.min(c.pushAccel, c.brakeDecel) * up) / 0.75))), end = last ? 0 : EASE * top;
        phases.push(velocityPhase('push', w, top, up, { m0, first: !i }), velocityPhase('brake', top, end, arc - up, { m0: m0 + up, single: true }));
        if (last) return;
        const T = c.recovery * rest, next = own[i + 1], v = Math.max(end - c.coast * T, 0.25 * end);
        phases.push({ ...velocityPhase('recovery', end, v, T * (end + v) / 2), T, m1: -c.p + (next.late + next.early) * most / c.A / 2 + (c.A - most) / 2, apart: 0, nextApart: 0, deep: 0.6 * deep });
        w = v;
      });
      return { phases, total: phases.reduce((sum, p) => sum + p.dpsi, 0) };
    };
    if (grips(c.A).total < Theta) continue;
    let lo = 0, hi = c.A;
    for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (grips(mid).total < Theta) lo = mid; else hi = mid; }
    const { phases } = grips(hi), last = phases.pop();
    phases.push(velocityPhase('brake', last.omega0, 0, Theta - phases.reduce((sum, p) => sum + p.dpsi, 0), last));
    return { mode: 'strokes', pushes: n, phases, brakeArc: phases.at(-1).dpsi };
  }
}

function finish(r, n, c) {
  // The braking contact covers exactly what is left, inside the window and
  // long enough to stop within the deceleration limit.
  const B = r.R;
  if (!(B >= r.Bmin - 1e-12 && B <= c.A + 1e-12)) return null;
  const phases = r.phases.slice();
  phases.push(velocityPhase('brake', r.entry, 0, B, { m0: -c.p }));
  return { mode: 'strokes', pushes: n, speedScale: r.s, glide: r.Tf, phases, brakeArc: B };
}

function single(Theta, c) {
  // One contact that both pushes and brakes: grasp, nudge, stop, re-place.
  const m0 = Theta <= c.q ? 0 : Theta <= c.A ? c.q - Theta : -c.p - (Theta - c.A) / 2;
  const half = Theta / 2;
  const peakCap = Math.sqrt((Math.min(c.pushAccel, c.brakeDecel) * half) / 0.75);
  const w = Math.min(c.cruise, peakCap);
  return { phases: [
    velocityPhase('push', 0, w, half, { m0, first: true, single: true }),
    velocityPhase('brake', w, 0, half, { m0: m0 + half, single: true }),
  ], pushes: 1 };
}

function reposition(from, to, swift) {
  const d = Math.abs(to - from);
  // Even a small correction needs time for opening, lifting and regripping.
  return d < 1e-9 ? 0 : (0.30 + 0.27 * Math.min(1, d / (60 * DEG))) * (swift ? .8 : 1);
}

// --------------------------------------------------------------- public API

/**
 * Plan the strokes for one stretch of road.
 * chair: `readAid('wheelchair')`, a record of your own with `rims`, or null.
 * segment: { signedLength (m, along the way), dyaw (rad, left positive) }.
 * options: see PUSH_DEFAULTS, plus reverse (roll the stretch backwards, pulling
 * the rims back), rim (other sizes) and limits ({ back, front } in radians: how
 * far behind and ahead of the top the rider's hands reach).
 */
export function pushCycle(chair, segment, options = {}) {
  if (!segment || typeof segment !== 'object') throw new TypeError('pushCycle expects a segment with signedLength and dyaw');
  const o = { ...PUSH_DEFAULTS, ...options };
  if (!RECOVERY[o.style]) throw new RangeError(`Unknown recovery "${o.style}". Use ${Object.keys(RECOVERY).join(', ')}`);
  const g = rimOf(chair, options);
  const reverse = !!options.reverse;
  const flip = reverse ? -1 : 1;
  const L = flip * finite(segment.signedLength ?? 0, 'segment.signedLength');
  const Y = flip * finite(segment.dyaw ?? 0, 'segment.dyaw');
  const issues = [];
  if (segment.kind === 'arc' || (Math.abs(L) > EPS && Math.abs(Y) > EPS)) {
    issues.push({ kind: 'arc-segment', note: 'the two hands use unequal arcs; real riders turn by pushing one side harder' });
  }

  // Wheel spin per side over the whole segment.
  const xs = { L: g.wheelX, R: -g.wheelX };
  const spin = Object.fromEntries(SIDES.map(s => [s, (L - xs[s] * Y) / g.wheelRadius]));
  const Theta = Math.max(Math.abs(spin.L), Math.abs(spin.R));
  const dir = Object.fromEntries(SIDES.map(s => [s, Math.sign(spin[s]) || 1]));
  const gain = Object.fromEntries(SIDES.map(s => [s, Theta > EPS ? Math.abs(spin[s]) / Theta : 0]));

  // Contact window in the magnitude frame: forward pushes run back -> front,
  // backward pulls run front -> back. In a pivot every hand has a window of its
  // own, which `ahead` shifts against that of the plan.
  const back = Math.max(o.back, options.limits?.back ?? -Infinity);
  const front = Math.min(o.front, options.limits?.front ?? Infinity);
  const pivot = Math.abs(L) < EPS, windows = { L: { p: -back, q: front }, R: { p: -back, q: front } };
  let p = Infinity, q = Infinity;
  for (const s of SIDES) {
    if (gain[s] < EPS) continue;
    const own = windows[s] = dir[s] > 0 ? { p: -back / gain[s], q: front / gain[s] } : { p: front / gain[s], q: -back / gain[s] };
    p = Math.min(p, own.p); q = Math.min(q, own.q);
  }
  if (pivot || !Number.isFinite(p)) { p = -back; q = front; }
  // Every stretch begins on top of the rim. Later strokes may begin ahead of it.
  if (!(q > 0 && p + q > 5 * DEG)) throw new RangeError('limits leave no way to push from the top of the rim');
  const c = {
    p, q, A: p + q,
    q1: !pivot && p < 12 * DEG && q >= 0.6 * (p + q) ? q : p + q, // start-up from the anchor, or from the back of the window
    Bpref: Math.min(p + q, Math.max(p, o.brakeArc)),
    // A push may not reach a speed the braking contact could not stop inside the window.
    cruise: Math.min((pivot ? o.pivotSpeed : L < 0 ? o.reverseSpeed : o.speed) / g.wheelRadius,
      0.95 * Math.sqrt(((p + q) * o.brakeDecel) / (0.75 * g.wheelRadius))),
    coast: (pivot ? o.pivotCoastDecel : o.coastDecel) / g.wheelRadius,
    pushAccel: o.pushAccel / g.wheelRadius,
    brakeDecel: o.brakeDecel / g.wheelRadius,
    pivot, slope: o.hold, seed: o.seed, recovery: pivot ? o.pivotRecovery : o.recovery, maxGlide: Math.max(o.recovery, o.maxGlide),
  };
  const plan = planStrokes(Theta, c);
  // One contact starts as close to the top of the rim as it can, for each hand.
  const ahead = Object.fromEntries(SIDES.map(s => [s, !pivot || plan.mode === 'still' ? 0
    : plan.mode === 'single' && !plan.overrun ? Math.min(0, windows[s].q - Theta) - plan.phases[0].m0 : p - windows[s].p]));
  if (plan.overrun) issues.push({ kind: 'window-exceeded', radians: plan.overrun });

  // ---- Timeline: [t0, T, wheel psi0, hand law] for every phase.
  const tl = [], begins = { L: 0, R: 0 };
  let t = 0, psi = 0, m = 0, grip = o.restGrip;
  const push = ph => { ph.t0 = t; ph.psi0 = psi; tl.push(ph); t += ph.T; psi += ph.dpsi || 0; };
  const still = (kind, T, extra) => push({ kind, T: extra.hop && o.hold ? 2 * T : T, omega0: 0, omega1: 0, dpsi: 0, ...extra });

  if (plan.mode !== 'still') {
    const first = plan.phases[0], at = m => Object.fromEntries(SIDES.map(s => [s, m + ahead[s]])), away = (m, to = {}) => Math.max(...SIDES.map(s => Math.abs(at(m)[s] - (to[s] ?? 0))));
    Object.assign(begins, Object.fromEntries(SIDES.map(s => [s, dir[s] * gain[s] * at(first.m0)[s]])));
    if (o.follows) still('grasp', .4 * o.grasp, { mA: first.m0, mB: first.m0, gA: 0.5, gB: 1, contact: true });
    else if (away(first.m0) > EPS) {
      // Hands leave the anchor to where they start on the stopped wheel.
      still('reach', reposition(0, away(first.m0)), { mA: 0, mB: first.m0, from: 0, gA: o.restGrip, gB: 0.5, hop: true });
      still('grasp', o.grasp, { mA: first.m0, mB: first.m0, gA: 0.5, gB: 1, contact: true });
    } else {
      still('grasp', o.grasp, { mA: 0, mB: 0, gA: o.restGrip, gB: 1, contact: true });
    }
    m = first.m0;
    for (let i = 0; i < plan.phases.length; i++) {
      const ph = plan.phases[i];
      if (ph.kind === 'settle') still('settle', ph.T, { mA: m, mB: m, gA: 1, gB: 1, contact: true });
      else if (ph.kind === 'recovery') {
        push({ ...ph, mA: m, mB: ph.m1 });
        m = ph.m1;
      } else {
        const next = plan.phases[i + 1];
        push({ ...ph, mA: m, contact: true, releaseAfter: next?.kind === 'recovery' });
        m += ph.dpsi;
      }
    }
    still('settle', o.leads ? .3 * o.settle : o.settle, { mA: m, mB: m, gA: 1, gB: 1, contact: true });
    const to = o.leads && Object.fromEntries(SIDES.map(s => [s, gain[s] > EPS ? o.leads[s] / (dir[s] * gain[s]) : 0]));
    if (to) still('return', reposition(away(m, to), 0, true), { mA: m, mB: 0, to, gA: 1, gB: 0.5, hop: true });
    else if (away(m) > 1e-9) {
      still('return', reposition(away(m), 0), { mA: m, mB: 0, to: 0, gA: 1, gB: 0.5, hop: true });
      still('rest', o.grasp, { mA: 0, mB: 0, from: 0, to: 0, gA: 0.5, gB: o.restGrip, contact: true });
    } else {
      still('rest', o.grasp, { mA: 0, mB: 0, from: 0, to: 0, gA: 1, gB: o.restGrip, contact: true });
    }
  }
  const duration = t;
  const psiTotal = psi;
  if (plan.mode !== 'still' && Math.abs(psiTotal - Theta) > 1e-9 * Math.max(1, Theta)) {
    throw new Error(`pushCycle internal: wheel arc ${psiTotal} != ${Theta}`);
  }

  const rest = side => ({
    angle: 0, lift: 0, out: 0, contact: true, grip: o.restGrip, phase: 'rest',
    angularVelocity: 0, wheelAngle: 0, direction: dir[side], point: handPoint(g, side, 0, 0, 0),
  });

  function locate(time) {
    let lo = 0, hi = tl.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tl[mid].t0 <= time) lo = mid; else hi = mid - 1; }
    return tl[lo];
  }

  function wheelAt(ph, tau) {
    const dw = ph.omega1 - ph.omega0;
    return {
      psi: ph.psi0 + ph.T * (ph.omega0 * tau + dw * S3int(tau)),
      omega: ph.omega0 + dw * S3(tau),
      alpha: (dw * 6 * tau * (1 - tau)) / ph.T,
    };
  }

  // Hand law in the magnitude frame: {m, dm (rad/s), lift (signed radial), out, grip, contact}.
  function handAt(ph, share, w, side) {
    const T = ph.T, turns = ph.hop && o.hold, k = side === 'L' ? 1 : -1, apart = k * (ph.apart ?? 0);
    const tau = turns ? clamp(2 * share - (side === 'L' ? 0 : 1), 0, 1) : share;
    if (ph.kind === 'push' || ph.kind === 'brake') {
      const mm = ph.mA + ahead[side] + apart + (w.psi - ph.psi0);
      // Catch (light, pre-push contact) then full grip; controlled release before a recovery.
      const caught = ph.first || ph.single ? 1 : lerp(0.55, 1, S3(clamp(tau / 0.2, 0, 1)));
      const gr = Math.min(caught, ph.releaseAfter ? lerp(1, 0.5, S3(clamp((tau - 0.8) / 0.2, 0, 1))) : 1);
      const sub = ph.releaseAfter && tau > 0.8 ? 'release' : ph.kind === 'brake' ? 'brake'
        : !ph.first && tau < 0.15 ? 'catch' : 'push';
      return { m: mm, dm: w.omega, lift: 0, out: 0, grip: gr, contact: true, phase: sub };
    }
    if (ph.kind === 'recovery') {
      const v0 = ph.omega0 * T, v1 = ph.omega1 * T, from = ph.mA + ahead[side] + apart, to = ph.mB + ahead[side] + k * ph.nextApart;
      const { m: mm, dm } = T > 3 * FOLLOW ? waitingPath(from, ph.omega0, to, ph.omega1, T, tau * T)
        : { m: hermite5(from, v0, to, v1, tau), dm: hermite5d(from, v0, to, v1, tau) / T };
      const lift = ph.deep * RECOVERY[o.style](tau, o);
      const gr = tau < 0.3 ? lerp(0.5, 0, S3(tau / 0.3)) : tau > 0.7 ? lerp(0, 0.55, S3((tau - 0.7) / 0.3)) : 0;
      return { m: mm, dm, lift, out: recoveryOut(tau, o.outboard), grip: gr, contact: false, phase: 'recovery' };
    }
    // Stopped wheel: grasp, settle, rest (hand on rim) or reach/return (hand hops over the rim).
    const s5 = S5(tau);
    const a = ph.from ?? ph.mA + ahead[side], b = ph.to?.[side] ?? ph.to ?? ph.mB + ahead[side], mm = lerp(a, b, s5);
    const dm = ((b - a) * dS5(tau)) / T * (turns ? 2 : 1);
    const hop = ph.hop ? bump(tau) : 0, other = turns ? bump(clamp(2 * share - (side === 'L' ? 1 : 0), 0, 1)) : 0;
    return { m: mm, dm, lift: ph.hop ? o.hop * hop : 0, out: ph.hop ? o.hop * hop : 0,
      // A hopping hand is on the rim only at the instants it leaves and lands.
      grip: lerp(lerp(ph.gA, ph.gB, s5), 1, other), contact: ph.hop ? tau <= 0 || tau >= 1 : !!ph.contact, phase: ph.kind };
  }

  function sample(u) {
    finite(u, 'u');
    const uu = clamp(u, 0, 1);
    if (plan.mode === 'still' || duration <= 0) {
      return { u: uu, time: 0, progress: reverse ? 1 - uu : uu, progressRate: reverse ? -1 : 1,
        speed: 0, wheel: { L: 0, R: 0 }, phase: 'rest', L: rest('L'), R: rest('R') };
    }
    const time = uu * duration;
    const ph = locate(time);
    const tau = ph.T > 0 ? clamp((time - ph.t0) / ph.T, 0, 1) : 1;
    const w = ph.dpsi ? wheelAt(ph, tau) : { psi: ph.psi0, omega: 0, alpha: 0 };
    const frac = Theta > EPS ? w.psi / Theta : 0;
    const out = {
      u: uu, time,
      progress: reverse ? 1 - frac : frac,
      progressRate: ((reverse ? -1 : 1) * w.omega * duration) / Theta, // d progress / du
      speed: w.omega * g.wheelRadius,                                  // larger wheel's tyre speed, m/s
      wheel: {},
      phase: time <= 0 ? 'rest' : ph.kind,
    };
    for (const s of SIDES) {
      const k = dir[s] * gain[s], h = handAt(ph, tau, w, s);
      const angle = k * h.m;
      const active = gain[s] > EPS;
      const lift = active ? h.lift : 0, side = active ? h.out : 0;
      out.wheel[s] = dir[s] * gain[s] * w.psi; // wheel rotation since this cycle started, rad (+ = forward roll)
      out[s] = {
        angle, lift, out: side,
        contact: h.contact, grip: h.grip, phase: time <= 0 ? 'rest' : h.phase,
        angularVelocity: k * h.dm,                             // rad/s about the hub
        wheelAngle: out.wheel[s],
        direction: dir[s],
        point: handPoint(g, s, angle, lift, side),
      };
    }
    return out;
  }

  // Phase table for inspection.
  const phases = tl.map(ph => ({ kind: ph.kind, start: ph.t0, duration: ph.T,
    wheelArc: ph.dpsi || 0, speedIn: (ph.omega0 || 0) * g.wheelRadius, speedOut: (ph.omega1 || 0) * g.wheelRadius }));
  const pushes = phases.filter(p => p.kind === 'push').length;
  const strokeTimes = tl.filter(p => p.kind === 'push').map(p => p.t0);
  const cadence = strokeTimes.length > 1
    ? (strokeTimes.length - 1) / (strokeTimes.at(-1) - strokeTimes[0]) : null;
  const peakSpeed = Math.max(0, ...tl.map(p => Math.max(p.omega0 || 0, p.omega1 || 0))) * g.wheelRadius;

  return {
    duration, sample, phases, issues, reverse, begins,
    mode: plan.mode, pushes, cadence, peakSpeed,
    meanSpeed: duration > 0 ? (Theta * g.wheelRadius) / duration : 0,
    window: { back: -p, front: q, contactArc: p + q },     // magnitude frame (radians)
    sides: Object.fromEntries(SIDES.map(s => [s, { direction: dir[s], gain: gain[s], spin: spin[s] }])),
    wheelArc: Theta, brakeArc: plan.brakeArc ?? null, speedScale: plan.speedScale ?? 1, glide: plan.glide ?? null,
    geometry: { ...g },
    anchor: { angle: 0, lift: 0, out: 0, grip: o.restGrip },
  };
}

/** Seat-frame hand point [x, y, z] on (or off) the handrim centre-line for a sampled side state. */
export function handPoint(g, side, angle, lift = 0, out = 0) {
  const sx = side === 'L' ? 1 : -1;
  const r = g.rimRadius + lift;
  return [sx * (g.rimX + out), g.hubY + r * Math.cos(angle), g.hubZ + r * Math.sin(angle)];
}
