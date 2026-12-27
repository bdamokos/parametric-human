// How a person sweats and flushes over minutes and hours of work and heat.
//
// `planSweating` integrates the whole story once, in fixed steps, and `at(seconds)`
// reads it back at any time in any order. The body warms with work and warm air, the
// sweat glands answer a few minutes later, the water on the skin dries into the air
// or soaks into the clothes, and the blood vessels redden the regions of the body
// one after another.
import { FLUSH_REGIONS, ZONES } from '../shared/body-zones.mjs';
import { sweatRates } from '../shared/sweat-rates.mjs';
import { stepBloodFlow } from './blood-flow.mjs';

const { exp, floor, max, min } = Math;
const unit = x => max(0, min(1, x));
const smooth = x => unit(x) * unit(x) * (3 - 2 * unit(x));
// Water that gains `source` g/m² a second and loses a share `k` of itself each second, for `dt` seconds.
const relax = (value, source, k, dt) => k > 1e-12 ? source / k + (value - source / k) * exp(-k * dt) : value + source * dt;
// One step of `rise` or `fall` seconds towards `goal`, exact for a goal that holds.
const toward = (value, goal, dt, rise, fall) => goal + (value - goal) * exp(-dt / (goal < value ? fall : rise));

// Defaults of the surroundings: at rest, 22 °C, half humid, a draught of 0.1 m/s.
const REST = { exertion: 0, temperature: 22, humidity: .5, airflow: .1 };
const REGIONS = Object.keys(FLUSH_REGIONS);
const SHIRT_AND_TROUSERS = ['chest', 'abdomen', 'upper_back', 'lower_back', 'underarms', 'legs'];

// The body warms with work (and a little with warm air) and cools again over minutes.
// This lag is our choice, set so that sweat starts a few minutes into work and stops
// within 10 to 15 minutes after it.
const CORE = { rise: 300, fall: 540 };
// The skin stays red longer than it sweats: the vessels take about a quarter of an hour to settle. Our choice.
const FLUSH = { rise: 300, fall: 900 };
// The sweat glands answer in two stages of this many seconds, which gives the onset
// a few minutes into work and a rise over about ten minutes.
const GLAND = 90;
// The core load at which sweating begins, and the share that warm air gives to it.
const THRESHOLD = .25, AIR_SHARE = .5;
// Mean skin temperature in work, which sets the vapour pressure of the film of sweat.
const SKIN_TEMPERATURE = 35;
// Bare skin is wet from a film of about 10 g/m² and holds up to about 38 g/m² before
// drops run (the 35 to 40 g/m² limit is our choice; the film is a round figure).
const FILM = 10, RUN_LIMIT = 38;
// Cloth over the skin: a covered skin dries to 0.3 of the bare rate (clothing resists
// vapour), the cloth takes water from the skin over about a minute, and its own film is 40 g/m².
const COVERED = .3, WICK = 60, CLOTH_FILM = 40;
// The share of the draught's drying that reaches worn cloth, which lies in folds against
// the body, and what the closed hollow of the armpit leaves of any drying. Our choice.
const WORN = .7, HOLLOW = .5;
// How wet the collar gets beside chest and back.
const COLLAR = .8;
// How the patch on cloth reads from 0 to 1: 65 g/m² reads as .63, a plain patch.
const PATCH = 65;
// How quickly drops running down the skin come and go.
const RUN = { rise: 30, fall: 90 };

/** Saturation vapour pressure in kPa at `celsius`, by the Magnus formula (Alduchov and Eskridge 1996). */
const vapourPressure = celsius => .61094 * exp(17.625 * celsius / (243.04 + celsius));

/**
 * What the air can take from a wet surface at `surface` °C, in g/m² an hour: the
 * convection coefficient h_c = max(3.1, 8.3 v^0.6) W/m²K (v in m/s), the Lewis
 * relation that gives the evaporative coefficient 16.5 h_c W/m² per kPa, and the
 * latent heat of 2430 J/g. Still, humid air takes little; wind takes a lot.
 */
function drying(surface, temperature, humidity, airflow) {
  const hc = max(3.1, 8.3 * airflow ** .6);
  return max(0, 16.5 * hc * (vapourPressure(surface) - humidity * vapourPressure(temperature))) * 3600 / 2430;
}

function number(value, name, low, high) {
  if (typeof value !== 'number' || Number.isNaN(value)) throw new TypeError(`Expected ${name} to be a number`);
  if (!(value >= low && value <= high)) throw new RangeError(`Expected ${name} between ${low} and ${high}`);
  return value;
}

