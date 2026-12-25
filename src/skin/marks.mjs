// Marks that skin carries: birthmarks, scars, conditions and the traces of
// everyday life. A mark is paint on a flat frame at one place of the body, in
// millimetres: `x` to the right and `y` up as an onlooker sees it. It adds to
// the two pigments of the skin (blood, melanin), so the same redness turns
// brown or purple on dark skin, and it can have height, shine and lost pores.
import { expectOptions } from '../shared/options.mjs';
import { bell, random, smooth } from './chart.mjs';
import { face, frameAt, middlePlaces, pairedPlaces } from './places.mjs';

const { abs, atan2, cos, exp, floor, hypot, max, min, PI, round, sin, sqrt } = Math;
const lerp = (a, b, t) => a + (b - a) * t;

// Smooth noise around zero, without a grid to store.
const hash = (x, y, seed) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ h >>> 13, 1103515245);
  return ((h ^ h >>> 16) >>> 0) / 2147483648 - 1;
};
function noise(x, y, seed) {
  const a = floor(x), b = floor(y), u = smooth(0, 1, x - a), v = smooth(0, 1, y - b);
  return lerp(lerp(hash(a, b, seed), hash(a + 1, b, seed), u), lerp(hash(a, b + 1, seed), hash(a + 1, b + 1, seed), u), v);
}
const rough = (x, y, seed) => .57 * noise(x, y, seed) + .28 * noise(2.1 * x + 7, 2.1 * y, seed + 1) + .15 * noise(4.3 * x, 4.3 * y + 3, seed + 2);

// Round dots in a share of the cells of a grid, each at a place and of a size of its own.
function dots(x, y, seed, share) {
  const some = (a, b, more) => .5 + .5 * hash(a, b, seed + more);
  let most = 0;
  for (let b = floor(y) - 1; b <= floor(y) + 1; b++) for (let a = floor(x) - 1; a <= floor(x) + 1; a++) {
    if (some(a, b, 0) > share) continue;
    const size = .14 + .2 * some(a, b, 1);
    most = max(most, smooth(size, .6 * size, hypot(x - a - .2 - .6 * some(a, b, 2), y - b - .2 - .6 * some(a, b, 3))));
  }
  return most;
}

// Thin skin lies in fine creases: narrow valleys that run mostly one way and cross here and there. From 0 down to about -1.6.
const crinkle = (x, y, seed) => -smooth(.26, 0, abs(noise(x / 2.6, y / .85, seed))) - .6 * smooth(.2, 0, abs(noise((x + .7 * y) / 1.1, (y - .5 * x) / 2.4, seed + 1)));

// How far inside a shape of round lobes a point lies, in the unit of `lobes`.
const within = (lobes, x, y) => {
  let most = -Infinity;
  for (const [a, b, r] of lobes) most = max(most, r - hypot(x - a, y - b));
  return most;
};

// `out` holds melanin, blood, vein, height in metres, gloss, lost pores and lost colour of the hairs.
const put = (out, share, { melanin = 0, blood = 0, vein = 0, height = 0, gloss = 0, plain = 0 }) => {
  out[0] += share * melanin;
  out[1] += share * blood;
  out[2] = max(out[2], share * vein);
  out[3] += .001 * share * height;
  out[4] += share * gloss;
  out[5] = max(out[5], share * plain);
};

// Inflamed skin is red where it is fair. Under much melanin, which it stirs up further, it looks brown to purple.
const flush = (amount, { melanin }) => {
  const dark = melanin / (1 + melanin);
  return { blood: amount * (1 - .6 * dark), melanin: .45 * amount * dark };
};

// Redness fades over months, first quickly. Old scars end up pale, on dark skin with a darker rim.
const redness = months => exp(-months / 9), paleness = months => smooth(3, 24, months);

/**
 * Each kind: its usual size in millimetres, the places where it is common, one of
 * which it takes when the recipe names none, `side` if one side is usual, and
 * `make`, which returns how far it reaches and how it paints. `skin` holds the
 * melanin and blood of the person.
 */
