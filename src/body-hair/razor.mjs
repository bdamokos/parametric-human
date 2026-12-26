// What a razor leaves on the skin of an adult: sore skin, ingrown hairs and
// small cuts, as paint on named places. Units are millimetres.
import { Color } from 'three';
import { bell, random, smooth } from '../skin/chart.mjs';
import { hash, noise, rough } from '../skin/noise.mjs';
import { pigments } from '../skin/tone.mjs';

const { abs, cos, exp, floor, hypot, max, min, PI, round, sin, sqrt } = Math;

// Where each mark lies, by shaved area: `[place, shift, wide, tall, share, turn]`. The
// figure has room for twelve small pictures, so the places are few and compact.
// Those on the sides of the neck keep clear of each other, or they would share
// one coarse picture. `FOLLICLES` is the distance between hairs there.
const FOLLICLES = { face: 1.9, underarms: 2.6 }, LEG = 3.1;
const both = (name, [x, y], ...rest) => [[name + '_l', [x, y], ...rest], [name + '_r', [-x, y], ...rest]];
const BURN = {
  face: [['neck_l', [-3, 8], 25, 15, 1, 24], ['neck_r', [3, 8], 25, 15, 1, -24]], // along the jaw, which rises towards the ear
  chest: [['breastbone', [0, 0], 26, 34, .7]],
  belly: [['belly', [0, 45], 26, 30, .7]],
  back: both('shoulder_blade', [0, 0], 28, 32, .7),
  arms: both('forearm', [0, 0], 17, 34, .7),
  underarms: both('underarm', [0, 9], 27, 27, 1),
  legs: [...both('ankle', [0, 45], 16, 27, 1), ...both('shin', [0, 0], 20, 30, .85), ...both('knee', [0, -12], 24, 25, .9)],
};
const BUMPS = {
  face: [...both('neck', [-3, 14], 22, 17, 1), ['throat', [0, 6], 20, 15, .45], ['chin', [0, -8], 13, 7, .3]],
  chest: [['breastbone', [0, 0], 26, 34, .5]],
  belly: [['belly', [0, 45], 26, 28, .5]],
  back: both('shoulder_blade', [0, 0], 30, 32, .5),
  arms: both('forearm', [0, 0], 16, 34, .4),
  underarms: both('underarm', [0, 9], 25, 26, .7),
  legs: [...both('thigh', [0, -70], 32, 40, .4), ...both('shin', [0, 0], 22, 35, .5)],
};
// Cuts lie where the blade meets a bone or a bend: `[place, shift, scatter, small]`.
// Small ones do not run, so none crosses the red of the lips.
const NICKS = {
  face: [['chin', [0, 0], [11, 5]], ...both('jaw', [0, 0], [7, 5]), ['throat', [0, 2], [6, 7]], ...both('upper_lip', [4, 6], [3, 1], true)],
  chest: [['breastbone', [0, 0], [10, 30]]],
  belly: [['belly', [0, 45], [18, 14]]],
  back: both('shoulder_blade', [0, 0], [18, 26]),
  arms: [...both('elbow', [0, 0], [9, 9]), ...both('wrist', [0, 12], [9, 7])],
  underarms: both('underarm', [9, 4], [3, 9]),
  legs: [...both('knee', [0, 0], [15, 17]), ...both('shin', [0, 0], [5, 60]), ...both('ankle', [0, 0], [7, 7]), ...both('heel_tendon', [0, 0], [4, 14])],
};

const add = (out, share, given) => {
  if (share > 0) for (const key in given) out[key] = (out[key] ?? 0) + share * given[key];
};
// Blood fills up: marks on top of each other never go beyond a full red.
const settled = out => {
  if (out.blood > 0) out.blood = .85 * (1 - exp(-out.blood / .85));
  return out;
};
const dusk = ({ melanin }) => melanin / (1 + melanin);
// Sore skin is red where it is fair. Much melanin hides the red and is stirred up by it: brown to purple.
const sore = (amount, skin) => {
  const dark = dusk(skin);
  return { blood: amount * (1 - .75 * dark), melanin: 1.15 * amount * dark * dark };
};

/** The colour that a flush gives to skin of the colour `hex`: red where it is fair, darker and duller with much melanin. */
export function blush(hex) {
  const color = new Color(hex), dark = dusk(pigments(color.toArray()));
  return color.multiply(new Color(1.02 - .22 * dark, .58 + .1 * dark, .55 + .12 * dark));
}
/** How sore a whole shaved area is, from 0 to 1, by days since the razor. */
export const soreness = ({ days, burn: burnt, bumps: grown }) => min(1, burnt * smooth(3.6, .2, days) + .3 * grown * smooth(45, 14, days));

