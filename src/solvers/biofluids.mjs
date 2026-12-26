// Small amounts of liquid in motion: a jet that thins and breaks into drops, a
// spray, what they leave where they land, and the runs that gravity draws from
// it. Everything is planned once and then read at any second, in any order.
// Metres, seconds, kilograms and pascals throughout.
import { draw, keyOf } from '../shared/seeded.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';

const { abs, cbrt, ceil, cos, exp, hypot, log, max, min, PI, sin, sqrt, tan } = Math;
const AIR = { density: 1.2, viscosity: 1.81e-5 }, GRAVITY = [0, -9.81, 0];
const add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = v => {
  const long = hypot(...v) || 1;
  return [v[0] / long, v[1] / long, v[2] / long];
};
const at = (x, t) => typeof x === 'function' ? x(t) : x;

/**
 * Liquids by name. `density` in kg/m³, `tension` in N/m, `relax` is the time in
 * seconds that a stretched thread takes to give way, `angle` the contact angles
 * on skin of an advancing and a receding edge in degrees. `flow` is a law of
 * viscosity: Herschel–Bulkley with `consistency` k, `index` n and `yield` in Pa,
 * never thinner than `least`, or Casson with `casson` in Pa s and `yield`.
 *
 * `colour` in linear sRGB and `cloud`, the share of light that a millimetre keeps back,
 * are for drawing it.
 *
 * Tension and flow of tears: Tiffany 1991, Int Ophthalmol 15:371. Saliva: Schipper
 * et al. 2007, Arch Oral Biol 52:1114, its threads: Haward et al. 2011, Rheol Acta
 * 50:869. Mucus: Lai et al. 2009, Adv Drug Deliv Rev 61:86. Blood: Merrill 1969,
 * Physiol Rev 49:863, and Hrncir and Rosina 1997, Physiol Res 46:319.
 */
export const FLUIDS = Object.freeze({
  water: { density: 998, colour: [1, 1, 1], cloud: .02, tension: .072, relax: 0, angle: [75, 25], flow: { consistency: .00095, index: 1, yield: 0, least: 0 } },
  juice: { density: 1045, colour: [.95, .23, 0], cloud: 2, tension: .058, relax: 0, angle: [50, 14], flow: { consistency: .002, index: 1, yield: 0, least: 0 } },
  tears: { density: 1005, colour: [1, 1, 1], cloud: .02, tension: .044, relax: 0, angle: [50, 8], flow: { consistency: .0047, index: .75, yield: 0, least: .0011 } },
  saliva: { density: 1004, colour: [.95, .96, .97], cloud: .09, tension: .053, relax: .03, angle: [55, 10], flow: { consistency: .011, index: .65, yield: 0, least: .0012 } },
  mucus: { density: 1008, colour: [.78, .8, .66], cloud: .4, tension: .05, relax: .12, angle: [60, 5], flow: { consistency: .32, index: .35, yield: .12, least: .002 } },
  blood: { density: 1060, colour: [.3, .012, .012], cloud: 25, tension: .056, relax: .007, angle: [85, 6], flow: { casson: .0037, yield: .004 } },
  stomach: { density: 1040, colour: [.5, .38, .19], cloud: 1.6, tension: .045, relax: .01, angle: [60, 8], flow: { consistency: .45, index: .48, yield: .6, least: .004 } },
});

/** A liquid by its name, or `{ base, ...changes }`. */
export function readFluid(given = 'water') {
  if (typeof given === 'string') {
    if (!Object.hasOwn(FLUIDS, given)) throw new RangeError('Unknown fluid ' + given + ', not one of ' + Object.keys(FLUIDS).join(', '));
    return { name: given, ...FLUIDS[given] };
  }
  if (given === null || typeof given !== 'object') throw new TypeError('Expected a fluid as a name or an object');
  const { base, ...changes } = given, own = !base && given.flow && given.density && given.angle ? given : { ...readFluid(base ?? 'water'), ...changes, flow: { ...FLUIDS[base ?? 'water'].flow, ...changes.flow } };
  if (!(own.density > 0) || !(own.tension > 0) || !(own.relax >= 0)) throw new RangeError('Expected a fluid with a density and a tension above zero');
  return own;
}

/** Viscosity in Pa s at a rate of shear in 1/s. A yield stress makes slow flow stiff. */
export function viscosityAt(fluid, rate) {
  const { flow } = fluid, g = max(1e-3, abs(rate)), held = flow.yield * (1 - exp(-100 * g)) / g;
  if (flow.casson) return (sqrt(held) + sqrt(flow.casson)) ** 2;
  return max(flow.least, held + flow.consistency * g ** (flow.index - 1));
}

/**
 * What a jet from a round opening does. `regime` is `dripping`, `jet` (it breaks up by its own
 * surface tension), `wind` (the air tears at it) or `spray`. `wave` is the length
 * of the waves that grow fastest, `drop` the drops that they make and `intact` the seconds until
 * the thread pinches through (Weber 1931; Eggers and Villermaux 2008, Rep Prog Phys 71:036601).
 */
export function describeJet(given, { diameter, speed }) {
  const fluid = readFluid(given), { density, tension } = fluid;
  if (!(diameter > 0) || !(speed >= 0)) throw new RangeError('Expected a diameter above zero and a speed');
  const viscosity = viscosityAt(fluid, 8 * speed / diameter), reynolds = density * speed * diameter / viscosity, weber = density * speed * speed * diameter / tension;
  const ohnesorge = viscosity / sqrt(density * tension * diameter), gas = AIR.density * speed * speed * diameter / tension;
  const regime = weber < 4 ? 'dripping' : gas > 40 ? 'spray' : gas > 6 ? 'wind' : 'jet';
  // Growth of the fastest wave from a first ripple of e^-12 of the radius.
  const a = diameter / 2, growth = 1 / (sqrt(8 * density * a ** 3 / tension) + 6 * viscosity * a / tension), wave = PI * Math.SQRT2 * diameter * sqrt(1 + 3 * ohnesorge);
  const intact = 12 / growth / (1 + gas / 6);
  // A slow drop hangs until its weight tears it off (Harkins and Brown 1919).
  const hanging = cbrt(6 * .62 * diameter * tension / (density * 9.81));
  return { regime, viscosity, reynolds, weber, ohnesorge, gas, growth, wave, intact, drop: regime === 'dripping' ? hanging : cbrt(1.5 * diameter * diameter * wave) };
}