const KINDS = {
  // Widened capillaries, flat, with a border like a coastline (StatPearls 2023, Nevus flammeus, NBK563254).
  port_wine_stain: { size: 60, at: ['cheek', 'temple', 'neck', 'forearm', 'shoulder'], make: ({ size, strength, seed, skin }) => ({
    reach: .85 * size,
    paint(x, y, out) {
      const r = hypot(x, y * 1.2) / (.5 * size) + .62 * rough(x / (.36 * size), y / (.36 * size), seed) + .11 * noise(x / 3.5, y / 3.5, seed + 5) + .05 * noise(x / 1.3, y / 1.3, seed + 6);
      // Wine and pink lie in blotches, and in places it fades instead of ending.
      const blotch = rough(x / 8, y / 8, seed + 9), fade = .13 + .4 * smooth(.3, .8, rough(x / 17, y / 17, seed + 13));
      put(out, strength * smooth(1.05, 1.05 - fade, r) * (.62 + .62 * smooth(.25, .8, blotch) + .1 * noise(x / 1.4, y / 1.4, seed + 11)), { blood: .82, vein: .2 + .3 * smooth(.4, .8, blotch), melanin: .06 + .12 * skin.melanin });
    },
  }) },
  cafe_au_lait: { size: 28, at: ['flank', 'thigh', 'upper_arm', 'shoulder_blade', 'forearm', 'neck'], make: ({ size, strength, seed, skin }) => ({
    reach: .75 * size,
    paint(x, y, out) {
      const r = hypot(x / 1.18, y) / (.46 * size) + .3 * rough(x / (.4 * size), y / (.4 * size), seed) + .05 * noise(x / 2, y / 2, seed + 5);
      put(out, strength * smooth(1.05, .96, r), { melanin: .34 + .2 * skin.melanin });
    },
  }) },
  raised_mole: { size: 5, at: ['cheek', 'jaw', 'neck', 'upper_back', 'chin', 'chest'], make: ({ size, strength, seed, skin }) => ({
    reach: .8 * size,
    paint(x, y, out) {
      const r = hypot(x, 1.12 * y) / (.5 * size) + .1 * noise(x / (.4 * size), y / (.4 * size), seed), in_ = smooth(1.12, .82, r);
      put(out, in_, { melanin: strength * (.55 + .35 * skin.melanin) * (1 + .25 * noise(x, y, seed + 3)), gloss: .08, plain: 1, height: sqrt(max(0, 1 - min(1, r) ** 2)) * min(1.6, .24 * size) * (1 + .1 * noise(x / .7, y / .7, seed + 4)) });
    },
  }) },
  // A closed cut: a thin line, sometimes with the dots of its stitches.
  surgical_scar: { size: 70, at: ['forearm', 'knee', 'belly', 'shin', 'wrist', 'neck'], make: ({ size, strength, seed, skin, months }) => {
    const wide = 1.1 + .012 * size, red = redness(months), pale = paleness(months), stitches = hash(1, 2, seed) > 0;
    return {
      reach: .5 * size + 8,
      paint(x, y, out) {
        const bend = .015 * size * noise(y / (.4 * size), 3, seed) + .35 * noise(y / 5, 9, seed), along = smooth(.5 * size + 1, .5 * size - 5, abs(y));
        const w = wide * (.75 + .35 * noise(y / 11, 1, seed + 2)) * sqrt(along), d = abs(x - bend) / max(.3, w);
        const core = strength * along * smooth(1.35, .45, d), rim = strength * along * smooth(2.8, 1.2, d) * (1 - core);
        put(out, core, { blood: .7 * red, melanin: -(.18 + .32 * skin.melanin) * pale, gloss: .5, plain: 1, height: .45 * red - .24 * pale + .06 * noise(y / 2.5, x, seed + 3) });
        put(out, rim, { blood: .3 * red, melanin: .1 * skin.melanin });
        // Hairs stay clear of it by a millimetre.
        put(out, along * smooth(w + 1.4, w + .6, abs(x - bend)), { plain: .5 });
        if (!stitches) return;
        const step = 7, k = floor(y / step), v = y - (k + .5) * step;
        if (abs((k + .5) * step) < .46 * size) put(out, .7 * strength * smooth(1, .5, hypot(abs(x - bend) - 3.4 - wide, v) / .7), { blood: .5 * red, melanin: -.25 * skin.melanin * pale, plain: 1, height: -.1 });
      },
    };
  } },
  // A wound that healed open: broad, thin and shiny, with fine wrinkles.
  wide_scar: { size: 34, at: ['knee', 'shin', 'elbow', 'forearm', 'chin'], make: ({ size, strength, seed, skin, months }) => {
    const red = redness(months), pale = paleness(months);
    return { reach: .75 * size, paint(x, y, out) {
      const r = hypot(x * 1.9, y) / (.5 * size) + .36 * rough(x / (.3 * size), y / (.3 * size), seed), core = strength * smooth(1.22, .66, r), rim = strength * smooth(1.5, .95, r) * (1 - core);
      put(out, core, { blood: .75 * red + .06, melanin: -(.2 + .5 * skin.melanin) * pale * (.8 + .4 * noise(x / 4, y / 4, seed + 4)), gloss: .4, plain: 1, height: .35 * red - .28 * pale + .09 * noise(x / 1.1, y / 4, seed + 5) });
      put(out, rim, { melanin: .08 + .2 * skin.melanin, blood: .2 * red });
    } };
  } },
  // Mottled, tight and ridged skin.
  burn_scar: { size: 80, at: ['forearm', 'back_of_hand', 'neck', 'shoulder', 'calf'], make: ({ size, strength, seed, skin, months }) => {
    const red = redness(.6 * months), pale = paleness(months);
    return { reach: .85 * size, paint(x, y, out) {
      const r = hypot(x * 1.25, y) / (.5 * size) + .7 * rough(x / (.36 * size), y / (.36 * size), seed), core = strength * smooth(1.04, .9, r), patch = rough(x / 11, y / 11, seed + 6);
      const ridge = 1 - abs(noise(x / 6 + 1.5 * noise(y / 9, x / 9, seed), y / 9, seed + 7)) * 2;
      put(out, core, { blood: .6 * red + .16 + .25 * patch, melanin: skin.melanin * (pale * (-.32 - .7 * patch) + .12) - .1 * pale, gloss: .45, plain: 1, height: .55 * max(-.3, ridge) - .1 });
      put(out, strength * smooth(1.18, 1, r) * (1 - core), { melanin: .15 * skin.melanin + .05 });
    } };
  } },
  // Scar tissue that grows out over the wound on all sides, in firm, shining lobes
  // with a steep round shoulder (Andrews et al. 2016, Matrix Biol 51:37).
  keloid: { size: 34, at: ['shoulder', 'breastbone', 'upper_back', 'jaw'], make: ({ size, strength, seed, skin }) => {
    const next = random(seed), count = 5 + floor(3 * next()), dark = skin.melanin / (1 + skin.melanin), tall = min(3.8, .15 * size);
    const lobes = Array.from({ length: count }, (_, i) => {
      const t = 2 * i / (count - 1) - 1, r = size * (.25 - .08 * t * t) * (.8 + .4 * next());
      return [(i % 2 ? 1 : -1) * size * (.03 + .13 * next()), t * (.5 * size - r), r];
    });
    return { reach: .75 * size + 4, paint(x, y, out) {
      // Round lobes melt into each other, and rise from the skin like a drop.
      let sum = 0;
      for (const [a, b, r] of lobes) sum += max(0, 1 - ((x - a) ** 2 + (y - b) ** 2) / (2.6 * r * r)) ** 2;
      const deep = .16 * size * (sum + .16 * noise(x / (.17 * size), y / (.17 * size), seed + 3) - .34), core = smooth(-.05, .5, deep), rise = max(0, 1 - exp(-deep / (.17 * size))) ** .8 * (.55 + .6 * (1 - exp(-.8 * sum))), top = smooth(.2, 1.6, deep), far = lobes.reduce((least, [a, b, r]) => min(least, hypot(x - a, y - b) - 1.12 * r), Infinity) + .8 * noise(x / 4, y / 4, seed + 7), pulled = smooth(.16 * size + 2, 0, far) ** 2 * (1 - core);
      put(out, core, { blood: .62 * (1 - .75 * dark) + .1 * noise(x / 6, y / 6, seed + 4), melanin: .02 + .2 * dark, gloss: (.8 - .3 * dark) * top, plain: 1, height: strength * tall * rise * (1 + .12 * noise(x / 9, y / 9, seed + 5)) });
      // It pulls the skin around it up into a short slope, darker or redder than the rest.
      put(out, strength * pulled, { blood: .3 * (1 - .6 * dark), melanin: .34 * dark, plain: .5, height: .09 * tall });
    } };
  } },
  // A small round scar: sunken lobes round a creased middle.
  bcg_scar: { size: 9, at: ['upper_arm'], side: 'left', make: ({ size, strength, seed, skin }) => {
    const next = random(seed), light = 1 / (1 + 2.5 * skin.melanin), low = (.4 + .2 * next()) * (.13 + .87 * light), grain = .5 * (next() - .5);
    // On fair skin two of three stay pinkish brown. The others, and those on dark skin, are paler than the skin.
    const pink = next() < .65 ? light : .55 * light, count = 4 + floor(3.5 * next()), wide = next() < .3 ? .29 : .35, from = 2 * PI * next();
    // They lie in a broken ring or close together.
    const lobes = Array.from({ length: count }, (_, i) => {
      const t = from + 2 * PI * (i + .8 * next()) / (count + .8), far = size * (wide + .1 * (next() - .5));
      return [far * cos(t), .85 * far * sin(t), -sin(t), cos(t), size * (.075 + .085 * next() ** 1.5), 1 - .6 * next() ** 1.5];
    });
    return { reach: 1.05 * size, paint(x, y, out) {
      const r = hypot(x, 1.15 * y) / ((wide + .2) * size) + .3 * noise(x / (.45 * size) + .4, y / (.45 * size) + .6, seed), core = strength * smooth(1.3, .5, r);
      let lobe = 0;
      for (const [u, v, c, d, thick, deep] of lobes) {
        const along = (x - u) * c + (y - v) * d, across = (y - v) * c - (x - u) * d;
        lobe = max(lobe, deep * smooth(1.9, .3, hypot(along / 1.6, across) / thick + .8 * noise(x / 1.7 + .5, y / 1.7 + .5, seed + 8) + .35 * noise(x / .8 + .5, y / .8 + .5, seed + 9)));
      }
      put(out, core, { melanin: -(.03 + .4 * skin.melanin) * (1 - lobe), blood: -.03 * (1 - lobe), gloss: .3 * light - .1 * (1 - light), plain: .6, height: .13 * crinkle(x, y + grain * x, seed + 3) * (.4 + .6 * light) + .12 * (1 - lobe) });
      put(out, strength * lobe, { blood: .2 * light + .55 * pink, vein: .22 * pink, melanin: .1 + .3 * pink + .04 * skin.melanin * (1 - light), height: -low });
    } };
  } },
  // A stamp of nine needles 4.5 mm apart, pressed twice, one above the other (Japan BCG Laboratory,
  // package insert). Some needles leave little or nothing.
  bcg_multipuncture_scar: { size: 34, at: ['upper_arm'], side: 'left', make: ({ size, strength, seed, skin }) => {
    const next = random(seed), step = 4.5 * size / 29, spots = [];
    for (const way of [1, -1]) {
      const turn = .3 * (next() - .5), slant = .5 + .5 * (next() - .5), a = 1.6 * (next() - .5), b = way * 10 * size / 29 + (next() - .5);
      for (let i = -1; i < 2; i++) for (let k = -1; k < 2; k++) {
        const u = step * i + .5 * (next() - .5), v = step * k + .5 * (next() - .5), clear = next() < .12 ? .25 * next() : 1 - .45 * next() ** 2, r = step * (.34 + .1 * next()), lean = slant + .3 * (next() - .5);
        spots.push([a + u * cos(turn) - v * sin(turn), b + u * sin(turn) + v * cos(turn), r, clear, cos(lean), sin(lean)]);
      }
    }
    return { reach: .65 * size, paint(x, y, out) {
      // Ovals that lean the same way, each a small bowl with a low lip: one side of it catches the light.
      for (const [a, b, r, clear, c, s] of spots) {
        const u = x - a, v = y - b, d = hypot(u * c + v * s, 1.35 * (v * c - u * s)) / r + .16 * noise(x / 2.3 + .5, y / 2.3 + .5, seed + 5);
        if (d > 2.2) continue;
        put(out, strength * clear * smooth(1.2, .75, d), { melanin: -(.02 + .17 * skin.melanin), blood: -.03, gloss: .34, plain: .8 });
        put(out, strength * clear, { height: 1.25 * (.1 * bell(d, 1.3, .25) - .5 * smooth(1.2, .1, d)) + .05 * crinkle(x, y, seed + 7) * smooth(1, .7, d), melanin: (.05 + .02 * skin.melanin) * bell(d, 1.25, .3), blood: .09 * bell(d, 1.25, .3) });
      }
    } };
  } },
  // A sunken scar with an uneven, pitted floor. Folds run in from the skin around it.
  smallpox_scar: { size: 12, at: ['upper_arm'], side: 'left', make: ({ size, strength, seed, skin }) => {
    const next = random(seed), dark = skin.melanin / (1 + skin.melanin), calm = 1 - .45 * dark, deep = (.95 + .35 * next()) * calm, long = 1.05 + .3 * next(), many = 8 + floor(7 * next());
    const pits = Array.from({ length: 4 + floor(4 * next()) }, () => {
      const t = 2 * PI * next(), far = .3 * size * sqrt(next());
      return [far * cos(t), far * sin(t) / long, size * (.06 + .07 * next()), .4 + .6 * next()];
    });
    // Where round the edge a fold runs in, how wide it is, and where it begins and ends.
    const folds = Array.from({ length: many }, (_, i) => [2 * PI * (i + .8 * next()) / many, .6 + .7 * next(), .95 + .25 * next(), .5 + .3 * next(), .25 + .75 * next()]);
    return { reach: 1.1 * size, paint(x, y, out) {
      const far = hypot(x, long * y), a = far ? x / far : 0, b = far ? y / far : 0, turn = atan2(b, a);
      const off = smooth(.05 * size, .42 * size, far), r = far / (.5 * size) + .16 * off * noise(1.3 * a + 3, 1.3 * b, seed) + .1 * rough(x / 3.2, y / 3.2, seed + 1), core = strength * smooth(1.25, .6, r);
      // More pigment along the edge, in some parts than in others.
      const edge = bell(r, 1.05, .16) * (.45 + .55 * smooth(-.35, .35, noise(a + 4, b + 4, seed + 6)));
      let pit = 0, fold = 0;
      const crease = -crinkle(x / 1.7, (y + .3 * x) / 1.7, seed + 4) * smooth(1.05, .8, r);
      for (const [u, v, wide, low] of pits) pit = max(pit, low * smooth(1.6, 0, hypot(x - u, y - v) / wide + .3 * noise(x / 1.5, y / 1.5, seed + 7)));
      for (const [at, wide, to, from, high] of folds) {
        const aside = atan2(sin(turn - at), cos(turn - at)) * far + .5 * noise(far / 1.8, at, seed + 2);
        fold = max(fold, high * smooth(1.6, 0, abs(aside) / wide) * smooth(from - .15, from + .3, r) * smooth(to + .3, to - .2, r));
      }
      put(out, core, { melanin: -(.04 + .28 * skin.melanin) * (1 + .35 * rough(x / 2.6, y / 2.6, seed + 5) - .7 * pit), blood: .02 + .06 * pit, gloss: .36 - .3 * dark, plain: .8 });
      put(out, strength, { height: -deep * (smooth(1.18, .6 + .2 * off * noise(1.7 * a + 1, 1.7 * b, seed + 9), r) * (1 + .4 * off * noise(1.2 * a + 6, 1.2 * b, seed + 3)) + .5 * pit) + (.8 * fold - .24 * crease) * calm * smooth(1.15, .85, r) + .14 * bell(r, 1.24, .14), blood: .16 * edge + .08 * crease, melanin: (.14 + .05 * skin.melanin) * edge + (.03 + .05 * skin.melanin) * crease - (.05 + .1 * skin.melanin) * fold });
    } };
  } },
  // Colours of a bruise by day: red, then blue and purple, then green and yellow (Langlois and Gresham 1991, Forensic Sci Int 50:227).
  bruise: { size: 46, at: ['shin', 'thigh', 'forearm', 'upper_arm', 'knee'], days: 3, make: ({ size, strength, seed, days }) => {
    const blue = smooth(-.5, 1.5, days) * smooth(11, 4, days), yellow = smooth(1.5, 7, days), fade = smooth(18, 9, days), fresh = smooth(3, 0, days);
    return { reach: 1.05 * size, paint(x, y, out) {
      // Blood under the skin has no edge: a dark middle, patches of other depth, and a rim that turns yellow first.
      const r = hypot(x, y * 1.15) / (.5 * size) + (.34 * noise(x / (.4 * size) + .4, y / (.4 * size) + .6, seed) + .14 * noise(x / (.15 * size) + .3, y / (.15 * size) + .7, seed + 2)), all = strength * fade * smooth(1.6, -.3, r), rim = smooth(.3, 1, r + .3 * noise(x / (.2 * size) + .5, y / (.2 * size) + .5, seed + 4));
      put(out, all, { blood: .95 * fresh + .85 * blue * (1 - .9 * rim), vein: 1.95 * blue * (1 - .75 * rim) + .25 * yellow, melanin: .06 * blue + yellow * (.34 + .34 * rim), height: .5 * smooth(4, 0, days) * smooth(1.2, 0, r) });
    } };
  } },
  scrape: { size: 26, at: ['knee', 'elbow', 'forearm', 'shin', 'palm'], make: ({ size, strength, seed }) => ({
    reach: .8 * size,
    paint(x, y, out) {
      const r = hypot(x * 1.3, y) / (.5 * size) + .45 * rough(x / (.4 * size), y / (.4 * size), seed), streak = smooth(-.1, .5, noise(x / 1.1, y / 14, seed + 3) + .4 * noise(x / 3, y / 5, seed + 4)), all = strength * smooth(1.05, .75, r);
      put(out, all, { blood: .3 + .65 * streak, melanin: .22 * streak, height: .16 * streak - .06, gloss: .28 * streak, plain: .8 });
      put(out, strength * smooth(1.6, .9, r) * (1 - all), { blood: .22 });
    },
  }) },
  // Cloth on the skin, made by plaster.mjs.
  plaster: { size: 72, at: ['forearm', 'knee', 'wrist', 'shin'] },
  // Old lines that have long healed: pale, thin and flat. Only a recipe that names them gets them.
  healed_self_harm_scars: { size: 50, at: ['inner_forearm'], make: ({ size, strength, seed, skin }) => {
    const next = random(seed), lines = Array.from({ length: 7 }, (_, i) => ({ y: (i - 3) * size / 8 + 3 * (next() - .5), long: size * (.28 + .2 * next()), x: 8 * (next() - .5), tilt: .16 * (next() - .5), wide: .55 + .4 * next(), clear: .5 + .4 * next() }));
    return { reach: .75 * size, paint(x, y, out) {
      for (const line of lines) {
        const u = x - line.x, d = abs(y - line.y - line.tilt * u - .4 * noise(u / 9, line.y, seed)), end = smooth(.5 * line.long, .38 * line.long, abs(u));
        put(out, strength * line.clear * end * smooth(1.3, .5, d / line.wide), { melanin: -(.12 + .26 * skin.melanin), blood: -.03, gloss: .14, plain: .7, height: -.03 });
      }
    } };
  } },
};

