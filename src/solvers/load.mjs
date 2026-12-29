// Quasi-static effort along a prescribed path. See docs/solvers.md.
import { resolveGravity } from './gravity.mjs';
import { add, cross, dot, finite, handSide, mul, norm, sub, triple, unit } from './vectors.mjs';
import { directionAt, motionPath, partVertices, pointAt } from './rigid-motion.mjs';

const bothHands = (f) => ({ left: f('left'), right: f('right') });
// Mathiowetz et al. (1985), tables 2, 3 and 5. Means in pounds-force,
// right then left. These are dynamometer / gauge maxima, not task limits.
const lb = 4.4482216152605;
const reference = (grip, tip, palmar) =>
  bothHands((s) => {
    const i = s === 'right' ? 0 : 1;
    return Object.freeze({ gripN: grip[i] * lb, tipN: tip[i] * lb, palmarN: palmar[i] * lb });
  });
export const strengthReferences = Object.freeze({
  women: Object.freeze(reference([62.8, 53.9], [11.3, 10.8], [16.3, 15.7])),
  men: Object.freeze(reference([104.3, 93.1], [17.0, 16.4], [23.4, 23.0])),
});

// Starting scenarios for missing measurements. A material coefficient
// refers to the contact surface, independently of the bulk density.
export const frictionPresets = Object.freeze({ smooth: 0.3, standard: 0.5, aluminium: 0.6, rubber: 0.9 });
export const hardwarePresets = Object.freeze({
  hinge: Object.freeze({ resistanceNm: 0.1, breakawayNm: 0.15 }),
  rotor: Object.freeze({ resistanceNm: 0.08, breakawayNm: 0.14 }),
  linear: Object.freeze({ resistanceN: 4, breakawayN: 6 }),
  waypoints: Object.freeze({ resistanceN: 4, breakawayN: 6, resistanceNm: 0.1, breakawayNm: 0.15 }),
});

function checkKeys(object, keys, label) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) throw TypeError('Expected ' + label);
  for (const k of Object.keys(object)) if (!keys.includes(k)) throw RangeError('Unknown ' + label + ' ' + k);
}
function range(x, name, max = Infinity) {
  if (finite(x, name) < 0 || x > max) throw RangeError('Invalid ' + name);
  return x;
}
function volume(p) {
  if (p.half) return 8 * p.half[0] * p.half[1] * p.half[2];
  const n = p.sides ?? 3;
  return p.height * p.radius ** 2 * (p.type === 'prism' ? (n * Math.sin((2 * Math.PI) / n)) / 2 : Math.PI);
}

export function gripStrength(values = {}) {
  checkKeys(values, ['reference', 'workingFraction', 'holdFraction', 'left', 'right'], 'strength');
  const name = values.reference ?? 'women';
  if (!Object.hasOwn(strengthReferences, name)) throw RangeError('Unknown strength reference');
  const workingFraction = range(values.workingFraction ?? 0.2, 'workingFraction', 1);
  const holdFraction = range(
    values.holdFraction ?? Math.min(workingFraction, 0.12),
    'holdFraction',
    workingFraction,
  );
  const maxima = bothHands((side) => {
    const input = values[side] ?? {};
    checkKeys(input, ['gripN', 'tipN', 'palmarN', 'pushN'], 'hand strength');
    const result = { ...strengthReferences[name][side], ...input };
    for (const key of Object.keys(result)) range(result[key], key);
    return result;
  });
  const limits = (fraction) =>
    bothHands((side) => Object.fromEntries(Object.entries(maxima[side]).map(([k, v]) => [k, v * fraction])));
  return {
    reference: name,
    maxima,
    workingFraction,
    holdFraction,
    working: limits(workingFraction),
    hold: limits(holdFraction),
  };
}

