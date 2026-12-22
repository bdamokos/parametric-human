// Saccadic eye–head coordination, pursuit, VOR stabilisation, reading scanlines,
// gaze-evoked blinks and the pupil light reflex. Degrees, seconds, metres.
// Eye angles are eye-in-head: yaw positive to the figure's left, pitch
// positive down, as `setPose({ eyes })` reads them. Head angles are the
// `joints.head` controls. Sources and constants: docs/ocular-gaze.md.
import { sampleEyeLife } from './portrait-attention.mjs';

// The contract's pose limits (contract.pose.eyeAim, headAim, headShares).
// Solvers stay independent of the assembly layer; a test keeps these equal.
export const ocularLimits = Object.freeze({
  eyeAim: Object.freeze({ yaw: 35, up: 25, down: 30 }),
  headAim: Object.freeze({ yaw: 75, up: 40, down: 50 }),
  neckShare: .4,
});
const { eyeAim, headAim } = ocularLimits;
const DEG = Math.PI / 180;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function finite(x, name = 'number') {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new TypeError('Expected finite ' + name);
  return x;
}
function nonnegative(x, name) {
  if (finite(x, name) < 0) throw new RangeError('Expected nonnegative ' + name);
  return x;
}
function positive(x, name) {
  if (!(finite(x, name) > 0)) throw new RangeError('Expected positive ' + name);
  return x;
}
function point(v, name) {
  if (v?.isVector3) v = [v.x, v.y, v.z];
  if (!Array.isArray(v) && !ArrayBuffer.isView(v)) throw new TypeError('Expected ' + name + ' as three finite coordinates');
  if (v.length !== 3) throw new TypeError('Expected ' + name + ' as three finite coordinates');
  return [finite(v[0], name), finite(v[1], name), finite(v[2], name)];
}
function direction(v, name) {
  const [x, y, z] = point(v, name), d = Math.hypot(x, y, z);
  if (!(d > 1e-9)) throw new RangeError('Expected a nonzero ' + name);
  return [x / d, y / d, z / d];
}

// Seeded hash noise addressed by slot and channel, as in portrait-attention:
// seeking never consumes a draw.
function noise(seed) {
  let key = 2166136261;
  for (const c of String(seed)) key = Math.imul(key ^ c.codePointAt(0), 16777619);
  return (slot, channel) => {
    let a = key ^ Math.imul(slot, 0x9e3779b1) ^ Math.imul(channel, 0x85ebca77);
    a = Math.imul(a ^ a >>> 16, 0x7feb352d);
    a = Math.imul(a ^ a >>> 15, 0x846ca68b);
    return ((a ^ a >>> 16) >>> 0) / 4294967296;
  };
}
// A standard normal deviate from two uniform draws.
const gauss = (u, v) => Math.sqrt(-2 * Math.log(Math.max(u, 1e-12))) * Math.cos(2 * Math.PI * v);

// --- Quaternions [x, y, z, w] -------------------------------------------
function axisTurn(axis, degrees) {
  const h = degrees * DEG / 2, s = Math.sin(h);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)];
}
function qmul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
function qrot(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}
const conj = q => [-q[0], -q[1], -q[2], q[3]];
// The slerp from identity used by the pose bridge to share a turn with the neck.
function qpow(q, s) {
  if (q[3] < 0) q = q.map(x => -x);
  const w = clamp(q[3], -1, 1), half = Math.acos(w), sin = Math.sin(half);
  if (sin < 1e-9) return [0, 0, 0, 1];
  const k = Math.sin(s * half) / sin;
  return [q[0] * k, q[1] * k, q[2] * k, Math.cos(s * half)];
}
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
// The pose bridge's head frame: pitch, then yaw, then tilt.
const headTurn = ({ yaw, pitch, tilt = 0 }) => qmul(qmul(axisTurn(X, pitch), axisTurn(Y, yaw)), axisTurn(Z, -tilt));

// Yaw/pitch of a direction, in degrees; a zero vector reads as straight ahead.
function anglesOf(v) {
  const d = Math.hypot(v[0], v[1], v[2]);
  if (!(d > 1e-12)) return [0, 0];
  return [Math.atan2(v[0], v[2]) / DEG, -Math.asin(clamp(v[1] / d, -1, 1)) / DEG];
}
function along(yaw, pitch) {
  const y = yaw * DEG, p = pitch * DEG;
  return [Math.cos(p) * Math.sin(y), -Math.sin(p), Math.cos(p) * Math.cos(y)];
}
// A world-space rotation between rays. At the antipode there are many
// shortest paths. Choose a stable perpendicular at acquisition and keep it
// for the entire shift, including the pause before a correction.
function arcBetween(a, b) {
  const [x, y, z] = a, [u, v, w] = b;
  const cross = [y * w - z * v, z * u - x * w, x * v - y * u];
  const d = Math.hypot(...cross), dot = x * u + y * v + z * w;
  if (d < 1e-12 && dot >= 0) return [0, 0, 0, 1];
  const axis = d < 1e-12 ? direction(Math.abs(x) > Math.abs(z) ? [-y, x, 0] : [0, -z, y]) : cross.map(n => n / d);
  return axisTurn(axis, Math.atan2(d, dot) / DEG);
}
// The way a glance takes. Between two low sightlines almost opposite each
// other the shortest path climbs overhead. People turn about the neck, so
// large glances near its horizon go round `up` instead and stay level.
function glanceArc(a, b, up) {
  const shortest = arcBetween(a, b), la = Math.hypot(...a), lb = Math.hypot(...b);
  const middle = a.map((x, i) => x / la + b[i] / lb), m = Math.hypot(...middle), n = Math.hypot(shortest[0], shortest[1], shortest[2]);
  if (!(n > 1e-9 && m > 1e-6)) return shortest;
  const slope = v => Math.asin(clamp(Math.abs(dot3(v, up)) / Math.hypot(...v), 0, 1)) / DEG;
  const share = minimumJerk((2 * Math.acos(clamp(shortest[3], 0, 1)) / DEG - 90) / 45) * (1 - minimumJerk((Math.max(slope(a), slope(b)) - 20) / 25));
  if (!share) return shortest;
  // Every turn about an axis between these two takes one ray to the other.
  const across = shortest.slice(0, 3).map(x => x / n), between = middle.map(x => x / m);
  const c = dot3(up, across), e = dot3(up, between), k = share * Math.sign(c || 1) / Math.hypot(c, e);
  const axis = direction(across.map((x, i) => x * (1 - share + k * c) + between[i] * k * e));
  const flat = v => sub(v, axis.map(x => x * dot3(v, axis))), from = flat(a), to = flat(b);
  const side = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]];
  return axisTurn(axis, Math.atan2(dot3(side, axis), dot3(from, to)) / DEG);
}
const wrap = d => d - 360 * Math.round(d / 360);

// --- Main sequence --------------------------------------------------------
// Carpenter (1988): duration ≈ 2.2 ms/deg + 21 ms. The velocity profile
// skews with amplitude: symmetric for small saccades, peaking at a third
// of the duration for large ones (Van Opstal & Van Gisbergen 1987).
export function saccadeDuration(amplitude) {
  return .021 + .0022 * nonnegative(amplitude, 'saccade amplitude');
}
const skewOf = a => clamp((a - 5) / 20, 0, 1);
function profile(u, skew) {
  const x = clamp(u, 0, 1), x2 = x * x;
  const symmetric = x2 * (3 - 2 * x), skewed = x2 * (6 - 8 * x + 3 * x2);
  return symmetric + skew * (skewed - symmetric);
}
function profileRate(u, skew) {
  if (u <= 0 || u >= 1) return 0;
  return 6 * u * (1 - u) + skew * (12 * u * (1 - u) * (1 - u) - 6 * u * (1 - u));
}
const minimumJerk = u => {
  const x = clamp(u, 0, 1);
  return x * x * x * (10 - 15 * x + 6 * x * x);
};

export function saccadeMainSequence(amplitude) {
  const duration = saccadeDuration(amplitude), skew = skewOf(amplitude);
  let peak = 0, at = 0;
  for (let i = 1; i < 400; i++) {
    const rate = profileRate(i / 400, skew);
    if (rate > peak) [peak, at] = [rate, i / 400];
  }
  return { duration, peakVelocity: amplitude * peak / duration, peakAt: at * duration };
}

