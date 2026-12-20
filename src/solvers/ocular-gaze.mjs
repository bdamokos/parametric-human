// Saccadic eye–head coordination, VOR stabilisation, reading scanlines,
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
  const w = clamp(q[3], -1, 1), half = Math.acos(w), sin = Math.sin(half);
  if (sin < 1e-9) return [0, 0, 0, 1];
  const k = Math.sin(s * half) / sin;
  return [q[0] * k, q[1] * k, q[2] * k, Math.cos(s * half)];
}
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
// The pose bridge's head frame: pitch, then yaw, then tilt.
const headTurn = ({ yaw, pitch, tilt }) => qmul(qmul(axisTurn(X, pitch), axisTurn(Y, yaw)), axisTurn(Z, -tilt));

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
  const area = Math.PI * (fieldDegrees / 2) ** 2;
  const f = (luminance * area * (eyes === 2 ? 1 : .1) / 846) ** .41;
  const sd = 7.75 - 5.75 * f / (f + 2);
  return sd + (clamp(age, 20, 83) - 28.58) * (.02132 - .009562 * sd);
}

// The package's pupilSize is the pupil radius over the iris radius before
// refraction. The cornea magnifies the pupil by about 1.13.
export function pupilSizeFor(diameter, { irisDiameter = 11.8 } = {}) {
  positive(diameter, 'pupil diameter');
  positive(irisDiameter, 'iris diameter');
  return clamp(diameter / 1.13 / irisDiameter, .15, .85);
}

