// The part and its holder share a transform except on a return stroke.
// Distances in metres, angles in the input in degrees. No accumulated state.
import { Quaternion, Vector3 } from 'three';
import { partVertices } from './rigid-motion.mjs';
import { clamp, DEG, finite, positive, triple, unit } from './vectors.mjs';

export const vec = a => new Vector3().fromArray(a);
export const ease = x => {
  const u = clamp(x, 0, 1);
  return Math.min(1, u * u * u * (10 + u * (6 * u - 15)));
};
const zero = [0, 0, 0];

export function readObject({ massKg, parts, handles, motion }) {
  positive(massKg, 'massKg');
  if (!Array.isArray(parts) || !parts.length) throw TypeError('Expected object parts');
  const ids = new Map();
  for (const part of parts) {
    if (typeof part.id !== 'string' || !part.id || ids.has(part.id)) throw RangeError('Expected unique part ids');
    partVertices(part);
    ids.set(part.id, part);
  }
  if (!Array.isArray(handles) || ![1, 2].includes(handles.length)) throw RangeError('Expected one or two handles');
  const grips = handles.map(({ part, ...spec }) => {
    if (!ids.has(part)) throw RangeError('Unknown handle part ' + part);
    return { ...spec, part: ids.get(part) };
  });
  if (grips[0].part.fixed) throw RangeError('First handle must move');
  const weight = clamp(massKg / 2, 0, 1);
  const path = motion.type === 'turn' ? turns(motion, grips) : route(motion, weight);
  const carry = vec(triple(motion.carry ?? zero, 'carry'));
  return { grips, weight, carry, ...path };
}

function turns({ axis, angleDeg, strokeDeg, torqueNm = 0, rise = 0 }, grips) {
  const up = vec(unit(triple(axis, 'turn axis')));
  const travel = finite(angleDeg, 'angleDeg') * DEG;
  const count = Math.ceil(positive(Math.abs(angleDeg), 'angular travel') / positive(strokeDeg ?? Math.abs(angleDeg), 'strokeDeg'));
  if (count > 64) throw RangeError('Too many return strokes');
  if (count > 1) for (const { part, style } of grips) {
    if (part.fixed) continue;
    if (style !== 'wrap' || part.horizontal || Math.abs(up.y) < .999999 || vec(part.center ?? zero).cross(up).length() > .00001)
      throw RangeError('Return strokes require a coaxial round handle');
  }
  if (finite(torqueNm, 'torqueNm') < 0 || finite(rise, 'rise') < 0) throw RangeError('Negative resistance or lift');
  const effort = clamp(torqueNm / 1.5, 0, 1);
  const step = travel / count, drive = .26 + Math.abs(step) * .35 + effort * .15;
  const reset = .55, period = drive + reset, start = .12 + .38 * effort;
  const resistance = .16 * effort;
  const end = count * period - reset + resistance, duration = start + end + (rise ? .5 : 0);
  return {
    duration, effort, step, checkpoints: [0, start, start + drive + resistance, duration],
    at(t) {
      const elapsed = clamp(t - start, 0, end);
      const i = Math.min(count - 1, Math.floor(Math.max(0, elapsed - resistance) / period));
      const length = i ? drive : drive + resistance, u = elapsed - i * period - (i ? resistance : 0);
      const wind = ease(u / length), back = (u - length) / reset;
      const open = .53 * ease(back / .32) * ease((1 - back) / .32);
      const stroke = wind - ease((back - .25) / .5);
      const offset = up.clone().multiplyScalar(rise * ease((t - start - end) / .5));
      const angle = (i + wind) * step;
      return { offset, rotation: new Quaternion().setFromAxisAngle(up, angle), angle,
        handRotation: new Quaternion().setFromAxisAngle(up, stroke * step), open, stroke,
        effort: effort * ease((t + .08) / start) * (1 - ease(elapsed / drive)) };
    },
  };
}

function route({ type, poses }, weight) {
  if (type !== 'path' || !Array.isArray(poses) || !poses.length) throw TypeError('Expected turn or path with poses');
  let duration = 0;
  let offset = new Vector3(), rotation = new Quaternion();
  const segments = poses.map(key => {
    const start = duration, from = offset, before = rotation;
    offset = vec(triple(key.offset ?? zero, 'offset'));
    const r = key.rotation ?? [0, 0, 0, 1];
    if (!Array.isArray(r) || r.length !== 4 || ![...r].every(Number.isFinite) || !(Math.hypot(...r) > 1e-8))
      throw RangeError('Expected a nonzero xyzw rotation');
    rotation = new Quaternion().fromArray(r).normalize();
    const seconds = positive(key.seconds ?? (.22 + from.distanceTo(offset) * 1.7 + before.angleTo(rotation) * .28) * (1 + .6 * weight), 'seconds');
    duration += seconds;
    return { start, seconds, from, before, offset, rotation };
  });
  return {
    duration, checkpoints: [0, ...segments.flatMap(s => [s.start + s.seconds / 2, s.start + s.seconds])],
    at(t) {
      const s = segments.find(s => t < s.start + s.seconds) ?? segments.at(-1);
      const u = ease((t - s.start) / s.seconds);
      return { offset: s.from.clone().lerp(s.offset, u), rotation: s.before.clone().slerp(s.rotation, u) };
    },
  };
}
