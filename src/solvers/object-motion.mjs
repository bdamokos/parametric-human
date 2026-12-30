// The part and its holder share a transform except on a return stroke.
// Distances in metres, angles in the input in degrees. No accumulated state.
import { Quaternion, Vector3 } from 'three';
import { checkObjectFields } from '../shared/object-fields.mjs';
import { partVertices } from './rigid-motion.mjs';
import { sipPath } from './rim.mjs';
import { handBite } from './hand-bite.mjs';
import { mealPath } from './meal-motion.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { clamp, DEG, finite, positive, triple, unit } from './vectors.mjs';

export const vec = a => new Vector3().fromArray(a);
export const ease = x => {
  const u = clamp(x, 0, 1);
  return Math.min(1, u * u * u * (10 + u * (6 * u - 15)));
};
const zero = [0, 0, 0];

export function readObject(object, hand = 'right') {
  checkObjectFields(object);
  const { massKg, handles, motion } = object;
  // Contact geometry works in radians. All angles on an object are degrees.
  const parts = object.parts.map(p => p.yaw === undefined ? p : { ...p, yaw: finite(p.yaw, 'yaw') * DEG });
  positive(massKg, 'massKg');
  const ids = new Map();
  let baseY = Infinity;
  for (const part of parts) {
    if (typeof part.id !== 'string' || !part.id || ids.has(part.id)) throw RangeError('Expected unique part ids');
    const vertices = partVertices(part);
    // A carried vessel rests on its body even when only the lid turns.
    if (!part.fixed || motion.carry || handles.some(h => h.part === part.id))
      for (const [, y] of vertices) baseY = Math.min(baseY, y);
    ids.set(part.id, part);
  }
  const grips = handles.map(({ part, ...spec }) => ({ ...spec, part: ids.get(part) }));
  // Two hands on the same rail use the same local X axis. Changing the
  // working hand swaps the purchases without crossing the forearms.
  if (grips[0].part.horizontal && grips[0].part === grips[1]?.part) {
    const [a, b] = grips.map(g => finite(g.offset ?? 0, 'offset'));
    if (a === b) throw RangeError('Give the two handles on the rail different offsets');
    if (hand === 'right' ? a > b : a < b) grips.reverse();
  }
  if (grips[0].part.fixed) throw RangeError('First handle must move');
  const weight = clamp(massKg / 2, 0, 1);
  const path = motion.type === 'turn' ? turns(motion, grips)
    : motion.type === 'sip' ? sipPath(motion, parts, weight, ease)
    : motion.handheld ? handBite(motion, parts.find(p => p.bite), hand, ease)
    : ['cut', 'bite'].includes(motion.type) ? mealPath(motion, hand, ease)
    : route(motion, weight, hand, parts.find(p => p.liquid)?.liquid.fill);
  const carry = vec(triple(motion.carry ?? zero, 'carry'));
  return { parts, grips, massKg, weight, carry, baseY, ...path };
}