const pupilDefaults = { age: 28.58, fieldDegrees: 60, eyes: 2, irisDiameter: 11.8,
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
const female = { neck: [0, 1.4828, -.0203], head: [0, 1.5982, .0253], eyes: [0, 1.6383, .0997] };

// Read the pivots from a figure that has just been posed with setPose({}).
export function gazeAnatomyOf(figure) {
  const at = name => {
    const bone = figure?.bones?.[name];
    if (!bone) throw new TypeError('Expected a figure with ' + name);
    const e = bone.matrixWorld.elements;
    return [e[12], e[13], e[14]];
  };
  const l = at('eye_l'), r = at('eye_r');
  return { neck: at('neck_01'), head: at('head'), eyes: [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2, (l[2] + r[2]) / 2] };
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
  const root = o.root ? rootOf(o.root) : { x: 0, y: 0, z: 0, yaw: 0 };
  const plan = {
    seed: o.seed ?? 0, draw: noise(o.seed ?? 0), anatomy, root, events: [],
    latency: o.latency, eyeOnly: o.eyeOnly, headRecruitment: o.headRecruitment, headLag: o.headLag,
    vorGain: o.vorGain, vorLatency: o.vorLatency, blinkThreshold: o.blinkThreshold, blinkSlope: o.blinkSlope,
    neckShare: o.neckShare, microsaccades: o.microsaccades !== false,
    spontaneous: o.spontaneousBlinks === false ? null : { seed: o.seed ?? 0, blinkRateScale: 1, ...o.spontaneousBlinks },
    pupil: o.luminance === undefined && o.pupil === undefined ? null : pupilModel({ ...o.pupil, luminance: o.luminance ?? o.pupil?.luminance }),
  };
  if (plan.spontaneous) finite(plan.spontaneous.blinkRateScale, 'blinkRateScale');
  const eye = eyesAt(plan, plan.root, { yaw: 0, pitch: 0, tilt: 0 });
  const start = o.start === undefined ? [eye[0] + 2 * Math.sin(root.yaw), eye[1], eye[2] + 2 * Math.cos(root.yaw)] : point(o.start, 'start');
  const [yaw, pitch] = anglesOf(sub(start, eye));
  const head = o.head ? { yaw: finite(o.head.yaw ?? 0, 'head yaw'), pitch: finite(o.head.pitch ?? 0, 'head pitch') }
    : recruit(plan, { yaw: root.yaw / DEG, pitch: 0 }, yaw, pitch, plan.headRecruitment);
  plan.first = { target: start, head, end: -Infinity, onset: -Infinity, kind: 'start' };
  return plan;
}

function rootOf(r) {
  return { x: finite(r.x ?? 0, 'root x'), y: finite(r.y ?? 0, 'root y'), z: finite(r.z ?? 0, 'root z'), yaw: finite(r.yaw ?? 0, 'root yaw') };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

// Eye midpoint in world space for a root and head joint angles.
function eyesAt(plan, root, head) {
  const { neck, head: pivot, eyes } = plan.anatomy;
  const q = headTurn(head), body = axisTurn(Y, root.yaw / DEG);
  const a = qrot(qpow(q, plan.neckShare), sub(pivot, neck)), b = qrot(q, sub(eyes, pivot));
  const local = [neck[0] + a[0] + b[0], neck[1] + a[1] + b[1], neck[2] + a[2] + b[2]];
  const w = qrot(body, local);
  return [root.x + w[0], root.y + w[1], root.z + w[2]];
}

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
  for (let s = t - .45; s <= t + .55; s += .02) if (sampleEyeLife(s, plan.spontaneous).blink > .02) return true;
  return false;
}

// Append one gaze shift. `fields.onset` is the saccade start time.
function append(plan, target, fields) {
  const events = plan.events, k = events.length, prev = events[k - 1] ?? plan.first;
  const eye = eyesAt(plan, plan.root, { yaw: prev.head.yaw - plan.root.yaw / DEG, pitch: prev.head.pitch, tilt: 0 });
  const [y0, p0] = anglesOf(sub(prev.target, eye)), [y1, p1] = anglesOf(sub(target, eye));
  const amplitude = Math.hypot(wrap(y1 - y0), p1 - p0);
  const onset = Math.max(fields.onset, prev.end + .02);
  const undershoot = fields.undershoot ?? undershootOf(plan, amplitude, k);
  const primary = saccadeDuration(amplitude * (1 - undershoot));
  const gap = fields.correction ?? .1 + .05 * plan.draw(k, 13);
  const correctAt = onset + primary + gap, correct = saccadeDuration(amplitude * undershoot);
  const end = undershoot > 0 ? correctAt + correct : onset + primary;
  const head = fields.head ?? recruit(plan, prev.head, y1 + 0, p1, plan.headRecruitment);
  const turn = Math.hypot(wrap(head.yaw - prev.head.yaw), head.pitch - prev.head.pitch);
  const headStart = onset + (fields.headLag ?? plan.headLag + .03 * plan.draw(k, 14));
  const headSpan = Math.max(fields.headMin ?? 0, headDuration(turn));
  const p = 1 / (1 + Math.exp(-(amplitude - plan.blinkThreshold) / plan.blinkSlope));
  let blink = fields.blink !== false && plan.draw(k, 15) < p;
  // One blink per large shift: skip if a spontaneous or recent evoked blink is close.
  for (let j = k - 1; blink && j >= 0 && events[j].onset > onset - .8; j--) if (events[j].blink) blink = false;
  if (blink && spontaneousNear(plan, onset)) blink = false;
  const event = { kind: fields.kind ?? 'shift', target, onset, amplitude, undershoot, primary, correctAt, correct, end,
    skew: skewOf(amplitude), head, headFrom: prev.head, headStart, headSpan, blink, line: fields.line, char: fields.char };
  events.push(event);
  return event;
}

export function planGazeShifts(options = {}) {
  const plan = makePlan(options);
  for (const shift of options.shifts ?? []) {
    const t = finite(shift.t, 'shift time');
    append(plan, point(shift.target, 'gaze target'), { onset: t + (shift.latency ?? latencyOf(plan)) });
  }
  return plan;
}
// Visually triggered latency near 200 ms with a seeded spread.
const latencyOf = plan => plan.latency * (1 + .12 * gauss(plan.draw(plan.events.length, 16), plan.draw(plan.events.length, 17)));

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
  const eye = eyesAt(plan, plan.root, { yaw: 0, pitch: 0, tilt: 0 });
  const y = surface.height / 2;
  const [a] = anglesOf(sub(surface.at(0, y), eye)), [b] = anglesOf(sub(surface.at(surface.width, y), eye));
  return Math.abs(wrap(b - a));
}

// Head following on wide surfaces only: none below 25°, rising to 45% of
// the gaze excursion at 60° and wider.
const followShare = width => .45 * clamp((width - 25) / 35, 0, 1);

function headFor(plan, target, centre, share) {
  const eye = eyesAt(plan, plan.root, { yaw: centre.yaw - plan.root.yaw / DEG, pitch: centre.pitch, tilt: 0 });
  const [yaw, pitch] = anglesOf(sub(target, eye));
  return { yaw: centre.yaw + share * wrap(yaw - centre.yaw), pitch: centre.pitch + .5 * share * (pitch - centre.pitch) };
}