function readTimeline(timeline) {
  if (!Array.isArray(timeline)) throw new TypeError('Expected timeline to be a list of entries');
  let state = { ...REST }, last = 0;
  return timeline.map((entry, i) => {
    if (entry === null || typeof entry !== 'object') throw new TypeError(`Expected timeline entry ${i} to be an object`);
    const at = number(entry.at, `timeline entry ${i} at`, 0, 1e7);
    if (at < last) throw new RangeError('Expected timeline entries in order of time');
    last = at;
    state = {
      exertion: number(entry.exertion ?? state.exertion, `timeline entry ${i} exertion`, 0, 1),
      temperature: number(entry.temperature ?? state.temperature, `timeline entry ${i} temperature`, -50, 70),
      humidity: number(entry.humidity ?? state.humidity, `timeline entry ${i} humidity`, 0, 1),
      airflow: number(entry.airflow ?? state.airflow, `timeline entry ${i} airflow`, 0, 40),
    };
    return { at, ...state };
  });
}

function readClothing(clothing) {
  if (clothing === undefined) return null;
  if (clothing === null || typeof clothing !== 'object') throw new TypeError('Expected clothing to be an object');
  const zones = clothing.zones ?? SHIRT_AND_TROUSERS;
  if (!Array.isArray(zones)) throw new TypeError('Expected clothing zones to be a list');
  for (const zone of zones) if (!ZONES.includes(zone)) throw new RangeError(`Unknown zone ${zone}`);
  // Cotton jersey holds about 400 g/m².
  return { zones: new Set(zones), absorbency: number(clothing.absorbency ?? .8, 'absorbency', 0, 1), capacity: number(clothing.capacity ?? 400, 'capacity', 1, 5000) };
}

/**
 * Plan the sweat, the wet clothes and the flush of one person through a stretch of
 * time. `sex` is `'male'` or `'female'`. `timeline` lists `{ at, exertion, temperature,
 * humidity, airflow }` in seconds, from 0 to 1, °C, from 0 to 1 and m/s; what an entry
 * leaves out stays as it was. `clothing` is `{ zones, absorbency, capacity }`, with
 * capacity in g/m²; leave it out for bare skin. `duration` defaults to 2 h after the last entry.
 *
 * `at(seconds)` has the same answer every time and can be asked in any order:
 * `{ sweat: { level, zones, runs, time, cloth: { zones, reached } }, blood: { heat, regions }, water: { skin, cloth, rate } }`.
 * Wetness runs from 0 to 1, `reached` is the most that each patch on the clothes has been until then, `water` is in g/m² and the rate in g/m² an hour.
 */
