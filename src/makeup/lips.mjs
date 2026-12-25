// Lips: how dry they are, and balm, tint, lipstick and gloss over them. Everything
// follows the border of the red in millimetres.
//
// The red of the lips has no oil glands and only a thin horny layer, so it dries first.
// Cracks run across the lip, from the wet edge towards the border, and scales stand up
// along them. A greasy film closes the cracks to the eye and mirrors the light.
import { smooth } from '../skin/chart.mjs';
import { hash, noise, rough } from '../skin/noise.mjs';
import { COVER, HEIGHT, lay, polish } from './film.mjs';
import { lipDepth } from './guides.mjs';
import { colourOf, FINISH, onGround } from './look.mjs';

const { abs, exp, floor, max, min } = Math, mix = (a, b, t) => a + (b - a) * t;

// How wet each finish of a lip colour shines.
const SHEEN = { matte: .04, satin: .42, dewy: .6, gloss: 1 };

/** Millimetres that a full scale of relief stands for. */
export const RELIEF = .3;

// One crack in every cell across the lip: how deep it is at a point, and how near.
function crack(x, up, wide, seed, many) {
  const cell = floor(x / wide);
  let deep = 0, near = 0;
  for (let i = cell - 1; i <= cell + 1; i++) {
    const a = hash(i, 3, seed), b = hash(i, 7, seed), c = hash(i, 11, seed);
    if (.5 + .5 * c > many) continue;
    const middle = mix(.15, .85, .5 + .5 * b), long = mix(.08, .3, .5 + .5 * hash(i, 13, seed)), along = (up - middle) / long;
    if (abs(along) > 1) continue;
    const d = x - (i + .5 + .32 * a) * wide - .16 * noise(up * 7, i, seed + 5) - .05 * noise(up * 21, i, seed + 6), width = .085 * (1 - along * along) * (.6 + .5 * abs(b)) + .015;
    deep = max(deep, exp(-((d / width) ** 2)) * (1 - along * along));
    near = max(near, exp(-((d / .55) ** 2)) * (1 - along ** 4));
  }
  return [deep, near];
}

