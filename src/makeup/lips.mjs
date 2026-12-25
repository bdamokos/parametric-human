// Lips: how dry they are, and balm, tint, lipstick and gloss over them. Everything
// follows the border of the red in millimetres.
//
// The red of the lips has no oil glands and only a thin horny layer, so it dries first.
// Cracks run across the lip, from the wet edge towards the border, and scales stand up
// along them. A greasy film closes the cracks to the eye and mirrors the light.
import { smooth } from '../skin/chart.mjs';
import { hash, noise, rough } from '../skin/noise.mjs';
import { finishWith, HEIGHT, lay, polish } from './film.mjs';
import { lipDepth } from './guides.mjs';
import { colourOf, onGround } from './look.mjs';

const { abs, exp, floor, max, min } = Math, mix = (a, b, t) => a + (b - a) * t;

/** Millimetres that a full scale of relief stands for. */
export const RELIEF = .3;

// One crack in every cell across the lip: how deep it is at a point, and how near.
function crack(x, up, wide, seed, many) {
  const cell = floor(x / wide);
  let deep = 0, near = 0;
  for (let i = cell - 1; i <= cell + 1; i++) {
    const a = hash(i, 3, seed), b = hash(i, 7, seed), c = hash(i, 11, seed);
    if (.5 + .5 * c > many) continue;
    const middle = mix(.15, .85, .5 + .5 * b), long = mix(.12, .42, .5 + .5 * hash(i, 13, seed)), along = (up - middle) / long;
    if (abs(along) > 1) continue;
    const d = x - (i + .5 + .32 * a) * wide - .16 * noise(up * 7, i, seed + 5) - .05 * noise(up * 21, i, seed + 6), width = .085 * (1 - along * along) * (.6 + .5 * abs(b)) + .015;
    deep = max(deep, exp(-((d / width) ** 2)) * (1 - along * along));
    near = max(near, exp(-((d / .55) ** 2)) * (1 - along ** 4));
  }
  return [deep, near];
}

/**
 * The painter of the lips for one look. `red` is the colour of the bare lips and `skin`
 * that of the skin around them, both linear. It takes a point `[x, y]` in metres and
 * `v`, its height on the flat map, and adds to a film.
 */
export function lipPainter(look, { lips, red, skin, melanin, seed = 1 }) {
  const { chapped, balm, wear, smudge, lipTint: tint, lipstick, lipGloss: gloss } = look;
  if (!lips) return null;
  const painted = Object.fromEntries(['lipTint', 'lipstick', 'lipGloss'].flatMap(name => look[name] ? [[name, onGround(colourOf(name, look[name], melanin), red)]] : []));
  const fair = min(1, (skin[0] + skin[1] + skin[2]) / 1.1);
  // Dead scales scatter the light, so they are paler and greyer than the lip. Sore skin is redder.
  const scale = red.map((c, i) => mix(c, [.62, .5, .44][i], .16 + .32 * fair)), sore = red.map((c, i) => c * [.86, .5, .52][i]), raw = red.map((c, i) => c * [.5, .2, .22][i]);
  const thick = max(1e-4, lips.top[0][1] - lips.bottom[0][1]);
  return (p, v, out) => {
    const depth = lipDepth(lips, p[0], p[1]);
    if (depth < -6) return;
    const upper = v < .582, x = 1000 * p[0], y = 1000 * p[1], up = max(0, min(1, upper ? (p[1] - lips.middle) / (lips.top[0][1] - lips.middle) : (lips.middle - p[1]) / (lips.middle - lips.bottom[0][1])));
    // Dry skin and pigment both end where the lips stay wet.
    const wet = upper ? smooth(.571, .581, v) : smooth(.593, .584, v), bare = 1 - wet, uneven = rough(x / 2.3, y / 2.3, seed);
    const healed = 1 - .75 * balm;
    if (chapped > 0 && depth > -4) {
      const on = smooth(-.2, 1.2, depth) * bare, side = upper ? 0 : 50, many = .25 + .75 * chapped;
      const [deep, near] = crack(x + side, up, 2.7, seed + 3, many), [fine, beside] = crack(x + side + .7, up, 1.05, seed + 4, .75 * many);
      // Scales are longer across the lip than along it, lie thickest beside the cracks and thin out to nothing on one side.
      const plates = rough(x / .8, y / 1.7, seed + 8) + .4 * near + .22 * noise(x / .3, y / .5, seed + 9) - .1, loose = smooth(.3 - .2 * chapped, .75 - .15 * chapped, plates), rim = smooth(.02, .3, loose) * smooth(.75, .3, loose) * smooth(-.3, .5, noise(x / 1.4, y / 1.1, seed + 10));
      // The border and the skin just outside it are sore, because licking dries them.
      const border = exp(-(((depth + .2) / 1.5) ** 2)) * (.7 + .6 * uneven);
      lay(out, sore, .42 * chapped * (.35 + .65 * healed) * min(1, max(.5 * near * on, border * bare)));
      lay(out, scale, on * chapped * healed * min(.6, .3 * loose + .3 * rim) * (1 - .5 * balm));
      lay(out, raw, on * chapped * (1 - .45 * balm) * min(.9, .8 * deep + .35 * fine));
      polish(out, .82, .85 * on * chapped * (.6 + .4 * loose));
      out[HEIGHT] += on * chapped * healed * (.03 * loose + .035 * rim - .17 * deep - .07 * fine + .03 * beside);
    }
    // What is worn off first is the middle, where the lips meet and food passes.
    const used = wear * smooth(.1, 1.1, smooth(.4, .42 * 500 * thick, depth) + .55 * uneven + .25 * wear), blur = .22 + 1.5 * smudge, away = smudge * (1.1 + 1.6 * rough(x / 5, y / 5, seed + 20));
    // Colour gathers in the lines of the lips and lies thinner between them.
    const lines = 1 + .1 * noise(x / .42, y / 3.5, seed + 30) + .06 * uneven;
    if (tint) {
      const cover = .8 * tint.coverage * smooth(-.35 - away, 1.9 + away, depth) * bare * (1 - .45 * used) * lines;
      lay(out, painted.lipTint, cover);
      finishWith(out, tint.finish, .75 * cover * (1 - used));
    }
    if (lipstick) {
      const cover = lipstick.coverage * smooth(-blur, blur, depth + .22 + .5 * away) * bare;
      lay(out, painted.lipstick, min(.97, .98 * cover * (1 - .93 * used) * min(1, lines)));
      finishWith(out, lipstick.finish, min(1, 1.15 * cover) * (1 - .9 * used));
      // A coat of lipstick fills the finest relief.
      out[HEIGHT] *= 1 - .3 * cover * (1 - used);
    }
    if (gloss) {
      const on = smooth(-.1, 1, depth) * (1 - .55 * wet) * (1 - .9 * used);
      lay(out, painted.lipGloss, .85 * gloss.coverage * on);
      polish(out, .3, on * (.35 + .6 * gloss.shine), gloss.shine * (.93 + .1 * uneven));
      out[HEIGHT] *= 1 - .6 * on * gloss.shine;
    }
    if (balm > 0) {
      const on = balm * smooth(-1, .7, depth) * (1 - .6 * wet);
      polish(out, .36, .8 * on, .42 * (1 + .35 * uneven));
      out[HEIGHT] *= 1 - .3 * on;
    }
  };
}
