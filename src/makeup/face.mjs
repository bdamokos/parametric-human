// Make-up of the face: foundation, concealer, blush, bronzer and highlighter on the
// skin, and shadow, liner and brow powder round the eyes. The broad ones follow the
// flat map of the face, the fine ones the edges of the lids in millimetres.
import { bell, smooth } from '../skin/chart.mjs';
import { hash, noise, rough } from '../skin/noise.mjs';
import { labOf, MELANIN, rgbOf } from '../skin/tone.mjs';
import { finishWith, HEIGHT, lay, polish } from './film.mjs';
import { browAt, lipDepth } from './guides.mjs';
import { colourOf, linear, onGround } from './look.mjs';

const { abs, exp, hypot, max, min } = Math, mix = (a, b, t) => a + (b - a) * t;

// Shades that suit the skin when a look names none.
function shadeOf(skin, lighter, even = 0) {
  const [l, a, b] = labOf(skin);
  return rgbOf([max(4, min(94, l + 9 * lighter)), a * (1 - .12 * even), b * (1 + .04 * even)]);
}
// Where cheekbones, hollows and temples lie on the flat map. `d` runs from the midline.
const turned = (d, y, x0, y0, wide, tall, tilt) => {
  const a = d - x0, b = y - y0, c = Math.cos(tilt), s = Math.sin(tilt);
  return exp(-(((a * c - b * s) / wide) ** 2) - ((a * s + b * c) / tall) ** 2);
};
const cheek = (d, y) => turned(d, y, .162, .438, .08, .041, .42);
const hollow = (d, y) => turned(d, y, .215, .492, .085, .026, .5);
const bone = (d, y) => turned(d, y, .172, .4, .056, .018, .38);

/** The painter of the broad products. It takes a place `s`, `y` of the flat map and a point in metres. */
export function facePainter(look, { lips, skin, melanin, seed = 1 }) {
  const { foundation, concealer, blush, bronzer, highlighter, wear } = look, base = foundation && (foundation.color ? linear(foundation.color) : shadeOf(skin, foundation.shade, 1));
  const hide = concealer && (concealer.color ? linear(concealer.color) : shadeOf(skin, concealer.shade, 1)), rouge = blush && onGround(colourOf('blush', blush, melanin), skin);
  const sun = bronzer && (bronzer.color ? linear(bronzer.color) : skin.map((c, i) => c * exp(-MELANIN[i] * (.42 + .1 * melanin)) * [1.05, 1, .95][i])), glow = highlighter && colourOf('highlighter', highlighter, melanin);
  if (!base && !hide && !rouge && !sun && !glow) return null;
  return (s, y, p, out) => {
    const d = abs(s), x = 1000 * p[0], h = 1000 * p[1], uneven = rough(x / 9, h / 9, seed + 41), fine = noise(x / .9, h / .9, seed + 42);
    // It ends softly before the hair, the ears and the throat, and leaves out the lips.
    const inside = smooth(.05, .1, y) * smooth(.82, .72, y) * smooth(.4, .31, d), lip = lips && d < .1 && y > .5 && y < .66 ? smooth(.8, -.6, lipDepth(lips, p[0], p[1])) : 1;
    const oily = .8 * exp(-((hypot(d / .06, (y - .44) / .07)) ** 2)) + .5 * bell(d, 0, .06) * bell(y, .69, .04) + .3 * smooth(.3, .2, y) * smooth(.14, .04, d);
    const kept = 1 - wear * min(.92, .22 + .6 * oily + .3 * uneven);
    if (base) {
      const cover = foundation.coverage * inside * lip * kept * (1 + .06 * uneven + .05 * fine);
      lay(out, base, min(.93, .95 * cover));
      finishWith(out, foundation.finish, (.35 + .65 * foundation.coverage) * inside * lip * kept);
    }
    if (hide) {
      const eye = exp(-(hypot((d - .1) / .05, (y - .388) / .02) ** 2.8)) * smooth(.352, .366, y), wing = exp(-((hypot((d - .056) / .016, (y - .462) / .018)) ** 2)), chin = .4 * bell(d, 0, .03) * bell(y, .655, .014);
      const cover = concealer.coverage * min(1, eye + .6 * wing + chin) * lip * kept;
      lay(out, hide, .85 * cover);
      finishWith(out, concealer.finish, .8 * cover);
    }
    if (sun) {
      const on = bronzer.amount * lip * min(1, .95 * hollow(d, y) + .55 * smooth(.17, .1, y) * smooth(.05, .09, y) + .5 * turned(d, y, .27, .25, .05, .09, 0) + .42 * smooth(.63, .7, y) * smooth(.8, .73, y) * smooth(.05, .14, d) + .22 * bell(d, .034, .009) * smooth(.34, .37, y) * smooth(.45, .42, y));
      lay(out, sun, .8 * on * (1 - .5 * wear) * (1 + .12 * uneven) * smooth(.42, .34, d));
      finishWith(out, bronzer.finish, .5 * on);
    }
    if (rouge) {
      const on = blush.amount * cheek(d, y) * lip * (1 + .14 * uneven) * (1 - .55 * wear);
      lay(out, rouge, (.56 - .08 * min(2, melanin)) * on);
      finishWith(out, blush.finish, .12 * on);
    }
    if (glow) {
      const on = highlighter.amount * (1 - .5 * wear) * min(1, bone(d, y) + .75 * bell(d, 0, .0075) * smooth(.33, .36, y) * smooth(.45, .425, y) + .5 * bell(d, 0, .009) * bell(y, .44, .007) + .55 * bell(d, .014, .009) * bell(y, .531, .005) + .35 * turned(d, y, .155, .313, .03, .007, .1));
      lay(out, glow, (.2 - .05 * min(2, melanin)) * on);
      polish(out, .4, .6 * on, .36 * (1 + .2 * fine));
    }
  };
}

