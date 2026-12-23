// Living bodies never hold quite still and never repeat a movement exactly.
// Every sample here is a pure function of a seed and a time or step index, so
// frames can be drawn in any order and agree on any machine. Sources and
// measured ranges: docs/life.md.
import { sin } from './exact-math.mjs';

function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Integer hashing and + − × ÷ only: the same bits in every engine.
function keyOf(seed, channel = 0) {
  let key = 2166136261;
  for (const c of String(seed)) key = Math.imul(key ^ c.codePointAt(0), 16777619);
  return Math.imul(key ^ Math.imul(channel + 1, 0x85ebca77), 0x9e3779b1);
}
// Uniform in 0–1, addressed by slot.
function draw(key, slot, octave = 0) {
  let a = key ^ Math.imul(slot, 0x9e3779b1) ^ Math.imul(octave + 1, 0xc2b2ae35);
  a = Math.imul(a ^ a >>> 16, 0x7feb352d);
  a = Math.imul(a ^ a >>> 15, 0x846ca68b);
  return ((a ^ a >>> 16) >>> 0) / 4294967296;
}

// One number from 0 to 1 that belongs to a seed and never changes.
export const seededShare = (seed, channel = 0) => draw(keyOf(seed, channel), 0);

// One octave: a cubic B-spline through random heights, `rate` of them per
// second. Position, speed and acceleration are continuous. Unit variance.
const UNIT = 3.4641016151377544 / .6923436;
function octave(t, rate, key, index, out, gain) {
  // Shift each octave, so that their knots never line up.
  const x = t * rate + .381966 * (index + 1), i = Math.floor(x), u = x - i, w = 1 - u, g = gain * UNIT / 6;
  const a = draw(key, i - 1, index) - .5, b = draw(key, i, index) - .5;
  const c = draw(key, i + 1, index) - .5, d = draw(key, i + 2, index) - .5;
  out[0] += g * (a * w * w * w + b * (3 * u * u * u - 6 * u * u + 4) + c * (3 * w * w * w - 6 * w * w + 4) + d * u * u * u);
  out[1] += 3 * g * rate * (-a * w * w + b * (3 * u * u - 4 * u) - c * (3 * w * w - 4 * w) + d * u * u);
  out[2] += 6 * g * rate * rate * (a * w + b * (3 * u - 2) + c * (3 * w - 2) + d * u);
}

// Sum of octaves from `slowest` upwards, one gain each: [x, x', x''].
function spectrum(t, key, slowest, gains, fastest = Infinity) {
  const out = [0, 0, 0];
  let rate = slowest;
  for (let k = 0; k < gains.length && rate <= fastest; k++, rate *= 2) if (gains[k]) octave(t, rate, key, k, out, gains[k]);
  return out;
}

// General 1/f noise of unit variance. `fall` is how much each octave shrinks
// against the one below: 1 is pink, 0.71 is brown-like, 1.41 is white.
export function sampleMotorNoise(t, { seed = 0, channel = 0, slowest = .05, fastest = 3.2, fall = 1 } = {}) {
  finite(t);
  if (!(slowest > 0 && fastest >= slowest && fall > 0)) throw RangeError('Expected a rising range of rates');
  const gains = [];
  let sum = 0;
  for (let rate = slowest, g = 1; rate <= fastest * 1.0001 && gains.length < 24; rate *= 2, g *= fall) {
    gains.push(g);
    sum += g * g;
  }
  const [value, velocity, acceleration] = spectrum(t, keyOf(seed, channel), slowest, gains), unit = 1 / Math.sqrt(sum);
  return { value: value * unit, velocity: velocity * unit, acceleration: acceleration * unit };
}

// Quiet standing. Gains in millimetres per octave of the centre of mass, from
// 0.025 Hz up, fitted to force-plate recordings of healthy young adults.
const FORWARD = [1.8, 1.9, 2, 2.05, 2, 1.65, 1.05, .21, .015];
const ACROSS = [.35, .44, .62, .9, 1.35, 1.22, .68, .15, .01];
// The body topples like an inverted pendulum: the feet push ahead of the
// centre of mass to turn it round. Gravity over effective height, in s⁻².
const TOPPLE = 9;

export function samplePosturalSway(t, { seed = 0, amount = 1, fastest = Infinity } = {}) {
  finite(t);
  const person = keyOf(seed, 0), size = finite(amount) * .001;
  // People differ. Stay between the lower and the upper quartile.
  const a = size * (.75 + .5 * draw(person, 1)), b = size * (.72 + .6 * draw(person, 2));
  const z = spectrum(t, keyOf(seed, 1), .025, FORWARD, fastest), x = spectrum(t, keyOf(seed, 2), .025, ACROSS, fastest);
  return { x: b * x[0], z: a * z[0],
    pressure: { x: b * (x[0] - x[2] / TOPPLE), z: a * (z[0] - z[2] / TOPPLE) } };
}