/** Kinds of marks that a recipe can place. */
export const skinMarkIds = Object.freeze(Object.keys(KINDS));
// Scars and bruises alone change with time, and cloth has no strength.
const takes = (id, key) => ({ months: /^(surgical|wide|burn)_scar$/, days: /^bruise$/, strength: /^(?!plaster)/, color: /^plaster$/ })[key]?.test(id) ?? true;
const RANGE = { size: [1, 200], strength: [0, 1], turn: [-360, 360], months: [0, 1200], days: [0, 30], seed: [0, 2 ** 32] };
/** Complete one entry of `skin.marks`. */
export function skinMark(given, number) {
  const name = 'skin.marks[' + number + ']';
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected ' + name + ' as an object');
  if (!Object.hasOwn(KINDS, given.id)) throw new RangeError(name + '.id is ' + given.id + ', not one of ' + skinMarkIds.join(', '));
  const kind = KINDS[given.id], mark = { id: given.id, at: null, side: null, size: kind.size, strength: .8, turn: 0, shift: [0, 0], months: 48, days: 3 }, fields = ['at', 'side', 'shift', ...Object.keys(RANGE), 'color'].filter(key => takes(mark.id, key));
  expectOptions(given, ['id', ...fields], 'field of a ' + mark.id);
  if (takes(mark.id, 'color')) mark.color = '#c99a76';
  for (const [key, value] of Object.entries(given)) {
    if (key === 'id') continue;
    if (key === 'at') {
      if (![...middlePlaces, ...pairedPlaces].includes(value)) throw new RangeError(name + '.at is ' + value + ', not one of ' + [...middlePlaces, ...pairedPlaces].join(', '));
    } else if (key === 'side') {
      if (value !== 'left' && value !== 'right') throw new RangeError(name + '.side is ' + value + ', not one of left, right');
    } else if (key === 'shift') {
      if (!Array.isArray(value) || value.length !== 2 || !value.every(x => Number.isFinite(x) && abs(x) <= 200)) throw new RangeError('Expected ' + name + '.shift as two distances in millimetres');
    } else if (key === 'color') {
      if (!/^#[0-9a-f]{6}$/i.test(value)) throw new TypeError('Expected ' + name + '.color as #rrggbb');
    } else if (!Number.isFinite(value) || value < RANGE[key][0] || value > RANGE[key][1]) throw new RangeError('Expected ' + name + '.' + key + ' from ' + RANGE[key].join(' to '));
    mark[key] = value;
  }
  if (mark.side && middlePlaces.includes(mark.at)) throw new RangeError(name + '.side has no meaning at ' + mark.at + ', which lies in the middle');
  return mark;
}

/**
 * Millimetres from the middle of a frame over the skin, to the right and up, or
 * null beyond `reach` and on another side of the limb. The way over a curve
 * counts for up to `stretch` times the straight one.
 */
export function flatten({ point, n, x, y }, p, normal, facing, reach, stretch = 1.6) {
  const a = p[0] - point.x, b = p[1] - point.y, c = p[2] - point.z, far = 1000 * hypot(a, b, c);
  if (far > reach || normal[0] * n.x + normal[1] * n.y + normal[2] * n.z < facing) return null;
  const u = a * x.x + b * x.y + c * x.z, v = a * y.x + b * y.y + c * y.z;
  // Around a curve the way over the skin counts.
  const k = min(1000 * stretch, far / max(hypot(u, v), 1e-9));
  return [k * u, k * v];
}

const item = (frame, { reach, paint, stretch }) => ({
  point: frame.point, n: frame.n,
  spots: [[frame.point.x, frame.point.y, frame.point.z, .001 * reach]],
  paint(p, normal, out) {
    // The other side of a finger or an arm is another place.
    const flat = flatten(frame, p, normal, reach < 30 ? .15 : -.3, 1.05 * reach, stretch);
    if (flat) paint(flat[0], flat[1], out);
  },
});

/**
 * Tells what paint does to the hair at a point, or null when no item has the
 * `flag`: `bald` where a scar keeps hair away, `white` where skin and hairs have
 * lost their pigment. `raw` points are where the base has them, before the
 * figure's own proportions.
 */
export function hairTest({ points }, items, position, flag) {
  const slot = { bald: 5, white: 6 }[flag], found = items.filter(item => item[flag]).map(({ point, n, paint }) => {
    let best = Infinity, at = 0;
    for (let i = 0; i < position.count; i++) {
      const d = (points[3 * i] - point.x) ** 2 + (points[3 * i + 1] - point.y) ** 2 + (points[3 * i + 2] - point.z) ** 2;
      if (d < best) [best, at] = [d, i];
    }
    return { normal: n.toArray(), paint, move: [0, 1, 2].map(k => points[3 * at + k] - position.getComponent(at, k)) };
  });
  const p = [0, 0, 0], out = new Float64Array(7);
  return found.length ? ({ x, y, z }, raw = false) => found.some(({ normal, paint, move }) => {
    [x, y, z].forEach((value, k) => { p[k] = value + (raw ? move[k] : 0); });
    out.fill(0);
    paint(p, normal, out);
    return out[slot] > .4;
  }) : null;
}

/** Places of the face where a round patch of beard or brow is missing. They leave no colour. */
export const bareSpots = (surface, spots) => spots.map(([at, size, shift]) => Object.assign(item(frameAt(surface, at, { shift }), {
  reach: 1.2 * size, paint: (x, y, out) => put(out, smooth(1.05, .95, hypot(x, y) / size), { plain: .5 }),
}), { bald: true }));

// The seed of a mark and the frame that it lies in.
function settle(surface, mark, i, seed) {
  const own = (mark.seed ?? seed + 7919 * (i + 1)) >>> 0, next = random(own), common = KINDS[mark.id].at.filter(name => !mark.side || pairedPlaces.includes(name));
  const at = mark.at ?? common[floor(next() * common.length)], side = mark.side ?? KINDS[mark.id].side ?? (next() < .5 ? 'left' : 'right');
  return { own, frame: frameAt(surface, pairedPlaces.includes(at) ? at + '_' + side[0] : at, mark) };
}

/** Plasters with the frame that each one lies in. */
export const plasters = (surface, marks, seed) => marks.map((mark, i) => mark.id === 'plaster' && { mark, frame: settle(surface, mark, i, seed).frame }).filter(entry => entry?.frame);

/** One item of paint per mark, for `skinLayers`. */
export function paintMarks(surface, marks, { seed, skin }) {
  return marks.map((mark, i) => {
    const kind = KINDS[mark.id], { own, frame } = kind.make ? settle(surface, mark, i, seed) : {};
    return frame && Object.assign(item(frame, kind.make({ ...mark, seed: own, skin })), { large: mark.size >= LARGE, bald: /_scar$|keloid/.test(mark.id) });
  }).filter(Boolean);
}

// Conditions spread over their usual sites. Each returns a list of `[place, reach, paint]`,
// where a place is a name, a point of the face map, or `{ on, shift, turn, ahead }`
// beside one. `ahead` looks straight at the face, where the lips turn every way.
const sides = name => [name + '_l', name + '_r'];
const SPREAD = {
  // Papules, pustules and blackheads, and the spots they leave: red on fair skin, dark on dark skin.
  acne(strength, next, skin) {
    const list = [], { melanin } = skin, dark = melanin / (1 + melanin);
    const spot = kind => {
      const [s, y, a, b] = [[0, .69, .1, .06], [.15, .52, .07, .11], [-.15, .52, .07, .11], [0, .2, .17, .06], [.2, .64, .07, .08], [-.2, .64, .07, .08]][floor(6 * next())];
      const at = [s + a * (next() + next() - 1), y + b * (next() + next() - 1)], size = kind > 1 ? .45 + .3 * (kind - 1) * next() : 1 + 1.5 * next() ** 1.5, tall = .5 + .5 * next(), white = next() < .28, own = floor(1e6 * next());
      list.push([at, 3.2 * size + 1, (x, z, out) => {
        const r = hypot(x, z) / size;
        if (kind === 0) {
          const q = r * (1 + .35 * noise(x / size, z / size, own));
          put(out, smooth(1.4, .2, q), { ...flush(.55, skin), plain: .4 });
          put(out, smooth(1.7, 0, q), { height: .27 * size * tall });
          put(out, smooth(3.4, .6, r), { ...flush(.36, skin), height: .05 * size * tall });
          if (white) put(out, smooth(.5, .3, r), { blood: -.75, melanin: -.12 - .6 * melanin, gloss: .2, height: .08 });
        } else if (kind === 1) put(out, smooth(1.5, .5, r), { blood: .38 * (1 - .7 * dark), melanin: .5 * dark });
        else if (kind === 2) put(out, smooth(1.1, .6, r), { melanin: .9, height: -.06 });
        else put(out, smooth(1.5, .1, r), { ...flush(.08, skin), height: .16 });
      }]);
    };
    for (let i = 0, n = 4 + 44 * strength ** 1.4; i < n; i++) spot(0);
    for (let i = 0, n = 8 + 70 * strength; i < n; i++) spot(1);
    for (let i = 0, n = 6 + 40 * strength; i < n; i++) spot(2);
    // Closed pores: many small bumps in the colour of the skin.
    for (let i = 0, n = 90 * strength; i < n; i++) spot(3);
    return list;
  },
  // Pits with steep walls and shallow hollows.
  acne_scars(strength, next, { melanin }) {
    return Array.from({ length: round(12 + 90 * strength) }, () => {
      const way = next() < .5 ? -1 : 1, at = [way * (.14 + .08 * (next() + next() - 1)), .5 + .13 * (next() + next() - 1)], broad = next() < .3, size = broad ? 2.2 + 2 * next() : .5 + .9 * next(), deep = (broad ? .16 : .2) + .16 * next(), long = 1 + .6 * next(), turn = PI * next();
      return [at, 2 * size, (x, y, out) => put(out, smooth(broad ? 1.5 : 1.15, broad ? 0 : .5, hypot(x * cos(turn) + y * sin(turn), long * (y * cos(turn) - x * sin(turn))) / size), { height: -deep * (.5 + .5 * strength), melanin: .04 + .05 * melanin, plain: broad ? .2 : .9 })];
    });
  },
  // Lasting redness of the middle of the face with fine visible vessels, later with papules.
  rosacea(strength, next, skin) {
    const seed = floor(1e6 * next()), list = [[[.12, .45], 34], [[-.12, .45], 34], [[0, .435], 20], [[0, .69], 15], [[0, .2], 22]].map(([at, size], i) => [at, 1.5 * size, (x, y, out) => {
      const r = hypot(x, y) / size + .5 * rough(x / 16, y / 16, seed + i), all = strength * smooth(1.35, .25, r) * (i > 2 ? .6 : 1);
      put(out, all * (.85 + .4 * rough(x / 5, y / 5, seed + 20 + i)), flush(.75, skin));
      const line = abs(noise(x / 5 + .6 * noise(x / 3, y / 3, seed + 31), y / 8, seed + 40 + i));
      if (i < 3) put(out, strength * smooth(1.1, .5, r) * smooth(.07, .015, line) * smooth(-.1, .4, noise(x / 7, y / 7, seed + 50 + i)), { blood: .5 });
    }]);
    if (strength > .5) for (let i = 0; i < 60 * (strength - .5); i++) {
      // Most on the middle of the cheeks, some on the nose and the chin.
      const way = next() < .5 ? -1 : 1, where = next(), size = .6 + 1.2 * next() ** 1.4, own = floor(1e6 * next());
      const at = where < .72 ? [way * (.085 + .1 * next()), .41 + .13 * next()] : where < .88 ? [.07 * next() - .035, .37 + .08 * next()] : [.1 * next() - .05, .67 + .05 * next()];
      list.push([at, 3 * size, (x, y, out) => {
        const r = hypot(x, y) / size * (1 + .35 * noise(x / size, y / size, own));
        put(out, smooth(1.6, .2, r), { blood: .45, plain: .3 });
        put(out, smooth(1.8, 0, r), { height: .24 * size });
      }]);
    }
    return list;
  },
  // Dry, ill-defined patches in the bends of the limbs. On dark skin they look brown or grey.
  eczema(strength, next, { melanin }) {
    const seed = floor(1e6 * next()), dusk = melanin / (1 + melanin);
    return [...sides('elbow_fold'), ...sides('knee_fold'), ...sides('inner_wrist'), ...sides('neck'), ...sides('back_of_hand')].filter((_, i) => i < 4 || next() < .25 + .6 * strength).map((at, i) => {
      const size = (22 + 26 * strength) * (.75 + .5 * next());
      return [at, 1.3 * size, (x, y, out) => {
        const r = hypot(x, 1.2 * y) / size + .9 * rough(x / (.5 * size), y / (.5 * size), seed + i), all = strength * smooth(1.1, .2, r), dry = smooth(0, .7, noise(x / 1.7, y / 1.7, seed + 30 + i));
        put(out, all, { blood: .62 + .25 * noise(x / 4, y / 4, seed + 50), melanin: .34 * dusk - .14 * dry * (1 + melanin), gloss: -.3 - .1 * dry, height: .07 * noise(x / 1.3, y / .8, seed + 60) + .05 * dry });
        put(out, all * smooth(.62, .8, noise(x / 1.4, y / 1.4, seed + 70)), { blood: .5, melanin: .2 });
      }];
    });
  },
  // Raised plaques with a sharp edge under silvery scale (Armstrong and Read 2020, JAMA 323:1945).
  psoriasis(strength, next, { melanin }) {
    const seed = floor(1e6 * next()), dusk = melanin / (1 + melanin), list = [];
    for (const [name, size, chance] of [['elbow', 30, 1], ['knee', 36, .9], ['shin', 26, .6], ['forearm', 18, .5], ['flank', 30, .4], ['thigh', 24, .35]]) for (const at of sides(name)) if (next() < chance * (.4 + strength)) list.push([at, size]);
    if (next() < .3 + .7 * strength) list.push(['lower_back', 46]);
    return list.map(([at, wide], i) => {
      const size = wide * (.45 + .75 * strength) * (.8 + .4 * next());
      return [at, 1.4 * size, (x, y, out) => {
        const r = hypot(x, y) / size + .55 * rough(x / (.55 * size), y / (.55 * size), seed + i), all = smooth(1.03, .95, r), crack = abs(noise(x / 3.2, y / 3.2, seed + 40 + i)), scale = smooth(1, .7, r) * smooth(-.35, .35, noise(x / 6, y / 6, seed + 60 + i)) * smooth(.02, .16, crack);
        put(out, all * (.55 + .45 * strength), { blood: .8 * (1 - .75 * scale), melanin: .3 * dusk - scale * (.3 + .62 * melanin), gloss: -.3, plain: .9, height: .35 + .3 * scale });
      }];
    });
  },
  // Skin without pigment, much the same on both sides (Ezzedine et al. 2012, Pigment
  // Cell Melanoma Res 25:E1). Round spots grow together, so the border is scalloped, a
  // narrow band around it has lost half its colour, and new spots lie scattered outside.
  vitiligo(strength, next, { melanin, blood }) {
    const list = [], spots = [['back_of_hand', 24], ['eye', 17, 1.35], ['mouth', 17, 1.75], ['wrist', 20], ['elbow', 26], ['knee', 32], ['foot', 30], ['index_finger', 15], ['ring_finger', 13], ['middle_finger', 14], ['pinky_finger', 12], ['thumb', 13], ['neck', 24], ['shin', 26], ['forearm', 22]];
    for (const [name, wide, broad = 1] of spots) {
      if (next() > .3 + .9 * strength) continue;
      const share = .35 + .9 * strength * (.6 + .6 * next()), returns = next() < .5;
      // A few large spots in the middle, and small ones along their common edge.
      const heart = Array.from({ length: 4 }, (_, i) => [2 * PI * (i + next()) / 4, .15 + .3 * next(), .3 + .2 * next()]), rim = Array.from({ length: 13 + floor(9 * next()) }, () => [2 * PI * next(), .07 + .15 * next() ** 1.6]);
      (name === 'mouth' ? ['m'] : ['l', 'r']).forEach(side => {
        const way = side === 'r' ? -1 : 1, at = name === 'eye' ? [way * .105, .345] : name === 'mouth' ? [0, .585] : name + '_' + side, ahead = name === 'mouth', size = wide * share * (.88 + .24 * next()), seed = floor(1e6 * next());
        // The other side has the same patch, a little different.
        const polar = (angle, far, r) => [way * broad * size * far * cos(angle), size * far * sin(angle), size * r], near = x => x * (.85 + .3 * next());
        const lobes = [...broad > 1 ? [[0, 0, .6 * size], [(.7 * broad - .42) * size, 0, .5 * size], [(.42 - .7 * broad) * size, 0, .5 * size]] : [[0, 0, .4 * size]], ...heart.map(([angle, far, r]) => polar(angle, near(far), near(r)))];
        const edge = lobes.slice();
        for (const [given, r] of rim) {
          const angle = given + .3 * (next() - .5);
          let far = .2;
          while (far < 1.4 && within(edge, ...polar(angle, far, 0)) > 0) far += .02;
          lobes.push(polar(angle, far - .4 * r, r));
        }
        const back = returns ? Array.from({ length: 6 + floor(7 * next()) }, () => polar(PI * (.2 + .7 * next()), .45 + .4 * next(), (.7 + .7 * next()) / size)) : [];
        // `soft` is the band that has lost half its colour, in millimetres.
        const bleach = (shape, soft, back) => (x, y, out) => {
          const deep = within(shape, x + .6 * noise(x / 2.4, y / 2.4, seed) + .25 * noise(x / .9, y / .9, seed + 3), y + .6 * noise(x / 2.4, y / 2.4, seed + 1));
          if (deep < -4) return;
          const band = soft * (.55 + .9 * noise(x / 8, y / 8, seed + 5)), half = band < .15 ? 0 : (.26 + .2 * noise(x / 5, y / 5, seed + 7)) * smooth(-1.4 * band - .3, -.5 * band, deep + .5 * noise(x / 3, y / 3, seed + 2));
          let all = max(smooth(-.45, .45, deep), half);
          if (back) all = max(all, .7 * dots(x / 2.2, y / 2.2, seed + 6, .16) * smooth(-3.8, -1.5, deep));
          // Colour comes back as soft specks round a few hairs.
          if (back) for (const [a, b, r] of back) all *= 1 - .6 * exp(-(((x - a) ** 2 + (y - b) ** 2) / (r * r)));
          // White without its pigment, and pink where the blood shows through.
          out[0] = lerp(out[0], .09 + .05 * noise(x / 6, y / 6, seed + 9) - melanin, all);
          out[1] = lerp(out[1], .35 + .3 * rough(x / 9, y / 9, seed + 8) - blood, all);
          out[6] = max(out[6], all);
        };
        list.push([{ on: at, ahead }, (.5 + broad) * size + 3, bleach(lobes, .9, back), 1.15]);
        // Spots outside have a place of their own, so that a curve of the body doesn't stretch them.
        for (let i = 0, n = 7 + 10 * strength; i < n; i++) {
          const [a, b] = polar(2 * PI * next(), 1.05 + .7 * next() ** 1.5, 0), r = .5 + 2.6 * next() ** 3, soft = next() < .4 ? .5 : .1;
          const shape = Array.from({ length: 1 + floor(3 * next()) }, (_, k) => k ? [1.5 * r * (next() - .5), 1.8 * r * (next() - .5), r * (.4 + .5 * next())] : [0, 0, r]);
          list.push([{ on: at, ahead, shift: [a, b] }, 2 * r + 3, bleach(shape, soft), 1.15]);
        }
      });
    }
    return list;
  },
  // Fine tears in the deep skin that run across the pull. Old ones are pale and thin.
  stretch_marks(strength, next, { melanin }) {
    const list = [];
    for (const [name, turn, chance] of [['hip', 25, 1], ['thigh', 90, .7], ['flank', 60, .6], ['upper_arm', 20, .35], ['chest', 30, .35], ['calf', 90, .3]]) {
      if (next() > chance * (.35 + strength)) continue;
      for (const side of ['l', 'r']) {
        const seed = floor(1e6 * next());
        list.push([{ on: name + '_' + side, turn: side === 'l' ? turn : -turn }, 58, (x, y, out) => {
          const lane = x / 9 + .35 * noise(x / 20, y / 30, seed), k = floor(lane), here = hash(k, 0, seed), length = 16 + 26 * abs(hash(k, 1, seed)), from = 14 * hash(k, 2, seed);
          const end = smooth(1, .4, abs(y - from) / length) * smooth(58, 40, hypot(x, y)), d = abs(lane - k - .5 - .1 * noise(y / 9, k, seed + 1)) * 9 / (.5 + 1.5 * end);
          if (here > -.4 + 1.2 * (1 - strength)) return;
          put(out, end * smooth(1.1, .5, d) * (.5 + .5 * strength), { melanin: -(.1 + .24 * melanin), blood: .1, gloss: .22, plain: .8, height: -.12 + .05 * noise(x, y / 1.4, seed + 2) });
        }]);
      }
    }
    return list;
  },
};
export const skinConditions = Object.freeze(Object.keys(SPREAD));

const LARGE = 35;
/** Whether any mark is large enough to see on somebody far away. */
export const visibleFar = traits => traits.marks.some(({ size }) => size >= LARGE) || ['rosacea', 'eczema', 'psoriasis', 'vitiligo'].some(name => traits[name] > .3);

/** Items of paint for conditions with a strength above zero. */
export function paintConditions(surface, traits, { seed, skin }) {
  return Object.entries(SPREAD).flatMap(([name, make], k) => !traits[name] ? [] : make(traits[name], random((seed ^ 0x51a7 * (k + 1)) >>> 0), skin).map(([at, reach, paint, stretch]) => {
    const on = at.on ?? at, frame = frameAt(surface, Array.isArray(on) ? face(surface)(on) : on, at.on ? at : {});
    return frame && Object.assign(item(frame, { reach, paint, stretch }), { large: reach >= 30, white: name === 'vitiligo' });
  }).filter(Boolean));
}