// --- Pupil ------------------------------------------------------------------
// Watson & Yellott (2012) unified formula: Stanley & Davies (1995) on the
// effective corneal flux density, with their age term. Returns the
// entrance-pupil diameter in millimetres.
export function pupilDiameter(luminance, { age = 28.58, fieldDegrees = 60, eyes = 2 } = {}) {
  nonnegative(luminance, 'luminance in cd/m²');
  positive(fieldDegrees, 'field diameter in degrees');
  finite(age, 'age');
  if (eyes !== 1 && eyes !== 2) throw new RangeError('Expected one or two eyes');
  // Evaluate in log space so even very bright fields have a finite limit.
  const logFlux = Math.log(luminance) + 2 * Math.log(fieldDegrees) + Math.log(Math.PI / (4 * 846 * (eyes === 2 ? 1 : 10)));
  const sd = 7.75 - 5.75 / (1 + 2 * Math.exp(-.41 * logFlux));
  return sd + (clamp(age, 20, 83) - 28.58) * (.02132 - .009562 * sd);
}

// `pupilSize` is the share of the visible iris that the pupil fills, both as
// seen through the cornea. So is the entrance pupil that is measured.
export function pupilSizeFor(diameter, { irisDiameter = 11.5 } = {}) {
  positive(diameter, 'pupil diameter');
  positive(irisDiameter, 'iris diameter');
  return clamp(diameter / irisDiameter, .15, .85);
}

const pupilDefaults = { age: 28.58, fieldDegrees: 60, eyes: 2, irisDiameter: 11.5,
  latency: .25, constrict: .3, dilate: 1.5 };
function pupilModel(options) {
  const o = { ...pupilDefaults, ...options };
  for (const key of ['latency']) nonnegative(o[key], 'pupil ' + key);
  for (const key of ['constrict', 'dilate', 'irisDiameter']) positive(o[key], 'pupil ' + key);
  const near = o.near === undefined ? true : Boolean(o.near);
  return { ...o, near, schedule: [{ t: -Infinity, luminance: nonnegative(o.luminance ?? 100, 'luminance in cd/m²') }] };
}

// A dioptre of accommodation narrows the pupil by roughly 0.4 mm up to
// 3 D (near triad; Kasthurirangan & Glasser 2006 report 0.3–0.5 mm/D).
const nearShift = distance => -.4 * clamp(1 / Math.max(distance, .05) - .5, 0, 2.5);

// The diameter before the near response. The first entry of the schedule is
// the steady state, or a folded state { luminance, from, diameter } that
// stands for everything before `from`.
function pupilRelaxed(model, t) {
  const steady = L => pupilDiameter(L, model);
  const relax = (d, goal, dt) => goal + (d - goal) * Math.exp(-dt / (d > goal ? model.constrict : model.dilate));
  const { schedule, latency } = model, head = schedule[0];
  let goal = steady(head.luminance), from = head.from ?? -Infinity, d = head.diameter ?? goal;
  if (t <= from) return d;
  for (let i = 1; i < schedule.length; i++) {
    const at = schedule[i].t + latency;
    if (at > t) break;
    if (from > -Infinity) d = relax(d, goal, at - from);
    goal = steady(schedule[i].luminance);
    from = at;
  }
  return from > -Infinity ? relax(d, goal, t - from) : d;
}

function pupilAt(model, t, distance) {
  let d = pupilRelaxed(model, t);
  if (model.near && Number.isFinite(distance)) d += nearShift(distance);
  return clamp(d, 1.5, 9);
}

// A live light sensor can report every frame: fold changes that have taken
// effect into the first entry so sampling stays constant-time.
const pupilHistory = 256;
function pushLuminance(model, t, luminance) {
  const schedule = model.schedule;
  if (schedule.at(-1).luminance === luminance) return;
  schedule.push({ t, luminance });
  while (schedule.length > pupilHistory && schedule[1].t + model.latency <= t) {
    const from = schedule[1].t + model.latency, diameter = pupilRelaxed(model, from);
    schedule.splice(0, 2, { t: -Infinity, luminance: schedule[1].luminance, from, diameter });
  }
}

// --- Plans ------------------------------------------------------------------
// Rest positions of the neck pivot, head pivot and eye midpoint, measured
// on the female base standing at the origin. Pass `gazeAnatomyOf(figure)` for
// another figure.
const female = {
  hip: [0, .9, 0], spine: [[0, .99113, -.04329], [0, 1.05997, -.01912], [0, 1.15906, -.00584]],
  neck: [0, 1.4828, -.0203], head: [0, 1.5982, .0253], eyes: [0, 1.6383, .0997] };

// Read the pivots from a figure that has just been posed with setPose({}).
export function gazeAnatomyOf(figure) {
  const at = name => {
    const bone = figure?.bones?.[name];
    if (!bone) throw new TypeError('Expected a figure with ' + name);
    const e = bone.matrixWorld.elements;
    return [e[12], e[13], e[14]];
  };
  const midpoint = name => {
    const l = at(name + '_l'), r = at(name + '_r');
    return l.map((x, i) => (x + r[i]) / 2);
  };
  return { hip: midpoint('thigh'), spine: ['spine_01', 'spine_02', 'spine_03'].map(at),
    neck: at('neck_01'), head: at('head'), eyes: midpoint('eye') };
}

const defaults = {
  latency: .2, eyeOnly: 16, headRecruitment: 1, headLag: .04, vorGain: .95, vorLatency: .01,
  blinkThreshold: 30, blinkSlope: 6, neckShare: ocularLimits.neckShare,
};

function makePlan(options = {}) {
  if (options === null || typeof options !== 'object') throw new TypeError('Expected an options object');
  const o = { ...defaults, ...options };
  for (const key of ['latency', 'eyeOnly', 'headLag', 'vorLatency']) nonnegative(o[key], key);
  for (const key of ['blinkSlope']) positive(o[key], key);
  if (!(finite(o.vorGain, 'vorGain') >= 0 && o.vorGain <= 1.2)) throw new RangeError('Expected vorGain from 0 to 1.2');
  if (!(finite(o.headRecruitment, 'headRecruitment') >= 0 && o.headRecruitment <= 1)) {
    throw new RangeError('Expected headRecruitment from 0 to 1');
  }
  finite(o.blinkThreshold, 'blinkThreshold');
  const a = o.anatomy ?? female;
  const anatomy = { neck: point(a.neck, 'anatomy.neck'), head: point(a.head, 'anatomy.head'), eyes: point(a.eyes, 'anatomy.eyes') };
  if (a.spine != null && (!Array.isArray(a.spine) || a.spine.length !== 3)) throw new TypeError('Expected three spine pivots');
  anatomy.hip = point(a.hip ?? female.hip, 'anatomy.hip');
  anatomy.spine = Array.from(a.spine ?? female.spine, v => point(v, 'anatomy.spine'));
  const root = rootOf(o.root ?? {}), spine = spineOf(o.spine ?? {});
  if (!(finite(o.neckShare, 'neckShare') >= 0 && o.neckShare <= 1)) throw new RangeError('Expected neckShare from 0 to 1');
  const plan = {
    seed: o.seed ?? 0, draw: noise(o.seed ?? 0), anatomy, root, spine, events: [], frame: trunkFrame(anatomy, root, spine),
    emitRoot: o.root != null, emitSpine: o.spine != null,
    latency: o.latency, eyeOnly: o.eyeOnly, headRecruitment: o.headRecruitment, headLag: o.headLag,
    vorGain: o.vorGain, vorLatency: o.vorLatency, blinkThreshold: o.blinkThreshold, blinkSlope: o.blinkSlope,
    neckShare: o.neckShare, microsaccades: o.microsaccades !== false,
    spontaneous: o.spontaneousBlinks === false ? null : { seed: o.seed ?? 0, blinkRateScale: 1, ...o.spontaneousBlinks },
    pupil: o.luminance === undefined && o.pupil === undefined ? null : pupilModel({ ...o.pupil, luminance: o.luminance ?? o.pupil?.luminance }),
  };
  if (plan.spontaneous) finite(plan.spontaneous.blinkRateScale, 'blinkRateScale');
  const eye = eyesAt(plan, plan.frame, { yaw: 0, pitch: 0 });
  const start = o.start === undefined ? add(eye, qrot(plan.frame.q, [0, 0, 2])) : point(o.start, 'start');
  const head = o.head ? { yaw: finite(o.head.yaw ?? 0, 'head yaw'), pitch: finite(o.head.pitch ?? 0, 'head pitch') }
    : localRecruitment(plan, plan.frame, start);
  plan.first = { target: start, head, end: -Infinity, onset: -Infinity, kind: 'start' };
  return plan;
}