/**
 * What a drop does where it lands. Above `splash` 1 it throws a crown of smaller
 * drops (Mundo et al. 1995, Int J Multiphase Flow 21:151). `spread` is the width of
 * its stain against its own (Pasandideh-Fard et al. 1996, Phys Fluids 8:650), and
 * `long` how much longer than wide the stain is after a landing at a slant.
 */
export function describeImpact(given, { diameter, speed, slant = 90 }) {
  const fluid = readFluid(given), straight = max(.05, speed * sin(slant * PI / 180)), mu = viscosityAt(fluid, straight / diameter);
  const weber = fluid.density * straight ** 2 * diameter / fluid.tension, reynolds = fluid.density * straight * diameter / mu, angle = fluid.angle[0] * PI / 180;
  return {
    weber, reynolds, splash: sqrt(weber) * reynolds ** .25 / 57.7,
    spread: max(1.2, sqrt((weber + 12) / (3 * (1 - cos(angle)) + 4 * weber / sqrt(reynolds)))),
    long: min(5, 1 / max(.2, sin(slant * PI / 180))),
  };
}

// Drag time of a small ball in air (Schiller and Naumann 1933).
function lag(density, d, speed) {
  const re = AIR.density * speed * d / AIR.viscosity;
  return density * d * d / (18 * AIR.viscosity * (1 + .15 * re ** .687));
}

// Volume of a drop at rest is w³ c for a width w. Half of the mean contact angle shapes it.
const cap = ({ angle: [a, b] }) => {
  const t = tan((a + b) * PI / 720);
  return { slope: t / 2, share: PI / 48 * t * (3 + t * t), holds: cos(b * PI / 180) - cos(a * PI / 180) };
};

const FIELDS = ['fluid', 'at', 'direction', 'diameter', 'speed', 'flow', 'drops', 'start', 'duration', 'cone', 'jitter', 'gravity', 'air', 'surfaces', 'seed', 'most', 'settle', 'clear', 'seep', 'splash', 'cues', 'mist', 'calm'];
const STEP = 1 / 240;

/**
 * Plan all that one source of liquid does.
 *
 * `at`, `direction`, `speed` (m/s) and `flow` (m³/s) are values or functions of the seconds since `start`.
 * Without a `flow` the opening of `diameter` runs full. `drops: { median, spread }` makes a spray of drops of
 * those diameters instead of a jet, `cone` opens it by that many degrees to each side. `seep: true` lets the liquid well out of a surface at `at` instead of flying.
 * `mist` from 0 to 1 marks drops too fine to be seen one by one, which are drawn as a haze that thick.
 * `calm` is how smooth the jet leaves: its first ripples are e^-calm of its radius, 12 from a clean opening and 3 from lips.
 * `air(point, seconds)` is the wind. `cues` are further events, `{ t, kind, ... }`.
 */
