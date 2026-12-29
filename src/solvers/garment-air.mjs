// What wind does to cloth that hangs. Only runs with a weather.
import { Vector3 } from 'three';

// Drops of 2 mm, the usual ones of steady rain, fall at 6.5 m/s (Gunn & Kinzer 1949).
export const DROP_SPEED = 6.5;

// The push of air on cloth of about 300 g/m² that it meets square on, as an
// acceleration: 1/2 · 1.2 kg/m³ · 1.1 / .3 kg/m² ≈ 2.2 per metre. Clothes
// on a body meet much of it at a slant or in the lee.
const PUSH = .32, MOST = 40;

// Wind against something that moves, in world axes, as an acceleration.
export function pushOfAir(wind, moving, out, push = PUSH, most = MOST) {
  out.subVectors(wind, moving);
  return out.multiplyScalar(push * out.length()).clampLength(0, most);
}

// The swing of a panel in the wind on an exact spring, so it does not depend
// on the frame rate.
export function airSpring(omega, damping) {
  const decay = damping * omega, rate = Math.sqrt(omega * omega - decay * decay), at = new Vector3(), speed = new Vector3(), off = new Vector3();
  return ({ dt, settle }, target) => {
    if (settle) {
      speed.setScalar(0);
      return at.copy(target);
    }
    if (!dt) return at;
    const e = Math.exp(-decay * dt), c = e * Math.cos(rate * dt), s = e * Math.sin(rate * dt) / rate;
    off.subVectors(at, target);
    at.copy(target).addScaledVector(off, c + decay * s).addScaledVector(speed, s);
    speed.multiplyScalar(c - decay * s).addScaledVector(off, -omega * omega * s);
    return at;
  };
}

// How far the free end of a panel `length` long swings out in a `push`, as a
// share of its length: the angle at which weight and wind balance.
export const swung = push => Math.sin(Math.atan(push / 9.81));

// Ripples that run down loose cloth, from -1 to 1. `down` is in metres and
// `beat` grows with time, faster in more wind.
export const ripple = (beat, down, place) => .6 * Math.sin(17 * down - 1.9 * beat + 4.1 * place) + .4 * Math.sin(29 * down - 3.1 * beat + 7.3 * place + 1.7);

// Folds that stand in cloth pulled tight by the wind, round a body: `turn` is the
// angle about it, and `beat` lets them wander. From -1 to 1. More folds than
// these would fall between the 7.5° columns that a skirt moves on.
export const furrows = (turn, beat, down) => .55 * Math.sin(5 * turn + 1.4 * Math.sin(.11 * beat) + 1.5 * down) + .45 * Math.sin(7 * turn - 1.1 * Math.sin(.17 * beat + 2) - 2.5 * down);