function rootOf(r) {
  return { x: finite(r.x ?? 0, 'root x'), y: finite(r.y ?? 0, 'root y'), z: finite(r.z ?? 0, 'root z'),
    yaw: finite(r.yaw ?? 0, 'root yaw'), pitch: finite(r.pitch ?? 0, 'root pitch'), roll: finite(r.roll ?? 0, 'root roll') };
}
function spineOf(s) {
  return { lean: finite(s.lean ?? 0, 'spine lean'), twist: finite(s.twist ?? 0, 'spine twist'), side: finite(s.side ?? 0, 'spine side') };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

// Match pose-bridge.apply exactly. The root pivots about the hips. Its roll
// control rotates about local Y after pitch (e.g. rolling while supine).
function trunkFrame({ hip, spine, neck }, root, { lean, twist, side }) {
  const world = qmul(qmul(axisTurn(Y, root.yaw / DEG), axisTurn(X, root.pitch)), axisTurn(Y, root.roll));
  const chest = headTurn({ pitch: lean, yaw: twist, tilt: side });
  let offset = sub(spine[0], hip);
  for (let i = 0; i < 3; i++) {
    offset = add(offset, qrot(qpow(chest, (i + 1) / 3), sub(spine[i + 1] ?? neck, spine[i])));
  }
  return { q: qmul(world, chest), neck: add([root.x, root.y + hip[1], root.z], qrot(world, offset)) };
}

function eyesAt(plan, frame, head) {
  const { neck, head: pivot, eyes } = plan.anatomy;
  const q = headTurn(head);
  const a = qrot(qpow(q, plan.neckShare), sub(pivot, neck)), b = qrot(q, sub(eyes, pivot));
  return add(frame.neck, qrot(frame.q, add(a, b)));
}

// Interpolate in the plan's chest frame, including when facing the zenith.
const relative = (frame, target, eye) => anglesOf(qrot(conj(frame.q), sub(target, eye)));
const bearing = (plan, target, eye) => relative(plan.frame, target, eye);

// Head contribution beyond the eye-only range (Stahl 1999), in head-in-space
// yaw and pitch relative to the figure's facing. The head starts at the edge
// of the range and the eyes finish EOR²/A from centre: 16° eccentric at the
// edge, 6° after a 40° shift and 4° after a 60° shift.
function recruit(plan, from, yaw, pitch, share) {
  const dy = wrap(yaw - from.yaw), dp = pitch - from.pitch, m = Math.hypot(dy, dp);
  if (!(m > plan.eyeOnly)) return { yaw: from.yaw, pitch: from.pitch };
  const k = share * (m - plan.eyeOnly * plan.eyeOnly / m) / m;
  return { yaw: from.yaw + k * dy, pitch: from.pitch + k * dp };
}

const headDuration = amplitude => .15 + .006 * amplitude;

// Undershoot: about 10% for large saccades, little below 5° (Becker 1989).
function undershootOf(plan, amplitude, slot) {
  const base = .1 * clamp((amplitude - 3) / 12, 0, 1);
  const u = base * (1 + .3 * gauss(plan.draw(slot, 11), plan.draw(slot, 12)));
  return amplitude * u < .3 ? 0 : clamp(u, 0, .2);
}

function spontaneousNear(plan, t) {
  if (!plan.spontaneous) return false;
  for (let i = 0; i <= 50; i++) if (sampleEyeLife(t - .45 + i * .02, plan.spontaneous).blink > .02) return true;
  return false;
}

// Append one gaze shift. `fields.onset` is the saccade start time.
function append(plan, target, fields) {
  const events = plan.events, k = events.length, prev = events[k - 1] ?? plan.first;
  const onset = Math.max(finite(fields.onset, 'onset'), prev.end + .02);
  if (prev.samples) {
    const state = pursuitState(plan, prev, onset);
    prev.blinkAt = state.blinkAt;
    prev.lastMotion = state.lastMotion;
    prev.head = state.head;
    prev.target = pursuitPoint(state);
  }
  const view = fields.viewAt?.(onset) ?? fields.view ?? (plan.scan?.start === k ? plan.scan.view : undefined);
  const frame = view?.frame ?? plan.frame;
  const headFrom = view?.head ?? prev.head;
  const eye = view?.eye ?? eyesAt(plan, frame, headFrom);
  const from = view?.from ?? prev.target;
  const arc = glanceArc(sub(from, eye), sub(target, eye), qrot(frame.q, Y));
  const amplitude = 2 * Math.acos(clamp(Math.abs(arc[3]), 0, 1)) / DEG;
  const undershoot = fields.undershoot ?? undershootOf(plan, amplitude, k);
  const primary = saccadeDuration(amplitude * (1 - undershoot));
  const gap = fields.correction ?? .1 + .05 * plan.draw(k, 13);
  const correctAt = onset + primary + gap, correct = saccadeDuration(amplitude * undershoot);
  const end = undershoot > 0 ? correctAt + correct : onset + primary;
  const head = fields.head ?? recruit(plan, headFrom, ...steering(qrot(conj(frame.q), sub(target, eye))), plan.headRecruitment);
  const turn = Math.hypot(wrap(head.yaw - headFrom.yaw), head.pitch - headFrom.pitch);
  const headStart = onset + (fields.headLag ?? plan.headLag + .03 * plan.draw(k, 14));
  const headSpan = Math.max(fields.headMin ?? 0, headDuration(turn));
  const p = 1 / (1 + Math.exp(-(amplitude - plan.blinkThreshold) / plan.blinkSlope));
  let blink = fields.blink !== false && plan.draw(k, 15) < p;
  // One blink per large shift: skip if a spontaneous or recent evoked blink is close.
  for (let j = k - 1; blink && j >= 0 && events[j].onset > onset - .8; j--) if (events[j].blink) blink = false;
  if (blink && (onset - prev.blinkAt < .8 || spontaneousNear(plan, onset))) blink = false;
  const event = { kind: fields.kind ?? 'shift', target, onset, amplitude, arc, undershoot, primary, correctAt, correct, end,
    skew: skewOf(amplitude), head, headFrom, ...((view || plan.scan) && { frame }), ...(view && { from }), headStart, headSpan, blink, line: fields.line, char: fields.char };
  events.push(event);
  return event;
}

export function planGazeShifts(options = {}) {
  const plan = makePlan(options);
  motionPrograms.set(plan, new WeakMap());
  for (const shift of options.shifts ?? []) {
    const t = finite(shift.t, 'shift time');
    append(plan, point(shift.target, 'gaze target'), { onset: t + nonnegative(shift.latency ?? latencyOf(plan), 'latency') });
  }
  for (const sample of options.pursuit ?? []) {
    observe(plan, finite(sample.t, 'pursuit time'), point(sample.target, 'pursuit target'));
  }
  return plan;
}
// Visually triggered latency near 200 ms with a seeded spread.
const latencyOf = plan => plan.latency * (1 + .12 * gauss(plan.draw(plan.events.length, 16), plan.draw(plan.events.length, 17)));

// --- Smooth pursuit -------------------------------------------------------
// Each observation stores the controller state when that observation reaches
// the eye. A seek integrates only the rest of that interval. Later samples
// never change earlier frames, including a catch-up saccade in flight.
const pursuitDelay = .09, pursuitSpeed = 40, predictFor = .055;
const norm2 = (x, y) => Math.hypot(x, y);
function capped(x, y, max) {
  const scale = max / Math.max(max, norm2(x, y));
  return [x * scale, y * scale];
}
function pursuitState(plan, track, t) {
  const obs = track.samples[find(track.samples, t)];
  if (!obs) return track.initial;
  let { yaw, pitch, range, vy, vp, head, catchup, nextCatch, errorSince, blinkAt, lastMotion } = obs.state;
  // After observations cease, prediction times out and the stationary
  // solution converges. Bound the work even for a seek across hours.
  const span = Math.min(4, t - obs.onset);
  for (let elapsed = 0; elapsed < span;) {
    const dt = Math.min(1 / 240, span - elapsed);
    elapsed += dt;
    const now = obs.onset + elapsed, predicting = elapsed <= predictFor;
    const lead = predicting ? pursuitDelay + elapsed : 0;
    const dy = wrap(obs.yaw + lead * obs.vy - yaw), dp = obs.pitch + lead * obs.vp - pitch;
    const error = norm2(dy, dp);
    // Feed forward target velocity. Retinal slip and position error close
    // the loop, with a vector speed limit shared between both axes.
    const feedback = catchup ? 0 : 10;
    const [uy, up] = capped((predicting ? obs.vy : 0) + feedback * dy, (predicting ? obs.vp : 0) + feedback * dp, pursuitSpeed);
    const gain = -Math.expm1(-dt / .035);
    vy += gain * (uy - vy);
    vp += gain * (up - vp);
    range += -Math.expm1(-dt / .045) * (Math.max(0, obs.range + lead * obs.vr) - range);
    if (!catchup && now >= nextCatch) {
      // Ignore a transient error that smooth tracking is already closing.
      const slip = error && ((obs.vy - vy) * dy + (obs.vp - vp) * dp) / error;
      if (error < 2 || error + .08 * slip < 1.5) errorSince = null;
      else if (errorSince == null) errorSince = now;
      else if (now - errorSince >= .055) {
        const duration = saccadeDuration(error);
        // The ballistic correction rides on top of smooth motion. Subtract
        // the residual travel as smooth velocity relaxes to target velocity.
        const coast = .035 * (1 - Math.exp(-duration / .035));
        catchup = { at: now - dt, duration, dy: dy - coast * (vy - obs.vy),
          dp: dp - coast * (vp - obs.vp), skew: skewOf(error) };
        if (error >= plan.blinkThreshold && now - blinkAt > .8 && !spontaneousNear(plan, now)) blinkAt = now;
        nextCatch = now + duration + .1;
        errorSince = null;
      }
    }
    if (catchup) {
      const { at, duration, dy, dp, skew } = catchup;
      const u = (now - at) / duration;
      const advance = profile(u, skew) - profile(u - dt / duration, skew);
      yaw += advance * dy;
      pitch += advance * dp;
      if (u >= 1) catchup = null;
    }
    if (catchup || norm2(vy, vp) > .05) lastMotion = now;
    yaw += dt * vy;
    pitch += dt * vp;
    // The head follows the acquired line of sight with a slower response.
    const goal = recruit(plan, neutral, ...steering(along(yaw, pitch)), plan.headRecruitment);
    const [hy, hp] = capped((goal.yaw - head.yaw) / .16, (goal.pitch - head.pitch) / .16, 160);
    head = { yaw: head.yaw + hy * dt, pitch: head.pitch + hp * dt };
  }
  return { yaw, pitch, range, vy, vp, head, catchup, nextCatch, errorSince, blinkAt, lastMotion,
    frame: obs.state.frame, eye: obs.state.eye };
}
function pursuitPoint(state) {
  const ray = qrot(state.frame.q, along(state.yaw, state.pitch));
  return add(state.eye, ray.map(x => x * state.range));
}

// Re-express a pursuit observation in the current retinal frame. A change
// of viewpoint is not target velocity. Transport the sightline and its
// tangent together, including the remaining ballistic displacement.
function rebase(state, frame, eye) {
  if (state.frame === frame && state.eye === eye) return state;
  const project = (dy, dp) => {
    const ray = qrot(state.frame.q, along(state.yaw + dy, state.pitch + dp));
    return relative(frame, add(state.eye, ray.map(x => x * state.range)), eye);
  };
  const [yaw, pitch] = project(0, 0), [y, p] = project(.001 * state.vy, .001 * state.vp);
  const [vy, vp] = capped(1000 * wrap(y - yaw), 1000 * (p - pitch), pursuitSpeed);
  let { catchup } = state;
  if (catchup) {
    const [cy, cp] = project(catchup.dy, catchup.dp);
    catchup = { ...catchup, dy: wrap(cy - yaw), dp: cp - pitch };
  }
  const range = Math.hypot(...sub(pursuitPoint(state), eye));
  return { ...state, frame, eye, yaw, pitch, range, vy, vp, catchup };
}

function observe(plan, t, target, view) {
  let track = plan.events.at(-1);
  if (!track?.samples) {
    const prev = track ?? plan.first;
    const onset = Math.max(t, prev.end);
    const frame = view?.frame ?? plan.frame;
    const eye = view?.eye ?? eyesAt(plan, frame, { yaw: 0, pitch: 0 });
    const from = view?.from ?? prev.target;
    const [yaw, pitch] = relative(frame, from, eye);
    const initial = { frame, eye, yaw, pitch, range: Math.hypot(...sub(from, eye)), vy: 0, vp: 0,
      head: view?.head ?? headAt(plan, plan.events.length - 1, onset), catchup: null, nextCatch: onset,
      errorSince: null, lastMotion: onset, blinkAt: prev.blink ? prev.onset : -Infinity };
    track = { kind: 'pursuit', onset, eye, samples: [], initial, head: initial.head, target: prev.target, end: onset };
    plan.events.push(track);
  }
  const onset = Math.max(track.onset, t + pursuitDelay);
  const samples = track.samples;
  if (onset < samples.at(-1)?.onset) throw new RangeError('Expected pursuit observations in time order');
  if (onset === samples.at(-1)?.onset) samples.pop();
  const last = samples.at(-1), frame = view?.frame ?? plan.frame, eye = view?.eye ?? track.eye;
  const state = rebase(pursuitState(plan, track, onset), frame, eye);
  const [yaw, pitch] = relative(frame, target, eye), range = Math.hypot(...sub(target, eye));
  const dt = last ? onset - last.onset : Infinity;
  let vy = 0, vp = 0, vr = 0;
  if (dt <= .15 && dt > 1e-6) {
    const [py, pp] = relative(frame, last.target, eye);
    const sy = wrap(yaw - py) / dt, sp = (pitch - pp) / dt;
    // Do not extrapolate discontinuities such as a new target appearing.
    if (norm2(sy, sp) <= 150) [vy, vp] = capped(sy, sp, pursuitSpeed);
    vr = clamp((range - Math.hypot(...sub(last.target, eye))) / dt, -5, 5);
  }
  samples.push({ onset, observed: t, target, yaw, pitch, range, vy, vp, vr, state });
  track.end = onset;
  track.target = target;
  track.head = state.head;
}

// --- Reading and inspection -----------------------------------------------
function surfaceOf(s) {
  if (s === null || typeof s !== 'object') throw new TypeError('Expected a surface object');
  const origin = point(s.origin, 'surface origin'), right = direction(s.right, 'surface right vector');
  const down = direction(s.down, 'surface down vector');
  const width = nonnegative(s.width, 'surface width'), height = nonnegative(s.height, 'surface height');
  const at = (x, y) => [origin[0] + right[0] * x + down[0] * y, origin[1] + right[1] * x + down[1] * y,
    origin[2] + right[2] * x + down[2] * y];
  return { origin, right, down, width, height, at };
}

// Horizontal angular width of a surface seen from the eyes at rest.
function angularWidth(plan, surface) {
  const eye = eyesAt(plan, plan.frame, { yaw: 0, pitch: 0 });
  const y = surface.height / 2;
  const [a] = bearing(plan, surface.at(0, y), eye), [b] = bearing(plan, surface.at(surface.width, y), eye);
  return Math.abs(wrap(b - a));
}

// Head following on wide surfaces only: none below 25°, rising to 45% of
// the gaze excursion at 60° and wider.
const followShare = width => .45 * clamp((width - 25) / 35, 0, 1);

function headFor(plan, target, centre, share) {
  const eye = eyesAt(plan, plan.frame, centre);
  const [yaw, pitch] = bearing(plan, target, eye);
  return { yaw: centre.yaw + share * wrap(yaw - centre.yaw), pitch: centre.pitch + .5 * share * (pitch - centre.pitch) };
}

function centreHead(plan, surface) {
  const prev = plan.events.at(-1) ?? plan.first;
  const eye = eyesAt(plan, plan.frame, { yaw: 0, pitch: 0 });
  const [yaw, pitch] = bearing(plan, surface.at(surface.width / 2, surface.height / 2), eye);
  return recruit(plan, plan.scan?.view.head ?? prev.head, yaw, pitch, plan.headRecruitment);
}

// Rayner (1998): fixations 225–250 ms in silent reading, saccades 7–9
// letter spaces, 10–15% regressions; return sweeps undershoot the line
// start and are followed by a short corrective saccade.
export function appendReading(plan, surface, text = {}, start) {
  const s = surfaceOf(surface);
  const lines = Math.max(1, Math.round(positive(text.lines ?? 6, 'line count')));
  const lineHeight = text.lineHeight === undefined ? s.height / lines : nonnegative(text.lineHeight, 'line height');
  const margin = text.margin === undefined ? .06 * s.width : nonnegative(text.margin, 'margin');
  const span = Math.max(0, s.width - 2 * margin);
  const perLine = Math.max(1, Math.round(text.charsPerLine === undefined
    ? (text.charWidth === undefined ? 40 : span / positive(text.charWidth, 'character width')) : positive(text.charsPerLine, 'characters per line')));
  const charWidth = span / perLine, top = text.top === undefined ? 0 : nonnegative(text.top, 'top');
  const regressions = clamp(finite(text.regressionRate ?? .12, 'regression rate'), 0, .5);
  const share = text.headFollow === undefined ? followShare(angularWidth(plan, s)) : clamp(finite(text.headFollow, 'headFollow'), 0, 1);
  const centre = centreHead(plan, s);
  const draw = plan.draw;
  const k0 = plan.events.length;
  const place = (line, c) => s.at(margin + clamp(c, 0, perLine) * charWidth, top + (line + .5) * lineHeight);
  let t = start ?? (plan.events.at(-1)?.end ?? 0) + latencyOf(plan);
  let line = 0, c = Math.min(3 + 2 * draw(k0, 20), perLine / 2), furthest = c, n = 0;
  const fixate = (kind, onset, cc, extra = {}) => {
    const target = place(line, cc);
    const event = append(plan, target, { kind, onset, line, char: cc, head: headFor(plan, target, centre, share),
      headMin: .45, blink: kind === 'return' ? undefined : false, ...extra });
    return event;
  };
  let event = fixate('first', t, c, { head: headFor(plan, place(0, c), centre, share) });
  for (let guard = 0; guard < 20000; guard++) {
    const slot = k0 + ++n;
    // Fixation duration: lognormal, median 215 ms (mean ≈ 230 ms).
    const dwell = clamp(.215 * Math.exp(.3 * gauss(draw(slot, 21), draw(slot, 22))), .09, .6);
    t = event.end + dwell;
    if (c > 8 && furthest - c < 1 && draw(slot, 23) < regressions) {
      c = Math.max(0, c - (2 + 6 * draw(slot, 24)));
      event = fixate('regression', t, c, { undershoot: 0 });
      continue;
    }
    const step = clamp(7.5 + 2.5 * gauss(draw(slot, 25), draw(slot, 26)), 2, 14);
    const next = Math.max(c, furthest) + step;
    if (next <= perLine - 3 || perLine <= 6 && next <= perLine) {
      c = next;
      furthest = Math.max(furthest, c);
      event = fixate('forward', t, c, { undershoot: 0 });
      continue;
    }
    if (line + 1 >= lines) return plan;
    // Return sweep: aim at the third character, land 4–7 characters short.
    line++;
    const aim = Math.min(3, perLine / 2), land = Math.min(aim + 4 + 3 * draw(slot, 27), perLine);
    const sweep = place(line, aim), from = event.target;
    const eye = eyesAt(plan, plan.frame, event.head);
    const [ya, pa] = bearing(plan, from, eye), [yb, pb] = bearing(plan, sweep, eye), [yc, pc] = bearing(plan, place(line, land), eye);
    const whole = Math.hypot(wrap(yb - ya), pb - pa), short = Math.hypot(wrap(yb - yc), pb - pc);
    c = aim;
    furthest = aim;
    event = fixate('return', t, aim, { undershoot: whole > 0 ? clamp(short / whole, 0, .5) : 0, correction: .14 + .08 * draw(slot, 28) });
  }
  throw new RangeError('Reading exceeds 20000 fixations');
}

export function planReading(surface, options = {}) {
  const plan = makePlan(options);
  return appendReading(plan, surface, options.text, options.t === undefined ? undefined : finite(options.t, 'start time'));
}

// Scene and object inspection: longer dwells (Henderson 2003: about 300 ms
// on scenes), hops between regions of interest with jitter inside each.
export function appendInspection(plan, regions, { fixations = 12, dwell = .33, start } = {}) {
  if (!Array.isArray(regions) || regions.length === 0) throw new TypeError('Expected regions of interest');
  const list = regions.map((r, i) => ({ centre: point(r.centre ?? r, 'region ' + i), radius: nonnegative(r.radius ?? 0, 'region radius'),
    weight: positive(r.weight ?? 1, 'region weight') }));
  const total = list.reduce((a, r) => a + r.weight, 0), draw = plan.draw, k0 = plan.events.length;
  positive(dwell, 'dwell');
  let t = start ?? (plan.events.at(-1)?.end ?? 0) + latencyOf(plan), last = -1;
  if (fixations > 20000) throw new RangeError('Too many inspection fixations');
  for (let n = 0; n < Math.round(nonnegative(fixations, 'fixation count')); n++) {
    const slot = k0 + n;
    let pick = draw(slot, 30) * total, i = 0;
    while (i < list.length - 1 && (pick -= list[i].weight) > 0) i++;
    if (i === last && list.length > 1) i = (i + 1 + Math.floor(draw(slot, 31) * (list.length - 1))) % list.length;
    last = i;
    const { centre, radius } = list[i], r = radius * Math.sqrt(draw(slot, 32)), a = 2 * Math.PI * draw(slot, 33);
    const target = [centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a), centre[2]];
    const event = append(plan, target, { kind: 'inspect', onset: t });
    t = event.end + clamp(dwell * Math.exp(.4 * gauss(draw(slot, 34), draw(slot, 35))), .12, 2.5);
  }
  return plan;
}