export function planFluid(options) {
  expectOptions(options, FIELDS, 'option of planFluid');
  const { at: from, direction = [0, 0, 1], diameter = .002, speed = 0, flow, drops, start = 0, duration = 1, cone = 0, jitter = .015, gravity = GRAVITY, air, surfaces = [], seed = 1, most = 400, settle = 3, clear = .006, seep = false, splash = true, cues = [], mist = 0, calm = 12 } = options;
  expectNumbers({ diameter, start, duration, cone, jitter, most, settle, clear, calm, mist: +mist }, 'planFluid');
  if (!from) throw new TypeError('Expected `at`, the place where the liquid comes out');
  if (!(diameter > 0) || !(duration >= 0) || !(most >= 1) || !(settle >= 0)) throw new RangeError('Expected a diameter above zero, at least one drop and no negative time');
  const fluid = readFluid(options.fluid), random = keyOf(seed, 71), area = PI * diameter * diameter / 4, end = start + duration + settle;
  const parcels = [], events = [], stains = [], runs = [], creeps = [], pools = [], shape = cap(fluid), down = unit(gravity), pull = hypot(...gravity);
  const rate = t => max(0, at(flow, t) ?? area * at(speed, t)), hanging = PI * fluid.tension * .62 / (fluid.density * (pull || 9.81));
  let count = 0;
  const sway = (t, lane) => {
    const x = 28 * (t - start), i = Math.floor(x), f = (x - i) ** 2 * (3 - 2 * (x - i));
    return (draw(random, i + 5e6, lane) - .5) * (1 - f) + (draw(random, i + 5e6 + 1, lane) - .5) * f;
  };
  const next = () => draw(random, count++), bellish = () => next() + next() + next() - 1.5;

  // Out of the opening -------------------------------------------------------
  function launch(t, volume, v, d, jet) {
    const axis = unit(at(direction, t - start)), aside = unit(abs(axis[1]) < .9 ? [axis[2], 0, -axis[0]] : [0, axis[2], -axis[1]]), up = [axis[1] * aside[2] - axis[2] * aside[1], axis[2] * aside[0] - axis[0] * aside[2], axis[0] * aside[1] - axis[1] * aside[0]];
    const open = jet ? .25 * tan(cone * PI / 180) * sqrt(next()) : tan(cone * sqrt(next()) * PI / 180), turn = 2 * PI * next();
    // The whole jet sways a little. Neighbours on it go nearly the same way.
    const [a, b] = jet ? [0, 1].map(k => tan((cone + 30 * jitter) * PI / 180) * sway(t, k)) : [0, 0], way = unit(add(add(axis, aside, open * cos(turn) + a), up, open * sin(turn) + b));
    // So does its speed, or drops of one jet would overtake each other at once.
    const uneven = jet ? 1.5 * sway(t, 2) + .1 * bellish() : bellish();
    // A spray leaves the whole width of the opening.
    const out = drops ? .5 * diameter * sqrt(next()) : 0, p = add(add(at(from, t - start), aside, out * cos(turn)), up, out * sin(turn));
    fly({ born: t, p, v: way.map(x => x * v * (1 + jitter * uneven)), d, volume, jet, level: 0 });
  }
  function release() {
    let whole = 0;
    for (let i = 0; i < 200; i++) whole += rate((i + .5) * duration / 200) * duration / 200;
    if (!(whole > 0)) return;
    if (drops) {
      // Sizes spread like a bell over their logarithm. Each parcel stands for many equal drops.
      const each = whole / most;
      let sum = 0, k = 0;
      for (let i = 0; i < 2000 && k < most; i++) {
        const t = (i + .5) * duration / 2000;
        sum += rate(t) * duration / 2000;
        for (; k < most && sum >= (k + .5) * each; k++) {
          const u = max(1e-6, next()), z = sqrt(-2 * log(u)) * cos(2 * PI * next()), d = drops.median * exp(log(drops.spread ?? 1.8) * max(-2.5, min(2.5, z)));
          launch(start + t, each, at(speed, t) * (.35 + .65 * next()), d, null);
        }
      }
      return;
    }
    // One parcel to a wave of the jet, or to several if there would be too many.
    const mid = describeJet(fluid, { diameter, speed: max(.01, whole / duration / area) }), merge = mid.regime === 'dripping' ? 1 : max(1, whole / (area * mid.wave) / most);
    let kept = 0;
    for (let t = 0; t < duration && parcels.length < 4 * most;) {
      const v = max(at(speed, t), 0), q = rate(t), jet = v > 0 && q > 0 ? describeJet(fluid, { diameter, speed: v }) : null;
      if (!jet || jet.regime === 'dripping') {
        kept += q * .002;
        t += .002;
        if (kept < hanging * diameter) continue;
        launch(start + t, kept, .02, cbrt(6 * kept / PI), null);
        kept = 0;
        continue;
      }
      // The opening need not run full.
      const thick = min(diameter, sqrt(4 * q / (PI * v))), wave = merge * jet.wave * max(.4, 1 + (fluid.relax > .002 ? .6 : .4) * bellish()), step = wave / v;
      launch(start + t, q * step, v, cbrt(1.5 * thick * thick * wave / merge), { thick, wave, speed: v, intact: jet.intact * calm / 12 * (1 + .16 * bellish()), growth: jet.growth, merge });
      t += step;
    }
  }

  // Through the air ----------------------------------------------------------
  function fly(parcel) {
    const path = [...parcel.p], tb = parcel.jet?.intact ?? 0, origin = [...parcel.p];
    let { p, v } = parcel, t = parcel.born;
    parcel.index = parcels.length;
    parcels.push(parcel);
    while (t < end) {
      const wind = air ? air(p, t) : [0, 0, 0], drift = add(v, wind, -1);
      // Inside a jet each drop flies in the wake of the one ahead.
      const tau = lag(fluid.density, parcel.d, hypot(...drift)) * (t - parcel.born < tb ? 4 : 1), goal = add(wind, gravity, tau), left = exp(-STEP / tau), spent = tau * (1 - left);
      const q = [0, 1, 2].map(k => p[k] + goal[k] * STEP + (v[k] - goal[k]) * spent);
      let hit = null;
      for (const surface of surfaces) {
        const now = surface.cast(p, q);
        if (now && hypot(...add(now.point, origin, -1)) > clear && (!hit || now.t < hit.t)) hit = now;
      }
      v = v.map((x, k) => goal[k] + (x - goal[k]) * left);
      if (hit) {
        parcel.ends = t + hit.t * STEP;
        parcel.rest = hit.point;
        path.push(...hit.point);
        land(parcel, hit, v);
        break;
      }
      p = q;
      path.push(...p);
      t += STEP;
    }
    parcel.lands = hypot(...v);
    parcel.ends ??= t;
    parcel.path = Float32Array.from(path);
  }

  // Where it lands -----------------------------------------------------------
  // An edge that hardly draws back leaves a long drop long. Others pull themselves round again.
  const pins = 1 - .7 * min(1, max(0, (fluid.angle[1] - 6) / 9)), kept = long => 1 + (long - 1) * pins;
  const wet = new Map(), spot = p => p.map(x => Math.round(x / .005)).join();
  function land(parcel, hit, v) {
    const speed = hypot(...v), t = parcel.ends, slant = Math.asin(min(1, max(.05, -dot(v, hit.normal) / (speed || 1)))) * 180 / PI, now = describeImpact(fluid, { diameter: parcel.d, speed, slant }), many = max(1, parcel.volume / (PI / 6 * parcel.d ** 3));
    const event = { t, kind: 'impact', surface: hit.surface.name, point: hit.point, normal: hit.normal, speed, slant, diameter: parcel.d, volume: parcel.volume, weber: now.weber, face: hit.face, weights: hit.weights };
    events.push(event);
    let stays = parcel.volume;
    if (splash && now.splash > 1 && parcel.level < 1) {
      const thrown = min(5, ceil(2 * now.splash)), share = min(.35, .12 * now.splash);
      events.push({ ...event, kind: 'splash', drops: thrown });
      stays *= 1 - share;
      const away = add(v, hit.normal, -dot(v, hit.normal));
      // Most of what flies up is in the largest of them.
      const sizes = Array.from({ length: thrown }, () => .05 + .5 * next() ** 3), whole = sizes.reduce((sum, d) => sum + d ** 3, 0);
      if (parcels.length < 4 * most) for (const size of sizes) {
        const side = unit([bellish(), bellish(), bellish()]), flat = unit(add(side, hit.normal, -dot(side, hit.normal)));
        const u = [0, 1, 2].map(k => .7 * away[k] + speed * (.12 + .16 * next()) * flat[k] + speed * (.06 + .16 * next()) * hit.normal[k]);
        fly({ born: t, p: add(hit.point, hit.normal, 3e-4), v: u, d: parcel.d * size, volume: share * parcel.volume * size ** 3 / whole, jet: null, level: parcel.level + 1 });
      }
    }
    const along = add(v, hit.normal, -dot(v, hit.normal)), wide = parcel.d * now.spread * min(1.7, many ** .25);
    const level = dot(hit.normal, down) < -.985;
    if (hit.surface.plane && level) return pour(hit, t, stays, wide, along, kept(now.long), now.weber);
    stains.push({ t, surface: hit.surface, point: hit.point, normal: hit.normal, along: hypot(...along) > 1e-6 ? unit(along) : null, radius: wide / 2, long: kept(now.long), volume: stays, height: min(1.4 * stays / (PI / 4 * wide * wide * kept(now.long)), .5 * parcel.d), face: hit.face, weights: hit.weights });
    // Enough of it in one place begins to run.
    const cell = spot(hit.point), had = wet.get(cell) ?? 0, slope = hypot(...add(down, hit.normal, -dot(down, hit.normal)));
    wet.set(cell, had + stays);
    if (had + stays > holds(slope)) {
      wet.set(cell, 0);
      run(hit, had + stays, null, t);
    }
  }
  // The most that stays on a slope by surface tension (Furmidge 1962, J Colloid Sci 17:309).
  const holds = slope => slope < .02 || !pull ? Infinity : (fluid.tension * shape.holds / (cbrt(shape.share) * fluid.density * pull * slope)) ** 1.5 * shape.share;
  const flat = 2 * sqrt(fluid.tension / (fluid.density * (pull || 9.81))) * sin(fluid.angle[0] * PI / 360);
  // Weight flattens what stands higher than the capillary length.
  const thickest = sqrt(fluid.tension / (fluid.density * (pull || 9.81)));
  const broad = w => 2.6 * thickest * Math.tanh(w / (2.6 * thickest));
  const breadth = volume => max(cbrt(volume / shape.share) / 2, sqrt(volume / (PI * flat)));
  // The height of a stream that carries `q` down a slope (Towell and Rothfeld 1966, AIChE J 12:972).
  const streamHeight = (q, stiff, steep) => q > 0 ? (12 * stiff * viscosityAt(fluid, 20) * q * shape.slope / (fluid.density * pull * max(.1, steep))) ** .25 : 0;
  function pour(hit, t, volume, wide, along, long, weber) {
    const near = pools.find(pool => pool.surface === hit.surface && hypot(...add(pool.point, hit.point, -1)) < max(breadth(pool.volume), .8 * pool.radius) + .3 * wide);
    if (near) {
      near.volume += volume;
      // It spreads from where most of it lands.
      near.centre = add(near.centre, add(hit.point, near.centre, -1), min(1, 1.5 * volume / near.volume));
      near.grows.push([t, near.volume, near.centre]);
    } else pools.push({ t, surface: hit.surface, point: hit.point, normal: hit.normal, along: hypot(...along) > 1e-6 ? unit(along) : null, long, weber, radius: wide / 2, volume, centre: hit.point, grows: [[t, volume, hit.point]] });
  }

  const lanes = keyOf(seed, 900), grain = p => {
    const [i, j, k] = p.map(x => Math.floor(x / .007)), f = p.map((x, m) => x / .007 - [i, j, k][m]);
    let sum = 0;
    for (let c = 0; c < 8; c++) {
      const [a, b, d] = [c & 1, c >> 1 & 1, c >> 2];
      sum += (draw(lanes, (i + a) * 73856093 ^ (j + b) * 19349663 ^ (k + d) * 83492791) - .5) * (a ? f[0] : 1 - f[0]) * (b ? f[1] : 1 - f[1]) * (d ? f[2] : 1 - f[2]);
    }
    return 1.6 * sum;
  };
  // A fold, such as the one between the lips, draws some of it to both sides.
  function creep(on, way, t, wide, out) {
    const { surface } = runs.at(-1), side = unit([out[1] * way[2] - out[2] * way[1], out[2] * way[0] - out[0] * way[2], out[0] * way[1] - out[1] * way[0]]);
    for (const turn of [-1, 1]) {
      const long = .007 + .013 * next(), found = { surface, feed: null, begins: t, points: [], normals: [], times: [], widths: [], heights: [], faces: [], weights: [] };
      for (let s = 0, p = on.point; s < long; s += 8e-4) {
        // It keeps to the bottom of the fold.
        const near = [0, -4e-4, 4e-4, -8e-4, 8e-4, -1.2e-3, 1.2e-3].map(k => add(add(p, side, turn * 8e-4), way, k)).map(q => surface.cast(add(q, out, .004), add(q, out, -.004))).filter(Boolean), here = near.sort((a, b) => dot(a.point, out) - dot(b.point, out))[0];
        if (!here || dot(here.point, out) > dot(on.point, out) + 2.5e-3) break;
        const w = min(wide, .0055) * (1 - .97 * s / long);
        p = here.point;
        found.points.push(p);
        found.normals.push(here.normal);
        found.times.push(t + (s / .003) ** 2);
        found.widths.push(w);
        found.heights.push(.1 * w);
        found.faces.push(here.face);
        found.weights.push(here.weights);
      }
      if (found.points.length > 1) creeps.push(found);
    }
  }
  // Whether the surface goes on facing down for the next 2 cm of the way, as below a chin. Below a lip it soon turns out again.
  function edge(surface, point, normal) {
    for (let i = 0; i < 20; i++) {
      if (dot(normal, down) < (i ? .3 : .84)) return false;
      const slope = add(down, normal, -dot(down, normal)), next = surface.closest(add(point, unit(slope), .001), .003);
      if (!next) return true;
      ({ point, normal } = next);
    }
    return true;
  }
  // Down the surface ---------------------------------------------------------
  // The front of a run holds a drop. Gravity draws it on against its own
  // viscosity, and it pays out a thin film behind it (Landau and Levich 1942;
  // Podgorski et al. 2001, Phys Rev Lett 87:036102).
  function run(contact, volume, feed, begins) {
    if (runs.length > 60) return;
    const found = { surface: contact.surface, feed, begins, points: [], normals: [], times: [], widths: [], heights: [], faces: [], weights: [] };
    let { point, normal } = contact, t = begins, went = 0, way = null, over = 0, folded = 0, outward = contact.normal;
    const note = (w, h) => {
      found.points.push(point);
      found.normals.push(normal);
      found.times.push(t);
      // Pores and fine folds hold it wider here and narrower there.
      // It spreads where it has crossed a fold.
      found.widths.push(w * (1 + .5 * folded / 12) * max(dot(normal, down) > .7 ? .8 : .55, 1 + (pins > .5 ? 1.8 : 1.5) * grain(point.map(x => 1.7 * x + 1))));
      found.heights.push(h);
      found.faces.push(contact.face);
      found.weights.push(contact.weights);
    };
    runs.push(found);
    for (let i = 0; i < 900 && t < end; i++) {
      const slope = add(down, normal, -dot(down, normal)), steep = hypot(...slope), under = edge(contact.surface, point, normal);
      // Under an edge the front hangs and waits until it is heavy enough to fall.
      // Blood that has begun to clot is thicker.
      const stiff = fluid.thicken?.(t - begins) ?? 1;
      // Weight pulls a heavy front long rather than wide.
      const w = broad(cbrt(volume / shape.share)), h = min(w * shape.slope, thickest);
      // An overhang that soon turns out again, as below a lip, holds no more than can hang there. The rest slides on.
      const limit = under ? max(holds(steep), 1.01 * hanging * w) : dot(normal, down) > 0 ? min(holds(steep), hanging * w) : holds(steep);
      if (volume <= limit) {
        if (!feed || t - start > duration) {
          note(w, h);
          break;
        }
        const q = feed(t - start);
        if (!found.points.length) note(w, h);
        const pause = q > 0 ? min(.5, max(.01, (1.02 * limit - volume) / q)) : .05;
        t += pause;
        volume += q * pause;
        i--;
        continue;
      }
      if (under && volume > hanging * w) {
        // It hangs under an edge and falls.
        const falls = hanging * w * 1.05;
        volume -= falls;
        if (parcels.length < 4 * most) {
          events.push({ t, kind: 'drip', surface: contact.surface.name, point, volume: falls });
          fly({ born: t, p: add(point, normal, .5 * cbrt(6 * falls / PI)), v: add([0, 0, 0], down, .02), d: cbrt(6 * falls / PI), volume: falls, jet: null, level: 0, hung: true });
        }
        note(w, h);
        if (feed) {
          t += .02;
          volume += feed(t - start) * .02;
        }
        // Under an edge the rest waits for more.
        if (volume < hanging * w) {
          if (!feed) break;
          const q = feed(t - start);
          if (!(q > 0) || t - start > duration) break;
          t += (hanging * w * 1.02 - volume) / q;
          volume = hanging * w * 1.02;
        }
        continue;
      }
      const net = fluid.density * pull * steep * (1 - limit / volume);
      let pace = .02;
      for (let k = 0; k < 6; k++) pace = .5 * pace + .5 * min(.3, net * h * h / (60 * stiff * viscosityAt(fluid, 3 * pace / h)));
      if (pace < 2e-5) {
        note(w, h);
        break;
      }
      const film = min(.35 * h, 1.34 * h * (stiff * viscosityAt(fluid, 3 * pace / h) * pace / fluid.tension) ** (2 / 3) + (contact.surface.rough ?? 1.2e-5)), step = 8e-4;
      note(w, max(film, 1.5e-5));
      // Skin is no glass: small pores and hairs turn it aside, every run at the same place in the same way.
      const lane = grain(point), straight = unit(slope), side = [normal[1] * straight[2] - normal[2] * straight[1], normal[2] * straight[0] - normal[0] * straight[2], normal[0] * straight[1] - normal[1] * straight[0]];
      const goal = unit(add(straight, side, (contact.surface.plane ? .3 : .75) * lane));
      way = way ? unit(add(goal, way, 1.6)) : goal;
      const ahead = add(point, way, step);
      outward = unit(add(outward, normal, .12));
      let on = contact.surface.cast(add(ahead, outward, .003), add(ahead, outward, -.0022)) ?? (over ? null : contact.surface.closest(ahead, .0022));
      if (on && dot(on.normal, outward) < .1) on = null;
      // A film spans a narrow gap, such as the one between the lips.
      // So does any other deep fold that it crosses.
      const old = found.normals.slice(-5).reduce((most, n) => dot(n, way) > dot(most, way) ? n : most), fold = on && (over || dot(add(on.normal, old, -1), way) < -.9);
      if (fold && !folded) {
        const outer = unit(add(on.normal, old)), bottom = found.points.slice(-3).reduce((low, p) => dot(p, outer) < dot(low, outer) ? p : low);
        creep({ ...on, point: bottom }, way, t, w, outer);
      }
      folded = fold ? 12 : max(0, folded - 1);
      over = on ? 0 : over + 1;
      if (over > 6) break;
      on ??= { ...contact, point: ahead, normal: outward };
      const took = max(step / pace, 1e-4);
      // What flows on behind the front never reaches it.
      const q = feed && t - start < duration ? feed(t - start) : 0, wake = streamHeight(q, stiff, steep);
      volume += q * took - max(.7 * w * film, .6 * wake * wake / shape.slope) * step;
      t += took;
      went += step;
      contact = { ...on, surface: contact.surface };
      ({ point, normal } = on);
      if (volume <= 0) break;
    }
  }

  if (seep) {
    const place = at(from, 0), found = surfaces.map(surface => surface.closest(place, .03)).filter(Boolean).sort((a, b) => hypot(...add(a.point, place, -1)) - hypot(...add(b.point, place, -1)))[0];
    if (!found) throw new RangeError('A fluid that seeps needs a surface within 3 cm of `at`');
    run(found, 1e-12, rate, start);
  } else release();
  // Its own surface tension rounds off every corner of its way.
  for (const { points } of runs) for (let pass = 0; pass < 12; pass++) for (let i = 1, last = points[0]; i < points.length - 1; i++) {
    const own = points[i];
    points[i] = own.map((x, k) => .5 * x + .25 * (last[k] + points[i + 1][k]));
    last = own;
  }
  runs.push(...creeps);
  // Surface tension draws the sides of a run smooth.
  for (const found of runs) found.widths = found.widths.map((_, i, all) => {
    const near = all.slice(max(0, i - 3), i + 4);
    return near.reduce((sum, w) => sum + w, 0) / near.length;
  });
  events.push(...cues.map(cue => ({ ...cue })));
  events.sort((a, b) => a.t - b.t);
  return { fluid, mist, start, duration, end, diameter, shape, flat, thickest, down, seep, rate, parcels, events, stains, runs, pools, breadth, streamHeight };
}