// Hairs stand in a jittered grid. The nearest one: where it is, and a number of its own.
function follicle(x, y, step, seed) {
  let best = Infinity, own = 0;
  const u = x / step, v = y / step;
  for (let b = floor(v) - 1; b <= floor(v) + 1; b++) for (let a = floor(u) - 1; a <= floor(u) + 1; a++) {
    const d = hypot(u - a - .5 - .38 * hash(a, b, seed), v - b - .5 - .38 * hash(a, b, seed + 1));
    if (d < best) [best, own] = [d, .5 + .5 * hash(a, b, seed + 2)];
  }
  return [best * step, own];
}

/** Sore, dry skin: a patchy flush with short scratches along the stroke and a red point at every hair. */
function burn({ wide, tall, amount, step, seed, skin }) {
  const dark = dusk(skin);
  return { reach: 1.35 * max(wide, tall), paint(x, y) {
    const r = hypot(x / wide, y / tall) + .55 * noise(x / 21 + .5, y / 21 + .5, seed + 2) + .85 * rough(x / 13, y / 17, seed) + .25 * noise(x / 3.4, y / 5, seed + 3), all = amount * smooth(1.3, -.1, r);
    if (all <= .004) return null;
    const out = {}, patch = smooth(-.35, .5, rough(x / 7, y / 9, seed + 5)), scratch = smooth(.1, .75, noise(x / 1.3, y / 9, seed + 7)) * smooth(-.2, .4, noise(x / 8, y / 11, seed + 8));
    const [far, own] = follicle(x, y, step, seed + 11), point = smooth(.85, .15, far / (.5 + .4 * own)) * smooth(0, .12, 1.25 * smooth(1.5, .1, r) * sqrt(amount) - own), dry = smooth(.25, .7, noise(x / 1.1, y / .9, seed + 13));
    add(out, all * (.3 + .45 * patch), sore(.55, skin));
    add(out, all * scratch, sore(.24, skin));
    // Towards the edge fewer hairs have a point, but each is as red.
    add(out, (.35 + .4 * amount) * point, { ...sore(.5, skin), height: .05 });
    add(out, all * dry * patch, { melanin: -.07 - .16 * dark * skin.melanin, height: .035 });
    add(out, all, { gloss: -.22 });
    return settled(out);
  } };
}

/** Ingrown hairs: firm bumps of 1 to 4 mm in loose groups, and the flat spots of those that have healed. */
function bumps({ wide, tall, amount, dense, seed, skin, coiled }) {
  const next = random(seed), dark = dusk(skin), count = round((6 + 60 * amount) * dense * (coiled ? 1.6 : 1) * (1 + .7 * dark)), list = [], groups = Array.from({ length: 4 }, () => [wide * (1.3 * next() - .65), tall * (1.3 * next() - .65)]);
  for (let i = 0, tries = 0; i < count && tries < 9 * count; tries++) {
    // Two in five stand by themselves, so that the groups have no edge.
    const alone = next() < .4, [a, b] = alone ? [0, 0] : groups[floor(4 * next())], turn = 2 * PI * next(), far = alone ? 1.45 * sqrt(next()) : .4 * sqrt(-2 * Math.log(1 - .95 * next())), x = a + wide * far * cos(turn), y = b + tall * far * sin(turn);
    const flat = next() < .2 + .1 * dark, size = flat ? .5 + (.6 + .45 * dark) * next() ** 1.4 : .5 + 1.25 * next() ** 2.1;
    if (hypot(x / wide, y / tall) > 1.45 || list.some(p => hypot(x - p.x, y - p.y) < .85 * (size + p.size))) continue;
    const kind = next(), lean = 2 * PI * next();
    list.push({ x, y, size, flat, tall: .75 + .5 * next(), age: .55 + .45 * next(), white: !flat && size > .95 && kind < .2, loop: !flat && size > 1.05 && kind > .55, c: cos(lean), s: sin(lean), own: floor(1e6 * next()) });
    i++;
  }
  const strong = .6 + .4 * amount;
  return { reach: 1.47 * max(wide, tall) + 3, paint(x, y) {
    const out = {};
    // Between many bumps the skin stays darker or redder, without an edge.
    const r = hypot(x / wide, y / tall) + .8 * rough(x / 12, y / 12, seed + 5);
    add(out, amount * dense * smooth(1.35, 0, r) * (.5 + .5 * smooth(-.4, .5, rough(x / 5, y / 5, seed + 6))), { blood: .2 * (1 - .8 * dark), melanin: (coiled ? .95 : .55) * dark * dark });
    for (const p of list) {
      const u = x - p.x, v = y - p.y, d = hypot(u, v) / p.size;
      if (d > 3.2) continue;
      const q = d * (1 + (p.flat ? .5 : .22) * noise(.7 * u / p.size + .5, .7 * v / p.size + .5, p.own));
      if (p.flat) {
        add(out, strong * p.age * smooth(1.6, .35, q), { blood: .3 * (1 - .8 * dark), melanin: .1 + 1.7 * dark * dark });
        continue;
      }
      add(out, strong * p.age * smooth(1.6, .1, q), sore(.5, skin));
      add(out, strong * p.age * smooth(3.1, .6, d + .3 * noise(x / 1.7, y / 1.7, p.own + 1)), sore(.42, skin));
      if (dark > .4) add(out, strong * smooth(1.35, .4, q), { vein: .3 * dark });
      const dome = max(0, 1 - (d / 1.35) ** 2);
      add(out, dome * dome * p.tall, { height: (.42 + .2 * dark) * p.size ** .8 });
      // The hair that is caught shows as a dark point.
      if (!p.white && !p.loop) add(out, smooth(.42, .1, d * p.size / .6), { melanin: .55 });
      add(out, smooth(1.1, .3, d), { gloss: .22 + .2 * dark });
      if (p.white) add(out, smooth(.62, .3, d), { blood: -.5, melanin: -.06 - .3 * skin.melanin, height: .03 });
      if (p.loop) {
        // The hair turns back into the skin and shows through it as a dark bow.
        const a = u * p.c + v * p.s, b = v * p.c - u * p.s, bow = .72 * p.size;
        add(out, smooth(.34, .1, abs(hypot(a, b) - bow)) * smooth(-.2, .5, b), { melanin: .5 });
      }
    }
    return settled(out);
  } };
}