function centreHead(plan, surface) {
  const prev = plan.events.at(-1) ?? plan.first;
  const eye = eyesAt(plan, plan.root, { yaw: 0, pitch: 0, tilt: 0 });
  const [yaw, pitch] = anglesOf(sub(surface.at(surface.width / 2, surface.height / 2), eye));
  return recruit(plan, prev.head, yaw, pitch, plan.headRecruitment);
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
    if (line + 1 >= lines) break;
    // Return sweep: aim at the third character, land 4–7 characters short.
    line++;
    const aim = Math.min(3, perLine / 2), land = Math.min(aim + 4 + 3 * draw(slot, 27), perLine);
    const sweep = place(line, aim), from = event.target;
    const eye = eyesAt(plan, plan.root, { yaw: event.head.yaw - plan.root.yaw / DEG, pitch: event.head.pitch, tilt: 0 });
    const [ya, pa] = anglesOf(sub(from, eye)), [yb, pb] = anglesOf(sub(sweep, eye)), [yc, pc] = anglesOf(sub(place(line, land), eye));
    const whole = Math.hypot(wrap(yb - ya), pb - pa), short = Math.hypot(wrap(yb - yc), pb - pc);
    c = aim;
    furthest = aim;
    event = fixate('return', t, aim, { undershoot: whole > 0 ? clamp(short / whole, 0, .5) : 0, correction: .14 + .08 * draw(slot, 28) });
  }
  return plan;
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
    if (e.headStart + e.headSpan <= t) {
      // Older ramps may still run if a long one precedes short ones.
      if (k - j > 40) break;
      continue;
    }
    const left = 1 - minimumJerk((t - e.headStart) / e.headSpan);
    yaw -= left * wrap(e.head.yaw - e.headFrom.yaw);
    pitch -= left * (e.head.pitch - e.headFrom.pitch);
    if (left < 1) moving = true;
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
  for (let j = Math.max(first, last - 30); j <= last; j++) {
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
    head: { yaw: finite(h.yaw ?? 0, 'head motion yaw'), pitch: finite(h.pitch ?? 0, 'head motion pitch'), tilt: finite(h.tilt ?? 0, 'head motion tilt') },
    bob: b == null ? [0, 0, 0] : point(b, 'bob'),
  };
}

// The gaze command and head plan at t, before any head perturbation.
function command(plan, t) {
  const events = plan.events, k = find(events, t);
  const e = events[k], prev = events[k - 1] ?? plan.first;
  const head = headAt(plan, k, t);
  const next = events[k + 1]?.onset ?? Infinity;
  if (!e) {
    return { k, head, from: plan.first.target, to: plan.first.target, progress: 1, phase: 'fixation',
      since: -Infinity, next, blink: 0 };
  }
  const primary = (t - e.onset) / e.primary, correction = e.undershoot > 0 ? (t - e.correctAt) / e.correct : 0;
  const progress = (1 - e.undershoot) * profile(primary, e.skew) + e.undershoot * profile(correction, skewOf(e.amplitude * e.undershoot));
  const saccade = primary < 1 || e.undershoot > 0 && correction >= 0 && correction < 1;
  return { k, head, from: prev.target, to: e.target, progress, phase: saccade ? 'saccade' : 'fixation',
    since: e.end, next, blink: e.blink ? blinkShape(t - e.onset) : 0, event: e };
}

// Eye-in-head angles that put the cyclopean line of sight along `gaze`
// for a head pose and eye position.
function eyeFor(root, head, gaze) {
  const q = qmul(axisTurn(Y, root.yaw / DEG), headTurn(head));
  return anglesOf(qrot(conj(q), along(gaze[0], gaze[1])));
}

function limit([yaw, pitch]) {
  return [clamp(yaw, -eyeAim.yaw, eyeAim.yaw), clamp(pitch, -eyeAim.up, eyeAim.down)];
}