/** Where a parcel is at a second, or null outside of its flight. Also how fast it goes. */
export function flightAt(parcel, t) {
  if (t < parcel.born || t >= parcel.ends) return null;
  const { path } = parcel, last = path.length / 3 - 1, x = (t - parcel.born) / STEP, i = min(last - 1, Math.floor(x)), short = i === last - 1 && parcel.rest ? (parcel.ends - parcel.born) / STEP - i : 1, f = min(1, (x - i) / max(short, 1e-6));
  if (i < 0) return { point: [path[0], path[1], path[2]], velocity: [0, 0, 0] };
  const p = k => path[3 * i + k] + f * (path[3 * i + 3 + k] - path[3 * i + k]);
  return { point: [p(0), p(1), p(2)], velocity: [0, 1, 2].map(k => (path[3 * i + 3 + k] - path[3 * i + k]) / (STEP * max(short, 1e-6))) };
}

// How far the front of a run faces the ground, from 0 to 1.
const hangs = (plan, normal) => normal ? min(1, max(0, (dot(normal, plan.down) - .3) / .5)) ** 2 : 0;

/**
 * What flies at a second: loose `drops` with their `point`, `velocity` and
 * `diameter`, and `threads`, the parts of a jet that still hang together, as lists of `{ point, radius }`.
 * On a thread the waves of its breakup grow, and a liquid that stretches keeps its beads strung together for a while.
 */