// Nobody stands on both legs evenly for long. One change of stance per slot,
// at an irregular moment, mostly from one leg to the other. `load` runs from
// −1 (right leg) to 1 (left leg). `restlessness` 1 changes every 20 s. Above
// 8 one change would run into the next, so it goes no higher. `habit` favours
// one leg, from −1 to 1: the other one takes less weight.
// `moving` rises to 1 halfway through a full transfer.
const quintic = x => x * x * x * (10 + x * (6 * x - 15));
export function sampleStance(t, { seed = 0, restlessness = 1.8, habit = 0 } = {}) {
  if (!(finite(restlessness) >= 0)) throw RangeError('Expected restlessness of 0 or more');
  if (!(Math.abs(finite(habit)) <= 1)) throw RangeError('Expected habit from -1 to 1');
  const key = keyOf(seed, 3), start = draw(key, 0, 9) < .5 ? 1 : -1;
  const rest = k => {
    const amount = draw(key, k, 1), stays = draw(key, k, 2) < .18;
    const load = start * (k & 1 ? -1 : 1) * (stays ? -.25 * amount : .4 + .6 * amount);
    return load * habit < 0 ? load * (1 - Math.abs(habit)) : load;
  };
  if (!restlessness) return { load: rest(0), moving: 0 };
  const period = 20 / Math.min(8, restlessness), slot = finite(t) / period, k = Math.floor(slot);
  const from = rest(k - 1), to = rest(k), far = Math.abs(to - from) / 2;
  // A change ends before the next one starts.
  const seconds = Math.min(period, 1.1 + .9 * far + 1.1 * draw(key, k, 3));
  const at = Math.min(period - seconds, (.05 + .7 * draw(key, k, 4)) * period), u = clamp((t - k * period - at) / seconds, 0, 1);
  return { load: from + (to - from) * quintic(u), moving: 16 * Math.min(1, 1.5 * far) * u * u * (1 - u) * (1 - u) };
}

// A hand held in the air. Slow drift, corrections at 2–4 Hz and the 8–10 Hz
// physiological tremor, as offsets in metres and radians. Resting the elbow or
// the hand on something (`support` 1) removes most of the drift.
export function sampleHandTremor(t, { seed = 0, side = 'r', load = 0, support = 0, amount = 1 } = {}) {
  finite(t);
  const mass = clamp(finite(load), 0, 5), free = 1 - .8 * clamp(finite(support), 0, 1), base = side === 'l' ? 20 : 40;
  const effort = finite(amount) * (1 + .35 * mass);
  // A heavier hand swings more slowly.
  const beat = (9.4 - .5 * mass) * (.95 + .1 * draw(keyOf(seed, base), 0));
  const channel = k => {
    const key = keyOf(seed, base + 1 + k);
    const [slow] = spectrum(t, key, .1, [.62, .62, .5, .3, .16, .08]);
    const [phase] = spectrum(t, key ^ 0x5bd1e995, .4, [1, 1]), [swell] = spectrum(t, key ^ 0x1b873593, .2, [.25, .25]);
    return [slow * free, (1 + swell) * sin(6.283185307179586 * (beat * t + draw(key, 1)) + phase)];
  };
  const position = [], rotation = [];
  for (let k = 0; k < 3; k++) {
    const [slow, fast] = channel(k), [turn, shake] = channel(k + 3);
    position.push(effort * ((k === 1 ? .0011 : .0009) * slow + .00009 * fast));
    rotation.push(effort * (.0045 * turn + .0006 * shake));
  }
  return { position, rotation };
}

// Healthy walking varies by about two per cent from stride to stride, and a
// slow stride tends to be followed by another one for hundreds of strides.
// Fractions of the mean step, except `yaw` in degrees.
export function sampleGait(step, { seed = 0, amount = 1 } = {}) {
  finite(step);
  const long = [1, 1, 1, 1, 1, 1, 1, 1.6], short = [.5, .6, .8, 1.6], size = finite(amount);
  const at = (channel, slowest, gains) => size * spectrum(step, keyOf(seed, channel), slowest, gains)[0];
  return { duration: .0056 * at(60, 1 / 128, long), length: .0095 * at(61, 1 / 8, short),
    width: .085 * at(62, 1 / 8, short), swing: .03 * at(63, 1 / 32, [1, 1, 1, 1, .7]), yaw: .7 * at(64, 1 / 8, short) };
}