export function planInspection(regions, options = {}) {
  const plan = makePlan(options);
  return appendInspection(plan, regions, { ...options, start: options.t });
}

// --- Sampling ----------------------------------------------------------------
function find(events, t) {
  let lo = 0, hi = events.length - 1, k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].onset <= t) {
      k = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return k;
}

// Head-in-space yaw/pitch: superposed minimum-jerk ramps, one per event.
function headAt(plan, k, t) {
  const events = plan.events;
  if (k < 0) return { yaw: plan.first.head.yaw, pitch: plan.first.head.pitch, moving: false };
  let yaw = events[k].head.yaw, pitch = events[k].head.pitch, moving = false;
  for (let j = k; j >= 0; j--) {
    const e = events[j];
    if (e.samples) break;
    if (e.headStart + e.headSpan <= t) {
      // Older ramps may still run if a long one precedes short ones.
      if (e.from || k - j > 40) break;
      continue;
    }
    const left = 1 - minimumJerk((t - e.headStart) / e.headSpan);
    yaw -= left * wrap(e.head.yaw - e.headFrom.yaw);
    pitch -= left * (e.head.pitch - e.headFrom.pitch);
    if (left < 1) moving = true;
    if (e.from) break;
  }
  return { yaw, pitch, moving };
}

const blinkShape = age => {
  const ease = x => {
    const u = clamp(x, 0, 1);
    return u * u * (3 - 2 * u);
  };
  return ease(age / .068) * (1 - ease((age - .097) / .145));
};