export function sampleFluid(plan, t) {
  const drops = [], threads = [], lot = keyOf(5, 78);
  let thread = null, before = null, ahead = null;
  const close = () => {
    // A thread that stretches is taut and pulls its beads into line.
    if (plan.fluid.relax > .002) for (let pass = 0; pass < 8; pass++) thread?.forEach((bead, i) => {
      if (i && i < thread.length - 1) bead.point = bead.point.map((x, k) => .5 * x + .25 * (thread[i - 1].point[k] + thread[i + 1].point[k]));
    });
    // A torn end draws back into a drop.
    if (thread?.length > 2 && plan.fluid.relax > .002) for (const end of [thread[0], thread.at(-1)]) if (end.age > .004) end.radius = max(end.radius, .55 * max(...thread.map(p => p.radius)));
    if (thread?.length > 1) threads.push(thread);
    thread = before = null;
  };
  // Beads on a thread swallow each other and end up uneven.
  const own = ({ d, index, jet }) => jet && plan.fluid.relax > .002 ? d * cbrt(.03 + 2.9 * draw(lot, index, 4) ** 2) : d;
  for (const parcel of plan.parcels) {
    const now = flightAt(parcel, t), { jet } = parcel;
    if (!now) {
      if (jet) close();
      // A thread that has reached the ground still stands on it.
      if (jet && parcel.rest && t >= parcel.ends && t < parcel.ends + 1.5 * jet.wave / jet.speed) {
        before = { point: parcel.rest };
        // It widens where it runs out into what lies there.
        const thin = .5 * jet.thick * sqrt(jet.speed / max(jet.speed, parcel.lands)), last = flightAt(parcel, parcel.ends - 1e-4), back = unit(last ? last.velocity.map(x => -x) : add(parcel.path, parcel.rest, -1));
        thread = [-.2, .1, .4, .8, 1.3, 2, 3, 4.5].map(s => ({ point: add(parcel.rest, back, s * thin), radius: (1 + 1.1 * exp(-max(0, s) / .7)) * thin, age: 0 }));
        before = { point: thread.at(-1).point };
      }
      continue;
    }
    const age = t - parcel.born, strung = jet && jet.intact + 9 * plan.fluid.relax;
    if (!jet || age > strung) {
      if (jet) close();
      // A drop fresh from a break rings for a while between long and flat (Rayleigh 1879).
      const beat = sqrt(64 * plan.fluid.tension / (plan.fluid.density * parcel.d ** 3)), since = age - (strung || 0);
      const from = parcel.path;
      drops.push({ point: now.point, velocity: now.velocity, diameter: own(parcel), age, way: hypot(now.point[0] - from[0], now.point[1] - from[1], now.point[2] - from[2]), ring: .22 * exp(-since * beat * .06) * cos(beat * since) });
      // The neck between two drops of a thin liquid leaves a small one of its own.
      if (jet && ahead && plan.fluid.relax < .002 && parcel.index % 5 < 3 && hypot(...add(now.point, ahead.point, -1)) < 2.5 * jet.wave) drops.push({ point: add(ahead.point, now.point).map(x => x / 2), velocity: now.velocity, diameter: .24 * parcel.d, ring: 0 });
      ahead = jet ? now : null;
      continue;
    }
    const wave = min(1, exp((age - jet.intact) * jet.growth)), pulled = age > jet.intact ? exp(-(age - jet.intact) / (3 * max(plan.fluid.relax, 1e-4))) : 1;
    const bead = .5 * jet.thick + wave * (.5 * own(parcel) - .5 * jet.thick);
    if (before) {
      const gap = add(now.point, before.point, -1), far = hypot(...gap), full = 1.6 * jet.wave * max(1, jet.merge) * max(1, hypot(...now.velocity) / jet.speed);
      // A bead that has caught up with the one ahead has run into it.
      if (-dot(gap, unit(now.velocity)) < .25 * jet.wave) continue;
      // Parcels too far apart were never one thread.
      if (far > 3 * full) close();
      else {
        const neck = max(.5 * jet.thick * (1 - wave), .3 * jet.thick * pulled * (wave > .97 ? 1 : 0)), thin = min(1, sqrt(jet.wave * jet.merge / max(far, 1e-6)));
        if (neck * thin < 2e-5) close();
        else {
          // A stretched thread carries small beads of its own between the large ones.
          const small = plan.fluid.relax > .002 && wave > .97 && draw(lot, parcel.index) < .45 ? (.15 + .3 * draw(lot, parcel.index, 1)) * bead : 0;
          thread.push({ point: add(before.point, gap, small ? .35 + .3 * draw(lot, parcel.index, 2) : .5), radius: max(small, neck * thin), neck: neck * thin, age });
        }
      }
    }
    thread ??= [];
    thread.push({ point: now.point, radius: bead, age });
    before = now;
  }
  close();
  return { drops, threads };
}