function loadSettings(input, parts, type, path, strength) {
  const { edges } = path;
  for (const part of parts) partVertices(part);
  if (!parts.length && input.massKg == null) throw RangeError('Supply parts or massKg');
  const rotating = edges.some((e) => e.angle > 0),
    translating = edges.some((e) => e.travel > 0);
  const preset = type === 'linear' && rotating ? hardwarePresets.waypoints : hardwarePresets[type];
  checkKeys(
    input,
    [
      'massKg',
      'densityKgM3',
      'centerOfMass',
      'surface',
      'friction',
      'resistanceNm',
      'breakawayNm',
      'resistanceN',
      'breakawayN',
      'staticSupportNm',
      'staticSupportN',
    ],
    'load',
  );
  const surface = input.surface ?? 'standard';
  if (!Object.hasOwn(frictionPresets, surface)) throw RangeError('Unknown contact surface');
  const densityKgM3 = range(input.densityKgM3 ?? 450, 'densityKgM3');
  const volumes = parts.map(volume),
    total = volumes.reduce((a, b) => a + b, 0);
  const centroid = parts.reduce((c, p, i) => add(c, mul(p.center ?? [0, 0, 0], volumes[i] / total)), [0, 0, 0]);
  const settings = {
    surface,
    friction: range(input.friction ?? frictionPresets[surface], 'friction'),
    densityKgM3,
    massKg: range(input.massKg ?? densityKgM3 * total, 'massKg'),
    centerOfMass: triple(input.centerOfMass ?? centroid, 'centerOfMass'),
    supplied: Object.keys(input),
    strength: gripStrength(strength),
  };
  for (const suffix of ['Nm', 'N']) {
    const run = 'resistance' + suffix,
      start = 'breakaway' + suffix,
      stop = 'staticSupport' + suffix;
    const enabled = suffix === 'Nm' ? rotating : translating;
    settings[run] = range(input[run] ?? (enabled ? (preset[run] ?? 0) : 0), run);
    const initial = enabled && input[run] == null ? preset[start] : undefined;
    settings[start] = range(input[start] ?? initial ?? settings[run], start);
    if (settings[start] < settings[run]) throw RangeError(start + ' below running resistance');
    settings[stop] = range(input[stop] ?? 0, stop);
    if (!enabled && (settings[start] || settings[stop]))
      throw RangeError('No matching path component for resistance in ' + suffix);
  }
  return settings;
}

// Local geometry travels with the body. Project each contact at its own
// lever arm. Opposed pads can unload independently but cannot pull.
function prepareContacts(contacts) {
  const seen = new Set();
  return contacts.map(({ side, kind, pads, point, normal }) => {
    handSide(side);
    if (seen.has(side)) throw RangeError('Duplicate contact for ' + side);
    seen.add(side);
    const faces = pads ?? [{ point, normal, digit: 'palm' }];
    const digits = new Set(faces.map((p) => p.digit));
    const valid = pads
      ? ['gripN', 'palmarN', 'tipN'].includes(kind) &&
        digits.has('thumb') &&
        digits.has('index') &&
        digits.size === (kind === 'tipN' ? 2 : 5) &&
        digits.size === faces.length &&
        faces.every((p) => ['thumb', 'index', 'middle', 'ring', 'pinky'].includes(p.digit))
      : !kind;
    if (!valid) throw RangeError('Expected a solved grip or palm contact');
    return {
      side,
      kind: kind ?? 'pushN',
      faces: faces.map((p) => ({
        point: triple(p.point, 'contact point'),
        inward: mul(unit(triple(p.normal, 'contact normal')), -1),
        share: p.digit === 'palm' || p.digit === 'thumb' ? 1 : 1 / (faces.length - 1),
      })),
    };
  });
}
// Maximise signed virtual work per unit force in a one-sided Coulomb
// cone. The optimal direction is the path tangent if inside the cone,
// otherwise its nearest boundary. A pad can unload, never pull.
function projection(v, n, mu) {
  const normal = dot(v, n),
    shear = norm(sub(v, mul(n, normal)));
  if (normal >= 0 && shear <= mu * normal) return norm(v);
  return Math.max(0, (normal + mu * shear) / Math.hypot(1, mu));
}

function support({ side, kind, faces }, transform, velocity, limits, mu) {
  const limitN = limits[side][kind];
  if (limitN == null) throw RangeError('Supply pushN for palm contact');
  let available = 0,
    direct = 0;
  for (const face of faces) {
    const v = velocity(pointAt(transform, face.point));
    const n = directionAt(transform, face.inward);
    available += limitN * face.share * projection(v, n, mu);
    direct += limitN * face.share * Math.max(0, dot(v, n));
  }
  return { side, kind, limitN, available, direct };
}

