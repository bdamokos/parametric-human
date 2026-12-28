import { Quaternion, Vector3 } from 'three';

export const DEG = Math.PI / 180;
export const X = Object.freeze(new Vector3(1, 0, 0));
export const Y = Object.freeze(new Vector3(0, 1, 0));
export const Z = Object.freeze(new Vector3(0, 0, 1));
export const DOWN = Object.freeze(new Vector3(0, -1, 0));
export const turn = (axis, radians) => new Quaternion().setFromAxisAngle(axis, radians);
export const worldPoint = object => object.getWorldPosition(new Vector3());
export const worldRotation = object => object.getWorldQuaternion(new Quaternion());

export function finite(value, label) {
  if (!Number.isFinite(value)) throw new TypeError('Expected a finite ' + label);
  return value;
}

export function positive(value, label) {
  if (finite(value, label) <= 0) throw new RangeError('Expected a positive ' + label);
  return value;
}

// Uniform acceleration in world axes, in metres per second squared.
export const EARTH_GRAVITY = 9.81;
export const GRAVITY_PRESETS = Object.freeze({
  earth: EARTH_GRAVITY, moon: .165 * EARTH_GRAVITY, mars: .38 * EARTH_GRAVITY,
  high: 2 * EARTH_GRAVITY, zero: 0, microgravity: 0,
});

export function resolveGravity(gravity = 'earth') {
  if (typeof gravity === 'string') {
    if (!Object.hasOwn(GRAVITY_PRESETS, gravity)) throw new RangeError('Unknown gravity preset: ' + gravity);
    gravity = GRAVITY_PRESETS[gravity];
  }
  const [x, y, z] = typeof gravity === 'number' ? [0, -gravity, 0]
    : Array.isArray(gravity) || ArrayBuffer.isView(gravity) ? gravity
    : [gravity?.x, gravity?.y, gravity?.z];
  if (![x, y, z].every(Number.isFinite) || (typeof gravity === 'number' && gravity < 0))
    throw new RangeError('Expected nonnegative gravity or three finite world components in m/s²');
  const magnitude = Math.hypot(x, y, z);
  if (!Number.isFinite(magnitude)) throw new RangeError('Gravity magnitude must be finite');
  const microgravity = magnitude < 1e-6;
  const vector = microgravity ? new Vector3() : new Vector3(x, y, z);
  return { vector, magnitude: microgravity ? 0 : magnitude, microgravity,
    earth: x === 0 && y === -EARTH_GRAVITY && z === 0 };
}

// Ground solvers use a fixed floor. Only the component into it gives traction.
export const floorGravity = vector => Math.max(0, -vector.y);