// Fixational eye movements: slow drift and microsaccades of 0.1–0.5° about
// 1–2 per second (Martinez-Conde et al. 2004; Rolfs 2009), reset by each
// saccade and suppressed for 150 ms after it.
function drift(plan, t) {
  const draw = plan.draw;
  return [.04 * Math.sin(1.7 * t + 6.28 * draw(0, 40)) + .025 * Math.sin(4.3 * t + 6.28 * draw(0, 41)),
    .035 * Math.sin(1.3 * t + 6.28 * draw(0, 42)) + .02 * Math.sin(3.7 * t + 6.28 * draw(0, 43))];
}
function microsaccades(plan, t, since, until) {
  const draw = plan.draw;
  let oy = 0, op = 0;
  if (!plan.microsaccades || !(t - since > .15)) return [0, 0];
  const first = Math.floor((since + .15) / .55), last = Math.floor(t / .55);
  for (let offset = Math.min(30, last - first); offset >= 0; offset--) {
    const j = last - offset;
    const at = .55 * j + .55 * draw(j, 44);
    if (at < since + .15 || at > t || at > until - .08 || draw(j, 45) > .75) continue;
    const size = .12 + .38 * draw(j, 46), angle = 2 * Math.PI * draw(j, 47);
    // Corrective bias: aim partly back toward the fixation point.
    let dy = size * Math.cos(angle) - .6 * oy, dp = size * Math.sin(angle) - .6 * op;
    const d = Math.hypot(dy, dp) || 1;
    dy *= size / d;
    dp *= size / d;
    const s = profile((t - at) / saccadeDuration(size), 0);
    oy += dy * s;
    op += dp * s;
  }
  return [oy, op];
}

