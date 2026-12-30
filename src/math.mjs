import { Quaternion, Vector3 } from 'three';
import { EARTH_GRAVITY, GRAVITY_PRESETS, readGravity } from './shared/gravity-field.mjs';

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

export { EARTH_GRAVITY, GRAVITY_PRESETS };

export function resolveGravity(gravity) {
  const { field, ...rest } = readGravity(gravity);
  return { vector: new Vector3(...field), ...rest };
}

// Ground solvers use a fixed floor. Only the component into it gives traction.
export const floorGravity = vector => Math.max(0, -vector.y);