/**
 * The wet film on the surfaces at a second, as pieces with a `radius` across and a
 * `height`: `{ surface, from, to, normal, radius, height, age, oval }`. An `oval` piece narrows towards `to`, and one that `sags`, from 0 to 1, hangs under an edge. Neighbours overlap into one film.
 */
export function sampleFilm(plan, t) {
  const pieces = [], { fluid, shape } = plan;
  for (const stain of plan.stains) if (t >= stain.t) {
    const age = t - stain.t, grown = min(1, .3 + age / .004), half = stain.radius * (stain.long - 1), from = stain.along && half > 1e-5 ? add(stain.point, stain.along, -half * .4) : stain.point, to = stain.along && half > 1e-5 ? add(stain.point, stain.along, half * 1.6) : stain.point;
    pieces.push({ surface: stain.surface, from, to, normal: stain.normal, radius: stain.radius * grown, height: stain.height, age, oval: half > 1e-5 && !!stain.along });
  }
  const lying = [];
  for (const pool of plan.pools) if (t >= pool.t) {
    let volume = 0, since = pool.t, middle = pool.point;
    for (const [when, much, where] of pool.grows) if (when <= t) [volume, since, middle] = [much, when, where];
    const radius = max(pool.radius, plan.breadth(volume));
    // A pool that has grown over a smaller one has taken it in.
    if (lying.some(big => big.surface === pool.surface && big.radius > radius && hypot(...add(big.point, middle, -1)) < .9 * big.radius)) continue;
    lying.push({ surface: pool.surface, point: middle, radius });
    const half = pool.along ? pool.radius * (pool.long - 1) * min(1, pool.radius / radius) ** 2 : 0;
    // A drop that skids leaves a thin tail beyond its round stain.
    if (volume < 1.3 * pool.grows[0][1] && pool.long > 1.5 && half) {
      const tip = add(middle, pool.along, 1.1 * half);
      pieces.push({ surface: pool.surface, from: tip, to: add(tip, pool.along, 1.4 * half + .8 * radius), normal: pool.normal, radius: .4 * radius, height: .35 * min(plan.flat, volume / (radius * radius)), age: t - since, oval: true, pool: true });
    }
    // What still falls into it stirs it.
    const stirred = pool.grows.length > 2 && volume < pool.volume ? 1 : 0;
    pieces.push({ surface: pool.surface, from: half ? add(middle, pool.along, -.4 * half) : middle, to: half ? add(middle, pool.along, 1.6 * half) : middle, normal: pool.normal, radius: radius * min(1, .3 + (t - pool.t) / .004), height: min(plan.flat, .25 * radius, 1.5 * volume / (PI * radius * radius)), age: t - since, oval: half > 1e-5, pool: true, rays: min(.2, pool.weber / 6500) / (pool.grows.length > 2 ? 7 : 1), waves: stirred });
  }
  // Blood hardly draws back and leaves a thin stain beside its way where it once stood wider.
  const beads = keyOf(3, 77), stains = fluid.angle[1] < 7;
  // A thin stream runs in swells that travel faster than the rest of it (Kapitza 1948).
  const roll = i => {
    const x = i / 7 - 11 * t, b = Math.floor(x), f = x - b, k = f * f * (3 - 2 * f);
    return stains ? 1 : .55 + .9 * (draw(beads, b, 11) * (1 - k) + draw(beads, b + 1, 11) * k);
  };
  // It lies thicker in one place than in the next.
  const patch = i => {
    const f = i % 4 / 4, b = i - i % 4;
    return draw(beads, b, 13) * (1 - f) + draw(beads, b + 4, 13) * f;
  };
  for (const run of plan.runs) {
    const { points, times, widths, heights, normals, feed, begins } = run;
    let head = -1;
    while (head + 1 < times.length && times[head + 1] <= t) head++;
    // What hangs there loses its water and shrinks within hours.
    const under = hangs(plan, normals[head]), front = (widths[head] ?? 0) * (1 - .3 * under * min(1, max(0, t - times[head]) / 7200));
    if (stains) for (let i = 0; i < head; i++) {
      const f = i % 6 / 6, b = i - i % 6, vary = lane => draw(beads, b, lane) * (1 - f) + draw(beads, b + 6, lane) * f, n = normals[i], way = unit(add(points[i + 1], points[i], -1)), aside = (vary(5) - .5) * 1.1 * widths[i], much = max(0, vary(9) - .3), shift = p => add(p, [n[1] * way[2] - n[2] * way[1], n[2] * way[0] - n[0] * way[2], n[0] * way[1] - n[1] * way[0]], aside);
      pieces.push({ surface: run.surface, from: shift(points[i]), to: shift(points[i + 1]), normal: n, radius: (.35 + .45 * vary(8)) * widths[i], height: 1e-6 + 6e-5 * much * much, age: t - times[i], run: true, soft: true });
    }
    for (let i = 0; i <= head; i++) {
      // The front is a full drop; behind it stays the film and what still flows.
      const back = min(1, (head - i) * 8e-4 / max((stains ? 5 : 3.2) * front, 1e-4)), late = t - plan.start - (times[i] - begins), q = feed && late > 0 && late < plan.duration ? feed(late) : 0;
      const flows = plan.streamHeight(q, fluid.thicken?.(times[i] - begins) ?? 1, .7) * roll(i), lies = heights[i] * (stains ? .6 + .8 * patch(i) : 1), full = (i === head ? front : widths[i]) * shape.slope, k = max(0, 1 - back * back) ** 1.5, neck = .9 * under * max(0, 1 - (head - i) * 8e-4 / max(6 * front, 1e-4));
      // Blood dries where it stood, other liquids draw back.
      const trail = max((stains ? .8 : .42) * widths[i], min((stains ? 1 : .72 * roll(i)) * widths[i], flows / shape.slope)) * (stains ? 1 : 1 + .8 * exp(-i / 4));
      const to = points[min(head, i + 1)];
      // What still flows is a cord on top of the wet track.
      if (flows > heights[i]) pieces.push({ surface: run.surface, from: points[i], to, normal: normals[i], radius: .5 * min((stains ? 1 : .8 * roll(i)) * widths[i], max((stains ? .62 : .4 * roll(i)) * widths[i], flows / shape.slope)), height: flows, age: min(t - times[i], times[i] - begins), run: true });
      // A liquid that lets go of the skin leaves small drops on the track.
      else if (fluid.angle[1] > 10 && i < head && draw(beads, i) < .09) {
        const small = (.05 + .17 * draw(beads, i, 2) ** 2) * widths[i], tail = min(head, i + 1 + Math.floor(3 * draw(beads, i, 1))), n = normals[i], way = unit(add(to, points[i], -1)), aside = (draw(beads, i, 3) - .5) * .45 * widths[i], shift = p => add(p, [n[1] * way[2] - n[2] * way[1], n[2] * way[0] - n[0] * way[2], n[0] * way[1] - n[1] * way[0]], aside);
        pieces.push({ surface: run.surface, from: shift(points[i]), to: shift(points[tail]), normal: n, radius: small, height: 1.3 * small * shape.slope, age: t - times[i], run: true });
      }
      // Fine specks lie beside a track of blood.
      else if (stains && i < head && draw(beads, i, 15) < .1) {
        const n = normals[i], way = unit(add(to, points[i], -1)), turn = draw(beads, i, 16) - .5, spot = add(points[i], [n[1] * way[2] - n[2] * way[1], n[2] * way[0] - n[0] * way[2], n[0] * way[1] - n[1] * way[0]], ((turn < 0 ? -.75 : .75) + 2.2 * turn) * widths[i]), small = 1.2e-4 + 3.5e-4 * draw(beads, i, 17) ** 2;
        pieces.push({ surface: run.surface, from: spot, to: spot, normal: n, radius: small, height: .2 * small, age: t - times[i], run: true });
      }
      pieces.push({ surface: run.surface, from: points[i], to, normal: normals[i], radius: .5 * (trail + max(0, front - trail) * max(k, neck)) * (i === head ? 1 - .38 * under : 1 - .33 * under * k), height: max(lies, k * min(full * (i === head ? 1 + .5 * under : 1), plan.thickest)), sags: i === head ? under : 0, age: q ? min(t - times[i], times[i] - begins) : t - times[i], run: true });
    }
  }
  return pieces;
}