function motionAt(motion, t) {
  const m = typeof motion === 'function' ? motion(t) : motion;
  if (m == null) return null;
  if (typeof m !== 'object') throw new TypeError('Expected a motion object');
  const h = m.head ?? {}, b = m.bob;
  return {
    root: m.root ? rootOf(m.root) : null,
    spine: m.spine ? spineOf(m.spine) : null,
    head: { yaw: finite(h.yaw ?? 0, 'head motion yaw'), pitch: finite(h.pitch ?? 0, 'head motion pitch'), tilt: finite(h.tilt ?? 0, 'head motion tilt') },
    bob: b == null ? [0, 0, 0] : point(b, 'bob'),
  };
}

// The gaze command and head plan at t, before any head perturbation.
function command(plan, t) {
  const events = plan.events, k = find(events, t);
  const e = events[k], prev = events[k - 1] ?? plan.first;
  const next = events[k + 1]?.onset ?? Infinity;
  if (e?.samples) {
    const state = pursuitState(plan, e, t), to = pursuitPoint(state);
    const phase = state.catchup ? 'saccade' : norm2(state.vy, state.vp) > .05 ? 'pursuit' : 'fixation';
    return { k, frame: state.frame, head: state.head, from: to, to, progress: 1, phase, since: state.lastMotion,
      next, blink: blinkShape(t - state.blinkAt), event: e };
  }
  const head = headAt(plan, k, t);
  if (!e) {
    return { k, head, from: plan.first.target, to: plan.first.target, progress: 1, phase: 'fixation',
      since: -Infinity, next, blink: 0 };
  }
  const primary = (t - e.onset) / e.primary, correction = e.undershoot > 0 ? (t - e.correctAt) / e.correct : 0;
  const progress = (1 - e.undershoot) * profile(primary, e.skew) + e.undershoot * profile(correction, skewOf(e.amplitude * e.undershoot));
  const saccade = primary < 1 || e.undershoot > 0 && correction >= 0 && correction < 1;
  return { k, head, frame: e.frame, from: e.from ?? prev.target, to: e.target, progress, phase: saccade ? 'saccade' : 'fixation',
    since: e.end, next, blink: e.blink ? blinkShape(t - e.onset) : 0, event: e };
}

const neutral = { yaw: 0, pitch: 0 };
function trunkOf(plan, m) {
  return m?.trunk ?? (m?.root || m?.spine ? trunkFrame(plan.anatomy, m.root ?? plan.root, m.spine ?? plan.spine) : plan.frame);
}
function blendFrame(a, b, u) {
  if (a === b || u <= 0) return a;
  if (u >= 1) return b;
  return { q: qmul(a.q, qpow(qmul(conj(a.q), b.q), u)), neck: a.neck.map((x, i) => x + u * (b.neck[i] - x)) };
}

// In the forward field the motor error is the exact retinal bearing.
// Beyond it, increase the projection depth toward the rear pole. This
// releases an unreachable fixation continuously as lateral leverage
// vanishes, without switching the eyes from one stop to the other.
function steering([x, y, z]) {
  const range = Math.hypot(x, y, z);
  if (!range) return [0, 0];
  const yaw = Math.atan2(x, Math.max(z, .85 * Math.abs(y), .38 * range - .65 * z)) / DEG;
  const pitch = Math.atan2(-y, Math.max(.1 * range, Math.hypot(x, z))) / DEG;
  return [yaw, pitch];
}
function localRecruitment(plan, frame, target) {
  const d = qrot(conj(frame.q), sub(target, eyesAt(plan, frame, neutral)));
  return recruit(plan, neutral, ...steering(d), plan.headRecruitment);
}

function walkingHead(plan, frame, c, t) {
  const reference = c.frame ?? plan.frame;
  // Pursuit integrates a local head velocity across observations. Adding
  // a second displacement at each delayed observation introduces a step.
  if (frame === reference) return c.head;
  // After the forecast expires, hand the last observed point to fixation.
  const share = c.event?.samples ? minimumJerk((t - c.event.end - predictFor) / .16) : 1;
  if (!share) return c.head;
  const delta = target => {
    const a = localRecruitment(plan, reference, target), b = localRecruitment(plan, frame, target);
    return { yaw: b.yaw - a.yaw, pitch: b.pitch - a.pitch };
  };
  const a = delta(c.from), b = c.from === c.to ? a : delta(c.to);
  const u = c.event?.headSpan ? minimumJerk((t - c.event.headStart) / c.event.headSpan) : 1;
  return { yaw: c.head.yaw + share * (a.yaw + u * (b.yaw - a.yaw)),
    pitch: c.head.pitch + share * (a.pitch + u * (b.pitch - a.pitch)) };
}

// Ease the last two degrees of travel into each mechanical stop.
function stop(angle, maximum) {
  const x = maximum - angle;
  return x >= 2 ? angle : x <= -2 ? maximum : maximum - (x + 2) ** 2 / 8;
}
function limit([yaw, pitch]) {
  return [Math.sign(yaw) * stop(Math.abs(yaw), eyeAim.yaw),
    Math.sign(pitch) * stop(Math.abs(pitch), pitch < 0 ? eyeAim.up : eyeAim.down)];
}

function advanceNeck(plan, frame, c, t, prior) {
  const heading = walkingHead(plan, frame, c, t);
  const joint = { yaw: clamp(heading.yaw, -headAim.yaw, headAim.yaw), pitch: clamp(heading.pitch, -headAim.up, headAim.down) };
  if (prior && t > prior.t) {
    // Voluntary turns and trunk compensation share the same neck.
    const speed = c.event?.samples ? 160 : 260;
    const dy = joint.yaw - prior.joint.yaw, dp = joint.pitch - prior.joint.pitch;
    const travel = speed * (t - prior.t), step = norm2(dy, dp);
    if (step > travel) {
      joint.yaw = prior.joint.yaw + dy * travel / step;
      joint.pitch = prior.joint.pitch + dp * travel / step;
    }
  }
  return joint;
}