export function planSweating(options = {}) {
  if (options === null || typeof options !== 'object') throw new TypeError('Expected options to be an object');
  const { sex = 'male' } = options;
  if (!(sex in sweatRates)) throw new RangeError("Expected sex to be 'male' or 'female'");
  const timeline = readTimeline(options.timeline ?? []), cloth = readClothing(options.clothing);
  const duration = number(options.duration ?? (timeline.length ? timeline.at(-1).at : 0) + 7200, 'duration', 1, 86400);
  const hollow = ZONES.map(zone => zone === 'underarms' ? HOLLOW : 1);
  const rates = sweatRates[sex], covered = ZONES.map(zone => !!cloth?.zones.has(zone));
  // Steps of 5 s, longer only where a very long plan would otherwise take much memory.
  const dt = max(5, duration / 8000), count = Math.ceil(duration / dt) + 1, Z = ZONES.length, R = REGIONS.length;
  // Per time step: glands, runs, heat, the regions, the water on skin and on cloth, and the most that the cloth has held.
  const SKIN = 3 + R, CLOTH = SKIN + Z, MOST = CLOTH + Z, width = MOST + Z, table = new Float32Array(count * width);

  let work = 0, warm = 0, flush = 0, stage = 0, gland = 0, runs = 0, blood = {}, entry = 0;
  const skin = new Float64Array(Z), wet = new Float64Array(Z), most = new Float64Array(Z);
  const write = i => {
    const row = i * width;
    table[row] = gland;
    table[row + 1] = runs;
    table[row + 2] = blood.heat ?? 0;
    REGIONS.forEach((name, k) => { table[row + 3 + k] = blood.regions?.[name] ?? 0; });
    for (let z = 0; z < Z; z++) { table[row + SKIN + z] = skin[z]; table[row + CLOTH + z] = wet[z]; table[row + MOST + z] = most[z] = max(most[z], wet[z]); }
  };
  write(0);
  for (let i = 1; i < count; i++) {
    const middle = (i - .5) * dt;
    while (entry < timeline.length && timeline[entry].at <= middle) entry++;
    const { exertion, temperature, humidity, airflow } = entry ? timeline[entry - 1] : REST;
    // Core load: work, plus part of the load of warm air.
    const air = unit((temperature - 24) / 12);
    work = toward(work, exertion, dt, CORE.rise, CORE.fall);
    flush = toward(flush, exertion, dt, FLUSH.rise, FLUSH.fall);
    warm = toward(warm, air, dt, CORE.rise, CORE.fall);
    const drive = smooth((unit(work + AIR_SHARE * warm) - THRESHOLD) / (1 - THRESHOLD));
    const earlier = stage;
    stage = toward(stage, drive, dt, GLAND, GLAND);
    gland = toward(gland, (earlier + stage) / 2, dt, GLAND, GLAND);
    blood = stepBloodFlow(blood, dt, { exertion: flush, heat: warm, regional: true });

    const skinDrying = drying(SKIN_TEMPERATURE, temperature, humidity, airflow);
    const clothDrying = drying(min(SKIN_TEMPERATURE, (SKIN_TEMPERATURE + temperature) / 2), temperature, humidity, airflow);
    let overflow = 0;
    for (let z = 0; z < Z; z++) {
      const supply = rates[ZONES[z]] * gland / 3600, dry = skinDrying * hollow[z] * (covered[z] ? COVERED : 1) / 3600;
      // Under cloth the water also soaks away while the cloth has room.
      const soak = covered[z] ? cloth.absorbency * (1 - min(1, wet[z] / cloth.capacity)) / WICK : 0, was = skin[z];
      // Where the skin is thinner than FILM it dries in proportion to its water, above
      // that at the full rate. The water follows the larger of the two exact solutions.
      const thin = relax(was, supply, dry / FILM + soak, dt), thick = relax(was, supply - dry, soak, dt);
      let now = max(0, thin, thick);
      if (now > RUN_LIMIT) { overflow = max(overflow, (now - RUN_LIMIT) / dt * 3600); now = RUN_LIMIT; }
      if (covered[z]) {
        // What the skin gave to the cloth in this step, then the cloth dries on its own surface.
        const taken = min(cloth.capacity - wet[z], soak * dt * (was + now) / 2);
        const stored = wet[z] + taken, lost = clothDrying * WORN * hollow[z] / 3600, k = lost / CLOTH_FILM;
        wet[z] = max(0, stored * exp(-k * dt), stored - lost * dt);
      }
      skin[z] = now;
    }
    runs = toward(runs, 1 - exp(-overflow / 200), dt, RUN.rise, RUN.fall);
    write(i);
  }

  // Cubic through four steps, kept between its two middle values so that it never overshoots.
  const read = (position, channel) => {
    const i = min(count - 2, floor(position)), u = position - i, at = k => table[min(count - 1, max(0, i + k)) * width + channel];
    const a = at(-1), b = at(0), c = at(1), d = at(2);
    const v = b + .5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
    return max(min(b, c), min(max(b, c), v));
  };
  const patch = water => 1 - exp(-water / PATCH);
  const film = water => 1 - exp(-water / FILM);

  return Object.freeze({
    duration,
    at(seconds) {
      if (typeof seconds !== 'number' || Number.isNaN(seconds)) throw new TypeError('Expected seconds to be a number');
      const position = max(0, min(duration, seconds)) / dt;
      const level = unit(read(position, 0)), zones = {}, clothZones = {}, reached = {}, onSkin = {}, onCloth = {}, rate = {}, regions = {};
      ZONES.forEach((zone, z) => {
        onSkin[zone] = read(position, SKIN + z);
        onCloth[zone] = read(position, CLOTH + z);
        zones[zone] = film(onSkin[zone]);
        clothZones[zone] = patch(onCloth[zone]);
        reached[zone] = patch(read(position, MOST + z));
        rate[zone] = rates[zone] * level;
      });
      // The collar drinks from chest and back, also when the neck itself is bare.
      if (!cloth?.zones.has('neck')) for (const zones of [clothZones, reached]) zones.neck = COLLAR * max(zones.chest, zones.upper_back);
      REGIONS.forEach((name, k) => { regions[name] = unit(read(position, 3 + k)); });
      return {
        sweat: { level, zones, runs: unit(read(position, 1)), time: seconds, cloth: { zones: clothZones, reached } },
        blood: { heat: unit(read(position, 2)), regions },
        water: { skin: onSkin, cloth: onCloth, rate },
      };
    },
  });
}