// Everything at time t, with the VOR compensation passed in (for the
// stepper) or computed from `motion` at t − latency (pure sampling).
function evaluate(plan, t, m, delayed) {
  const root = m?.root ?? plan.root;
  const c = command(plan, t);
  const joint = { yaw: clamp(c.head.yaw - root.yaw / DEG, -headAim.yaw, headAim.yaw), pitch: clamp(c.head.pitch, -headAim.up, headAim.down), tilt: 0 };
  const shake = m ? m.head : { yaw: 0, pitch: 0, tilt: 0 }, bob = m ? m.bob : [0, 0, 0];
  const moved = { yaw: joint.yaw + shake.yaw, pitch: joint.pitch + shake.pitch, tilt: joint.tilt + shake.tilt };
  const movedRoot = { x: root.x + bob[0], y: root.y + bob[1], z: root.z + bob[2], yaw: root.yaw };
  const eyeN = eyesAt(plan, root, joint), eyeM = eyesAt(plan, movedRoot, moved);
  // Gaze command from the current eye: near targets need more counter-rotation
  // as the eyes translate (Paige 1989's translational VOR).
  const aim = eyePos => {
    const [y0, p0] = anglesOf(sub(c.from, eyePos)), [y1, p1] = anglesOf(sub(c.to, eyePos));
    return [y0 + wrap(y1 - y0) * c.progress, p0 + (p1 - p0) * c.progress];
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
  else if (c.event) {
    const before = plan.events[c.k - 1]?.end ?? -Infinity, fade = 1 - clamp(c.progress, 0, 1);
    [my, mp] = microsaccades(plan, c.event.onset, before, c.event.onset).map(v => v * fade);
  }
  gaze = [gaze[0] + dy + my, gaze[1] + dp + mp];
  const nominal = eyeFor(root, joint, gaze);
  // Ideal compensation for the perturbation: the gaze from the moved eye.
  const moving = aim(eyeM), offset = [wrap(moving[0] - planned[0]), moving[1] - planned[1]];
  const ideal = eyeFor(movedRoot, moved, [gaze[0] + offset[0], gaze[1] + offset[1]]);
  const compensation = [wrap(ideal[0] - nominal[0]), ideal[1] - nominal[1]];
  const used = delayed ?? compensation;
  const eyes = limit([nominal[0] + plan.vorGain * used[0], nominal[1] + plan.vorGain * used[1]]);
  // Actual line of sight in world space after the limits.
  const q = qmul(axisTurn(Y, movedRoot.yaw / DEG), headTurn(moved));
  const sight = qrot(q, along(eyes[0], eyes[1])), d = dist(eyeM);
  const target = [eyeM[0] + sight[0] * d, eyeM[1] + sight[1] * d, eyeM[2] + sight[2] * d];
  let blink = c.blink;
  if (plan.spontaneous) blink = Math.max(blink, sampleEyeLife(t, plan.spontaneous).blink);
  const pose = { joints: { head: moved }, gaze: target, morphs: { blink } };
  if (m?.root || bob.some(v => v !== 0)) pose.root = movedRoot;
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

// Pure: the same plan, time and motion always give the same frame.
// `motion` is an object or a function of time returning
// { root: { x, y, z, yaw (radians) }, head: { yaw, pitch, tilt }, bob: [x, y, z] }.
export function sampleOcularGaze(plan, t, motion) {
  if (!plan?.events) throw new TypeError('Expected a plan from planGazeShifts, planReading or planInspection');
  finite(t, 'time');
  const m = motionAt(motion, t);
  let delayed;
  if (typeof motion === 'function' && plan.vorLatency > 0) {
    delayed = evaluate(plan, t - plan.vorLatency, motionAt(motion, t - plan.vorLatency)).compensation;
  }
  return evaluate(plan, t, m, delayed);
}

export function samplePupil(plan, t, distance) {
  if (!plan?.pupil) throw new TypeError('Expected a plan with luminance');
  const d = pupilAt(plan.pupil, finite(t, 'time'), distance);
  return { diameter: d, pupilSize: pupilSizeFor(d, plan.pupil) };
}

// Live use: targets, reading and luminance arrive while time advances.
// Stepping at any frame size follows the same plan; only the VOR delay is
// interpolated between the supplied motion samples.
export function createOcularGaze(options = {}) {
  let plan, time, history, latest;
  function reset() {
    plan = makePlan(options);
    time = finite(options.t ?? 0, 'start time');
    history = [];
    latest = null;
  }
  reset();
  // Drop scheduled fixations that have not started.
  function truncate() {
    const k = find(plan.events, time);
    plan.events.length = k + 1;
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
  function frame(motion) {
    const m = motionAt(motion, time);
    const now = evaluate(plan, time, m, [0, 0]);
    history.push({ t: time, c: now.compensation });
    while (history.length > 2 && history[1].t < time - plan.vorLatency - .05) history.shift();
    latest = evaluate(plan, time, m, delayed(time - plan.vorLatency));
    return latest;
  }
  return {
    get time() {
      return time;
    },
    get plan() {
      return plan;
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
      append(plan, to, { onset: pending?.kind === 'shift' ? Math.max(time, Math.min(pending.onset, onset)) : onset });
    },
    read(surface, text) {
      truncate();
      appendReading(plan, surface, text, Math.max(time + latencyOf(plan), (plan.events.at(-1)?.end ?? -Infinity) + .02));
    },
    inspect(regions, settings = {}) {
      truncate();
      appendInspection(plan, regions, { ...settings, start: Math.max(time + latencyOf(plan), (plan.events.at(-1)?.end ?? -Infinity) + .02) });
    },
    setLuminance(luminance) {
      nonnegative(luminance, 'luminance in cd/m²');
      plan.pupil ??= pupilModel({ ...options.pupil, luminance });
      pushLuminance(plan.pupil, time, luminance);
    },
    step(dt, motion) {
      time += nonnegative(dt, 'step seconds');
      return frame(motion);
    },
    sample(motion) {
      return frame(motion);
    },
    reset,
  };
}