// Voluntary tracking follows a slower visual estimate of the trunk.
// The VOR sees the residual rotation and translation, including the
// displacement of both eyes about the hips during a root rotation.
const visualWindow = .075;
function evaluate(plan, t, m, delayed, frame = trunkOf(plan, m), prior, entry) {
  const root = m?.root ?? plan.root;
  const c = command(plan, t);
  const spine = m?.spine ?? plan.spine;
  const shake = m ? m.head : { yaw: 0, pitch: 0, tilt: 0 }, bob = m ? m.bob : [0, 0, 0];
  const movedRoot = { ...root, x: root.x + bob[0], y: root.y + bob[1], z: root.z + bob[2] };
  const trunk = trunkOf(plan, m);
  const actual = { q: trunk.q, neck: add(trunk.neck, bob) };
  const joint = advanceNeck(plan, frame, c, t, prior);
  if (entry) entry.joint = joint;
  const moved = { yaw: clamp(joint.yaw + shake.yaw, -headAim.yaw, headAim.yaw),
    pitch: clamp(joint.pitch + shake.pitch, -headAim.up, headAim.down), tilt: shake.tilt };
  const eyeN = eyesAt(plan, frame, joint), eyeM = eyesAt(plan, actual, moved);
  const aim = eyePos => {
    if (c.progress >= 1) return relative(frame, c.to, eyePos);
    const start = sub(c.from, eyePos), end = sub(c.to, eyePos);
    // Interpolate on the sphere, where a ray crossing the zenith is
    // continuous. Transport the chosen arc with the eye, interpolating
    // the small parallax correction to land on the moving bearing.
    const arc = c.event.arc;
    const parallax = arcBetween(qrot(arc, start), end);
    const ray = qrot(qpow(parallax, c.progress), qrot(qpow(arc, c.progress), start));
    return anglesOf(qrot(conj(frame.q), ray));
  };
  const dist = (eyePos) => {
    const a = Math.hypot(...sub(c.from, eyePos)), b = Math.hypot(...sub(c.to, eyePos));
    return a + (b - a) * clamp(c.progress, 0, 1);
  };
  // Drift always; microsaccade offsets reset as the next saccade starts.
  const [dy, dp] = drift(plan, t);
  const planned = aim(eyeN);
  let gaze = planned, my = 0, mp = 0;
  if (t >= c.since) [my, mp] = microsaccades(plan, t, c.since, c.next);
  else if (c.event && !c.event.samples) {
    const prior = plan.events[c.k - 1];
    const before = prior?.lastMotion ?? prior?.end ?? -Infinity, fade = 1 - clamp(c.progress, 0, 1);
    [my, mp] = microsaccades(plan, c.event.onset, before, c.event.onset).map(v => v * fade);
  }
  gaze = [gaze[0] + dy + my, gaze[1] + dp + mp];
  const nominal = steering(qrot(conj(headTurn(joint)), along(...gaze)));
  // Stabilise the selected sightline. When releasing a rear target this
  // is a virtual fixation ahead of the eye. Projecting the rear vector a
  // second time after the perturbation would reverse the reflex.
  let compensation = [0, 0];
  if (frame !== trunk || shake.yaw || shake.pitch || shake.tilt || bob.some(v => v !== 0)) {
    const ray = qrot(qmul(frame.q, headTurn(joint)), along(...nominal));
    const distance = dist(eyeN), fixation = add(eyeN, ray.map(x => x * distance));
    const ideal = anglesOf(qrot(conj(qmul(actual.q, headTurn(moved))), sub(fixation, eyeM)));
    compensation = [wrap(ideal[0] - nominal[0]), ideal[1] - nominal[1]];
  }
  const used = delayed ?? compensation;
  const eyes = limit([nominal[0] + plan.vorGain * used[0], nominal[1] + plan.vorGain * used[1]]);
  // Actual line of sight in world space after the limits.
  const q = qmul(actual.q, headTurn(moved));
  const sight = qrot(q, along(eyes[0], eyes[1])), d = dist(eyeM);
  const target = [eyeM[0] + sight[0] * d, eyeM[1] + sight[1] * d, eyeM[2] + sight[2] * d];
  let blink = c.blink;
  // A brief new fixation must not cut off the preceding lid reopening.
  for (let j = c.k - 1; j >= 0; j--) {
    const e = plan.events[j];
    if (e.samples) {
      blink = Math.max(blink, blinkShape(t - e.blinkAt));
      break;
    }
    if (t - e.onset > .242) break;
    if (e.blink) blink = Math.max(blink, blinkShape(t - e.onset));
  }
  if (plan.spontaneous) blink = Math.max(blink, sampleEyeLife(t, plan.spontaneous).blink);
  const pose = { joints: { head: moved }, gaze: target, morphs: { blink } };
  if (plan.emitSpine || m?.spine) pose.joints.spine = { ...spine };
  if (plan.emitRoot || m?.root || bob.some(v => v !== 0)) pose.root = movedRoot;
  let pupilDiameterMm;
  if (plan.pupil) {
    pupilDiameterMm = pupilAt(plan.pupil, t, d);
    pose.pupilSize = pupilSizeFor(pupilDiameterMm, plan.pupil);
  }
  const [gy, gp] = anglesOf(sight);
  return {
    pose, compensation, phase: c.phase, fixation: c.k, kind: c.event?.kind ?? 'start', line: c.event?.line,
    eyes: { yaw: eyes[0], pitch: eyes[1] }, head: moved, gaze: { yaw: gy, pitch: gp, distance: d, target: c.progress >= 1 ? c.to : null },
    eyePosition: eyeM, blink, pupilDiameter: pupilDiameterMm,
  };
}

// A recorded trajectory supplies the observer pose at each acquisition,
// even when the first request seeks directly to the end of the sequence.
// Cache only immutable shift programs paired with a trajectory function.
const motionPrograms = new WeakMap();
function programFor(plan, motion) {
  const cache = motionPrograms.get(plan);
  if (!cache || !plan.events.length || plan.events.some(e => !['shift', 'pursuit'].includes(e.kind))) return plan;
  if (cache.has(motion)) return cache.get(motion);
  const moving = { ...plan, events: [], neckTracks: new WeakMap() };
  const at = t => {
    const m = motionAt(motion, t), frame = trunkOf(plan, m);
    if (frame === plan.frame) return undefined;
    const visual = blendFrame(frame, trunkOf(plan, motionAt(motion, t - visualWindow)), .5);
    const f = evaluate(moving, t, { ...motionAt({}, 0), trunk: visual }, undefined, visual, priorNeck(moving, motion, t));
    return { frame: visual, head: f.head, eye: f.eyePosition, from: f.pose.gaze };
  };
  for (const e of plan.events) {
    if (e.samples) {
      for (const { observed, target } of e.samples) observe(moving, observed, target, at(observed));
    } else {
      append(moving, e.target, { onset: e.onset, viewAt: at });
    }
  }
  cache.set(motion, moving);
  return moving;
}

// A recorded trajectory can be scrubbed in either direction. Integrate
// the neck on a time grid tied to the program rather than the caller's
// last request. Only overlapping turns need to share a history. A second
// beyond the end of a ramp is longer than a full traverse of both stops.
function priorNeck(plan, motion, t) {
  const { events, neckTracks } = plan;
  if (!neckTracks) return;
  let k = find(events, t);
  if (k < 0 || !events[k].frame) return;
  const settled = e => Math.max(e.end, e.headStart + e.headSpan) + 1;
  if (t > settled(events[k])) return;
  while (k && events[k - 1].frame && events[k].onset <= settled(events[k - 1])) k--;
  const first = events[k], start = first.onset;
  let track = neckTracks.get(first);
  if (!track) {
    track = [{ t: start, joint: first.headFrom }];
    neckTracks.set(first, track);
  }
  const i = Math.ceil((t - start) * 120 - 1e-9) - 1;
  while (track.length <= i) {
    const at = start + track.length / 120;
    const frame = blendFrame(trunkOf(plan, motionAt(motion, at)), trunkOf(plan, motionAt(motion, at - visualWindow)), .5);
    track.push({ t: at, joint: advanceNeck(plan, frame, command(plan, at), at, track.at(-1)) });
  }
  return track[i];
}

// Pure: the same plan, time and motion always give the same frame.
// `motion` is an object or a function of time returning
// { root: { x, y, z, yaw (radians), pitch, roll }, spine: { lean, twist, side },
//   head: { yaw, pitch, tilt }, bob: [x, y, z] }.
export function sampleOcularGaze(plan, t, motion) {
  if (!plan?.events) throw new TypeError('Expected a plan from planGazeShifts, planReading or planInspection');
  finite(t, 'time');
  if (typeof motion !== 'function') return evaluate(plan, t, motionAt(motion, t));
  plan = programFor(plan, motion);
  const sample = (at, delayed) => {
    const m = motionAt(motion, at), current = trunkOf(plan, m);
    const visual = blendFrame(current, trunkOf(plan, motionAt(motion, at - visualWindow)), .5);
    return evaluate(plan, at, m, delayed, visual, priorNeck(plan, motion, at));
  };
  return sample(t, plan.vorLatency > 0 ? sample(t - plan.vorLatency).compensation : undefined);
}

