// What the floor of a bus, a tram, a metro, a train or a ferry does between two stops.
// No Three.js. Metres, seconds, degrees, in the frame of the vehicle: +X left,
// +Y up, +Z ahead. Sources: docs/passengers.md.
import { sampleMotorNoise } from './motor-variability.mjs';
import { expectOptions } from '../shared/options.mjs';
import { clamp, degree } from './footstep-plan.mjs';
import { resolveGravity } from './gravity.mjs';
import { table } from './rolling.mjs';

const HZ = 60;
// Service acceleration and braking in m/s², how quickly they build up in m/s³,
// and the shaking of the floor at speed: m/s² (root mean square) up and
// sideways, and its range in cycles per second.
export const vehicles = Object.freeze(Object.fromEntries(Object.entries({
  bus: { speed: 11, acceleration: 1.3, braking: 1.8, jerk: 1.6, shake: { up: .4, side: .22, from: 1.2, to: 9 } },
  tram: { speed: 12, acceleration: 1, braking: 1.2, jerk: 1.1, shake: { up: .16, side: .2, from: .8, to: 7 } },
  metro: { speed: 18, acceleration: 1.1, braking: 1.1, jerk: .9, shake: { up: .14, side: .24, from: .8, to: 8 } },
  train: { speed: 28, acceleration: .55, braking: .7, jerk: .5, shake: { up: .13, side: .18, from: .6, to: 6 } },
  ferry: { speed: 8, acceleration: .12, braking: .15, jerk: .1, shake: { up: .1, side: .03, from: 4, to: 12 }, waves: { roll: 2.9, pitch: 1.1, period: 7.5 } },
}).map(([k, v]) => [k, Object.freeze(v)])));

// `legs` tells the ride: each has a `speed` to reach and hold in m/s, 0 for a
// stop, `seconds` that it lasts, and the `radius` of a bend, positive to the
// left. Any number of a vehicle can be replaced, such as `braking: 2.5`.
export function vehicleMotion(kind = 'tram', options = {}) {
  let { legs, seed = 0, gravity, ...own } = options;
  expectOptions(options, ['legs', 'seed', 'speed', 'acceleration', 'braking', 'jerk', 'shake', 'waves', 'gravity'], 'option for a ride');
  legs?.forEach(leg => expectOptions(leg, ['speed', 'seconds', 'radius'], 'part of a leg'));
  const { vector } = resolveGravity(gravity);
  const v = typeof kind === 'string' ? { ...vehicles[kind], ...own } : { ...kind, ...own };
  if (!(v.acceleration > 0 && v.braking > 0 && v.jerk > 0)) throw RangeError('Expected one of ' + Object.keys(vehicles).join(', ') + ', or an acceleration, a braking and a jerk');
  legs ??= [{ speed: 0, seconds: 2 }, { speed: v.speed, seconds: v.speed / v.acceleration + 6 }, { speed: v.speed, seconds: 7, radius: v.speed ** 2 / .8 }, { speed: v.speed, seconds: 3 }, { speed: 0, seconds: v.speed / v.braking + 5 }];
  const duration = legs.reduce((sum, { seconds }) => sum + seconds, 0), n = Math.ceil(duration * HZ) + 1, dt = 1 / HZ, speeds = [], pushes = [], bends = [];
  let speed = legs[0].speed, push = 0, bend = 0, leg = 0, end = legs[0].seconds;
  for (let i = 0; i < n; i++) {
    while (i * dt >= end && leg < legs.length - 1) end += legs[++leg].seconds;
    speeds.push(speed); pushes.push(push); bends.push(bend);
    // Ease off in time to meet the speed without a jolt. A stop comes with one.
    const to = legs[leg].speed, short = to - speed, most = short > 0 ? v.acceleration : v.braking, release = push * Math.abs(push) / (2 * v.jerk) * (to > 0 ? 1 : .35);
    const wish = Math.abs(short) < 1e-3 && Math.abs(push) < v.jerk * dt ? 0 : (short > 0 ? short > release : short < release) ? Math.sign(short) * most : 0;
    push += clamp(wish - push, -v.jerk * dt, v.jerk * dt) * (to === 0 && speed < .25 && push < 0 ? 4 : 1);
    speed = Math.max(0, speed + push * dt);
    if (!speed && push < 0) push = Math.min(0, push + 8 * v.jerk * dt);
    const curve = legs[leg].radius ? 1 / legs[leg].radius : 0;
    bend += (curve - bend) * Math.min(1, dt / .7);
  }
  const read = [speeds, pushes, bends].map(list => table(list, dt)), waves = v.waves, shake = v.shake ?? { up: 0, side: 0, from: 1, to: 2 };
  const noise = (t, channel, size) => size && size * sampleMotorNoise(t, { seed, channel, slowest: shake.from, fastest: shake.to, fall: .9 }).value;
  const swell = (t, size, k) => size * sampleMotorNoise(t, { seed, channel: 40 + k, slowest: 1 / waves.period, fastest: 1.6 / waves.period }).value;
  const tilt = t => waves ? { roll: swell(t, waves.roll, 0), pitch: swell(t, waves.pitch, 1) } : { roll: 0, pitch: 0 };
  return { duration, legs, vehicle: v, ...gravity !== undefined && { gravity: vector },
    // Speed in m/s, and the tilt of a floor on waves in degrees: `roll` with the
    // left side down, `pitch` with the front down.
    speed: t => read[0](t),
    tilt,
    at(t) {
      const u = clamp(t, 0, duration), now = read[0](u), rough = .12 + .88 * clamp(now / v.speed), lean = tilt(u);
      // A floor that tips feels like one that pushes the other way.
      return { x: now * now * read[2](u) + noise(u, 1, shake.side * rough) + vector.y * Math.sin(lean.roll * degree) + vector.x * (1 - Math.cos(lean.roll * degree)), y: noise(u, 2, shake.up * rough), z: read[1](u) + noise(u, 3, .5 * shake.side * rough) + vector.y * Math.sin(lean.pitch * degree) + vector.z * (1 - Math.cos(lean.pitch * degree)) };
    } };
}
