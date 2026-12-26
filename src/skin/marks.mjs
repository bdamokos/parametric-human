// Marks that skin carries: birthmarks, scars, conditions and the traces of
// everyday life. A mark is paint on a flat frame at one place of the body, in
// millimetres: `x` to the right and `y` up as an onlooker sees it. It adds to
// the two pigments of the skin (blood, melanin), so the same redness turns
// brown or purple on dark skin, and it can have height, shine and lost pores.
import { bruiseAbsorption, woundStage } from '../shared/healing.mjs';
import { expectOptions } from '../shared/options.mjs';
import { bell, random, smooth } from './chart.mjs';
import { crinkle, hash, noise, rough } from './noise.mjs';
import { face, frameAt, middlePlaces, pairedPlaces } from './places.mjs';
import { asPigments } from './tone.mjs';
import { vitiligo } from './vitiligo.mjs';

const { abs, atan2, cos, exp, floor, hypot, max, min, PI, round, sin, sqrt } = Math;
const lerp = (a, b, t) => a + (b - a) * t;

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
  // A yellow bruise takes less blue away than bare skin, as a vein below zero.
  if (vein) out[2] = vein > 0 || out[2] > 0 ? max(out[2], share * vein) : min(out[2], share * vein);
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
  // Blood under the skin, and what it turns into (shared/healing.mjs).
  bruise: { size: 46, at: ['shin', 'thigh', 'forearm', 'upper_arm', 'knee'], days: 3, make: ({ size, strength, seed, skin, days }) => {
    // The thin rim clears sooner than the deep middle, so it is already yellow when that is still purple.
    // Its last yellow is a faint wash, spread wide.
    const much = 3.2 * strength * (1 - .55 * smooth(4, 13, days)), middle = asPigments(bruiseAbsorption(days, { deep: .85, pace: .9 }), skin), rim = asPigments(bruiseAbsorption(days, { deep: .4, pace: 2 }), skin), grown = 1.08 - .2 * exp(-days / 1.5) + .035 * days, blur = 1 - .65 * smooth(1.5, 8, days), moved = .018 * days, swollen = .7 * smooth(4, 0, days);
    return { reach: 1.05 * size, paint(x, y, out) {
      // It has no edge: a dark middle, patches of other depth, and a rim that wanders. The patches drift as the blood seeps on.
      const r = hypot(x, y * 1.15) / (.5 * grown * size) + blur * (.36 * noise(x / (.4 * size) + .4 + moved, y / (.4 * size) + .6 + moved, seed) + .16 * noise(x / (.15 * size) + .3 - 3 * moved, y / (.15 * size) + .7 + 3 * moved, seed + 2)), all = much * smooth(1.55, -.2, r) * (1 + .3 * blur * noise(x / (.11 * size) + .2 + 4 * moved, y / (.11 * size) + .8 + 4 * moved, seed + 6)), edge = smooth(.2, .95, r + .3 * noise(x / (.2 * size) + .5, y / (.2 * size) + .5, seed + 4));
      // Small vessels leave specks of their own while it is fresh.
      const speck = 1 + smooth(5, 0, days) * (.55 * max(dots(x / 1.5, y / 1.5, seed + 8, .5), .7 * dots(x / .8, y / .8, seed + 10, .45)) + .3 * noise(x / 4.5, y / 4.5, seed + 9));
      put(out, all, { blood: speck * lerp(middle.blood, rim.blood, edge), melanin: lerp(middle.melanin, rim.melanin, edge), vein: lerp(middle.vein, rim.vein, edge) });
      put(out, strength, { height: swollen * smooth(1.2, 0, r) });
    } };
  } },
  // Skin rubbed off in streaks. It oozes, dries to a crust, and the crust draws back over new skin.
  scrape: { size: 26, at: ['knee', 'elbow', 'forearm', 'shin', 'palm'], days: 0, make: ({ size, strength, seed, skin, days }) => {
    const { wet, crust, shrink, pink, sore, dark } = woundStage(days), dusk = skin.melanin / (1 + skin.melanin);
    return { reach: .8 * size, paint(x, y, out) {
      const r = hypot(x * 1.3, y) / (.5 * size) + .45 * rough(x / (.4 * size), y / (.4 * size), seed), bent = x + 1.6 * noise(y / 7, x / 14, seed + 17) + .5 * noise(y / 2.2, x / 4, seed + 18), streak = smooth(-.1, .5, noise(bent / .85, y / 14, seed + 3) + .4 * noise(x / 3, y / 5, seed + 4) + .3 * noise(x / 1.2, y / 1.5, seed + 19)), all = strength * smooth(1.05, .75, r);
      // Raw and wet: bright where only the top is gone, dark where blood stands.
      const raw = .5 + .5 * noise(x / 2.4, y / 4.2, seed + 33);
      put(out, all * wet, { blood: 1 + .9 * raw + .8 * streak, vein: .22 * streak, melanin: .12 * streak, height: .05 * streak - .06, gloss: .5 + .35 * raw, plain: .9 });
      put(out, strength * smooth(1.6, .9, r) * (1 - all) * sore, { blood: .4 });
      // Points of blood well up where the streaks went deepest.
      put(out, all * wet * max(dots(x / 2.1, y / 2.6, seed + 31, .25 + .4 * streak), dots(x / 1.1, y / 1.3, seed + 32, .15 + .35 * streak)), { blood: 1.2, melanin: .35, vein: .9, gloss: .6, plain: 1, height: .1 });
      if (!days) return;
      // The crust is thick where the skin was gone, and breaks into islands as it shrinks.
      const old = smooth(1, 6, days), deep = (.75 - .5 * old) * (1 - .6 * shrink) * streak + (.55 + .35 * old) * (1 - .75 * shrink) * rough(x / 5, y / 5, seed + 11) + .68 + .2 * old + .25 * shrink - (.3 + 2.2 * shrink) * smooth(.05, 1.05, r), thin = smooth(.75, .3, deep), scab = strength ** .5 * crust * smooth(1.05, .9, r) * smooth(.22, .36, deep), crack = smooth(.1, .02, abs(noise(x / 3.4, y / 3.4, seed + 21))), clot = smooth(-.6, .7, noise(x / 2.8, y / 3.6, seed + 35) + .5 * noise(x / 1.1, y / 1.4, seed + 36)) * smooth(.4, .8, deep);
      // Between the clots it is dried serum, the colour of amber.
      const amber = (1 - .5 * old) * smooth(-.15, .55, noise(x / 3.1, y / 2.6, seed + 40) + .6 * noise(x / 1.2, y / 1.2, seed + 41) - .5 * clot);
      put(out, scab, { vein: (.6 + .55 * clot) * (1 - .7 * thin) * (1 - .8 * amber) * (1 - .7 * dusk), blood: (2.1 + .5 * clot - .5 * old) * (1 - .5 * thin) * (1 - .55 * amber), melanin: .68 + .25 * amber + .75 * old * (.5 + clot) + .5 * thin + .3 * noise(x / 1.1, y / 1.1, seed + 14) + .5 * crack, gloss: .05 - .1 * old + (1 - old) * (.3 * amber + .15 * clot) * (1 - .6 * dusk), plain: 1, height: .1 + .1 * smooth(.25, .7, deep) + .12 * old * smooth(.3, .4, deep) * smooth(.62, .45, deep) + .07 * noise(x / .8, y / .8, seed + 15) - .13 * crack });
      // New skin is shiny, uneven and without an edge.
      put(out, all * (1 - scab) * (1 - wet) * smooth(9, 4, days), { blood: (1.1 + 1.3 * smooth(3, 0, days)) * (1 - .4 * dusk), gloss: .25, plain: .8, height: -.05 });
      const fresh = strength * smooth(1.25, .5, r + .2 * rough(x / 4, y / 4, seed + 23)) * (.75 + .35 * noise(x / 2.6, y / 3.4, seed + 27) + .25 * streak);
      put(out, fresh * (1 - scab) * (1 - wet), { blood: .95 * pink * (1 - .75 * dusk) + .3 * sore, melanin: dusk * (.8 * dark * smooth(90, 20, days) - .1 * pink), gloss: .3 * pink, plain: .5, height: -.04 * pink + .03 * pink * noise(x / 1.1, y / 1.1, seed + 29) });
    } };
  } },
  // A shallow cut with clean edges.
  cut: { size: 24, at: ['forearm', 'index_finger', 'thumb', 'back_of_hand', 'shin'], days: 0, make: ({ size, strength, seed, skin, days }) => {
    const { wet, crust, shrink, pink, sore } = woundStage(1.6 * days), dusk = skin.melanin / (1 + skin.melanin);
    return { reach: .5 * size + 6, paint(x, y, out) {
      const bend = .05 * size * noise(y / (.6 * size), 3, seed) + .2 * noise(y / 2.5, 7, seed + 1), along = smooth(.5 * size, .36 * size, abs(y)), d = abs(x - bend), wide = (.25 + .5 * along) * (.6 + .5 * strength) * (1 + .25 * noise(y / 1.7, 2, seed + 4)), slit = along * smooth(wide, .45 * wide, d);
      put(out, strength * along * smooth(4.5, .5, d) * sore, { ...flush(.55, skin), height: .05 });
      put(out, slit * wet, { blood: 1.6, melanin: .6, gloss: .1, plain: 1, height: -.12 });
      const scab = crust * along * smooth(.95 * wide, .5 * wide, d + .22 * wide * noise(y / 1.1, 9, seed + 12)) * smooth(shrink - .12, shrink + .12, .7 + .35 * noise(y / 3, 5, seed + 9) + .3 * noise(x / .5, y / .8, seed + 10));
      put(out, scab, { vein: .8 * (1 - .7 * dusk), blood: 1.7, melanin: 1.5 + .5 * noise(x / .6, y / .9, seed + 5), gloss: -.1, plain: 1, height: .2 + .12 * noise(x / .7, y / 1.3, seed + 6) });
      put(out, along ** 1.5 * smooth(1.35 * wide, .3 * wide, d) * (.75 + .3 * noise(y / 1.8, x, seed + 13)) * (1 - scab) * pink, { blood: .55 * (1 - .7 * dusk), melanin: .5 * dusk, gloss: .3 * (1 - dusk), plain: .8 });
    } };
  } },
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
// Scars, bruises and wounds alone change with time, and cloth has no strength.
const takes = (id, key) => ({ months: /^(surgical|wide|burn)_scar$/, days: /^(bruise|scrape|cut)$/, strength: /^(?!plaster)/, color: /^plaster$/ })[key]?.test(id) ?? true;
const RANGE = { size: [1, 200], strength: [0, 1], turn: [-360, 360], months: [0, 1200], days: [0, 30], seed: [0, 2 ** 32] };
/** Complete one entry of `skin.marks`. */
export function skinMark(given, number) {
  const name = 'skin.marks[' + number + ']';
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected ' + name + ' as an object');
  if (!Object.hasOwn(KINDS, given.id)) throw new RangeError(name + '.id is ' + given.id + ', not one of ' + skinMarkIds.join(', '));
  const kind = KINDS[given.id], mark = { id: given.id, at: null, side: null, size: kind.size, strength: .8, turn: 0, shift: [0, 0], months: 48, days: kind.days ?? 0 }, fields = ['at', 'side', 'shift', ...Object.keys(RANGE), 'color'].filter(key => takes(mark.id, key));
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
          put(out, smooth(1.4, .2, q), { ...flush(.62, skin), plain: .2 });
          put(out, smooth(1.7, 0, q), { height: .09 * size * tall });
          put(out, smooth(3.4, .6, r), { ...flush(.42, skin), height: .017 * size * tall });
          if (white) put(out, smooth(.5, .3, r), { blood: -.55, melanin: -.08 - .28 * melanin, height: .025 });
        } else if (kind === 1) put(out, smooth(1.5, .5, r), { blood: .42 * (1 - .7 * dark), melanin: .55 * dark });
        else if (kind === 2) put(out, smooth(1.1, .6, r), { melanin: .9, height: -.04 });
        else put(out, smooth(1.5, .1, r), { ...flush(.12, skin), height: .05 });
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
  vitiligo: null, // a field on the skin, in vitiligo.mjs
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
  return Object.entries(SPREAD).flatMap(([name, make], k) => !traits[name] ? [] : !make ? vitiligo(surface, traits[name], { seed: (seed ^ 0x51a7 * (k + 1)) >>> 0, skin }) : make(traits[name], random((seed ^ 0x51a7 * (k + 1)) >>> 0), skin).map(([at, reach, paint, stretch]) => {
    const on = at.on ?? at, frame = frameAt(surface, Array.isArray(on) ? face(surface)(on) : on, at.on ? at : {});
    return frame && Object.assign(item(frame, { reach, paint, stretch }), { large: reach >= 30 });
  }).filter(Boolean));
}
