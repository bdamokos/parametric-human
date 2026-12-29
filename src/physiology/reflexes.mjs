// Everyday reflexes of the mouth, nose and gut: what the body does over time,
// the air that goes with it, and the liquid that comes along. Each is planned
// once and read at any second. The poses are additions in degrees and morph
// weights, the liquids are options for `planFluid`.
import { expectOptions } from '../shared/options.mjs';
import { REFLEX } from '../shared/pose-names.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';

const { abs, exp, hypot, max, min, PI, sin, sqrt } = Math;
const unit3 = v => v.map(x => x / hypot(...v)), unit = x => max(0, min(1, x));
const ramp = (a, b, t) => {
  const x = unit((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
// Up from a to b, down again from c to d.
const hill = (a, b, c, d, t) => ramp(a, b, t) * (1 - ramp(c, d, t));

/**
 * The reflexes by name with what is known of their size: `speed` of the air at the opening in m/s, `air` in litres,
 * `opening` in metres and `out` seconds of outflow. Cough: Gupta et al. 2009, Indoor Air 19:517. Sneeze: Tang et al. 2013, PLoS One 8:e59970,
 * its drops: Han et al. 2013, J R Soc Interface 10:20130560. Retching and vomiting: Hasler 1999, Compr Physiol. Gas: Tomlin et al. 1991, Gut 32:665.
 */
export const REFLEXES = Object.freeze({
  spit: Object.freeze({ speed: 4.5, air: .15, opening: .0035, out: .11 }),
  drool: Object.freeze({ speed: 0, air: 0, opening: .004, out: 0 }),
  cough: Object.freeze({ speed: 11, air: 1.4, opening: .02, out: .32 }),
  sneeze: Object.freeze({ speed: 14, air: 1.6, opening: .016, out: .22 }),
  belch: Object.freeze({ speed: 1.6, air: .08, opening: .025, out: .55 }),
  vomit: Object.freeze({ speed: 1.9, air: .2, opening: .024, out: .7 }),
  flatulence: Object.freeze({ speed: .5, air: .09, opening: .006, out: .9 }),
});

/**
 * Plan a reflex. `strength` from 0 to 1 scales it, `times` repeats a cough or the
 * gushes of vomiting, `start` is its first second. `runny`, 0 to 1, is how much the nose runs in a sneeze, and `style` of spitting is `'stream'` or `'spray'`. The plan holds `events`
 * for sound and breath, which `playFluidEvents` hands out, and the moments `bursts` in which something leaves the body.
 */
export function planReflex(kind, options = {}) {
  if (!Object.hasOwn(REFLEXES, kind)) throw new RangeError('Unknown reflex ' + kind + ', not one of ' + Object.keys(REFLEXES).join(', '));
  expectOptions(options, ['strength', 'times', 'start', 'seed', 'runny', 'style'], 'option of a reflex');
  const { strength = .7, times = kind === 'cough' || kind === 'vomit' ? 2 : 1, start = 0, seed = 1, runny = .2, style = 'stream' } = options;
  if (!(strength >= 0 && strength <= 1) || !(runny >= 0 && runny <= 1)) throw new RangeError('Expected strength and runny from 0 to 1');
  if (!Number.isInteger(times) || times < 1 || times > 8) throw new RangeError('Expected times from 1 to 8');
  if (!Number.isFinite(start)) throw new TypeError('Expected a start in seconds');
  if (style !== 'stream' && style !== 'spray') throw new RangeError('Unknown style ' + style + ', not one of stream, spray');
  const own = REFLEXES[kind], key = keyOf(seed, 83), vary = (i, much) => 1 + much * (2 * draw(key, i) - 1), bursts = [], events = [], size = .55 + .45 * strength;
  const sound = (t, name, frequency, duration, loudness) => events.push({ t: start + t, kind: 'sound', sound: name, frequency, duration, loudness: loudness * size });
  const breath = (t, way, volume, duration, speed = 0) => events.push({ t: start + t, kind: 'breath', way, volume, duration, speed });
  let duration;
  if (kind === 'cough') {
    let t = .55 * vary(0, .2);
    breath(0, 'in', own.air * size, t);
    for (let i = 0; i < times; i++) {
      // The glottis holds for a fifth of a second, then bursts open. Later coughs of a fit have less air.
      const power = size * .82 ** i * vary(10 + i, .1), at = t + .2;
      bursts.push({ t: at, long: own.out * vary(20 + i, .15), power });
      breath(at, 'out', own.air * power, own.out, own.speed * power);
      sound(at, 'cough', 420, .3, .8 * power);
      t = at + .42 * vary(30 + i, .15);
    }
    duration = t + .5;
  } else if (kind === 'sneeze') {
    const at = 1.35 * vary(0, .25);
    breath(.25, 'in', own.air * size, at - .35);
    bursts.push({ t: at, long: own.out, power: size });
    breath(at, 'out', own.air * size, own.out, own.speed * size);
    sound(at, 'sneeze', 650, .35, 1);
    duration = at + 1.5;
  } else if (kind === 'spit') {
    const at = .95 * vary(0, .15);
    bursts.push({ t: at, long: own.out, power: size });
    breath(at, 'out', own.air * size, own.out, own.speed * size);
    sound(at, 'spit', 1800, .1, .35);
    duration = at + .6;
  } else if (kind === 'belch') {
    const at = .6 * vary(0, .2), long = own.out * size * vary(1, .3);
    bursts.push({ t: at, long, power: size });
    breath(at, 'out', own.air * size, long, own.speed);
    // The ring at the top of the gullet flutters.
    sound(at, 'belch', 95 * vary(2, .25), long, .6);
    duration = at + long + .7;
  } else if (kind === 'vomit') {
    // Sickness, dry heaves about once a second against a shut glottis, then gushes.
    const heaves = 2 + Math.round(strength * 1.5);
    let t = 1.1;
    breath(.3, 'in', .9, .7);
    for (let i = 0; i < heaves; i++, t += .95 * vary(40 + i, .12)) bursts.push({ t, long: .35, power: .55 + .4 * i / heaves, dry: true });
    for (let i = 0; i < times; i++, t += 1.35 * vary(50 + i, .1)) {
      const power = size * .78 ** i;
      bursts.push({ t, long: own.out, power });
      sound(t, 'retch', 180, own.out, .8);
    }
    breath(t + .1, 'in', 1.2, .8);
    duration = t + 1.6;
  } else if (kind === 'flatulence') {
    const at = .5, long = own.out * vary(1, .5) * size;
    bursts.push({ t: at, long, power: size });
    sound(at, 'flatulence', 130 * vary(2, .4), long, .4);
    events.push({ t: start + at, kind: 'gas', volume: own.air * size * vary(3, .3), duration: long });
    duration = at + long + .5;
  } else duration = 40;
  for (const burst of bursts) burst.t += start;
  events.sort((a, b) => a.t - b.t);
  return { kind, strength, size, runny, style, seed, start, duration, end: start + duration, bursts, events };
}

/**
 * The body at a second: `morphs`, `joints` in degrees to add to a pose,
 * `breathCue` for `sampleBreathing`, `flow` of the air from 0 to 1 and `effort` of the belly muscles.
 */
export function sampleReflex(plan, seconds) {
  const t = seconds - plan.start, { kind, size, bursts, duration } = plan, morphs = {}, joints = { spine: { lean: 0 }, neck: { pitch: 0 }, head: { pitch: 0 } }, breathCue = {}, out = { morphs, joints, breathCue, flow: 0, effort: 0 };
  if (t <= 0 || t >= duration) return out;
  const put = (name, value) => { if (value > .001) morphs[name] = max(morphs[name] ?? 0, unit(value)); }, lean = (spine, neck, head) => {
    joints.spine.lean += spine;
    joints.neck.pitch += neck;
    joints.head.pitch += head;
  };
  // How hard each burst is at this moment, fast up and slowly down.
  const now = burst => {
    const u = t - (burst.t - plan.start);
    return u < 0 ? 0 : burst.power * min(1, u / .035) * exp(-max(0, u - .04) / (.45 * burst.long));
  }, soon = (burst, lead) => burst.power * hill(-lead, -.03, 0, .12, t - (burst.t - plan.start)), last = bursts.at(-1), done = last ? last.t - plan.start + last.long : 0, back = 1 - ramp(done, duration, t);
  for (const burst of bursts) {
    const push = now(burst), hold = soon(burst, .24);
    out.flow = max(out.flow, burst.dry ? 0 : unit(push));
    out.effort = max(out.effort, unit(push + hold));
    if (kind === 'cough') {
      lean(7 * push + 2 * hold, 5 * push, 7 * push);
      put('expr_jaw_drop', .5 * push);
      put('expr_lip_part', .7 * push);
      put('blink', 1.3 * push + .5 * hold);
      put('expr_brow_furrow', .5 * push);
      put('expr_neck_strain', .55 * push + .3 * hold);
      put('expr_lip_press', .5 * hold);
    } else if (kind === 'sneeze') {
      lean(12 * push, 9 * push, 12 * push);
      put('blink', 2 * push + 1.3 * hold);
      put('expr_jaw_drop', .55 * push);
      put('expr_nose_wrinkle', .9 * push);
      put('expr_brow_furrow', .7 * push);
      put('expr_lip_stretch', .4 * push);
      put('expr_neck_strain', .6 * push);
    } else if (kind === 'spit') {
      lean(2 * push, 3 * push, 6 * push - 4 * hold);
      put('expr_lip_pucker', .75 * max(ramp(.5, .8, t) * back, push));
      put('expr_lip_part', .3 * push);
    } else if (kind === 'belch') {
      const open = hill(-.12, .1, burst.long - .1, burst.long + .2, t - (burst.t - plan.start)) * size;
      out.flow = max(out.flow, open);
      put('expr_jaw_drop', .45 * open);
      put('expr_lip_part', .5 * open);
      lean(-1.5 * hold, -2 * open, -3 * open);
      put('expr_neck_strain', .2 * open);
    } else if (kind === 'vomit') {
      const heave = hill(-.2, .05, .6 * burst.long, burst.long + .25, t - (burst.t - plan.start)) * burst.power;
      out.effort = max(out.effort, heave);
      if (!burst.dry) out.flow = max(out.flow, hill(0, .12, .5 * burst.long, burst.long, t - (burst.t - plan.start)) * burst.power);
      lean(9 * heave, 4 * heave, -5 * heave);
      put('expr_jaw_drop', (burst.dry ? .5 : .95) * heave);
      put('expr_lip_stretch', .35 * heave);
      put('expr_neck_strain', .8 * heave);
      put('blink', 1.2 * heave);
      put('expr_brow_furrow', .6 * heave);
      put('expr_upper_lip_raise_l', .45 * heave);
      put('expr_upper_lip_raise_r', .45 * heave);
    }
  }
  if (kind === 'sneeze') {
    // The tickle: short breaths in, the head goes back, the lids sink.
    const at = bursts[0].t - plan.start, rise = hill(.15, at - .15, at - .02, at + .06, t), sips = .5 + .5 * sin(2 * PI * 2.6 * t);
    lean(-3 * rise, -3 * rise, -9 * rise);
    put('expr_nostril_flare', .8 * rise);
    put('expr_inner_brow_raise', .7 * rise);
    put('expr_lip_part', .45 * rise * (.6 + .4 * sips));
    put('expr_upper_lip_raise_l', .3 * rise);
    put('expr_upper_lip_raise_r', .3 * rise);
    put('blink', .55 * ramp(.4, at - .1, t) * (t < at ? 1 : 0));
    breathCue.gasp = .9 * rise;
  } else if (kind === 'cough') {
    const at = bursts[0].t - plan.start - .2;
    breathCue.gasp = .8 * hill(0, .7 * at, at + .1, at + .3, t);
    put('expr_lip_part', .35 * breathCue.gasp);
    lean(4 * back * ramp(.3, .8, t), 0, 0);
  } else if (kind === 'spit') {
    // Tongue and cheeks gather it first, then the lips close to a small round opening.
    const gather = hill(.05, .35, .6, .9, t);
    put('expr_cheek_puff_l', .22 * gather * (.7 + .3 * sin(14 * t)));
    put('expr_cheek_puff_r', .22 * gather * (.7 - .3 * sin(14 * t)));
    put('expr_lip_press', .55 * gather);
    out.mouth = { swallow: 0, side: 1.5 * gather * sin(9 * t) };
  } else if (kind === 'belch') {
    const press = hill(0, .35, .45, .7, t);
    put('expr_lip_press', .4 * press);
    lean(-1 * press, 0, 3 * press);
    out.mouth = { swallow: .5 * press, side: 0 };
  } else if (kind === 'vomit') {
    const ill = ramp(0, .9, t) * (1 - ramp(done + .4, duration, t));
    lean(34 * ill, 4 * ill, 12 * ill);
    put('expr_brow_furrow', .35 * ill);
    put('expr_inner_brow_raise', .4 * ill);
    put('expr_lip_part', .3 * ill);
    out.blood = { blush: 0, heat: 0, pallor: .6 * ill };
    breathCue.gasp = .7 * hill(.2, .7, .9, 1.2, t);
  } else if (kind === 'drool') {
    const slack = ramp(0, 3, t) * (1 - ramp(duration - 1.5, duration, t));
    put('blink', slack);
    put('expr_lip_part', .4 * slack);
    put('expr_jaw_drop', .14 * slack);
    lean(4 * slack, 8 * slack, 14 * slack);
    joints.head.tilt = 9 * slack;
  } else if (kind === 'flatulence') {
    const shift = hill(.05, .45, done, duration, t) * size;
    joints.spine.side = 3 * shift;
    out.pelvicFloor = 1 - .8 * out.flow;
  }
  // The last traces fade, so that the pose ends as it began.
  const fade = 1 - ramp(duration - .3, duration, t);
  if (fade < 1) {
    for (const name in morphs) if ((morphs[name] *= fade) < .001) delete morphs[name];
    for (const joint of Object.values(joints)) for (const field in joint) joint[field] *= fade;
  }
  // Only adults take up a pose in which one of these shows.
  if ([morphs, ...Object.values(joints)].some(part => Object.values(part).some(value => abs(value) > .001))) morphs[REFLEX] = joints[REFLEX] = kind;
  return out;
}

/** A pose of an adult with a reflex on top. The pose stays as it is. */
export function withReflex(pose, plan, seconds) {
  const { morphs, joints, mouth, blood } = sampleReflex(plan, seconds), named = morphs[REFLEX] && { [REFLEX]: plan.kind }, out = { ...pose, ...named && { reflex: plan.kind }, morphs: { ...pose.morphs, ...named }, joints: { ...pose.joints, ...named } };
  for (const [name, value] of Object.entries(morphs)) out.morphs[name] = max(out.morphs[name] ?? 0, value);
  for (const [joint, fields] of Object.entries(joints)) {
    out.joints[joint] = { ...out.joints[joint] };
    for (const [field, value] of Object.entries(fields)) out.joints[joint][field] = (out.joints[joint][field] ?? 0) + value;
  }
  if (mouth) out.mouth = { ...pose.mouth, ...mouth };
  if (blood) out.blood = { ...pose.blood, pallor: max(pose.blood?.pallor ?? 0, blood.pallor) };
  return out;
}

/**
 * The cloud of air that a cough or a sneeze sends out, as a function of a point and a second for `air` of `planFluid`.
 * It starts as a jet, slows with distance, widens by a quarter of its way and carries the
 * small drops along (Bourouiba et al. 2014, J Fluid Mech 745:537).
 */
export function breathCloud({ at, direction, speed, opening, start = 0, long = .3 }) {
  const size = hypot(...direction), way = direction.map(x => x / size), core = 6.2 * opening, over = abs(way[1]) < .9 ? unit3([way[2], 0, -way[0]]) : [1, 0, 0], up = [way[1] * over[2] - way[2] * over[1], way[2] * over[0] - way[0] * over[2], way[0] * over[1] - way[1] * over[0]];
  return (p, t) => {
    const u = t - start, d = [p[0] - at[0], p[1] - at[1], p[2] - at[2]], s = d[0] * way[0] + d[1] * way[1] + d[2] * way[2];
    if (u <= 0 || s < -opening) return [0, 0, 0];
    // While air comes the front runs on, then the puff drifts ever slower.
    const front = sqrt(core * speed * min(u, long)) * max(1, u / long) ** .25 * 1.25, aside = sqrt(max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - s * s)), wide = .5 * opening + .12 * max(0, s), middle = speed * min(1, core / max(s, 1e-6)) * (u > long ? (long / u) ** .75 : 1);
    const here = middle * exp(-.7 * (aside / wide) ** 2) * (1 - ramp(.6 * front, 1.4 * front, s));
    // The cloud opens like a cone, and rolls outwards where its front meets still air.
    const open = 1 / max(s + 2 * opening, .01) + .5 * ramp(.55 * front, 1.1 * front, s) / wide;
    // Eddies as wide as the cloud throw the drops about.
    const x = d[0] * over[0] + d[1] * over[1] + d[2] * over[2], y = d[0] * up[0] + d[1] * up[1] + d[2] * up[2], scale = 2.4 / (wide + .012), a = .13 * sin(scale * (y + .7 * s) - 23 * u) + .1 * sin(2.3 * scale * (s - y) + 31 * u), b = .13 * sin(scale * (x - .6 * s) + 19 * u + 2) + .1 * sin(2.1 * scale * (s + x) - 37 * u + 1);
    return way.map((k, i) => here * (k * (1 + .5 * a) + (a + x * open) * over[i] + (b + y * open) * up[i]));
  };
}

/**
 * Options for `planFluid`, one for each burst that carries liquid. `mouth` and `nose` are `{ at, direction }` in the room, or functions of
 * the second if the head moves. Drooling returns the values for `sampleStrand` instead.
 */
export function reflexFluids(plan, { mouth, nose, surfaces = [], most = 260, settle = 2.5 } = {}) {
  const { kind, bursts, size, seed } = plan, own = REFLEXES[kind], list = [];
  if (kind === 'belch' || kind === 'flatulence') return list;
  if (!mouth) throw new TypeError('Expected the mouth as { at, direction }');
  const place = (opening, t) => typeof opening === 'function' ? opening(t) : opening;
  if (kind === 'drool') return [{ fluid: 'saliva', at: place(mouth, plan.start).at, volume: 3.5e-8 * size, grow: 9 }];
  bursts.forEach((burst, i) => {
    if (burst.dry) return;
    const from = place(mouth, burst.t), common = { start: burst.t, seed: seed + 17 * i, surfaces, settle }, swell = t => min(1, t / .02) * exp(-t / (.5 * burst.long));
    if (kind === 'spit' && plan.style === 'stream') {
      // A lump in a few pieces, small drops around it, and a thread that trails behind.
      const speed = t => own.speed * burst.power * (1 - .45 * t / burst.long);
      list.push({ ...common, ...from, fluid: 'saliva', diameter: own.opening, speed: t => 1.05 * speed(t), flow: 7e-6 * burst.power, duration: .3 * burst.long, cone: 3, jitter: .03, drops: { median: 3.2e-3, spread: 1.6 }, most: 6 });
      list.push({ ...common, ...from, seed: common.seed + 3, fluid: 'saliva', diameter: own.opening, speed: t => 1.2 * speed(t), flow: 1e-6 * burst.power, duration: .7 * burst.long, cone: 7, drops: { median: 8e-4, spread: 2.2 }, most: Math.round(most / 3) });
      for (const [k, wide, after, long] of [[0, .5, 0, .08], [1, .34, .12, .1], [2, .24, .35, .16], [3, .3, .06, .06]]) list.push({ ...common, ...from, start: burst.t + after * burst.long, seed: common.seed + 5 + k, fluid: 'saliva', diameter: wide * own.opening, speed: t => (1.02 - .08 * k) * speed(t + after * burst.long), duration: long * burst.long, cone: 13, jitter: .12, calm: 3, most });
    }
    else if (kind === 'spit') list.push({ ...common, ...from, fluid: 'saliva', diameter: own.opening, speed: own.speed * burst.power, flow: 4e-6, duration: burst.long, cone: 11, drops: { median: 7e-4, spread: 1.7 }, most });
    else if (kind === 'vomit') list.push({ ...common, ...from, fluid: 'stomach', diameter: own.opening * .8, speed: t => own.speed * burst.power * hill(-.05, .12, .5 * burst.long, burst.long, t), flow: t => 2.1e-4 * burst.power * hill(-.05, .15, .5 * burst.long, burst.long, t), duration: burst.long, cone: 5, jitter: .1, most });
    else {
      const speed = own.speed * burst.power, air = breathCloud({ ...from, speed, opening: own.opening, start: burst.t, long: burst.long }), wide = kind === 'sneeze' ? 21 : 13;
      // Most drops are fine and ride on the air. A few large ones fly on by themselves.
      list.push({ ...common, ...from, fluid: 'saliva', diameter: own.opening, speed: t => speed * swell(t), flow: 2.6e-8 * size / burst.long, duration: burst.long, cone: wide, drops: { median: kind === 'sneeze' ? 1.7e-4 : 9e-5, spread: 2.3 }, air, most: 2 * most });
      list.push({ ...common, ...from, fluid: 'saliva', seed: common.seed + 5, diameter: own.opening, speed: t => .45 * speed * swell(t), flow: 1.4e-7 * size / burst.long, duration: burst.long, cone: .8 * wide, drops: { median: 5.5e-4, spread: 2.2 }, air, most: Math.round(most / 2) });
      // At first it leaves the lips as strings, which tear into beads.
      if (kind === 'sneeze') for (let k = 0; k < 8; k++) list.push({ ...common, ...from, start: burst.t + (.1 + .08 * k) * burst.long, seed: common.seed + 11 + k, fluid: 'saliva', diameter: 1.5e-3 - 1.2e-4 * k, speed: (5 - .45 * k) * burst.power, duration: .008 + .003 * k, cone: 19, jitter: .12, calm: 3, air, most: 60 });
      list.push({ ...common, ...from, mist: kind === 'sneeze' ? .65 : .26, splash: false, fluid: 'saliva', seed: common.seed + 7, diameter: own.opening, speed: t => .8 * speed * swell(t), flow: 1e-9 * size / burst.long, duration: burst.long, cone: .7 * wide, drops: { median: 1.2e-5, spread: 1.6 }, air, most });
      if (kind === 'sneeze' && nose && plan.runny > 0) list.push({ ...place(nose, burst.t), ...common, seed: common.seed + 9, fluid: 'mucus', seep: true, direction: undefined, flow: t => 1.1e-8 * plan.runny * exp(-t / 5), duration: 14, settle: 4 });
    }
  });
  return list;
}
