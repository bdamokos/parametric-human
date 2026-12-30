// Cyclical motion and secondary-follower driver:
// - C2 triple-pole exact matrix-exponential parameter filtering (frequency, amplitude, phaseBias, exertion)
// - Partition-invariant phase integration and clamped minimum-jerk cyclical waveform
// - Exact matrix-exponential damped spring followers (scalar, Vector3, Quaternion)
//   unconditionally stable for any dt > 0 across under-, critically-, and over-damped regimes
// - Breath-phase coupling integrating with src/solvers/breathing.mjs conventions
import { Quaternion, Vector3 } from 'three';
import { breathingRate, sampleBreathing, stepBreathing } from './breathing.mjs';
import { cos, sin } from './exact-math.mjs';
import { checkObjectOptions } from './object-options.mjs';

const TWO_PI = 2 * Math.PI;
const { abs, atan2, exp, hypot, max, min, sqrt } = Math;

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Expected finite ${name}`);
  }
  return value;
}

function nonnegative(value, name) {
  if (finite(value, name) < 0) throw new RangeError(`Expected nonnegative ${name}`);
  return value;
}

function positive(value, name) {
  if (!(finite(value, name) > 0)) throw new RangeError(`Expected positive ${name}`);
  return value;
}

const wrap01 = x => {
  const w = x - Math.floor(x);
  return w >= 1 ? 0 : w;
};

const minJerkUnit = u => {
  const t = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return t * t * t * (10 + t * (-15 + 6 * t));
};
const minJerkVel = u => (u <= 0 || u >= 1 ? 0 : 30 * u * u * (1 - u) * (1 - u));
const minJerkAcc = u => (u <= 0 || u >= 1 ? 0 : 60 * u * (1 - u) * (1 - 2 * u));

/**
 * Advance a C2 triple-pole critically-damped filter (H(s) = w^3 / (s + w)^3)
 * by `dt` seconds using the exact analytical matrix exponential.
 *
 * State: { value, velocity, acceleration }
 * Returns `{ value, velocity, acceleration, integral }` where `integral` is
 * the exact closed-form integral of value(t) over [0, dt] for partition-invariant
 * phase accumulation.
 */
export function stepTriplePole(state, target, dt, cutoffHz = 2.5) {
  const y0 = finite(state.value, 'state.value');
  const v0 = finite(state.velocity ?? 0, 'state.velocity');
  const a0 = finite(state.acceleration ?? 0, 'state.acceleration');
  const u = finite(target, 'target');
  nonnegative(dt, 'dt');
  positive(cutoffHz, 'cutoffHz');

  if (dt === 0) {
    return { value: y0, velocity: v0, acceleration: a0, integral: 0 };
  }

  const w = TWO_PI * cutoffHz;
  const tau = w * dt;
  const e0 = y0 - u;
  const c0 = e0;
  const c1 = v0 + w * c0;
  const c2 = a0 + 2 * w * c1 - w * w * c0;
  const E = exp(-tau);
  const dt2 = dt * dt;

  const e = E * (c0 + c1 * dt + 0.5 * c2 * dt2);
  const v = E * ((c1 - w * c0) + (c2 - w * c1) * dt - 0.5 * w * c2 * dt2);
  const a = E * ((c2 - 2 * w * c1 + w * w * c0) + (-2 * w * c2 + w * w * c1) * dt + 0.5 * w * w * c2 * dt2);

  // Exact closed-form integrals of exp(-w t) * {1, t, t^2/2} over [0, dt].
  // Use Taylor expansion for small tau to avoid catastrophic cancellation.
  let I0, I1, I2;
  if (tau < 1e-3) {
    const t2 = tau * tau, t3 = t2 * tau, t4 = t2 * t2;
    I0 = dt * (1 - tau / 2 + t2 / 6 - t3 / 24 + t4 / 120);
    I1 = dt2 * (0.5 - tau / 3 + t2 / 8 - t3 / 30 + t4 / 144);
    I2 = dt2 * dt * (1 / 6 - tau / 8 + t2 / 20 - t3 / 72 + t4 / 336);
  } else {
    const invW = 1 / w, invW2 = invW * invW, invW3 = invW2 * invW;
    I0 = (1 - E) * invW;
    I1 = (1 - E * (1 + tau)) * invW2;
    I2 = (1 - E * (1 + tau + 0.5 * tau * tau)) * invW3;
  }

  const integral = u * dt + c0 * I0 + c1 * I1 + c2 * I2;
  return { value: u + e, velocity: v, acceleration: a, integral };
}

/** Stateful wrapper around `stepTriplePole`. */
export function createTriplePoleFilter(initial = 0, cutoffHz = 2.5) {
  let state = { value: finite(initial, 'initial'), velocity: 0, acceleration: 0 };
  let target = state.value;
  let cutoff = positive(cutoffHz, 'cutoffHz');
  return {
    get value() { return state.value; },
    get velocity() { return state.velocity; },
    get acceleration() { return state.acceleration; },
    get target() { return target; },
    setTarget(next) { target = finite(next, 'target'); },
    setCutoff(nextHz) { cutoff = positive(nextHz, 'cutoffHz'); },
    step(dt, overrideTarget = target) {
      target = finite(overrideTarget, 'target');
      const out = stepTriplePole(state, target, dt, cutoff);
      state = { value: out.value, velocity: out.velocity, acceleration: out.acceleration };
      return out;
    },
    reset(value = initial) {
      const v = finite(value, 'value');
      state = { value: v, velocity: 0, acceleration: 0 };
      target = v;
    },
    snapshot() { return { ...state, target, cutoff }; },
    restore(snap) {
      state = {
        value: finite(snap.value, 'snap.value'),
        velocity: finite(snap.velocity, 'snap.velocity'),
        acceleration: finite(snap.acceleration, 'snap.acceleration'),
      };
      target = finite(snap.target ?? snap.value, 'snap.target');
      if (snap.cutoff !== undefined) cutoff = positive(snap.cutoff, 'snap.cutoff');
    },
  };
}

/**
 * Partition-invariant clamped minimum-jerk cyclical waveform evaluated at phase in [0, 1).
 * Smooth C2 turnarounds (zero velocity & zero acceleration) at reversals.
 *
 * Options:
 *   duty        - Fraction of active stroke spent rising (default 0.5, in (0.05, 0.95))
 *   dwellTop    - Fraction of cycle held at +1 peak (default 0)
 *   dwellBottom - Fraction of cycle held at -1 trough (default 0)
 *   phaseBias   - Phase offset in turns (default 0)
 */
export function clampedMinJerkWave(phase, options = {}) {
  finite(phase, 'phase');
  const duty = finite(options.duty ?? 0.5, 'duty');
  const dwellTop = nonnegative(options.dwellTop ?? 0, 'dwellTop');
  const dwellBottom = nonnegative(options.dwellBottom ?? 0, 'dwellBottom');
  const phaseBias = finite(options.phaseBias ?? 0, 'phaseBias');
  if (!(duty > 0.05 && duty < 0.95)) throw new RangeError('Expected duty strictly between 0.05 and 0.95');
  const active = 1 - dwellTop - dwellBottom;
  if (!(active > 0.05)) throw new RangeError('Expected dwellTop + dwellBottom < 0.95');

  const riseSpan = active * duty;
  const fallSpan = active * (1 - duty);
  const p = wrap01(phase + phaseBias);

  const t1 = riseSpan;
  const t2 = t1 + dwellTop;
  const t3 = t2 + fallSpan;

  let unit, dUnit, ddUnit, stroke;
  if (p < t1) {
    const u = p / riseSpan;
    unit = minJerkUnit(u);
    dUnit = minJerkVel(u) / riseSpan;
    ddUnit = minJerkAcc(u) / (riseSpan * riseSpan);
    stroke = 'rise';
  } else if (p < t2) {
    unit = 1;
    dUnit = 0;
    ddUnit = 0;
    stroke = 'dwell_top';
  } else if (p < t3) {
    const u = (p - t2) / fallSpan;
    unit = 1 - minJerkUnit(u);
    dUnit = -minJerkVel(u) / fallSpan;
    ddUnit = -minJerkAcc(u) / (fallSpan * fallSpan);
    stroke = 'fall';
  } else {
    unit = 0;
    dUnit = 0;
    ddUnit = 0;
    stroke = 'dwell_bottom';
  }

  const clampedUnit = unit < 0 ? 0 : unit > 1 ? 1 : unit;
  return {
    phase: p,
    unit: clampedUnit,
    value: -1 + 2 * clampedUnit,
    velocity: 2 * dUnit,
    acceleration: 2 * ddUnit,
    stroke,
  };
}

function springParams(config = {}) {
  const omega = config.omega !== undefined
    ? positive(config.omega, 'omega')
    : config.frequency !== undefined
      ? TWO_PI * positive(config.frequency, 'frequency')
      : config.stiffness !== undefined
        ? sqrt(positive(config.stiffness, 'stiffness'))
        : TWO_PI * 2.5;
  const zeta = config.dampingRatio ?? config.zeta ?? config.damping ?? 1.0;
  nonnegative(zeta, 'dampingRatio');
  return { omega, zeta };
}

/**
 * Exact matrix-exponential damped harmonic oscillator step for a scalar channel:
 *   x'' + 2 * zeta * omega * x' + omega^2 * (x - target) = 0
 * Unconditionally stable and partition-invariant for any dt >= 0 in underdamped,
 * critically-damped, and overdamped regimes.
 */
export function stepExactSpring(state, target, dt, config = {}) {
  const x0 = finite(state.value, 'state.value');
  const v0 = finite(state.velocity ?? 0, 'state.velocity');
  const u = finite(target, 'target');
  nonnegative(dt, 'dt');
  if (dt === 0) return { value: x0, velocity: v0 };

  const { omega, zeta } = springParams(config);
  const e0 = x0 - u;

  let e, v;
  if (abs(zeta - 1) < 1e-5) {
    // Critically damped: exact repeated eigenvalue -omega.
    const E = exp(-omega * dt);
    const b = v0 + omega * e0;
    e = E * (e0 + b * dt);
    v = E * (v0 - omega * b * dt);
  } else if (zeta < 1) {
    // Underdamped: complex conjugate eigenvalues -alpha +/- i*wd.
    const alpha = zeta * omega;
    const wd = omega * sqrt(1 - zeta * zeta);
    const E = exp(-alpha * dt);
    const angle = wd * dt;
    const c = cos(angle), s = sin(angle);
    const A = e0;
    const B = (v0 + alpha * e0) / wd;
    e = E * (A * c + B * s);
    v = E * (v0 * c - (alpha * v0 + omega * omega * e0) / wd * s);
  } else {
    // Overdamped: two negative real eigenvalues r1, r2 < 0.
    const beta = omega * sqrt(zeta * zeta - 1);
    const r1 = -zeta * omega + beta;
    const r2 = -zeta * omega - beta;
    const invDiff = 1 / (r1 - r2);
    const c1 = (v0 - r2 * e0) * invDiff;
    const c2 = (r1 * e0 - v0) * invDiff;
    const E1 = exp(r1 * dt);
    const E2 = exp(r2 * dt);
    e = c1 * E1 + c2 * E2;
    v = c1 * r1 * E1 + c2 * r2 * E2;
  }

  return { value: u + e, velocity: v };
}

function asVec3(v, name) {
  if (v?.isVector3) {
    if (!Number.isFinite(v.lengthSq())) throw new TypeError(`Expected finite ${name}`);
    return [v.x, v.y, v.z];
  }
  if (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) return v;
  throw new TypeError(`Expected ${name} as Vector3 or [x, y, z]`);
}

/** Exact matrix-exponential damped spring step for a 3D vector channel. */
export function stepExactSpringVec3(state, target, dt, config = {}) {
  const p0 = asVec3(state.value, 'state.value');
  const v0 = state.velocity ? asVec3(state.velocity, 'state.velocity') : [0, 0, 0];
  const u = asVec3(target, 'target');
  const sx = stepExactSpring({ value: p0[0], velocity: v0[0] }, u[0], dt, config);
  const sy = stepExactSpring({ value: p0[1], velocity: v0[1] }, u[1], dt, config);
  const sz = stepExactSpring({ value: p0[2], velocity: v0[2] }, u[2], dt, config);
  return {
    value: new Vector3(sx.value, sy.value, sz.value),
    velocity: new Vector3(sx.velocity, sy.velocity, sz.velocity),
  };
}

function asQuat(q, name) {
  if (q?.isQuaternion) {
    if (!Number.isFinite(q.lengthSq()) || !(q.lengthSq() > 0)) throw new TypeError(`Expected nonzero finite ${name}`);
    return q.clone().normalize();
  }
  if (Array.isArray(q) && q.length === 4 && q.every(Number.isFinite)) {
    const out = new Quaternion(q[0], q[1], q[2], q[3]);
    if (!(out.lengthSq() > 0)) throw new TypeError(`Expected nonzero ${name}`);
    return out.normalize();
  }
  throw new TypeError(`Expected ${name} as Quaternion or [x, y, z, w]`);
}

/**
 * Exact matrix-exponential damped spring step for a unit quaternion on SO(3) tangent space.
 * Shortest-arc guaranteed, unit-length guaranteed, unconditionally stable for any dt >= 0.
 */
export function stepExactSpringQuat(state, target, dt, config = {}) {
  const q0 = asQuat(state.value, 'state.value');
  const w0 = state.velocity ? asVec3(state.velocity, 'state.velocity') : [0, 0, 0];
  const qT = asQuat(target, 'target');
  nonnegative(dt, 'dt');
  if (dt === 0) return { value: q0, velocity: new Vector3(w0[0], w0[1], w0[2]) };

  // Shortest-arc error quaternion qErr = q0 * qT^{-1}, hemisphere w >= 0.
  const qErr = q0.clone().multiply(qT.clone().invert()).normalize();
  if (qErr.w < 0) qErr.set(-qErr.x, -qErr.y, -qErr.z, -qErr.w);

  const sinHalf = hypot(qErr.x, qErr.y, qErr.z);
  let ex = 0, ey = 0, ez = 0;
  if (sinHalf > 1e-12) {
    const angle = 2 * atan2(sinHalf, qErr.w);
    const scale = angle / sinHalf;
    ex = qErr.x * scale;
    ey = qErr.y * scale;
    ez = qErr.z * scale;
  }

  const sx = stepExactSpring({ value: ex, velocity: w0[0] }, 0, dt, config);
  const sy = stepExactSpring({ value: ey, velocity: w0[1] }, 0, dt, config);
  const sz = stepExactSpring({ value: ez, velocity: w0[2] }, 0, dt, config);

  const mag = hypot(sx.value, sy.value, sz.value);
  const qNewErr = new Quaternion();
  if (mag > 1e-12) {
    const half = 0.5 * mag;
    const k = sin(half) / mag;
    qNewErr.set(sx.value * k, sy.value * k, sz.value * k, cos(half));
  }
  const value = qNewErr.multiply(qT).normalize();
  if (value.w < 0) value.set(-value.x, -value.y, -value.z, -value.w);
  return {
    value,
    velocity: new Vector3(sx.velocity, sy.velocity, sz.velocity),
  };
}

/**
 * Couple cyclical exertion and motion phase to the respiratory cycle (src/solvers/breathing.mjs).
 * Supports free physiological stepping and smooth Kuramoto locomotor-respiratory entrainment
 * (e.g. 1:1 exhale on squat/pushup effort, 2:1 on walking/running).
 */
export function coupleBreathPhase(previousBreath, dt, cyclePhase, options = {}) {
  nonnegative(dt, 'dt');
  finite(cyclePhase, 'cyclePhase');
  const exertion = max(0, min(1, finite(options.exertion ?? 0.25, 'exertion')));
  const arousal = max(0, min(1, finite(options.arousal ?? 0, 'arousal')));
  const coupling = max(0, min(1, finite(options.coupling ?? 0.65, 'coupling')));
  const ratio = positive(options.ratio ?? 1, 'ratio');
  const phaseOffset = finite(options.phaseOffset ?? 0, 'phaseOffset');
  const cycleFrequency = nonnegative(options.cycleFrequency ?? 0, 'cycleFrequency');

  const prev = previousBreath ?? sampleBreathing(0, { exertion, arousal });
  const naturalRate = breathingRate({ exertion, arousal });
  const stepped = stepBreathing(prev, dt, { exertion, arousal, breathCue: options.breathCue, breathDepth: options.breathDepth });
  if (!(coupling > 0 && cycleFrequency > 0 && dt > 0)) {
    return { ...stepped, entrainment: 0, phaseError: 0, naturalRateHz: naturalRate };
  }

  // Blend respiratory cadence smoothly from physiological naturalRate toward
  // the entrained movement cadence (clamped to a physiological respiratory band),
  // then pull out residual phase error via unconditionally stable exponential relaxation.
  const entrainedRate = max(0.12, min(1.5, cycleFrequency * ratio));
  const blendedRate = naturalRate + coupling * (entrainedRate - naturalRate);
  const freePhase = wrap01(prev.phase + dt * blendedRate);
  const targetPhase = wrap01(cyclePhase * ratio + phaseOffset);
  let diff = targetPhase - freePhase;
  if (diff > 0.5) diff -= 1;
  if (diff < -0.5) diff += 1;

  const lockRate = 4.0 * coupling * max(entrainedRate, naturalRate);
  const blend = 1 - exp(-lockRate * dt);
  const lockedPhase = wrap01(freePhase + blend * diff);
  const coupled = sampleBreathing(0, {
    exertion,
    arousal,
    breathPhase: lockedPhase,
    pulsePhase: stepped.pulsePhase,
    breathCue: options.breathCue,
    breathDepth: options.breathDepth,
  });

  return {
    ...coupled,
    breathsPerMinute: blendedRate * 60,
    entrainment: coupling,
    phaseError: diff * (1 - blend),
    naturalRateHz: naturalRate,
  };
}

/** Everyday SFW cyclical presets (frequency in Hz, amplitude, waveform duty, breath coupling). */
export const CYCLICAL_PRESETS = Object.freeze({
  squat: Object.freeze({ frequency: 0.45, amplitude: 1, duty: 0.55, dwellTop: 0.06, dwellBottom: 0.04, breathing: { exertion: 0.55, ratio: 1, coupling: 0.85, phaseOffset: 0.45 } }),
  pushup: Object.freeze({ frequency: 0.55, amplitude: 1, duty: 0.5, dwellTop: 0.05, dwellBottom: 0.03, breathing: { exertion: 0.65, ratio: 1, coupling: 0.85, phaseOffset: 0.45 } }),
  rowing: Object.freeze({ frequency: 0.42, amplitude: 1, duty: 0.4, dwellTop: 0.04, dwellBottom: 0.06, breathing: { exertion: 0.7, ratio: 1, coupling: 0.9, phaseOffset: 0.4 } }),
  walk: Object.freeze({ frequency: 0.95, amplitude: 1, duty: 0.5, dwellTop: 0, dwellBottom: 0, breathing: { exertion: 0.25, ratio: 0.5, coupling: 0.5, phaseOffset: 0 } }),
  run: Object.freeze({ frequency: 1.45, amplitude: 1, duty: 0.5, dwellTop: 0, dwellBottom: 0, breathing: { exertion: 0.75, ratio: 0.5, coupling: 0.7, phaseOffset: 0 } }),
  dance: Object.freeze({ frequency: 1.0, amplitude: 1, duty: 0.5, dwellTop: 0.04, dwellBottom: 0.04, breathing: { exertion: 0.4, ratio: 0.5, coupling: 0.45, phaseOffset: 0 } }),
  rock: Object.freeze({ frequency: 0.35, amplitude: 1, duty: 0.5, dwellTop: 0.08, dwellBottom: 0.08, breathing: { exertion: 0.05, ratio: 1, coupling: 0.5, phaseOffset: 0 } }),
  breathe: Object.freeze({ frequency: 0.23, amplitude: 1, duty: 0.4, dwellTop: 0.02, dwellBottom: 0.08, breathing: { exertion: 0.0, ratio: 1, coupling: 1.0, phaseOffset: 0 } }),
});

function initFollower(name, spec) {
  const type = spec.type ?? (spec.initial?.isQuaternion ? 'quat' : spec.initial?.isVector3 ? 'vec3' : 'scalar');
  if (!['scalar', 'vec3', 'quat'].includes(type)) {
    throw new RangeError(`Follower "${name}" expects type "scalar", "vec3", or "quat"`);
  }
  const config = {
    omega: spec.omega,
    frequency: spec.frequency,
    stiffness: spec.stiffness,
    dampingRatio: spec.dampingRatio ?? spec.zeta ?? spec.damping ?? 0.85,
  };
  springParams(config); // validate eagerly
  const gain = finite(spec.gain ?? 1, `follower "${name}" gain`);
  const phaseLag = finite(spec.phaseLag ?? 0, `follower "${name}" phaseLag`);
  const axis = spec.axis ? new Vector3(...asVec3(spec.axis, `follower "${name}" axis`)).normalize() : null;

  let initialValue, initialVelocity;
  if (type === 'scalar') {
    initialValue = finite(spec.initial ?? 0, `follower "${name}" initial`);
    initialVelocity = finite(spec.initialVelocity ?? 0, `follower "${name}" initialVelocity`);
  } else if (type === 'vec3') {
    initialValue = spec.initial ? new Vector3(...asVec3(spec.initial, `follower "${name}" initial`)) : new Vector3();
    initialVelocity = spec.initialVelocity ? new Vector3(...asVec3(spec.initialVelocity, `follower "${name}" initialVelocity`)) : new Vector3();
  } else {
    initialValue = spec.initial ? asQuat(spec.initial, `follower "${name}" initial`) : new Quaternion();
    initialVelocity = spec.initialVelocity ? new Vector3(...asVec3(spec.initialVelocity, `follower "${name}" initialVelocity`)) : new Vector3();
  }
  return {
    name,
    type,
    config,
    gain,
    phaseLag,
    axis,
    initialValue,
    initialVelocity,
    state: {
      value: type === 'scalar' ? initialValue : initialValue.clone(),
      velocity: type === 'scalar' ? initialVelocity : initialVelocity.clone(),
    },
  };
}

/**
 * Create a cyclical motion and secondary-follower driver.
 *
 * Options:
 *   preset      - Optional key from CYCLICAL_PRESETS
 *   frequency   - Initial cycle frequency in Hz (default 1)
 *   amplitude   - Initial amplitude (default 1)
 *   phase       - Initial phase in turns [0, 1) (default 0)
 *   phaseBias   - Initial phase bias in turns (default 0)
 *   duty        - Rising stroke share in (0.05, 0.95) (default 0.5)
 *   dwellTop    - Top hold fraction (default 0)
 *   dwellBottom - Bottom hold fraction (default 0)
 *   cutoffHz    - C2 triple-pole filter cutoff in Hz (default 2.5)
 *   followers   - Map of named secondary spring channels: { head: { type, frequency, dampingRatio, gain, phaseLag, axis } }
 *   breathing   - Breath-phase coupling config { enabled, exertion, arousal, ratio, coupling, phaseOffset }
 */
export function createCyclicalDriver(options = {}) {
  checkObjectOptions(options, [
    'preset', 'frequency', 'amplitude', 'phase', 'phaseBias',
    'duty', 'dwellTop', 'dwellBottom', 'cutoffHz', 'followers', 'breathing',
  ]);
  const preset = options.preset !== undefined ? CYCLICAL_PRESETS[options.preset] : null;
  if (options.preset !== undefined && !preset) {
    throw new RangeError(`Unknown cyclical preset "${options.preset}". Expected ${Object.keys(CYCLICAL_PRESETS).join(', ')}`);
  }

  const initFreq = nonnegative(options.frequency ?? preset?.frequency ?? 1, 'frequency');
  const initAmp = finite(options.amplitude ?? preset?.amplitude ?? 1, 'amplitude');
  const initPhase = wrap01(finite(options.phase ?? 0, 'phase'));
  const initBias = finite(options.phaseBias ?? 0, 'phaseBias');
  const duty = finite(options.duty ?? preset?.duty ?? 0.5, 'duty');
  const dwellTop = nonnegative(options.dwellTop ?? preset?.dwellTop ?? 0, 'dwellTop');
  const dwellBottom = nonnegative(options.dwellBottom ?? preset?.dwellBottom ?? 0, 'dwellBottom');
  const cutoffHz = positive(options.cutoffHz ?? 2.5, 'cutoffHz');

  // Validate waveform options eagerly.
  clampedMinJerkWave(0, { duty, dwellTop, dwellBottom, phaseBias: initBias });

  const breathCfg = {
    enabled: options.breathing !== false && (Boolean(options.breathing) || Boolean(preset?.breathing)),
    exertion: 0.25,
    arousal: 0,
    ratio: 1,
    coupling: 0.65,
    phaseOffset: 0,
    ...preset?.breathing,
    ...(typeof options.breathing === 'object' ? options.breathing : null),
  };

  const freqFilter = createTriplePoleFilter(initFreq, cutoffHz);
  const ampFilter = createTriplePoleFilter(initAmp, cutoffHz);
  const biasFilter = createTriplePoleFilter(initBias, cutoffHz);
  const exertionFilter = createTriplePoleFilter(breathCfg.exertion, cutoffHz);

  const followerEntries = Object.entries(options.followers ?? {}).map(([name, spec]) => initFollower(name, spec));
  const followersByName = new Map(followerEntries.map(f => [f.name, f]));

  let time = 0;
  let phase = initPhase;
  let totalCycles = initPhase;
  let breath = breathCfg.enabled ? sampleBreathing(0, { exertion: breathCfg.exertion, arousal: breathCfg.arousal }) : null;
  let arousal = breathCfg.arousal;

  function buildFrame(wave, fOut, aOut, bOut, followerMap) {
    const scaledValue = aOut.value * wave.value;
    const scaledVel = aOut.value * wave.velocity * fOut.value + aOut.velocity * wave.value;
    const scaledAcc = aOut.value * (wave.acceleration * fOut.value * fOut.value + wave.velocity * fOut.velocity)
      + 2 * aOut.velocity * wave.velocity * fOut.value
      + aOut.acceleration * wave.value;
    return {
      time,
      phase,
      cycles: totalCycles,
      rawValue: wave.value,
      unit: wave.unit,
      value: scaledValue,
      velocity: scaledVel,
      acceleration: scaledAcc,
      stroke: wave.stroke,
      frequency: fOut.value,
      amplitude: aOut.value,
      phaseBias: bOut.value,
      followers: followerMap,
      breath,
    };
  }

  function step(dt, followerTargets = null) {
    nonnegative(dt, 'dt');
    const fOut = freqFilter.step(dt);
    const aOut = ampFilter.step(dt);
    const bOut = biasFilter.step(dt);
    const exOut = exertionFilter.step(dt);

    // Exact partition-invariant integral of filtered frequency (clamped >= 0).
    const dPhase = max(0, fOut.integral);
    time += dt;
    totalCycles += dPhase;
    phase = wrap01(totalCycles);

    const wave = clampedMinJerkWave(phase, { duty, dwellTop, dwellBottom, phaseBias: bOut.value });

    // Advance secondary spring followers.
    const followerMap = {};
    for (let i = 0; i < followerEntries.length; i++) {
      const f = followerEntries[i];
      const explicit = followerTargets && Object.hasOwn(followerTargets, f.name) ? followerTargets[f.name] : undefined;
      let target;
      if (explicit !== undefined) {
        target = explicit;
      } else {
        const laggedWave = f.phaseLag !== 0
          ? clampedMinJerkWave(phase - f.phaseLag, { duty, dwellTop, dwellBottom, phaseBias: bOut.value })
          : wave;
        const drive = aOut.value * f.gain * laggedWave.value;
        if (f.type === 'scalar') {
          target = drive;
        } else if (f.type === 'vec3') {
          const ax = f.axis ?? new Vector3(0, 1, 0);
          target = ax.clone().multiplyScalar(drive);
        } else {
          const ax = f.axis ?? new Vector3(1, 0, 0);
          target = new Quaternion().setFromAxisAngle(ax, drive);
        }
      }
      if (f.type === 'scalar') {
        f.state = stepExactSpring(f.state, target, dt, f.config);
        followerMap[f.name] = { value: f.state.value, velocity: f.state.velocity };
      } else if (f.type === 'vec3') {
        f.state = stepExactSpringVec3(f.state, target, dt, f.config);
        followerMap[f.name] = { value: f.state.value.clone(), velocity: f.state.velocity.clone() };
      } else {
        f.state = stepExactSpringQuat(f.state, target, dt, f.config);
        followerMap[f.name] = { value: f.state.value.clone(), velocity: f.state.velocity.clone() };
      }
    }

    if (breathCfg.enabled) {
      breath = coupleBreathPhase(breath, dt, phase, {
        exertion: max(0, min(1, exOut.value)),
        arousal,
        ratio: breathCfg.ratio,
        coupling: breathCfg.coupling,
        phaseOffset: breathCfg.phaseOffset,
        cycleFrequency: max(0, fOut.value),
      });
    }

    return buildFrame(wave, fOut, aOut, bOut, followerMap);
  }

  function setTarget(targets = {}) {
    checkObjectOptions(targets, ['frequency', 'amplitude', 'phaseBias', 'exertion', 'arousal']);
    if (targets.frequency !== undefined) freqFilter.setTarget(nonnegative(targets.frequency, 'frequency'));
    if (targets.amplitude !== undefined) ampFilter.setTarget(finite(targets.amplitude, 'amplitude'));
    if (targets.phaseBias !== undefined) biasFilter.setTarget(finite(targets.phaseBias, 'phaseBias'));
    if (targets.exertion !== undefined) exertionFilter.setTarget(max(0, min(1, finite(targets.exertion, 'exertion'))));
    if (targets.arousal !== undefined) arousal = max(0, min(1, finite(targets.arousal, 'arousal')));
  }

  function reset(next = {}) {
    time = finite(next.time ?? 0, 'time');
    phase = wrap01(finite(next.phase ?? initPhase, 'phase'));
    totalCycles = phase;
    freqFilter.reset(nonnegative(next.frequency ?? initFreq, 'frequency'));
    ampFilter.reset(finite(next.amplitude ?? initAmp, 'amplitude'));
    biasFilter.reset(finite(next.phaseBias ?? initBias, 'phaseBias'));
    exertionFilter.reset(max(0, min(1, finite(next.exertion ?? breathCfg.exertion, 'exertion'))));
    arousal = max(0, min(1, finite(next.arousal ?? breathCfg.arousal, 'arousal')));
    for (const f of followerEntries) {
      f.state = {
        value: f.type === 'scalar' ? f.initialValue : f.initialValue.clone(),
        velocity: f.type === 'scalar' ? f.initialVelocity : f.initialVelocity.clone(),
      };
    }
    breath = breathCfg.enabled ? sampleBreathing(0, { exertion: exertionFilter.value, arousal }) : null;
  }

  function snapshot() {
    return {
      time,
      phase,
      totalCycles,
      arousal,
      freq: freqFilter.snapshot(),
      amp: ampFilter.snapshot(),
      bias: biasFilter.snapshot(),
      exertion: exertionFilter.snapshot(),
      breath: breath ? { ...breath } : null,
      followers: Object.fromEntries(followerEntries.map(f => [
        f.name,
        {
          value: f.type === 'scalar' ? f.state.value : f.state.value.toArray(),
          velocity: f.type === 'scalar' ? f.state.velocity : f.state.velocity.toArray(),
        },
      ])),
    };
  }

  function restore(snap) {
    time = finite(snap.time, 'snap.time');
    phase = wrap01(finite(snap.phase, 'snap.phase'));
    totalCycles = finite(snap.totalCycles ?? snap.phase, 'snap.totalCycles');
    arousal = max(0, min(1, finite(snap.arousal ?? 0, 'snap.arousal')));
    freqFilter.restore(snap.freq);
    ampFilter.restore(snap.amp);
    biasFilter.restore(snap.bias);
    exertionFilter.restore(snap.exertion);
    breath = snap.breath ? { ...snap.breath } : null;
    for (const [name, saved] of Object.entries(snap.followers ?? {})) {
      const f = followersByName.get(name);
      if (!f) continue;
      if (f.type === 'scalar') {
        f.state = { value: finite(saved.value, name), velocity: finite(saved.velocity, name) };
      } else if (f.type === 'vec3') {
        f.state = { value: new Vector3(...saved.value), velocity: new Vector3(...saved.velocity) };
      } else {
        f.state = { value: new Quaternion(...saved.value).normalize(), velocity: new Vector3(...saved.velocity) };
      }
    }
  }

  return {
    get time() { return time; },
    get phase() { return phase; },
    get breath() { return breath; },
    setTarget,
    step,
    reset,
    snapshot,
    restore,
  };
}