function turns({ axis, angleDeg, strokeDeg, torqueNm = 0, rise = 0, pitch = 0, returnSeconds = 0, seed }, grips) {
  const up = vec(unit(triple(axis, 'turn axis')));
  const travel = finite(angleDeg, 'angleDeg') * DEG;
  const count = Math.ceil(positive(Math.abs(angleDeg), 'angular travel') / positive(strokeDeg ?? Math.abs(angleDeg), 'strokeDeg'));
  if (count === 1 && Math.abs(angleDeg) > 180)
    throw RangeError('Turn too large for one grip. Use strokeDeg to split the turn on a round handle');
  if (count > 64) throw RangeError('Too many return strokes');
  if (count > 1) for (const { part, style } of grips) {
    if (part.fixed) continue;
    if (!['wrap', 'cap'].includes(style) || part.horizontal || Math.abs(up.y) < .999999 || vec(part.center ?? zero).cross(up).length() > .00001)
      throw RangeError('Return strokes require a coaxial round handle');
  }
  if (finite(torqueNm, 'torqueNm') < 0 || finite(rise, 'rise') < 0) throw RangeError('Negative resistance or lift');
  const effort = clamp(torqueNm / 1.5, 0, 1);
  const threaded = finite(pitch, 'pitch') !== 0;
  const lid = threaded && rise > 0 && grips.some(({ part, style }) => !part.fixed && style === 'cap' && part.radius >= .02);
  const liftLead = lid ? .09 : 0;
  const varied = threaded && count > 1 && seed !== undefined;
  const key = keyOf(seed);
  // Use the full first stroke against the seal. Divide the unused
  // travel between later strokes, leaving a short last turn.
  const step = varied ? Math.sign(travel) * strokeDeg * DEG : travel / count;
  const shares = Array.from({ length: count }, (_, i) => !i ? 0
    : i === count - 1 ? 2 : (i % 2 ? .15 : .95) + draw(key, i));
  const spare = (count * step - travel) / (shares.reduce((a, b) => a + b) || 1);
  const drive = .26 + Math.abs(step) * .35 + effort * (threaded ? .46 : .15);
  const reset = threaded ? .56 : .55, start = varied ? .12 * effort : .12 + .38 * effort;
  const resistance = .16 * effort;
  const seal = drive + (lid ? .15 * effort : 0);
  const firstTurn = seal + resistance;
  // The seal takes the load once. As the lid frees, each following
  // stroke needs less time and less counterpressure from the other hand.
  let end = 0, turned = 0;
  const strokes = Array.from({ length: count }, (_, i) => {
    const begin = end, before = turned;
    const angle = varied ? step - shares[i] * spare : step;
    turned += angle;
    const load = i === 0 ? effort : effort * .32 * (1 - i / count);
    const length = i === 0 ? firstTurn : varied
      ? (.16 + Math.abs(angle) * .30 + .46 * load) * (i === count - 1 ? .84 : .94 + .16 * draw(key, i, 1))
      : drive - (threaded ? .46 * (effort - load) : 0);
    // Curl back into the next stroke without waiting at the start angle.
    // Leave time for the pads to clear the skirt even on a short stroke.
    const backTime = varied ? .39 + .06 * draw(key, i, 2) : reset;
    end = begin + length + (i < count - 1 ? backTime : 0);
    return { begin, before, angle, length, backTime, load };
  });
  const duration = start + end + (rise ? .5 : 0) + (returnSeconds ? .14 + positive(returnSeconds, 'returnSeconds') : 0);
  if (returnSeconds && (rise || count > 1)) throw RangeError('Spring return requires a single turn');
  const spread = threaded ? .76 : .53;
  return {
    duration, effort, step, varied,
    checkpoints: [0, start, start + firstTurn, ...(lid && count > 1 ? [start + end] : []), duration],
    at(t) {
      const elapsed = clamp(t - start, 0, end);
      const i = strokes.findLastIndex(s => s.begin <= elapsed);
      const { begin, before, angle: arc, length, backTime, load } = strokes[i], u = elapsed - begin;
      const wind = ease(u / length), back = (u - length) / backTime;
      const open = i === count - 1 ? 0 : spread * ease(back / .40) * ease((1 - back) / .40);
      const spring = returnSeconds ? ease((t - duration + returnSeconds) / returnSeconds) : 0;
      const stroke = (wind - ease((back - .06) / .88) - spring) * arc / step;
      const angle = before + (wind - spring) * arc;
      // Begin taking the lid's weight during the last degrees of the turn.
      // The easing ramp keeps the early lift within the thread clearance.
      const lifted = ease((t - start - end + liftLead) / (.5 + liftLead));
      const offset = up.clone().multiplyScalar(pitch * angle / (2 * Math.PI) + rise * lifted);
      const force = i === 0 ? load * ease((t + .08) / (varied ? start + .08 : start)) * (1 - ease(u / seal))
        : load * ease(wind / .3) * ease((1 - wind) / .7);
      // The supporting hand starts to unwind while the other is still
      // turning. Both ends of the cycle meet at the same bearing.
      const counter = varied ? Math.sin(2 * Math.PI * u / (length + backTime))
        * ease(elapsed / .24) * ease((end - elapsed) / .3) : 0;
      return { offset, rotation: new Quaternion().setFromAxisAngle(up, angle), angle, lifted,
        handRotation: new Quaternion().setFromAxisAngle(up, stroke * step), open, stroke,
        returning: open / spread, counter,
        effort: force };
    },
  };
}

function route({ type, poses, mirror, ink, start: initial = zero }, weight, hand, fill) {
  if (type !== 'path' || !Array.isArray(poses) || !poses.length) throw TypeError('Expected turn or path with poses');
  let duration = 0;
  let offset = vec(triple(initial, 'initial offset')), rotation = new Quaternion();
  if (mirror && hand === 'left') offset.x *= -1;
  const segments = poses.map((key, index) => {
    const start = duration, from = offset, before = rotation, filled = fill;
    offset = vec(triple(key.offset ?? zero, 'offset'));
    const r = key.rotation ?? [0, 0, 0, 1];
    if (!Array.isArray(r) || r.length !== 4 || ![...r].every(Number.isFinite) || !(Math.hypot(...r) > 1e-8))
      throw RangeError('Expected a nonzero xyzw rotation');
    rotation = new Quaternion().fromArray(r).normalize();
    if (mirror && hand === 'left') {
      offset.x *= -1;
      rotation.y *= -1;
      rotation.z *= -1;
    }
    fill = key.fill ?? filled;
    if (fill !== undefined && (!(fill >= 0 && fill <= 1) || !Number.isFinite(filled))) throw RangeError('Expected fill between 0 and 1');
    const seconds = positive(key.seconds ?? (.22 + from.distanceTo(offset) * 1.7 + before.angleTo(rotation) * .28) * (1 + .6 * weight), 'seconds');
    duration += seconds;
    return { start, seconds, from, before, offset, rotation, filled, fill, pour: key.pour, index };
  });
  return {
    duration, checkpoints: [0, ...segments.flatMap(s => [s.start + s.seconds / 2, s.start + s.seconds])],
    at(t) {
      const s = segments.find(s => t < s.start + s.seconds) ?? segments.at(-1);
      const progress = (t - s.start) / s.seconds;
      const u = ink && !s.from.y && !s.offset.y ? clamp(progress, 0, 1) : ease(progress);
      const draining = s.pour ? ease(((t - s.start) / s.seconds - .55) / .45) : u;
      return { fill: s.fill == null ? undefined : s.filled + (s.fill - s.filled) * draining,
        stream: s.pour ? 4 * draining * (1 - draining) : 0, segment: s.index, progress: u,
        offset: s.from.clone().lerp(s.offset, u), rotation: s.before.clone().slerp(s.rotation, u) };
    },
  };
}