// The fine pleats that every lip has, close together and fanning out towards the border.
function pleats(x, up, seed) {
  let deep = 0;
  for (const [wide, much] of [[1.15, 1], [.62, .7]]) {
    const across = x * (1 - .2 * up) + .16 * noise(up * 4, x / 2.2, seed + 1) + .5 * rough(x / 5, up * 1.6, seed + 4), cell = floor(across / wide);
    for (let i = cell - 1; i <= cell + 1; i++) {
      const a = hash(i, 17, seed), middle = .5 + .3 * hash(i, 19, seed), long = .42 + .3 * hash(i, 23, seed), along = (up - middle) / long;
      if (abs(along) > 1 || hash(i, 31, seed) > .55) continue;
      const d = across - (i + .5 + .36 * a) * wide - .05 * noise(up * 9, i, seed + 2);
      deep = max(deep, much * (.6 + .4 * hash(i, 29, seed)) * exp(-((d / (.07 + .05 * wide)) ** 2)) * (1 - along * along));
    }
  }
  return deep;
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
  const scale = red.map((c, i) => mix(c, min(.8, 1.3 * skin[i]), .42 + .3 * fair)), sore = red.map((c, i) => c * [.86, .5, .52][i]), raw = red.map((c, i) => c * [.5, .2, .22][i]);
  const thick = max(1e-4, lips.top[0][1] - lips.bottom[0][1]);
  return (p, v, out) => {
    const depth = lipDepth(lips, p[0], p[1]);
    if (depth < -6) return;
    const upper = v < .582, x = 1000 * p[0], y = 1000 * p[1], up = max(0, min(1, upper ? (p[1] - lips.middle) / (lips.top[0][1] - lips.middle) : (lips.middle - p[1]) / (lips.middle - lips.bottom[0][1])));
    // Dry skin and pigment both end where the lips stay wet.
    const wet = upper ? smooth(.571, .581, v) : smooth(.593, .584, v), bare = 1 - wet, uneven = rough(x / 2.3, y / 2.3, seed);
    const healed = 1 - .75 * balm, pleat = depth > -1 ? pleats(x, up, seed + (upper ? 60 : 90)) * smooth(-.6, 1.2, depth) : 0;
    // The skin of the upper lip is stretched on the map where it turns in, too coarse for fine relief.
    const flat = bare * (upper ? smooth(.2, .55, up) : 1), inside = smooth(-.2, 1.5, depth);
    // Between the pleats the lip swells into small cushions, which finer lines cross.
    const cushion = inside * flat * (noise((x + .5 * rough(x / 5, up * 1.6, seed + 4)) / 1.15, y / 3.4, seed + 12) + .3 * rough(x / 2.6, y / 1.5, seed + 13));
    out[HEIGHT] += flat * (.05 * cushion + .008 * inside * noise(x / 1.1, y / .4, seed + 14) - (.045 + .035 * chapped) * pleat);
    if (chapped > 0 && depth > -4) {
      const on = smooth(-.2, 1.2, depth) * bare, side = upper ? 0 : 50, many = .25 + .75 * chapped;
      const [deep, near] = crack(x + side, up, 2.3, seed + 3, .75 * many), [fine, beside] = crack(x + side + .7, up, .85, seed + 4, many);
      // Scales are longer across the lip than along it, lie thickest beside the cracks and thin out to nothing on one side.
      // Their free edge stands up on one side.
      const plate = x => smooth(.32 - .16 * chapped, .7 - .1 * chapped, rough(x / .8, y / 1.9, seed + 8) + .55 * near + .3 * beside + .22 * noise(x / .3, y / .5, seed + 9) + .5 * smooth(.3, .85, up) + .3 * uneven - .55) * smooth(.04, .18, up);
      const loose = plate(x), rim = max(0, loose - plate(x - .22));
      // The border and the skin just outside it are sore, because licking dries them.
      const border = exp(-(((depth + .2) / 1.5) ** 2)) * (.7 + .6 * uneven);
      lay(out, sore, .42 * chapped * (.35 + .65 * healed) * min(1, max(.5 * near * on, border * bare)));
      lay(out, scale, on * chapped * healed * min(.85, .42 * loose + .75 * rim) * (1 - .5 * balm));
      lay(out, raw, on * chapped * (1 - .45 * balm) * min(.9, .75 * deep + .4 * fine + .3 * pleat));
      polish(out, .82, .85 * on * chapped * (.6 + .4 * loose));
      out[HEIGHT] += on * chapped * healed * (.03 * loose + .07 * rim - .17 * deep - .07 * fine + .03 * beside);
    }
    // What is worn off first is the middle, where the lips meet and food passes.
    const used = wear * smooth(.1, 1.1, smooth(.4, .42 * 500 * thick, depth) + .55 * uneven + .25 * wear), blur = .28 + .6 * smudge, away = smudge * (.6 + 2.6 * rough(x / 4, y / 4, seed + 20));
    // Colour gathers in the pleats, where it is darkest and stays longest. The border wavers a little and creeps into them.
    const edge = depth + .16 * noise(x / 1.3, y / 1.3, seed + 30) + .12 * max(0, noise(x / .6, y / 4, seed + 32)), stays = 1 - .7 * pleat;
    const deeper = rgb => pleat > .02 && lay(out, rgb.map(c => .35 * c), .6 * pleat * out[COVER]);
    const coat = ({ finish }, share) => {
      polish(out, FINISH[finish].rough, FINISH[finish].film * share, SHEEN[finish] * (1 + .4 * uneven));
    };
    if (tint) {
      const cover = .8 * tint.coverage * smooth(-.35 - away, 1.9 + away, depth) * (1 - .45 * used * stays);
      lay(out, painted.lipTint, cover);
      deeper(painted.lipTint);
      coat(tint, .75 * cover * (1 - used));
    }
    if (lipstick) {
      const cover = lipstick.coverage * smooth(-blur, blur, edge + .25 + .5 * away);
      // What is left after hours is a stain in the middle and patches at the rim.
      const gone = min(.95, used * stays * (.5 + .1 * uneven) + .5 * wear * smooth(-.6, .8, rough(x / 8, y / 5, seed + 31)));
      // The soft natural border goes under the powder round a painted one.
      lay(out, skin, .5 * lipstick.coverage * smooth(-3, -1.2, depth) * smooth(.3, -.5, depth) * (1 - wear) * (1 - smudge));
      // A stick leaves more in the middle of the lip than along its border, and nowhere quite the same.
      const tone = (.76 + .24 * smooth(0, 3.4, depth)) * (1 + .16 * uneven + .1 * cushion), ends = smooth(1.02, .8, abs(p[0]) / lips.wide);
      lay(out, painted.lipstick.map(c => c * tone), min(.97, (.93 + .06 * uneven - .07 * max(0, cushion)) * (.55 + .45 * ends) * cover * (1 - gone)));
      deeper(painted.lipstick);
      coat(lipstick, min(1, 1.15 * cover) * (1 - .9 * gone));
      // A coat of lipstick fills the finest relief.
      out[HEIGHT] *= 1 - .2 * cover * (1 - gone);
    }
    if (gloss) {
      const on = smooth(-.1, 1, depth) * (1 - .8 * wet) * (1 - .9 * used) * smooth(.97, .8, abs(p[0]) / lips.wide);
      lay(out, painted.lipGloss, .85 * gloss.coverage * on);
      polish(out, .3, on * (.35 + .6 * gloss.shine), gloss.shine * (.93 + .1 * uneven));
      // The film stands thicker on each cushion and breaks a window up into glints.
      out[HEIGHT] = out[HEIGHT] * (1 - .3 * on * gloss.shine) + .09 * on * cushion;
    }
    if (balm > 0) {
      const on = balm * smooth(-1, .7, depth) * (1 - .6 * wet);
      polish(out, .32, .9 * on, .8 * (1 + .2 * uneven));
      out[HEIGHT] = out[HEIGHT] * (1 - .3 * on) + .06 * on * cushion;
    }
  };
}