// Signed virtual work per radian (or per metre for pure translation).
// Positive gravity assists motion. Negative effort calls for braking.
function evaluate(edge, transform, settings, contacts, mode, t, field) {
  const { strength, centerOfMass, massKg, friction } = settings;
  const scale = edge.angle || edge.travel;
  const translation = mul(edge.translation, 1 / scale);
  const velocity = (p) =>
    edge.axis ? add(translation, cross(edge.axis, sub(p, transform.position))) : translation;
  const travel = velocity(pointAt(transform, centerOfMass));
  const gravity = field ? massKg * dot(field, travel) : -9.80665 * massKg * travel[1];
  const hold = mode === 'hold';
  const prefix = hold ? 'staticSupport' : mode === 'start' ? 'breakaway' : 'resistance';
  const loss = (edge.angle * settings[prefix + 'Nm'] + edge.travel * settings[prefix + 'N']) / scale;
  const resistance = hold ? Math.sign(gravity) * Math.min(Math.abs(gravity), loss) : loss;
  // At balance, roundoff in the rotated lever arm must not turn
  // a zero-capacity hand into a spurious peak utilisation.
  const effort = Math.abs(resistance - gravity) < 1e-12 ? 0 : resistance - gravity;
  const required = Math.abs(effort);
  const v = (p) => mul(velocity(p), effort < 0 ? -1 : 1);
  const hands = contacts.map((c) => support(c, transform, v, hold ? strength.hold : strength.working, friction));
  const sum = (k) => hands.reduce((s, h) => s + h[k], 0);
  const available = sum('available'),
    direct = sum('direct'),
    margin = available - required;
  const status = margin < -1e-9 ? 'over-limit' : required > direct + 1e-9 ? 'friction-dependent' : 'within-limit';
  return {
    t,
    mode,
    unit: edge.angle ? 'Nm' : 'N',
    gravity,
    resistance,
    effort,
    required,
    available,
    direct,
    margin,
    status,
    hands,
    utilization: required === 0 ? 0 : available > 0 ? required / available : null,
  };
}

// Include both tangents at each waypoint and breakaway at every rotor
// detent. A caller can request a particular phase at any point with at().
export function assessLoad({ motion, parts = [], load = {}, strength = {}, contacts = [], steps = 32, gravity }) {
  if (!Number.isInteger(steps) || steps < 1 || steps > 10000)
    throw RangeError('Expected 1–10000 steps per segment');
  const path = motionPath(motion);
  const settings = loadSettings(load, parts, motion.type, path, strength);
  const hands = prepareContacts(contacts), resolved = resolveGravity(gravity);
  const field = resolved.earth ? null : resolved.vector.toArray();
  const { edges, detents } = path;
  const sample = (i, u, mode) => evaluate(edges[i], edges[i].at(u), settings, hands, mode, (i + u) / edges.length, field);
  function at(t, mode) {
    if (finite(t, 'fraction') < 0 || t > 1) throw RangeError('Fraction outside path');
    mode ??= t === 0 || (t < 1 && detents.some((d) => Math.abs(d - t) < 1e-10)) ? 'start' : 'moving';
    if (!['start', 'moving', 'hold'].includes(mode)) throw RangeError('Unknown load phase');
    const index = Math.min(edges.length - 1, Math.floor(t * edges.length));
    return sample(index, t * edges.length - index, mode);
  }
  const loads = [];
  for (let i = 0; i < edges.length; i++) {
    if (i === 0) loads.push(sample(i, 0, 'start'));
    for (let j = 0; j <= steps; j++) loads.push(sample(i, j / steps, 'moving'));
  }
  for (const t of detents) loads.push(at(t, 'start'));
  loads.sort((a, b) => a.t - b.t);
  const firstOverload = loads.find((s) => s.status === 'over-limit') ?? null;
  const peak = loads.reduce((a, b) => ((a.utilization ?? Infinity) >= (b.utilization ?? Infinity) ? a : b));
  const status = firstOverload
    ? 'over-limit'
    : loads.some((s) => s.status === 'friction-dependent')
      ? 'friction-dependent'
      : 'within-limit';
  return { settings, status, peak, firstOverload, loads, at };
}