export function samplePupil(plan, t, distance) {
  if (!plan?.pupil) throw new TypeError('Expected a plan with luminance');
  const d = pupilAt(plan.pupil, finite(t, 'time'), distance);
  return { diameter: d, pupilSize: pupilSizeFor(d, plan.pupil) };
}

// A locomotion or reach solver may already have placed the upper body.
// Capture relative bone rotations at rest, then read the live chest and
// neck pivot without replaying setPose (which would reset planted feet).
function rigBinding(figure, driver) {
  const anatomy = gazeAnatomyOf(figure);
  if (typeof driver?.lookAt !== 'function') throw new TypeError('Expected an eyeDriver with lookAt');
  const { spine_03: chest, neck_01: neck, head } = figure.bones;
  const world = bone => bone.getWorldQuaternion(bone.quaternion.clone());
  const rest = [chest, neck, head].map(world);
  const position = bone => bone.getWorldPosition(bone.position.clone());
  const place = (bone, bind, q) => {
    bone.quaternion.copy(world(bone.parent)).invert().multiply(bind.clone().fromArray(q)).multiply(bind).normalize();
    bone.updateWorldMatrix(false, true);
  };
  return {
    anatomy,
    read() {
      const trunk = { q: world(chest).multiply(rest[0].clone().invert()).toArray(), neck: position(neck).toArray() };
      return { ...motionAt({}, 0), trunk };
    },
    apply(frame, trunk, share, morphs) {
      const turn = headTurn(frame.head);
      place(neck, rest[1], qmul(trunk.q, qpow(turn, share)));
      place(head, rest[2], qmul(trunk.q, turn));
      const gaze = driver.lookAt(head.position.clone().fromArray(frame.pose.gaze));
      figure.updateOptics?.({ ...frame.pose, morphs: { ...morphs, ...frame.pose.morphs } }, gaze);
      return { ...frame, binocular: gaze };
    },
  };
}

// Live use: targets, reading and luminance arrive while time advances.
// Stepping at any frame size follows the same plan; only the VOR delay is
// interpolated between the supplied motion samples.
export function createOcularGaze(options = {}) {
  const rig = options.figure && rigBinding(options.figure, options.eyeDriver);
  let plan, time, history, view, pendingLook;
  function reset() {
    plan = makePlan(rig ? { ...options, anatomy: rig.anatomy } : options);
    time = finite(options.t ?? 0, 'start time');
    history = [];
    view = undefined;
    pendingLook = undefined;
  }
  reset();
  // Drop scheduled fixations that have not started.
  function truncate() {
    pendingLook = undefined;
    const k = find(plan.events, time);
    plan.events.length = k + 1;
  }
  // Project the whole scan at the current viewing distance. The first
  // shift starts at the actual line of sight. Later shifts use the previous
  // fixation and can overlap its slower head movement.
  function scanPlan() {
    return view ? { ...plan, frame: view.frame, scan: { start: plan.events.length, view } } : plan;
  }
  function delayed(at) {
    if (!history.length) return undefined;
    if (at <= history[0].t) return history[0].c;
    for (let i = history.length - 1; i > 0; i--) {
      const a = history[i - 1], b = history[i];
      if (at >= a.t && at <= b.t) {
        const u = b.t > a.t ? (at - a.t) / (b.t - a.t) : 1;
        return [a.c[0] + (b.c[0] - a.c[0]) * u, a.c[1] + (b.c[1] - a.c[1]) * u];
      }
    }
    return history.at(-1).c;
  }
  function frame(m) {
    const current = trunkOf(plan, m);
    if (history.at(-1)?.t === time) history.pop();
    const prior = history.at(-1);
    const entry = { t: time, frame: current };
    history.push(entry);
    const at = time - visualWindow;
    let j = history.length - 1;
    while (j > 0 && history[j].t > at) j--;
    const a = history[j], b = history[j + 1];
    const past = b ? blendFrame(a.frame, b.frame, (at - a.t) / (b.t - a.t)) : a.frame;
    const visual = blendFrame(current, past, .5);
    entry.visual = visual;
    // A prepared shift has latency. The previous head turn and the
    // observer both keep moving until the saccade actually starts.
    if (pendingLook && pendingLook.onset <= time) {
      const { onset, target } = pendingLook;
      if (prior && (visual !== plan.frame || prior.visual !== plan.frame)) {
        const rest = plan.events.splice(plan.events.indexOf(pendingLook) + 1);
        plan.events.pop();
        const frame = blendFrame(prior.visual, visual, (onset - prior.t) / (time - prior.t));
        const f = evaluate(plan, onset, { ...motionAt({}, 0), trunk: frame }, undefined, frame, prior);
        const { kind, line, char } = pendingLook;
        const reading = kind === 'first' ? { head: pendingLook.head, headMin: .45, blink: false } : {};
        const first = append(plan, target, { onset, kind, line, char, ...reading,
          view: { frame, head: f.head, eye: f.eyePosition, from: f.pose.gaze } });
        // Preserve the planned dwell times. Rebase the next ramp on the
        // new acquisition even when the head is still completing it.
        const dt = first.end - pendingLook.end;
        if (rest.length) rest[0].headFrom = first.head;
        for (const e of rest) {
          e.onset += dt;
          e.end += dt;
          e.correctAt += dt;
          e.headStart += dt;
          plan.events.push(e);
        }
      }
      pendingLook = undefined;
    }
    entry.c = evaluate(plan, time, m, [0, 0], visual, prior).compensation;
    while (history.length > 2 && history[1].t < time - Math.max(visualWindow, plan.vorLatency)) history.shift();
    const result = evaluate(plan, time, m, delayed(time - plan.vorLatency), visual, prior, entry);
    view = current === plan.frame ? undefined : { frame: current, head: result.head, eye: result.eyePosition, from: result.pose.gaze };
    return result;
  }
  return {
    get time() {
      return time;
    },
    get plan() {
      return plan;
    },
    pursue(target) {
      const to = point(target, 'pursuit target');
      if (!plan.events.at(-1)?.samples) truncate();
      observe(plan, time, to, view);
    },
    look(target, { latency } = {}) {
      const to = point(target, 'gaze target');
      if (latency !== undefined) nonnegative(latency, 'latency');
      // A target that moves again before the eyes have left re-aims the
      // saccade already in preparation; its latency does not start over.
      const pending = plan.events[find(plan.events, time) + 1];
      truncate();
      const last = (plan.events.at(-1) ?? plan.first).target;
      if (last[0] === to[0] && last[1] === to[1] && last[2] === to[2]) return;
      const onset = time + (latency ?? latencyOf(plan));
      pendingLook = append(plan, to, { view, onset: pending?.kind === 'shift' ? Math.max(time, Math.min(pending.onset, onset)) : onset });
    },
    read(surface, text) {
      truncate();
      const start = plan.events.length;
      appendReading(scanPlan(), surface, text, Math.max(time + latencyOf(plan), (plan.events.at(-1)?.end ?? -Infinity) + .02));
      pendingLook = plan.events[start];
    },
    inspect(regions, settings = {}) {
      truncate();
      const start = plan.events.length;
      appendInspection(scanPlan(), regions, { ...settings, start: Math.max(time + latencyOf(plan), (plan.events.at(-1)?.end ?? -Infinity) + .02) });
      pendingLook = plan.events[start];
    },
    setLuminance(luminance) {
      nonnegative(luminance, 'luminance in cd/m²');
      plan.pupil ??= pupilModel({ ...options.pupil, luminance });
      pushLuminance(plan.pupil, time, luminance);
    },
    step(dt, motion) {
      time = finite(time + nonnegative(dt, 'step seconds'), 'time');
      return frame(motionAt(motion, time));
    },
    stepRig(dt, morphs) {
      if (!rig) throw new TypeError('stepRig requires figure and eyeDriver at rest');
      time = finite(time + nonnegative(dt, 'step seconds'), 'time');
      const m = rig.read();
      return rig.apply(frame(m), m.trunk, plan.neckShare, morphs);
    },
    sample(motion) {
      return frame(motionAt(motion, time));
    },
    reset,
  };
}