// A cut bleeds, dries to a scab within a day, loses it after about five and stays pink for a few more.
const HEALED = 12;
function nick({ days, small, seed, skin }) {
  const next = random(seed), t = days / (.85 + .4 * next()), dark = dusk(skin);
  const wet = smooth(1.5, .5, t), scab = smooth(.5, 1.5, t) * smooth(6.6, 4.6, t), pink = smooth(HEALED, 6, t);
  const long = next() < .12 || small ? (small ? .6 : 1.8) + 1.2 * next() : 3 + 4 * next(), wide = .34 + .2 * next(), lean = (next() < .65 ? 90 : 0) + 34 * (next() - .5), c = cos(lean * PI / 180), s = sin(lean * PI / 180);
  // It bleeds from one spot: a bead stands there, or the blood has run down or been wiped.
  const from = .7 * long * (next() - .5), bead = small ? .5 + .2 * next() : .75 + .6 * next(), run = !small && next() < .35 ? 3 + 5 * next() : 0, wiped = !small && !run && next() < .65, side = next() < .5 ? -1 : 1, x0 = -s * from, y0 = c * from;
  return { reach: max(.5 * long, abs(from) + (wiped ? 5 : run)) + 3, paint(x, y) {
    // `v` runs along the cut, `u` across it.
    const out = {}, u = x * c + y * s, v = y * c - x * s, end = max(0, abs(v) - .5 * long), bend = .16 * noise(v / 1.6, 3, seed);
    const taper = .55 + .45 * sqrt(max(0, 1 - (2 * v / (long + .6)) ** 2)), d = hypot(u - bend, end) / (wide * taper), halo = hypot(u, end) + 1.1 * noise(x / 1.6, y / 1.6, seed + 1);
    add(out, (.35 + .65 * max(wet, scab)) * pink * smooth(3, .2, halo), sore(.32, skin));
    if (wet) {
      const drop = hypot(x - x0, y - y0 + .25 * bead) / bead, down = y0 - y, thin = smooth(.62, .2, abs(x - x0 - .7 * noise(y / 5, 1, seed + 2) * smooth(0, 3, down)) / (1 - .35 * smooth(0, run, down))) * smooth(-.2, .3, down) * smooth(run, run - .8, down);
      const smear = wiped ? smooth(1, .1, hypot((x - x0 - side * 2.6) / 3.6, (y - y0) / 1.1) + .35 * noise(x / 2, y / .6, seed + 4)) : 0, core = max(smooth(1.5, .7, d), smooth(1.1, .85, drop), run ? .85 * thin : 0);
      add(out, wet * core, { blood: 1, melanin: .26 + .4 * smooth(1, .2, drop), gloss: .75 });
      add(out, wet * smear * (1 - core), { blood: .8, melanin: .1, gloss: .2 });
      add(out, wet * sqrt(max(0, 1 - drop * drop)), { height: .55 * bead });
    }
    if (scab) {
      // Dry blood has a broken edge and is thicker where the bead stood.
      const thick = d - .9 * bell(hypot(x - x0, y - y0), 0, .8 * bead) + .4 * noise(x / .7, y / .7, seed + 6), crust = smooth(1.75, 1.05, thick);
      add(out, scab * crust, { blood: .6, melanin: 1.25 + .3 * noise(x / .8, y / .8, seed + 7) - .45 * dark, gloss: -.1, height: .16 + .06 * noise(x / .6, y / .6, seed + 8) });
    }
    const line = pink * (1 - max(wet, scab)) * smooth(1.9, .7, d);
    add(out, line, { ...sore(.45, skin), gloss: .15 });
    return out;
  } };
}

