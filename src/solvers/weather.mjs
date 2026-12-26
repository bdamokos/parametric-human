// Wind and rain that everything on a figure shares. The wind is a field over
// place and time, so hair, coat, skirt and scarf meet the same gust as it
// passes. Metres, seconds, +Y up, in world space.
import { Vector3 } from 'three';
import { draw, keyOf } from '../shared/seeded.mjs';
import { expectOptions } from '../shared/options.mjs';

export { createRainfall } from './rainfall.mjs';
export { createWetLook } from './weather-look.mjs';

// Drops of 2 mm, the usual ones of steady rain, fall at 6.5 m/s (Gunn & Kinzer 1949).
export const DROP_SPEED = 6.5;

// Eddies 40 m to 1.1 m long that the mean wind carries along unchanged (Taylor
// 1938). Their speeds fall with the cube root of their size, as in the inertial
// range of the wind near the ground (Kaimal et al. 1972). Across the wind it
// varies by .8 of what it does along it, and up and down by .5.
const EDDIES = 10, LONGEST = 40, SHORTEST = 1.1, SPREAD = [1, .5, .8];

// Clothes hold about .3 mm of rain, and lose it to the air in some 40 minutes.
const HOLDS = .3 / 1000, DRYING = 40 * 60;

/**
 * `velocity` is the mean wind in m/s, `turbulence` how much gusts vary as a share
 * of it (about .1 over water, .3 between houses), `rain` in mm per hour and
 * `wetness` from 0 to 1 how wet the clothes are at the start. One seed always
 * gives the same gusts.
 */
export function createWeather(options = {}) {
  expectOptions(options, ['velocity', 'turbulence', 'rain', 'wetness', 'seed'], 'option for weather');
  const { velocity = [0, 0, 0], turbulence = .2, rain = 0, wetness = 0, seed = 0 } = options;
  const wind = new Vector3(...velocity.isVector3 ? velocity.toArray() : velocity), along = new Vector3(), across = new Vector3();
  if (![...wind.toArray(), turbulence, rain, wetness].every(Number.isFinite) || turbulence < 0 || turbulence > 1 || rain < 0 || wetness < 0 || wetness > 1) throw new RangeError('Expected a finite wind, a turbulence and wetness from 0 to 1 and rain in mm per hour');
  const key = keyOf(seed, 27), eddies = Array.from({ length: EDDIES }, (_, i) => {
    const length = LONGEST * (SHORTEST / LONGEST) ** ((i + .7 * draw(key, i, 0)) / EDDIES), turn = 1.1 * (draw(key, i, 1) - .5), climb = .7 * (draw(key, i, 2) - .5);
    return { number: 2 * Math.PI / length, turn, climb, size: Math.cbrt(length), phases: [3, 4, 5].map(k => 2 * Math.PI * draw(key, i, k)), wave: new Vector3(), run: 0 };
  });
  const loud = Math.sqrt(2 / eddies.reduce((sum, { size }) => sum + size * size, 0));
  let last = '';
  function aim() {
    const now = wind.toArray().join();
    if (now === last) return;
    last = now;
    along.copy(wind).normalize();
    if (!along.lengthSq()) along.set(0, 0, 1);
    across.set(along.z, 0, -along.x).normalize();
    if (!across.lengthSq()) across.set(1, 0, 0);
    for (const { number, turn, climb, wave } of eddies) {
      wave.copy(along).multiplyScalar(number * Math.cos(turn) * Math.cos(climb)).addScaledVector(across, number * Math.sin(turn));
      wave.y += number * Math.sin(climb);
    }
  }
  const weather = {
    // The mean wind, which may be changed at any time.
    velocity: wind, turbulence, rain, wetness, time: 0,
    // How many metres of wind have gone by.
    blown: 0,
    // The wind at a place now.
    at(x, y, z, out = new Vector3()) {
      aim();
      const speed = wind.length();
      if (!speed || !weather.turbulence) return out.copy(wind);
      let u = 0, v = 0, w = 0;
      for (const { wave, run, size, phases } of eddies) {
        const phase = wave.x * x + wave.y * y + wave.z * z - run;
        u += size * Math.sin(phase + phases[0]);
        v += size * Math.sin(phase + phases[1]);
        w += size * Math.sin(phase + phases[2]);
      }
      const scale = loud * weather.turbulence * speed;
      out.copy(wind).addScaledVector(along, u * scale * SPREAD[0]).addScaledVector(across, w * scale * SPREAD[2]);
      out.y += v * scale * SPREAD[1];
      return out;
    },
    // Which way the drops go in the mean wind, in m/s.
    drops: (out = new Vector3()) => out.copy(wind).setY(wind.y - DROP_SPEED),
    // Lets time pass: gusts move on, and rain soaks what is out in it.
    step(seconds) {
      if (!(seconds >= 0 && Number.isFinite(seconds))) throw new RangeError('Expected nonnegative seconds');
      weather.time += seconds;
      weather.blown += wind.length() * seconds;
      aim();
      for (const eddy of eddies) eddy.run += eddy.wave.dot(wind) * seconds;
      const soak = weather.rain / 1000 / 3600 / HOLDS, rate = soak + 1 / DRYING, level = soak / rate;
      weather.wetness = level + (weather.wetness - level) * Math.exp(-rate * seconds);
    },
    // The gusts of a moment, as if the wind had always blown as it does now.
    // Leaves the wetness alone.
    seek(seconds) {
      if (!Number.isFinite(seconds)) throw new TypeError('Expected seconds');
      weather.time = seconds;
      weather.blown = wind.length() * seconds;
      aim();
      for (const eddy of eddies) eddy.run = eddy.wave.dot(wind) * seconds;
    },
  };
  return weather;
}