// The nearest place on a line of points: its share of the way along, the distance and the place in millimetres.
function nearest(line, x, y, z, found) {
  let least = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const t = max(0, min(1, ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz || 1)));
    const px = a[0] + t * dx, py = a[1] + t * dy, pz = a[2] + t * dz, d = (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2;
    if (d < least) {
      least = d;
      found.u = (i + t) / (line.length - 1);
      found.y = py;
    }
  }
  found.d = 1000 * Math.sqrt(least);
  return found;
}

/** The painter round one eye. `eye` holds the edges of its lids, and `thin` leaves out what a coarse mesh can't hold. */
export function eyePainter(look, { brows, skin, hair, seed = 1 }, eye, thin = true) {
  const { eyeshadow, eyeliner, mascara, browFill, wear, smudge } = look;
  if (!eye || !(eyeshadow || eyeliner || browFill || (mascara && smudge))) return null;
  const { sign, upper, lower, upperAt, lowerAt } = eye, corner = upper.at(-1), first = upper[0], above = {}, below = {};
  // Mica gives its own light back, so a shimmer stays bright on dark skin.
  const lid = eyeshadow && onGround(linear(eyeshadow.color), skin.map(c => mix(c, .4, eyeshadow.shimmer))), crease = eyeshadow && (eyeshadow.crease ? onGround(linear(eyeshadow.crease), skin) : lid.map((c, i) => c * [.5, .42, .4][i]));
  const line = eyeliner && linear(eyeliner.color), dark = line ?? (mascara && linear(mascara.color)), powder = browFill && (browFill.color ? linear(browFill.color) : hair ?? skin.map(c => .2 * c));
  // The wing goes on in the line of the lower lid and rises towards the tail of the brow.
  const rise = .5, way = [Math.cos(rise), Math.sin(rise)], long = eyeliner ? 9.5 * eyeliner.wing : 0;
  return (p, out, down) => {
    const [x, y, z] = p, mm = 1000 * x, h = 1000 * y;
    if (browFill) {
      const on = browAt(brows, x, y);
      if (on > .01) {
        lay(out, powder, .62 * browFill.amount * on * (1 + .25 * noise(mm / .35, h / .8, seed + 60)));
        polish(out, .62, .4 * browFill.amount * on);
      }
    }
    if (hypot(x - .5 * (corner[0] + first[0]), y - .5 * (corner[1] + first[1])) > .034) return;
    nearest(upper, x, y, z, above);
    nearest(lower, x, y, z, below);
    // Millimetres out from the outer corner, on a plane that faces half to the side.
    const ox = 1000 * (.9 * sign * (x - corner[0]) - .43 * (z - corner[2])), oy = 1000 * (y - corner[1]), ix = -1000 * sign * (x - first[0]);
    const at = 32 * above.u, k = min(31, Math.floor(at)), rim = 333 * (mix(upperAt[k], upperAt[k + 1], at - k) - down);
    // Below its edge the skin of the lid turns in to the eye, and the map tells how far.
    const inner = ox < .3 && rim < 0 && down < .5 * (upperAt[k] + lowerAt[k]), over = inner ? rim : above.d * (y > above.y ? 1 : -1), under = below.d * (y < below.y ? 1 : -1), uneven = rough(mm / 3, h / 3, seed + 50), fine = hash(Math.floor(mm / .09), Math.floor(h / .09), seed + 51);
    const upperSide = ox > 0 ? oy > .35 * ox - .4 : over > -.4 && y > .5 * (above.y + below.y);
    if (eyeshadow && upperSide) {
      const out1 = smooth(10.5, -1.5, ox - .35 * oy + 1.2 * uneven) * (ox > 0 ? smooth(-.4, 1.6, oy - .35 * ox) : 1), in1 = smooth(2, -6, ix), at = max(0, over);
      const onLid = smooth(-.4, .2, over) * smooth(13.5, 8, at) * out1 * in1, deep = min(1, (bell(at, 8.5, 3.4) * smooth(.15, .6, above.u) + .8 * exp(-((hypot((above.u - .95) / .2, (at - 5) / 4)) ** 2))) * out1);
      const soft = smooth(17, 8, at) * smooth(-.4, .2, over) * out1 * in1;
      // Oil carries powder into the fold after some hours.
      const fold = wear * bell(at, 5.2, .45), kept = (1 - .4 * wear) * (1 + .14 * uneven);
      // Loose powder is grainy, most where little of it lies.
      const grain = 1 + .16 * fine + .12 * noise(mm / .28, h / .28, seed + 54);
      lay(out, lid.map(c => c * grain), eyeshadow.amount * kept * min(1, 1.05 * onLid + .4 * soft * (1 - onLid)));
      lay(out, crease, .72 * eyeshadow.amount * kept * deep);
      // Darker along the lashes, where the brush starts.
      lay(out, crease, .45 * eyeshadow.amount * kept * smooth(4.5, 0, at) * smooth(-.4, .2, over) * out1 * smooth(.05, .6, above.u));
      out[HEIGHT] += .05 * onLid * eyeshadow.amount * noise(mm / .55, h / .2, seed + 52);
      lay(out, crease, .35 * eyeshadow.amount * fold * onLid);
      const sparkle = eyeshadow.shimmer * onLid;
      polish(out, mix(.62, .33, sparkle), .7 * eyeshadow.amount * max(onLid, .6 * soft), sparkle * (.35 + 1.1 * max(0, fine) ** 2) * (1 - .6 * deep));
    }
    if (thin && line) {
      // An open lid folds away most of the line, so it is drawn wider than it looks.
      const w = mix(1, 4.6, eyeliner.width), u = above.u, spread = .27 + .5 * smudge + .1 * wear;
      let on = 0;
      // Thin at the inner corner, full over the outer third, and down on the edge between the lashes.
      // It runs out to a point at the outer corner, where the wing takes over.
      const wide = w * mix(.35, 1, smooth(.05, .7, u)) * (1 + .08 * uneven) * smooth(.3, -4, ox);
      // Beside the corners the lower lid lies as close, and stays free of it.
      const mine = mix(1, smooth(.2, -.2, above.d - below.d) * smooth(.3, -.1, under), inner ? smooth(-3, -1, ox) : 1);
      // Its edge follows the rows of the map, which stay even where the lid bends.
      if (ox <= .3) on = over >= 0 ? smooth(wide + spread, wide - spread, mix(max(0, 1.9 * rim), over, smooth(-3, .3, ox))) : mine * (inner ? smooth(-2.2, -1.6, over) : smooth(-1.3, -.7, over));
      // It ends at the inner corner. On the flat map the same row runs on over the nose.
      if (ox <= .3) on *= smooth(.01, .1, u) * smooth(1.5, 0, ix);
      if (long > .3) {
        const from = -3, a = (ox - from) * way[0] + (oy - from * .12) * way[1], b = -(ox - from) * way[1] + (oy - from * .12) * way[0], full = long - from, t = a / full;
        if (t > 0 && t < 1 && ox > -3) on = max(on, smooth(spread, -spread, abs(b - .1 * w) - .46 * w * (1 - t) ** .8) * smooth(1, .93, t) * (ox > 0 || over > -.2 ? 1 : 0));
      }
      if (eyeliner.lower && ox < .8) on = max(on, eyeliner.lower * .85 * smooth(.8, -1.5, ox) * (under >= 0 ? smooth(.35 + .9 * eyeliner.lower + spread, .1, under) : smooth(-.8, -.2, under)) * smooth(.12, .45, below.u));
      lay(out, line, min(.96, eyeliner.amount * on * (1 - .35 * wear * smooth(-.3, .5, uneven + .4 * fine))));
      polish(out, .5, .7 * eyeliner.amount * on);
    }
    // Liner and mascara come down with tears and warmth: a grey shade below the lashes, strongest outside.
    if (smudge && dark && under > -.4 && !(ox > 6)) {
      const low = max(0, under), run = smooth(11, .5, low - 2.6 * uneven) * smooth(.05, .5, below.u) * smooth(6, 0, ox), streak = .5 * exp(-(((mm - 1000 * lower[20][0] - .5 * noise(h / 3, 1, seed)) / .55) ** 2)) * smooth(17, 9, low) * smooth(.55, 1, smudge);
      lay(out, dark, smudge * (1.6 * run * (.75 + .5 * uneven) + .3 * exp(-((low / .9) ** 2)) + streak));
      // Crumbs of mascara.
      if (hash(Math.floor(mm / .3), Math.floor(h / .3), seed + 53) > .93 && low > .6) lay(out, dark, .75 * smudge * smooth(9, 2, low) * smooth(5, -2, ox) * smooth(.1, .5, below.u));
      if (upperSide) lay(out, dark, .3 * smudge * smooth(4, 0, over + 1.5 * uneven) * smooth(.2, .7, above.u) * smooth(3, 0, ox));
    }
  };
}
