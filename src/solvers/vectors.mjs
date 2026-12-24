export const DEG = Math.PI / 180;
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const mix = (a, b, t) => add(a, mul(sub(b, a), t));
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => Math.sqrt(dot(a, a));
export const distance = (a, b) => norm(sub(a, b));
export const unit = (a) => {
  const d = norm(a);
  if (!(d > 1e-10) || !Number.isFinite(d)) throw new RangeError('Expected a finite nonzero direction');
  return mul(a, 1 / d);
};
export function rotate([x, y, z], yaw) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  return [c * x + s * z, y, c * z - s * x];
}
export function finite(value, name) {
  if (!Number.isFinite(value)) throw TypeError('Expected finite ' + name);
  return value;
}
// Smooth step from 0 at 0 to 1 at 1.
export const smoothstep = x => {
  const u = clamp(x, 0, 1);
  return u * u * (3 - 2 * u);
};
// Throws for names that a function doesn't take, with the ones it does.
export function known(given, legal, label) {
  for (const name of Object.keys(given)) if (!legal.includes(name)) throw RangeError(`${label} doesn't take "${name}". It takes ${legal.join(', ')}.`);
}
export function triple(v, label) {
  if (!Array.isArray(v) || v.length !== 3 || ![v[0], v[1], v[2]].every(Number.isFinite))
    throw TypeError('Expected ' + label + ' as three finite coordinates');
  return v.slice();
}

export function positive(x, name) {
  if (!(finite(x, name) > 0)) throw RangeError('Expected positive ' + name);
  return x;
}
export function handSide(side) {
  if (side !== 'left' && side !== 'right') throw RangeError('Expected left or right hand');
  return side;
}
