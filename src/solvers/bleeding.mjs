// Bleeding for first-aid training, medicine and film: how blood flows, what each
// kind of vessel does, and how a film of blood clots, dries and darkens. Motion
// comes from biofluids.mjs, the age of bruises and scabs from shared/healing.mjs.
import { expectOptions } from '../shared/options.mjs';
import { planFluid, readFluid } from './biofluids.mjs';

export { bruiseAbsorption, bruisePigments, woundStage } from '../shared/healing.mjs';

const { exp, floor, max, min, PI, sqrt } = Math;
const unit = x => max(0, min(1, x));
const smooth = (a, b, x) => {
  const t = unit((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const MMHG = 133.322;

/**
 * Blood of a person. Its viscosity grows with the share of red cells and falls
 * with warmth, and a small yield stress lets it rest (Merrill 1969, Physiol Rev 49:863).
 * `clotting` is the speed at which it sets, 1 in health, .2 on strong blood thinners.
 */
export function bloodOf({ haematocrit = .43, temperature = 34, clotting = 1 } = {}) {
  if (!(haematocrit >= .1 && haematocrit <= .7)) throw new RangeError('Expected a haematocrit from 0.1 to 0.7');
  if (!(temperature >= 0 && temperature <= 45)) throw new RangeError('Expected a temperature from 0 to 45 degrees');
  if (!(clotting >= 0 && clotting <= 5)) throw new RangeError('Expected clotting from 0 to 5');
  const warm = exp(.02 * (37 - temperature));
  return readFluid({
    base: 'blood', name: 'blood', density: 1026 + 77 * haematocrit, clotting, haematocrit,
    flow: { casson: .0012 * exp(2.5 * haematocrit) * warm, yield: .08 * max(0, haematocrit - .08) ** 3 },
    // Fibrin turns the liquid into a gel.
    thicken: age => 1 + 4000 * setting(age, clotting) ** 3,
  });
}

// Blood on skin sets within minutes: half of it after five (Lee and White 1913; Hoffman and Monroe 2001).
const setting = (age, clotting) => clotting > 0 && age > 0 ? 1 / (1 + (300 / (clotting * age)) ** 3.2) : 0;

/**
 * The state of a film of blood of a `height` in metres after `age` seconds in the air:
 * `gel` how far it has set, `dry` how much of its water is gone, `brown` how far the
 * haemoglobin has turned (Bremmer et al. 2012, Forensic Sci Int 216:1). A thin edge dries long before a deep middle.
 */
export function bloodStage(age, { height = 1e-4, clotting = 1, temperature = 24, humidity = .5 } = {}) {
  if (!(age >= 0)) throw new RangeError('Expected a nonnegative age');
  // Water leaves still air at half humidity at about 0.2 mm an hour from warm skin.
  const speed = 5.5e-8 * exp(.06 * (temperature - 24)) * (1 - unit(humidity)) / .5, dry = smooth(.25, 1, speed * age / (.8 * max(height, 4e-6)));
  return { gel: setting(age, clotting), dry, brown: unit(1 - (1 - .85 * dry) * exp(-age / 9000)) };
}

// Absorption per millimetre of whole blood at 610, 550 and 465 nm, for 150 g/l (Prahl 1999, OMLC),
// and light that the cells scatter back.
const OXY = [.8, 23, 19], DEOXY = [5, 28.6, 22], MET = [6.5, 18, 26], BACK = .95;

/**
 * Colour of a film of blood in linear sRGB, how much it `cover`s the skin under it, and its
 * `roughness`, with `dry` passed on. A thin film is clear red, a deep one nearly black. `oxygen` is about
 * .97 from an artery and .6 to .75 from a vein.
 */
export function bloodLook(height, { gel = 0, dry = 0, brown = 0 } = {}, { oxygen = .8, haematocrit = .43 } = {}) {
  // Inside a clot the cells use up their oxygen.
  const cells = haematocrit / .45, bright = oxygen * (1 - .6 * gel), own = OXY.map((x, k) => cells * ((1 - brown) * (bright * x + (1 - bright) * DEOXY[k]) + brown * MET[k])), rgb = own.map(x => {
    const absorbs = (1 + 2.4 * dry) * x, ratio = 2 * absorbs / (BACK * (1 + .5 * gel + 2 * dry));
    // A deep layer after Kubelka and Munk.
    return 1 + ratio - sqrt(ratio * ratio + 2 * ratio);
  });
  const deep = 1000 * height * cells * 23, cover = 1 - exp(-1.1 * deep * (1 + 1.5 * dry));
  // Through a thin film the skin still shines, and more of its red comes back than the cover alone would leave.
  const through = own.map(x => max(0, exp(-1100 * height * (1 + 1.5 * dry) * (x + 6 * cells)) - (1 - cover)) / max(cover, 1e-6));
  return { rgb: rgb.map((x, k) => .82 * (1 - .3 * gel) * x + [.04, .009, .006][k] * dry + (.5 - .34 * dry) * through[k]), cover, roughness: .14 + .04 * gel * (1 - dry) + .55 * dry, dry };
}

/** Pressure in an artery in mmHg over a beat, `phase` from 0 to 1, with the notch of the closing valve. */
export function arterialPressure(phase, { low = 78, high = 122 } = {}) {
  const p = phase - floor(phase), rise = smooth(0, .13, p), fall = exp(-max(0, p - .13) / .34), wave = rise * fall + .1 * exp(-(((p - .42) / .05) ** 2)) - .05 * exp(-(((p - .35) / .025) ** 2)), end = exp(-.87 / .34);
  return low + (high - low) * unit((wave - end * smooth(.0, .13, p) * p) / (1 - .13 * end));
}

/**
 * Kinds of bleeding. `press` is the pressure behind the wound in mmHg, `opening` its usual width in
 * metres, `slows` the seconds in which the vessel narrows to a third.
 */
export const BLEEDS = Object.freeze({
  arterial: Object.freeze({ oxygen: .97, opening: .0011, loss: .13, slows: 240 }),
  venous: Object.freeze({ oxygen: .66, opening: .0022, press: 9, loss: .06, slows: 150 }),
  capillary: Object.freeze({ oxygen: .86, seeps: 1.3e-10, slows: 110 }),
  nosebleed: Object.freeze({ oxygen: .92, seeps: 1.5e-8, slows: 420 }),
});

/**
 * Flow out of a wound at a second: `speed` in m/s and `flow` in m³/s. The heart
 * drives an artery, so it spurts with each beat. `pressed` seconds `[from, to]` of a firm hand stop it,
 * and what has clotted under the hand stays shut.
 */
export function woundFlow(kind, t, { opening, beatsPerMinute = 78, beatPhase = 0, clotting = 1, pressed, amount = 1 } = {}) {
  if (!Object.hasOwn(BLEEDS, kind)) throw new RangeError('Unknown bleeding ' + kind + ', not one of ' + Object.keys(BLEEDS).join(', '));
  if (!(t >= 0)) return { speed: 0, flow: 0, pressure: 0 };
  const own = BLEEDS[kind], held = pressed && t >= pressed[0] ? unit((min(t, pressed[1]) - pressed[0]) / (240 / max(.05, clotting))) : 0, hand = pressed && t >= pressed[0] ? max(1 - smooth(0, .6, t - pressed[0]), smooth(0, .3, t - pressed[1])) : 1;
  const open = amount * exp(-t * clotting / own.slows) * hand * (1 - held);
  if (own.seeps) return { speed: 0, flow: own.seeps * open, pressure: 0 };
  const pressure = kind === 'arterial' ? arterialPressure(beatPhase + t * beatsPerMinute / 60) : own.press * (1 + .12 * Math.sin(2 * PI * t / 4.2)), wide = opening ?? own.opening;
  // Flesh and the vessel itself take most of the pressure before the blood is out.
  const above = kind === 'arterial' ? max(0, pressure - 62) : pressure, speed = sqrt(2 * own.loss * above * MMHG / 1060);
  return { speed, flow: PI / 4 * wide * wide * speed * open, pressure };
}

const FIELDS = ['kind', 'at', 'direction', 'surfaces', 'duration', 'settle', 'opening', 'amount', 'beatsPerMinute', 'beatPhase', 'pressed', 'haematocrit', 'clotting', 'temperature', 'seed', 'most', 'cone', 'gravity', 'start'];
/**
 * Plan a bleed. Blood that is under pressure leaves the wound as a jet, anything
 * else wells up and runs down the skin. Read the plan like any other of `planFluid`. Its `fluid` carries
 * `look(height, age)`, the colour of the blood at that depth and age.
 */
export function planBleeding(options) {
  expectOptions(options, FIELDS, 'option of planBleeding');
  const { kind = 'capillary', at, direction, surfaces, duration = 20, settle = 6, opening, amount = 1, beatsPerMinute, beatPhase, pressed, haematocrit, clotting = 1, temperature, seed, most, cone = 1.5, gravity, start } = options;
  if (!Object.hasOwn(BLEEDS, kind)) throw new RangeError('Unknown bleeding ' + kind + ', not one of ' + Object.keys(BLEEDS).join(', '));
  if (!(amount >= 0 && amount <= 5)) throw new RangeError('Expected an amount from 0 to 5');
  const own = BLEEDS[kind], blood = bloodOf({ haematocrit, clotting, ...(temperature !== undefined && { temperature }) }), given = Object.fromEntries(Object.entries({ direction, surfaces, seed, most, gravity, start }).filter(([, x]) => x !== undefined));
  const now = t => woundFlow(kind, t, { opening, beatsPerMinute, beatPhase, clotting, pressed, amount });
  const jet = !own.seeps && direction;
  return planFluid({
    ...given, at, duration, settle, seep: !jet, diameter: opening ?? own.opening, flow: t => now(t).flow, ...(jet && { speed: t => now(t).speed, cone }),
    fluid: { ...blood, look: (height, age) => bloodLook(height, bloodStage(age, { height, clotting }), { oxygen: own.oxygen, haematocrit }) },
  });
}