// The skin of the armpit is folded while the arm hangs and opens to more than twice
// its height when the arm goes up, which is when anybody sees it.
const FOLD = 2.5;
const folded = (at, { reach, paint }) => at.startsWith('underarm') ? { reach, paint: (x, y) => paint(x, FOLD * y) } : { reach, paint };

// The pictures that a figure has, and the places that go first
// when a figure shaves more than they hold: joined ones would all turn coarse.
// Seams of the map run through the neck, the armpit and the ankle, which take two each.
const ROOM = 12, SPARE = ['thigh_r', 'chin', 'thigh_l', 'knee_r', 'shoulder_blade_r', 'forearm_l', 'ankle_r', 'knee_l', 'ankle_l', 'underarm_r', 'shin_r'];
function fitting(sores, cuts) {
  let kept = sores;
  const cost = () => [...new Set([...kept, ...cuts].map(({ at }) => at))].reduce((sum, at) => sum + (/^(neck|underarm|ankle)/.test(at) ? 2 : 1), 0);
  for (const at of SPARE) {
    if (cost() <= ROOM) break;
    // Every shaved area keeps a mark of each kind that it asks for.
    kept = kept.filter(sore => sore.at !== at || !kept.some(other => other.at !== at && other.area === sore.area && other.kind === sore.kind));
  }
  return [...kept, ...cuts].map(({ area, kind, ...patch }) => patch);
}

const mixed = (seed, text) => [...text].reduce((h, letter) => Math.imul(h ^ letter.charCodeAt(0), 16777619), seed ^ 0x811c9dc5) >>> 0;

/**
 * Skin patches for the marks in `shaving`, as `readShaving` returns it. `coiled`
 * hair grows back into the skin more often. Only shaved areas get any, and
 * nothing lies below the waist of the shorts on the trunk.
 */
export function razorPatches({ shaving, figure, seed = 0, coiled = false }) {
  const sores = [], cuts = [], skin = pigments(new Color(figure.skinHex).toArray());
  for (const [area, { days, burn: burnt, bumps: grown, nicks }] of Object.entries(shaving ?? {})) {
    // Sore skin calms within three days, ingrown hairs within weeks.
    const step = FOLLICLES[area] ?? LEG, red = burnt * smooth(3.6, .2, days), lumps = grown * smooth(45, 14, days), own = (at, kind) => mixed(seed, area + kind + at);
    if (red > .01) for (const [at, shift, wide, tall, share, turn = 0] of BURN[area]) sores.push({ area, kind: 'burn', at, shift, turn, ...folded(at, burn({ wide, tall, amount: red * share, step, seed: own(at, 'burn'), skin })) });
    if (lumps > .01) for (const [at, shift, wide, tall, dense] of BUMPS[area]) sores.push({ area, kind: 'bumps', at, shift, ...folded(at, bumps({ wide, tall, amount: lumps, dense, seed: own(at, 'bumps'), skin, coiled })) });
    if (days >= HEALED * 1.25) continue;
    const next = random(own('', 'nicks')), places = NICKS[area].map(place => [next(), place]).sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < round(nicks); i++) {
      const [, [at, [x, y], [a, b], small]] = places[i % places.length];
      cuts.push({ at, shift: [x + a * (2 * next() - 1), y + b * (2 * next() - 1)], ...folded(at, nick({ days, small, seed: own(at, 'nick' + i), skin })) });
    }
  }
  return fitting(sores, cuts);
}