const CALL = { impact: 'onFluidImpact', splash: 'onSplash', drip: 'onDrip', breath: 'onExertionBreath', sound: 'onSound', gas: 'onGas' };
/**
 * Hand every event after `from` and up to `to` to its callback: `onFluidImpact`, `onSplash`, `onDrip`,
 * `onExertionBreath`, `onSound` and `onGas` of a reflex, and `onEvent` for each of them. The plan keeps no memory of what it has told, so a jump back tells it again.
 */
export function playFluidEvents(plan, from, to, callbacks = {}) {
  let told = 0;
  for (const event of plan.events) {
    if (event.t > to) break;
    if (event.t <= from) continue;
    callbacks[CALL[event.kind]]?.(event);
    callbacks.onEvent?.(event);
    told++;
  }
  return told;
}

/**
 * A thread of drool between a lip and the drop that hangs from it. It sinks under
 * its weight, thins as a stretched polymer does, by a third of its relaxation rate
 * (Anna and McKinley 2001, J Rheol 45:115), and tears. `grow` seconds go by until the drop is full.
 */
export function sampleStrand(given, { at: from, volume = 3e-8, t, grow = 4, gravity = GRAVITY, longest = .18 }) {
  const fluid = readFluid(given), down = unit(gravity), full = min(1, max(0, t / grow)), much = volume * full, d = cbrt(6 * much / PI), first = .55 * cbrt(6 * volume / PI);
  if (!(t > 0)) return { broken: false, drop: null, thread: [] };
  // It creeps while the drop fills, then gives way faster and faster.
  const loose = max(0, t - .7 * grow), creep = first * .25 * full, stretch = 1.5 * fluid.relax * 14, long = min(longest, creep + .004 * (exp(loose / stretch) - 1)), thick = first * .5 * exp(-loose / (3 * fluid.relax * 14)), broken = thick < 2.5e-5 || long >= longest;
  const length = long + .5 * d, thread = [];
  if (!broken) for (let i = 0; i <= 14; i++) {
    const s = i / 14;
    thread.push({ point: add(from, down, s * length), radius: max(thick, .5 * first * exp(-s * length / (.35 * first)), i === 14 ? 0 : .42 * d * exp(-(1 - s) * length / (.3 * d + 1e-6))), age: t });
  }
  return { broken, length, drop: { point: add(from, down, length), diameter: d }, thread };
}
